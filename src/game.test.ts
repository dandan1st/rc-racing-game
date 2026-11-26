import test from 'node:test';
import assert from 'node:assert/strict';
import { FOREST_RUSH_TRACK } from './levels/forestRush';
import { createTrackFromDefinition } from './tracks/TrackGenerator';
import { PAINT_OPTIONS, VEHICLE_SPECS } from './tracks/TrackConfig';
import {
  createVehiclePhysicsState,
  resetVehicleToTrack,
  resolveVehicleCollisions,
  stepVehiclePhysics,
} from './vehicles/VehiclePhysics';
import { RaceProgressManager } from './racing/CheckpointManager';
import { AIDriver, DEFAULT_AI_CONFIGS } from './ai/AIDriver';
import { computeWindSample, sampleWindAt } from './environments/WindSystem';
import { generateGrassPlacements } from './environments/GrassSystem';
import { detectPuddleSplashes, PuddleSplashState } from './environments/WaterSystem';
import { computeCloudShadowFactor, ProceduralSky } from './environments/ProceduralSky';
import {
  computeCloudShadowAt,
  createDefaultCloudShadowState,
} from './environments/CloudShadowPlugin';
import {
  computeStreamAudioGain,
  getSurfaceAudioProfile,
  getVehicleMotorAudioProfile,
} from './audio/AudioManager';
import { getShadowCascadeCount } from './environments/SharedEnvironmentRig';

test('Forest Rush track generates a valid closed loop with bridge, ramps, and checkpoints', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  assert.ok(track.totalLength > 500, `Expected length > 500, got ${track.totalLength}`);
  assert.equal(track.checkpoints.length, FOREST_RUSH_TRACK.checkpointCount);

  const start = track.sampleAtDistance(0);
  const end = track.sampleAtDistance(track.totalLength - 0.01);
  const gap = Math.hypot(
    start.position.x - end.position.x,
    start.position.y - end.position.y,
    start.position.z - end.position.z,
  );
  assert.ok(gap < 1.0, `Track loop must close cleanly, gap was ${gap}`);

  const bridgeSamples = track.samples.filter((s) => s.isBridge);
  const rampSamples = track.samples.filter((s) => s.isRamp);
  assert.ok(bridgeSamples.length > 10, 'Track must contain elevated wooden bridge samples');
  assert.ok(rampSamples.length > 5, 'Track must contain jump ramp samples');
});

test('Vehicle accelerates, steers, launches off jump ramp, and lands cleanly', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const state = createVehiclePhysicsState('player', true, VEHICLE_SPECS.buggy, track, 0, 0);

  // Accelerate straight for 2 seconds
  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(state, { throttle: 1, brake: 0, steer: 0, handbrake: false }, track, [], 1 / 60);
  }
  assert.ok(state.forwardSpeed > 20, `Expected speed > 20, got ${state.forwardSpeed}`);
  assert.equal(state.grounded, true);

  // Steer right and verify yaw changes
  const initialYaw = state.yaw;
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(state, { throttle: 0.8, brake: 0, steer: 1, handbrake: false }, track, [], 1 / 60);
  }
  assert.ok(state.yaw !== initialYaw, 'Yaw should change when steering');

  // Place right before the large jump ramp and drive at high speed to verify airborne launch
  const rampSample = track.samples.find((s) => s.isRamp);
  assert.ok(rampSample);
  resetVehicleToTrack(state, track, rampSample.distance - 10);
  state.velocity.x = Math.sin(state.yaw) * 32;
  state.velocity.z = Math.cos(state.yaw) * 32;

  let sawAirborne = false;
  let sawLandingImpact = false;
  for (let i = 0; i < 150; i++) {
    stepVehiclePhysics(state, { throttle: 1, brake: 0, steer: 0, handbrake: false }, track, [], 1 / 60);
    if (!state.grounded && state.airborneTime > 0.15) sawAirborne = true;
    if (state.landingImpact > 0.1) sawLandingImpact = true;
  }
  assert.equal(sawAirborne, true, 'Vehicle should become airborne over jump ramp');
  assert.equal(sawLandingImpact, true, 'Vehicle should register landing impact after jump');
});

test('Vehicle-to-vehicle collision separates overlapping cars and transfers impulse', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const carA = createVehiclePhysicsState('a', true, VEHICLE_SPECS.buggy, track, 10, 0);
  const carB = createVehiclePhysicsState('b', false, VEHICLE_SPECS.monster, track, 10.4, 0.1);
  carA.velocity.z = 12;
  carB.velocity.z = 2;

  const impact = resolveVehicleCollisions([carA, carB]);
  assert.ok(impact > 0, 'Collision should register non-zero normal impact');
  const dist = Math.hypot(carA.position.x - carB.position.x, carA.position.z - carB.position.z);
  assert.ok(dist >= carA.spec.chassisWidth * 0.58 + carB.spec.chassisWidth * 0.58 - 0.05);
});

test('CheckpointManager prevents lap skip and completes a 3-lap race when driving sequentially', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const manager = new RaceProgressManager(track, 3, [
    { id: 'p', name: 'Player', isPlayer: true, archetype: 'buggy', paint: PAINT_OPTIONS[0] },
    { id: 'ai1', name: 'Rival', isPlayer: false, archetype: 'rally', paint: PAINT_OPTIONS[1] },
  ]);

  const playerState = createVehiclePhysicsState('p', true, VEHICLE_SPECS.buggy, track, 0, 0);

  // Attempt to cheat by jumping directly from start to near finish line without checkpoints
  playerState.trackDistance = track.totalLength - 2;
  manager.updateRacer(playerState, 1000);
  playerState.trackDistance = 2;
  const cheatRes = manager.updateRacer(playerState, 1200);
  assert.equal(cheatRes.lapCompleted, false, 'Skipping checkpoints must NOT count a lap');

  // Drive cleanly through all 3 laps
  let timeMs = 2000;
  let completedLaps = 0;
  let finished = false;
  const stepDist = 12;
  const stepsPerLap = Math.ceil(track.totalLength / stepDist);

  for (let lap = 0; lap < 3; lap++) {
    for (let s = 0; s <= stepsPerLap; s++) {
      playerState.trackDistance = track.wrapDistance(s * stepDist);
      const sample = track.sampleAtDistance(playerState.trackDistance);
      playerState.yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
      timeMs += 200;
      const res = manager.updateRacer(playerState, timeMs);
      if (res.lapCompleted) completedLaps++;
      if (res.raceFinished) finished = true;
    }
  }

  assert.equal(completedLaps, 3, 'Should complete 3 valid laps');
  assert.equal(finished, true, 'Should finish race after 3rd lap');
});

test('AI driver navigates Forest Rush autonomously for a full lap without getting permanently stuck', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const aiState = createVehiclePhysicsState('ai1', false, VEHICLE_SPECS.truggy, track, 4, 1.5);
  const ai = new AIDriver(DEFAULT_AI_CONFIGS[0]);
  const manager = new RaceProgressManager(track, 1, [
    { id: 'ai1', name: 'Rival', isPlayer: false, archetype: 'truggy', paint: PAINT_OPTIONS[1] },
  ]);

  let finished = false;
  // Simulate up to 60 seconds at 60Hz
  for (let frame = 0; frame < 60 * 60; frame++) {
    const input = ai.computeInput(aiState, [aiState], track, 'normal', 1 / 60);
    stepVehiclePhysics(aiState, input, track, [], 1 / 60);
    const res = manager.updateRacer(aiState, (frame * 1000) / 60);
    if (res.raceFinished) {
      finished = true;
      break;
    }
  }
  assert.equal(finished, true, 'AI must complete a full lap of Forest Rush autonomously');
});

test('WindSystem produces normalized wind direction, smooth gusts, and spatial variation', () => {
  const w0 = computeWindSample(0);
  const w1 = computeWindSample(4.5);
  assert.ok(Math.abs(Math.hypot(w0.dirX, w0.dirZ) - 1) < 1e-6);
  assert.ok(w0.gustFactor >= 0 && w0.gustFactor <= 1);
  assert.ok(w1.strength > 0);

  const sA = sampleWindAt(10, 20, 3.2);
  const sB = sampleWindAt(65, -40, 3.2);
  assert.ok(sA.strength !== sB.strength, 'Spatial wind gusts should vary across coordinates');
});

test('GrassSystem excludes all 3D grass clusters from drivable track, bridges, and creek water', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const placements = generateGrassPlacements(track, { targetCount: 800, seed: 42 });
  assert.ok(placements.length > 400, `Expected substantial grass count, got ${placements.length}`);

  for (const p of placements) {
    const closest = track.findClosestSample(p.x, p.z);
    assert.equal(closest.sample.isBridge, false, 'Grass must never spawn on a wooden bridge');
    assert.ok(
      Math.abs(closest.lateralOffset) > closest.sample.width * 0.5 + 0.4,
      `Grass cluster encroached on road: lateral=${closest.lateralOffset}, width=${closest.sample.width}`,
    );
    assert.ok(p.y >= 0.4, `Grass must stay above creek water bed, got y=${p.y}`);
  }
});

test('WaterSystem triggers splash ripples only for moving grounded cars inside puddle radius', () => {
  const puddles: PuddleSplashState[] = [
    {
      distance: 35,
      lateralOffset: 0,
      radius: 2.6,
      worldX: 0,
      worldY: 0.1,
      worldZ: 35,
      lastSplashTime: -10,
      splashX: 0,
      splashZ: 35,
      splashIntensity: 0,
    },
  ];

  const stationary = detectPuddleSplashes(
    puddles,
    [{ x: 0, y: 0.1, z: 35, speed: 0.2, grounded: true }],
    2.0,
  );
  assert.equal(stationary.length, 0, 'Stationary cars should not trigger splash');

  const airborne = detectPuddleSplashes(
    puddles,
    [{ x: 0, y: 1.5, z: 35, speed: 20, grounded: false }],
    2.0,
  );
  assert.equal(airborne.length, 0, 'Airborne cars should not trigger splash');

  const hit = detectPuddleSplashes(
    puddles,
    [{ x: 0.5, y: 0.1, z: 35.4, speed: 18, grounded: true }],
    2.0,
  );
  assert.equal(hit.length, 1, 'Fast grounded vehicle in puddle must trigger ripple splash');
  assert.ok(hit[0].intensity > 0.8);
});

test('ProceduralSky cloud shadow modulation and AudioManager stream proximity stay bounded', () => {
  for (let t = 0; t < 40; t += 1.5) {
    const f = computeCloudShadowFactor(t);
    assert.ok(f >= 0.85 && f <= 1.05, `Cloud shadow factor out of range: ${f}`);
  }
  const nearStream = computeStreamAudioGain(140, 125);
  const farFromStream = computeStreamAudioGain(0, 0);
  assert.equal(nearStream, 1);
  assert.equal(farFromStream, 0);
});

test('Procedural RC vehicle geometry builders produce valid outward-normal meshes and UV bounds across all 4 classes', async () => {
  const { NullEngine, Scene, Vector3, VertexBuffer } = await import('@babylonjs/core');
  const {
    createParametricBodyShell,
    createAerodynamicWing,
    createHelicalSpringMesh,
    createSweptEndplate,
  } = await import('./vehicles/VehicleGeometry');

  const prevOffscreen = (globalThis as Record<string, unknown>).OffscreenCanvas;
  const noopGrad = () => ({ addColorStop: () => {} });
  const noopCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: () => {},
    clearRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    fill: () => {},
    stroke: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    fillText: () => {},
    createLinearGradient: noopGrad,
    createRadialGradient: noopGrad,
  };
  (globalThis as Record<string, unknown>).OffscreenCanvas = class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return noopCtx;
    }
  };

  const engine = new NullEngine();
  const scene = new Scene(engine);

  try {
    const shell = createParametricBodyShell(
      'testBody',
      [
        { z: -0.8, yBot: 0.04, yLower: 0.1, yBelt: 0.16, yTop: 0.22, wBot: 0.25, wLower: 0.3, wBelt: 0.28, wTop: 0.2 },
        { z: 0.0, yBot: 0.04, yLower: 0.12, yBelt: 0.22, yTop: 0.34, wBot: 0.28, wLower: 0.34, wBelt: 0.31, wTop: 0.22, sidePodNaca: 0.6 },
        { z: 0.8, yBot: 0.03, yLower: 0.06, yBelt: 0.1, yTop: 0.14, wBot: 0.16, wLower: 0.19, wBelt: 0.17, wTop: 0.12 },
      ],
      scene,
    );
    const pos = shell.getVerticesData(VertexBuffer.PositionKind);
    const nrm = shell.getVerticesData(VertexBuffer.NormalKind);
    const uvs = shell.getVerticesData(VertexBuffer.UVKind);
    assert.ok(pos && pos.length > 500, 'Body shell must have dense sculpted vertices');
    assert.ok(nrm && nrm.length === pos.length);
    assert.ok(uvs && uvs.length === (pos.length / 3) * 2);

    // Check normals are unit-length finite vectors and UVs stay in [0, 1]
    for (let i = 0; i < nrm.length; i += 3) {
      const len = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
      assert.ok(len > 0.9 && len < 1.1, `Invalid normal length: ${len}`);
    }
    for (let i = 0; i < uvs.length; i++) {
      assert.ok(uvs[i] >= -0.001 && uvs[i] <= 1.001, `UV out of bounds: ${uvs[i]}`);
    }

    const wing = createAerodynamicWing('testWing', 0.9, 0.3, 0.04, 0.035, scene);
    assert.ok(wing.getTotalVertices() > 200, 'Aerodynamic wing must have closed airfoil vertices');

    const plate = createSweptEndplate('testPlate', 0.3, 0.14, 0.02, scene);
    assert.ok(plate.getTotalVertices() > 10);

    const spring = createHelicalSpringMesh('testSpring', 0.03, 0.005, 0.15, 6, scene);
    assert.ok(spring.getTotalVertices() > 200, 'Helical spring must have smooth spiral geometry');

    // Verify all 4 vehicle archetypes can be instantiated & synced cleanly without errors
    const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    const { createRCVehicleRig, syncVehicleRig } = await import('./vehicles/VehicleFactory');
    const { DynamicTexture } = await import('@babylonjs/core');
    const mockAssets = {
      carbonTex: new DynamicTexture('mockCarbon', 32, scene, false),
      contactShadowTex: new DynamicTexture('mockShadow', 32, scene, false),
    } as unknown as import('./core/AssetManager').AssetManager;

    for (const id of ['buggy', 'truggy', 'rally', 'monster'] as const) {
      const state = createVehiclePhysicsState(`test_${id}`, id === 'buggy', VEHICLE_SPECS[id], track, 0, 0);
      const rig = createRCVehicleRig(`test_${id}`, state, PAINT_OPTIONS[0], scene, mockAssets, null);
      assert.equal(rig.wheelSteerPivots.length, 2);
      assert.equal(rig.wheelSpinPivots.length, 4);
      assert.equal(rig.wheelMounts.length, 4);
      assert.equal(rig.suspensionArms.length, 4);
      assert.equal(rig.springCoils?.length, 4);

      state.steerAngle = 0.35;
      state.wheelSpin = 1.8;
      syncVehicleRig(rig, state, true, 1.25);
      assert.equal(rig.wheelSteerPivots[0].rotation.y, 0.35);
      assert.equal(rig.wheelSpinPivots[2].rotation.x, 1.8);
      rig.dispose();
    }
    assert.ok(Vector3.Zero());
  } finally {
    scene.dispose();
    engine.dispose();
    if (prevOffscreen === undefined) {
      delete (globalThis as Record<string, unknown>).OffscreenCanvas;
    } else {
      (globalThis as Record<string, unknown>).OffscreenCanvas = prevOffscreen;
    }
  }
});

test('CloudShadowPlugin computeCloudShadowAt produces bounded spatial shadows that drift with wind', () => {
  const state = createDefaultCloudShadowState(false);
  const shiftedState = { ...state, offsetX: state.offsetX + 1.25, offsetY: state.offsetY - 0.85 };
  const samples = new Set<number>();
  let driftDiffs = 0;

  for (let x = -120; x <= 120; x += 30) {
    for (let z = -120; z <= 120; z += 30) {
      const s = computeCloudShadowAt(x, z, state);
      const sShifted = computeCloudShadowAt(x, z, shiftedState);
      assert.ok(
        s >= 1 - state.shadowStrength - 1e-6 && s <= 1 + 1e-6,
        `Shadow transmittance out of bounds at (${x},${z}): ${s}`,
      );
      samples.add(Math.round(s * 1000));
      if (Math.abs(s - sShifted) > 0.01) {
        driftDiffs++;
      }
    }
  }
  assert.ok(samples.size > 4, 'Spatial cloud shadow field must vary across world coordinates');
  assert.ok(driftDiffs > 0, 'Advancing cloud offset must move spatial cloud shadows');
});

test('ProceduralSky supports forest/city/school presets, quality tiers, camera anchoring, and IBL cubemap faces', async () => {
  const { NullEngine, Scene, Vector3 } = await import('@babylonjs/core');
  const { generateAtmosphereCubeFaces } = await import('./core/AssetManager');

  const engine = new NullEngine();
  const scene = new Scene(engine);

  try {
    const sunDir = new Vector3(0.45, 0.78, 0.42).normalize();
    for (const preset of ['forest', 'city', 'school'] as const) {
      const quality = preset === 'forest' ? 'ultra' : preset === 'city' ? 'high' : 'low';
      const sky = new ProceduralSky(scene, sunDir, false, quality, preset);
      const focusPos = new Vector3(12, 1, 24);
      const camPos = new Vector3(-8, 16, -15);
      const wind = computeWindSample(2.5);

      sky.update(0.25, 2.5, wind, focusPos, camPos);
      assert.equal(sky.skyDome.position.x, camPos.x);
      assert.equal(sky.skyDome.position.y, camPos.y);
      assert.equal(sky.cloudDome.position.z, camPos.z);
      assert.ok(
        sky.shadowState.offsetX !== 0 || sky.shadowState.offsetY !== 0,
        'Cloud offset must advance smoothly with wind velocity',
      );
      sky.dispose();

      // Verify procedural Rayleigh/cumulus IBL cubemap faces for each biome preset
      const faces = generateAtmosphereCubeFaces(16, preset, sunDir);
      assert.equal(faces.length, 6, 'Cubemap must have 6 faces');
      assert.equal(faces[0].length, 16 * 16 * 4);
      // Zenith (+Y, face 2) should be distinctly bluer than ground bounce (-Y, face 3)
      const topCenter = (8 * 16 + 8) * 4;
      assert.ok(faces[2][topCenter + 2] > faces[3][topCenter + 2], 'Sky zenith must have higher blue channel than ground');
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('Phase 3 procedural PBR surface generators produce valid albedo, normal, AO, and distinct roughness spectra across all 7 surfaces', async () => {
  const { generateSurfaceTextureMaps } = await import('./core/AssetManager');
  const kinds = ['dirt', 'gravel', 'asphalt', 'concrete', 'wood', 'forestFloor', 'mud'] as const;
  const size = 64;

  for (const kind of kinds) {
    const maps = generateSurfaceTextureMaps(kind, size);
    assert.equal(maps.albedo.length, size * size * 4);
    assert.equal(maps.normal.length, size * size * 4);
    assert.equal(maps.orm.length, size * size * 4);
    assert.equal(maps.height.length, size * size);

    let minRough = 255;
    let maxRough = 0;
    let minAo = 255;
    let maxAo = 0;
    let maxMetal = 0;

    for (let i = 0; i < size * size; i++) {
      const h = maps.height[i];
      assert.ok(Number.isFinite(h) && h >= 0 && h <= 1, `${kind} height out of bounds: ${h}`);

      const idx = i * 4;
      const nx = (maps.normal[idx] / 255) * 2 - 1;
      const ny = (maps.normal[idx + 1] / 255) * 2 - 1;
      const nz = (maps.normal[idx + 2] / 255) * 2 - 1;
      const len = Math.hypot(nx, ny, nz);
      assert.ok(len > 0.85 && len < 1.15, `${kind} normal unnormalized: ${len}`);
      assert.ok(nz > 0, `${kind} tangent-space normal +Z should face outward`);

      const ao = maps.orm[idx];
      const rough = maps.orm[idx + 1];
      const met = maps.orm[idx + 2];
      minAo = Math.min(minAo, ao);
      maxAo = Math.max(maxAo, ao);
      minRough = Math.min(minRough, rough);
      maxRough = Math.max(maxRough, rough);
      maxMetal = Math.max(maxMetal, met);
    }

    assert.ok(maxRough > minRough, `${kind} roughness should vary spatially`);
    assert.ok(maxAo > minAo, `${kind} AO should vary spatially`);

    if (kind === 'mud') {
      assert.ok(minRough < 80, `Mud must include glossy wet pockets (rough < 80), got min=${minRough}`);
      assert.ok(maxRough > 180, `Mud must include matte dry clods (rough > 180), got max=${maxRough}`);
    }
    if (kind === 'wood') {
      assert.ok(maxMetal > 150, `Wood deck bolts must have metallic highlight in ORM, got ${maxMetal}`);
    }
  }
});

test('DirtShaderPlugin initializes cleanly for all 8 modes and TerrainGenerator preserves drivable track elevation', async () => {
  const { NullEngine, PBRMaterial, Scene } = await import('@babylonjs/core');
  const { DirtShaderPlugin } = await import('./tracks/DirtShaderPlugin');
  const { evaluateForestTerrainHeight } = await import('./environments/TerrainGenerator');

  const engine = new NullEngine();
  const scene = new Scene(engine);

  try {
    const modes = ['dirt', 'gravel', 'shoulder', 'forestFloor', 'asphalt', 'concrete', 'wood', 'mud', 'urbanGround'] as const;
    for (const m of modes) {
      const mat = new PBRMaterial(`testMat_${m}`, scene);
      const plugin = new DirtShaderPlugin(mat, m);
      assert.equal(plugin.getClassName(), 'DirtShaderPlugin');
    }

    const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    for (let i = 0; i < track.samples.length; i += 10) {
      const s = track.samples[i];
      const halfW = s.width * 0.5;
      const baseH = track.getSurroundingTerrainHeight(s.position.x, s.position.z, s, 0, halfW);
      const evalH = evaluateForestTerrainHeight(s.position.x, s.position.z, track, s, 0, halfW);
      assert.equal(evalH, baseH, 'Drivable track centerline elevation must remain strictly untouched');
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('VehicleEffects emits surface-specific dust, gravel, mud, water, grass, road dust, and drift smoke', async () => {
  const { NullEngine, Scene, TransformNode } = await import('@babylonjs/core');
  const { computeVehicleParticleRates, VehicleEffects } = await import('./vehicles/VehicleEffects');

  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const state = createVehiclePhysicsState('fx_test', true, VEHICLE_SPECS.buggy, track, 0, 0);
  state.grounded = true;
  state.speed = 18;
  state.forwardSpeed = 18;
  state.slipRatio = 0.08;

  state.currentSurface = 'dirt';
  const dirtRates = computeVehicleParticleRates(state, 'high', false);
  assert.ok(dirtRates.dirt > 40, `Expected strong dirt dust rate, got ${dirtRates.dirt}`);
  assert.ok(dirtRates.gravel > 10, `Expected gravel chip emission on dirt, got ${dirtRates.gravel}`);

  state.currentSurface = 'gravel';
  const gravelRates = computeVehicleParticleRates(state, 'high', false);
  assert.ok(gravelRates.gravel > dirtRates.gravel, 'Gravel surface should throw more gravel chips than dirt');

  state.currentSurface = 'mud';
  const mudRates = computeVehicleParticleRates(state, 'high', false);
  assert.ok(mudRates.mud > 30, 'Mud surface must emit mud clumps');

  state.currentSurface = 'puddle';
  const waterRates = computeVehicleParticleRates(state, 'high', false);
  assert.ok(waterRates.water > 50, 'Puddle surface must emit water spray');

  state.currentSurface = 'grass';
  const grassRates = computeVehicleParticleRates(state, 'high', false);
  assert.ok(grassRates.grass > 30, 'Grass surface must emit grass/leaf debris');

  state.currentSurface = 'asphalt';
  state.slipRatio = 0.36;
  const driftRates = computeVehicleParticleRates(state, 'high', false);
  assert.ok(driftRates.road > 10, 'Fast asphalt driving must emit road dust wake');
  assert.ok(driftRates.smoke > 25, 'Drifting must emit volumetric tire smoke');

  state.grounded = false;
  const airRates = computeVehicleParticleRates(state, 'high', false);
  assert.equal(airRates.dirt, 0);
  assert.equal(airRates.smoke, 0);

  // Verify VehicleEffects constructs with a real Mesh emitter & updates live emit rates in NullEngine
  const { RawTexture } = await import('@babylonjs/core');
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const root = new TransformNode('carRoot', scene);
    const dummyTex = RawTexture.CreateRGBATexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      scene,
      false,
      false,
    );
    const mockAssets = {
      particleSoftTex: dummyTex,
      particleDustTex: dummyTex,
      particleSmokeTex: dummyTex,
      particleGravelTex: dummyTex,
      particleMudTex: dummyTex,
      particleLeafTex: dummyTex,
      particleWaterTex: dummyTex,
    } as unknown as import('./core/AssetManager').AssetManager;

    const fx = new VehicleEffects('fx_test', root, scene, mockAssets, false, undefined, 0.96, 1.48);
    state.grounded = true;
    state.currentSurface = 'dirt';
    state.slipRatio = 0.35;
    fx.triggerCollisionBurst(1.0);
    fx.update(state, 'ultra', false, computeWindSample(1.0));
    const snap = fx.getEmitRatesSnapshot();
    assert.ok(snap.dirt > 120, 'Live dirtPS.emitRate must include burst + speed rate');
    assert.ok(snap.smoke > 20, 'Live smokePS.emitRate must activate during drift');
    // Force particle systems ready in NullEngine & step frames to verify active particles never stall at 0
    for (const ps of scene.particleSystems) {
      (ps as unknown as { isReady: () => boolean }).isReady = () => true;
      ps.animate();
      ps.animate();
    }
    assert.ok(fx.getActiveParticleCount() > 0, `Expected active particles > 0, got ${fx.getActiveParticleCount()}`);

    // Disposing effects on race restart must NOT dispose shared AssetManager textures
    let disposedSharedTex = false;
    const origDispose = dummyTex.dispose.bind(dummyTex);
    dummyTex.dispose = () => {
      disposedSharedTex = true;
      origDispose();
    };
    fx.dispose();
    assert.equal(disposedSharedTex, false, 'VehicleEffects.dispose() must not dispose shared AssetManager textures');
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('GrassSystem supports forest varieties and excludes city concrete sidewalks', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const forestGrass = generateGrassPlacements(track, { targetCount: 600, seed: 77, preset: 'forest' });
  const varieties = new Set(forestGrass.map((g) => g.variety));
  assert.ok(varieties.size >= 2, 'Forest grass must generate multiple distinct grass/sedge varieties');

  const cityGrass = generateGrassPlacements(track, { targetCount: 600, seed: 77, preset: 'city' });
  assert.equal(cityGrass.length, 0, 'City preset must not sprout wild grass through concrete sidewalks');
});

test('AudioManager exposes distinct electric motor profiles per vehicle and distinct surface sound profiles', () => {
  const archetypes = ['buggy', 'truggy', 'rally', 'monster'] as const;
  const baseFreqs = new Set<number>();
  const gearRatios = new Set<number>();
  const pwmFreqs = new Set<number>();

  for (const id of archetypes) {
    const p = getVehicleMotorAudioProfile(id);
    assert.equal(p.archetype, id);
    baseFreqs.add(p.baseHz);
    gearRatios.add(p.gearRatio);
    pwmFreqs.add(p.escPwmBaseHz);
  }
  assert.equal(baseFreqs.size, 4, 'Each RC vehicle must have a unique base motor pitch');
  assert.equal(gearRatios.size, 4, 'Each RC vehicle must have a unique drivetrain gear mesh ratio');
  assert.equal(pwmFreqs.size, 4, 'Each RC vehicle must have a unique ESC PWM frequency');

  const surfaces = ['grass', 'puddle', 'gravel', 'dirt', 'mud', 'wood', 'asphalt', 'concrete', 'sand'] as const;
  const signatures = new Set<string>();
  for (const surf of surfaces) {
    const sp = getSurfaceAudioProfile(surf);
    assert.equal(sp.surface, surf);
    assert.ok(sp.rollBaseFreq > 0 && sp.rollGain > 0);
    assert.ok(sp.slipFreq > 0 && sp.slipGain > 0);
    signatures.add(`${sp.rollFilterType}:${sp.rollBaseFreq}:${sp.textureMode}:${sp.slipMode}`);
  }
  assert.equal(signatures.size, surfaces.length, 'Every driving surface must produce a distinct acoustic profile');
});

test('SharedEnvironmentRig configures 2, 3, and 4 CSM cascades on medium, high, and ultra quality', () => {
  assert.equal(getShadowCascadeCount('low', false), 0);
  assert.equal(getShadowCascadeCount('medium', false), 2);
  assert.equal(getShadowCascadeCount('high', false), 3);
  assert.equal(getShadowCascadeCount('ultra', false), 4);
  assert.equal(getShadowCascadeCount('ultra', true), 0);
});

test('VehicleEffects scales dust plume power, size, and color dynamically by speed, slip, and surface', async () => {
  const { computeVehicleDustDynamics } = await import('./vehicles/VehicleEffects');
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const state = createVehiclePhysicsState('dust_dyn', true, VEHICLE_SPECS.buggy, track, 0, 0);

  state.speed = 2;
  state.slipRatio = 0;
  state.currentSurface = 'dirt';
  const slowDirt = computeVehicleDustDynamics(state);

  state.speed = 24;
  state.slipRatio = 0.45;
  const fastDriftDirt = computeVehicleDustDynamics(state);

  assert.ok(fastDriftDirt.maxEmitPower > slowDirt.maxEmitPower * 1.8, 'High-speed drifting must significantly boost emit power');
  assert.ok(fastDriftDirt.maxSize > slowDirt.maxSize * 1.4, 'High-speed drifting must scale up dust plume size');

  state.currentSurface = 'mud';
  const mudDyn = computeVehicleDustDynamics(state);
  state.currentSurface = 'gravel';
  const gravelDyn = computeVehicleDustDynamics(state);
  assert.ok(gravelDyn.color1[0] > mudDyn.color1[0], 'Gravel dust should be lighter stone-colored than dark mud spray');
});

test('VehiclePhysics separates terrainPitch/terrainRoll from suspension pitch/roll on sloped track samples', () => {
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  // Find a sample with noticeable slope or banking
  const slopedSample = track.samples.find((s) => Math.abs(s.slope) > 0.08 || Math.abs(s.bankAngle) > 0.05);
  assert.ok(slopedSample, 'Forest Rush track should include sloped/banked segments');

  const state = createVehiclePhysicsState('slope_car', true, VEHICLE_SPECS.buggy, track, slopedSample!.distance, 0);
  for (let i = 0; i < 20; i++) {
    stepVehiclePhysics(state, { throttle: 0, brake: 0, steer: 0, handbrake: false }, track, [], 1 / 60);
  }
  const hasTerrainTilt = Math.abs(state.terrainPitch) > 0.01 || Math.abs(state.terrainRoll) > 0.01;
  assert.ok(hasTerrainTilt, 'Coasting on sloped/banked terrain must populate terrainPitch or terrainRoll');
  assert.ok(Math.abs(state.pitch) < 0.02, 'Idle vehicle without throttle/brake should have near-zero suspension squat pitch');
});

test('EffectsLibrary enables 4x4 sprite sheets on dust/dirt/roadDust and uses standard blending for pollen/insects', async () => {
  const { NullEngine, ParticleSystem, RawTexture, Scene } = await import('@babylonjs/core');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { EffectsLibrary } = await import('./assets/EffectsLibrary');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, true);
    const dummy = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    const fxLib = new EffectsLibrary(scene, registry, texLib, {
      soft: dummy,
      dust: dummy,
      smoke: dummy,
      gravel: dummy,
      mud: dummy,
      leaf: dummy,
      water: dummy,
    }, true);

    for (const preset of ['dust', 'dirt', 'roadDust', 'streamMist'] as const) {
      const cfg = fxLib.getPresetConfig(preset);
      assert.equal(cfg.isAnimationSheetEnabled, true, `${preset} must enable 4x4 sprite animation sheet`);
      assert.equal(cfg.spriteCellWidth, 128);
      assert.equal(cfg.spriteCellHeight, 128);
      assert.equal(cfg.endSpriteCellID, 15);
    }
    assert.equal(fxLib.getPresetConfig('pollen').blendMode, ParticleSystem.BLENDMODE_STANDARD);
    assert.equal(fxLib.getPresetConfig('insects').blendMode, ParticleSystem.BLENDMODE_STANDARD);
    assert.ok(fxLib.getPresetConfig('streamMist').maxSize <= 1.5);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('WaterSystem lowers puddles flush (+0.004, zOffset -1), tapers creek depth, and protects shared bumpTexture on dispose', async () => {
  const { MeshBuilder, NullEngine, RawTexture, Scene, Vector3 } = await import('@babylonjs/core');
  const {
    CREEK_WATER_LEVEL_Y,
    PUDDLE_SURFACE_OFFSET_Y,
    WaterSystem,
    computeRiverbedDepth,
  } = await import('./environments/WaterSystem');

  assert.equal(PUDDLE_SURFACE_OFFSET_Y, 0.004);
  assert.equal(computeRiverbedDepth(0.5, CREEK_WATER_LEVEL_Y), 0);
  assert.ok(Math.abs(computeRiverbedDepth(0.12, CREEK_WATER_LEVEL_Y) - 0.26) < 1e-6);

  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const bumpTex = RawTexture.CreateRGBATexture(
      new Uint8Array([128, 128, 255, 255]),
      1,
      1,
      scene,
      false,
      false,
    );
    let bumpDisposed = false;
    const origDispose = bumpTex.dispose.bind(bumpTex);
    bumpTex.dispose = () => {
      bumpDisposed = true;
      origDispose();
    };

    const reflector = MeshBuilder.CreateBox('reflectorBox', { size: 1 }, scene);
    const water = new WaterSystem(
      track,
      scene,
      new Vector3(0.45, 0.78, 0.42).normalize(),
      false,
      true,
      {
        quality: 'high',
        bumpTexture: bumpTex,
        reflectorMeshes: [reflector],
      },
    );

    assert.equal(water.isUsingWaterMaterial(), true, 'High non-softwareGL forest water must use WaterMaterial');
    const puddleMats = scene.materials.filter((m) => m.name.startsWith('puddleShader_'));
    assert.ok(puddleMats.length > 0, 'Forest track must build puddle materials');
    for (const m of puddleMats) {
      assert.equal(m.zOffset, -1, 'Puddle materials must set zOffset = -1');
    }

    water.dispose();
    assert.equal(bumpDisposed, false, 'WaterSystem.dispose() must not dispose shared AssetManager bumpTexture');
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('SkidMarkSystem sizes ring buffer by GL mode, handles teleport reset, colors tracks by surface/wetness, and wires 2.5s wet tires in VehicleEffects', async () => {
  const { Color3, NullEngine, PBRMaterial, RawTexture, Scene, TransformNode } = await import('@babylonjs/core');
  const {
    SKID_TELEPORT_DIST_SQ,
    SkidMarkSystem,
    WET_TIRE_DURATION_SEC,
    computeSkidMarkAppearance,
    getSkidMarkSegmentCapacity,
    shouldResetSkidWheel,
  } = await import('./vehicles/SkidMarkSystem');
  const { VehicleEffects, getTargetTireTint } = await import('./vehicles/VehicleEffects');

  assert.equal(getSkidMarkSegmentCapacity(false), 480);
  assert.equal(getSkidMarkSegmentCapacity(true), 160);
  assert.equal(WET_TIRE_DURATION_SEC, 2.5);
  assert.equal(shouldResetSkidWheel(0, 0, 0, 0, 0, 0), false);
  assert.equal(shouldResetSkidWheel(0, 0, 0, 2.5, 0, 0), true);
  assert.ok(SKID_TELEPORT_DIST_SQ === 4.0);

  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const state = createVehiclePhysicsState('skid_car', true, VEHICLE_SPECS.buggy, track, 10, 0);
  state.grounded = true;
  state.speed = 12;

  // Dry asphalt without slip -> no skid mark; with slip -> dark rubber
  state.currentSurface = 'asphalt';
  state.slipRatio = 0.05;
  assert.equal(computeSkidMarkAppearance(state, 0).emit, false);
  state.slipRatio = 0.3;
  const rubber = computeSkidMarkAppearance(state, 0);
  assert.equal(rubber.emit, true);
  assert.ok(rubber.r < 0.12 && rubber.alpha > 0.35);

  // Wet tires after puddle leave fading wet streaks even on dry asphalt/wood/dirt without slip
  state.slipRatio = 0.02;
  const wetStreak = computeSkidMarkAppearance(state, 2.0);
  assert.equal(wetStreak.emit, true);
  assert.ok(wetStreak.alpha > 0.25);

  state.currentSurface = 'mud';
  const mudRut = computeSkidMarkAppearance(state, 0);
  assert.equal(mudRut.emit, true);
  assert.ok(mudRut.r > mudRut.b, 'Mud rut should have warm dark earth tone');

  state.currentSurface = 'grass';
  const grassScuff = computeSkidMarkAppearance(state, 0);
  assert.equal(grassScuff.emit, true);

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const skidSys = new SkidMarkSystem('unit_skid', scene, false, track);
    assert.equal(skidSys.maxSegments, 480);
    state.currentSurface = 'dirt';
    for (let step = 0; step < 5; step++) {
      state.position.x += Math.sin(state.yaw) * 0.45;
      state.position.z += Math.cos(state.yaw) * 0.45;
      skidSys.update(state, 0);
    }
    assert.ok(skidSys.getFilledSegmentCount() >= 8, `Expected at least 8 wheel segments, got ${skidSys.getFilledSegmentCount()}`);

    // Teleport > 2m should reset prevWheels without adding a stretched segment
    const countBeforeTeleport = skidSys.getFilledSegmentCount();
    state.position.x += 12;
    skidSys.update(state, 0);
    assert.equal(skidSys.getFilledSegmentCount(), countBeforeTeleport, 'Teleport > 2m must reset prevWheels without spanning gap');
    skidSys.dispose();

    // VehicleEffects puddle -> 2.5s wetTireTimer and smooth tireMat.albedoColor lerp
    const root = new TransformNode('wetCarRoot', scene);
    const tireMat = new PBRMaterial('wetTireMat', scene);
    tireMat.albedoColor = new Color3(0.92, 0.92, 0.92);
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    const mockAssets = {
      particleSoftTex: dummyTex,
      particleDustTex: dummyTex,
      particleSmokeTex: dummyTex,
      particleGravelTex: dummyTex,
      particleMudTex: dummyTex,
      particleLeafTex: dummyTex,
      particleWaterTex: dummyTex,
    } as unknown as import('./core/AssetManager').AssetManager;

    const fx = new VehicleEffects('wet_fx', root, scene, mockAssets, false, tireMat, 0.96, 1.48, track);
    state.currentSurface = 'puddle';
    fx.update(state, 'high', false, computeWindSample(0));
    assert.equal(fx.getWetTireTimer(), 2.5);
    const targetWet = getTargetTireTint('asphalt', 2.5);
    assert.ok(targetWet[0] < 0.8, 'Wet tires should darken target tire tint');
    // Smooth lerp must move partway toward target rather than snapping in one frame
    assert.ok(tireMat.albedoColor.r < 0.92 && tireMat.albedoColor.r > targetWet[0] + 0.01);
    fx.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('Phase B polish: Lexan metallic clearCoat, SharedEnvironmentRig bloom/grain/DoF config, and RacingCamera forest height & FOV', async () => {
  const { DynamicTexture, NullEngine, Scene } = await import('@babylonjs/core');
  const { createRCVehicleRig } = await import('./vehicles/VehicleFactory');
  const { getPostProcessingConfigSnapshot } = await import('./environments/SharedEnvironmentRig');
  const { computeChaseCameraFov, computeChaseCameraGroundHeight } = await import('./camera/RacingCamera');
  const { evaluateForestTerrainHeight } = await import('./environments/TerrainGenerator');

  const pp = getPostProcessingConfigSnapshot();
  assert.equal(pp.bloomThreshold, 0.86);
  assert.equal(pp.bloomWeight, 0.14);
  assert.equal(pp.grainIntensity, 7);
  assert.equal(pp.grainAnimated, true);
  assert.equal(pp.garageDofFocusDistanceMm, 3600);

  // Widened speed-reactive chase FOV (0.80 -> 0.98)
  assert.ok(Math.abs(computeChaseCameraFov('chase', 0) - 0.80) < 1e-6);
  assert.ok(Math.abs(computeChaseCameraFov('chase', 1) - 0.98) < 1e-6);

  // Off-track Forest Rush camera clearance uses evaluateForestTerrainHeight
  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const sample0 = track.sampleAtDistance(0);
  const farLat = sample0.width * 0.5 + 14;
  const farX = sample0.position.x + sample0.flatRight.x * farLat;
  const farZ = sample0.position.z + sample0.flatRight.z * farLat;
  const camGround = computeChaseCameraGroundHeight(track, farX, farZ, sample0.distance);
  const forestGround = evaluateForestTerrainHeight(farX, farZ, track, sample0, farLat, sample0.width * 0.5);
  assert.ok(camGround >= forestGround - 1e-6, 'Chase camera ground check must include Forest Rush terrain height');

  // Verify Lexan bodyShellMat metallic=0.15 & clearCoat parameters
  const prevOffscreen = (globalThis as Record<string, unknown>).OffscreenCanvas;
  const noopGrad = () => ({ addColorStop: () => {} });
  const noopCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: () => {},
    clearRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    fill: () => {},
    stroke: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    fillText: () => {},
    createLinearGradient: noopGrad,
    createRadialGradient: noopGrad,
  };
  (globalThis as Record<string, unknown>).OffscreenCanvas = class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return noopCtx;
    }
  };

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const mockAssets = {
      carbonTex: new DynamicTexture('mockCarbonB', 32, scene, false),
      contactShadowTex: new DynamicTexture('mockShadowB', 32, scene, false),
    } as unknown as import('./core/AssetManager').AssetManager;
    const state = createVehiclePhysicsState('lexan_test', true, VEHICLE_SPECS.buggy, track, 0, 0);
    const rig = createRCVehicleRig('lexan_test', state, PAINT_OPTIONS[0], scene, mockAssets, null);
    assert.equal(rig.bodyShellMat.metallic, 0.15);
    assert.equal(rig.bodyShellMat.clearCoat.intensity, 1.0);
    assert.equal(rig.bodyShellMat.clearCoat.roughness, 0.04);
    rig.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
    if (prevOffscreen === undefined) {
      delete (globalThis as Record<string, unknown>).OffscreenCanvas;
    } else {
      (globalThis as Record<string, unknown>).OffscreenCanvas = prevOffscreen;
    }
  }
});

test('Game.create initializes cleanly with WebGPU detection and seamless WebGL fallback', async () => {
  const prevOffscreen = (globalThis as Record<string, unknown>).OffscreenCanvas;
  const noopCtx = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      getImageData: () => ({ data: new Uint8ClampedArray(16) }),
      measureText: () => ({ width: 10 }),
      canvas: { width: 64, height: 64 },
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string, unknown>)[prop as string];
        return () => {};
      },
    },
  );
  (globalThis as Record<string, unknown>).OffscreenCanvas = class {
    constructor(public width: number, public height: number) {}
    getContext() {
      return noopCtx;
    }
  };

  const { NullEngine } = await import('@babylonjs/core');
  const engineProto = NullEngine.prototype as unknown as { _gl?: Record<string, unknown> };
  const prevGl = engineProto._gl;
  engineProto._gl = new Proxy(
    {
      UNSIGNED_BYTE: 5121,
      FLOAT: 5126,
      HALF_FLOAT: 5131,
      RGBA: 6408,
      TEXTURE_2D: 3553,
      TEXTURE_CUBE_MAP: 34067,
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string, unknown>)[prop as string];
        return () => {};
      },
    },
  );

  try {
    const { Game } = await import('./core/Game');
    const dummyCanvas = {
      getContext: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
      getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0, bottom: 600, right: 800 }),
      style: {},
      width: 800,
      height: 600,
    } as unknown as HTMLCanvasElement;

    let screenChanged = false;
    const game = await Game.create(
      dummyCanvas,
      {
        difficulty: 'normal',
        masterVolume: 0.5,
        muted: false,
        graphicsQuality: 'medium',
        showTouchControls: false,
      },
      {
        onScreenChange: () => { screenChanged = true; },
        onHUDUpdate: () => {},
        onCameraModeChange: () => {},
      },
    );

    assert.ok(game, 'Game instance should be created');
    assert.ok(game.track, 'Track should be generated');
    assert.equal(typeof game.getRenderingCanvas, 'function', 'Game should expose getRenderingCanvas');
    assert.ok(game.getRenderingCanvas(), 'Rendering canvas should be accessible');

    game.startRace();
    assert.ok(screenChanged, 'Screen change should fire on startRace');

    game.dispose();
  } finally {
    engineProto._gl = prevGl;
    if (prevOffscreen === undefined) {
      delete (globalThis as Record<string, unknown>).OffscreenCanvas;
    } else {
      (globalThis as Record<string, unknown>).OffscreenCanvas = prevOffscreen;
    }
  }
});

