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

test('Grass005 and Foliage001 PBR integration: valid UV atlas tufts, texture set loaders, and GrassSystem material wiring', async () => {
  const { NullEngine, RawTexture, Scene, Texture, VertexBuffer } = await import('@babylonjs/core');
  const { FOLIAGE001_BLADE_UVS, createFoliage001TuftGeometry } = await import('./assets/geometry/NatureGeometryBuilders');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');
  const { ProceduralGeometryLibrary } = await import('./assets/ProceduralGeometryLibrary');
  const { GrassSystem } = await import('./environments/GrassSystem');

  assert.equal(FOLIAGE001_BLADE_UVS.length, 9);
  for (const r of FOLIAGE001_BLADE_UVS) {
    assert.ok(r.u0 >= 0 && r.u1 <= 1 && r.u0 < r.u1, 'Foliage001 blade U bounds must stay in [0, 1]');
    assert.ok(r.v0 >= 0 && r.v1 <= 1 && r.v0 < r.v1, 'Foliage001 blade V bounds must stay in [0, 1]');
  }

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    for (const variety of [0, 1, 2] as const) {
      const tuft = createFoliage001TuftGeometry(`testTuft_${variety}`, scene, variety, 3);
      const uvs = tuft.getVerticesData(VertexBuffer.UVKind)!;
      const uv2s = tuft.getVerticesData(VertexBuffer.UV2Kind)!;
      const nrm = tuft.getVerticesData(VertexBuffer.NormalKind)!;
      assert.ok(uvs.length > 0 && uv2s.length === uvs.length && nrm.length > 0);
      for (let i = 0; i < uvs.length; i++) {
        assert.ok(uvs[i] >= 0 && uvs[i] <= 1, `UV out of range: ${uvs[i]}`);
        assert.ok(uv2s[i] >= 0 && uv2s[i] <= 1, `UV2 out of range: ${uv2s[i]}`);
      }
      assert.equal(uv2s[1], 0, 'Root vertex UV2.y must be 0');
      assert.equal(uv2s[uv2s.length - 1], 1, 'Tip vertex UV2.y must be 1');
      tuft.dispose();
    }

    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, true);
    const grassSet = texLib.getGrass005Textures(96, 96);
    assert.equal(grassSet.albedo.uScale, 96);
    assert.equal(grassSet.normal.vScale, 96);
    assert.equal(grassSet.roughness.uScale, 96);
    assert.equal(grassSet.ao.vScale, 96);

    const foliageSet = texLib.getFoliage001Textures();
    assert.equal(foliageSet.opacity.getAlphaFromRGB, true);
    assert.equal(foliageSet.albedo.wrapU, Texture.CLAMP_ADDRESSMODE);
    assert.equal(foliageSet.opacity.wrapV, Texture.CLAMP_ADDRESSMODE);

    // GrassSystem with foliage001 textures builds foliage001GrassMat and protects shared textures on dispose
    type GeoId = import('./assets/ProceduralGeometryLibrary').GeometryAssetId;
    type GeoOpts = import('./assets/ProceduralGeometryLibrary').GeometryRequestOptions;
    const geoLib = new ProceduralGeometryLibrary(scene, registry, true);
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    let sharedDisposed = false;
    const origDispose = dummyTex.dispose.bind(dummyTex);
    dummyTex.dispose = () => {
      sharedDisposed = true;
      origDispose();
    };
    const mockAssets = {
      foliage001Albedo: dummyTex,
      foliage001Normal: dummyTex,
      foliage001Roughness: dummyTex,
      foliage001Opacity: dummyTex,
      getGeometry: (id: string, opts?: Record<string, unknown>) =>
        geoLib.getGeometry(id as GeoId, opts as GeoOpts),
    } as unknown as import('./core/AssetManager').AssetManager;

    const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    const { Vector3 } = await import('@babylonjs/core');
    const grass = new GrassSystem(track, scene, new Vector3(0.45, 0.78, 0.42), 'low', true, 'forest', mockAssets);
    assert.ok(grass.clusterCount > 1000);
    const foliageMat = scene.materials.find((m) => m.name === 'foliage001GrassMat');
    assert.ok(foliageMat, 'GrassSystem must create foliage001GrassMat when Foliage001 textures are present');
    grass.dispose();
    assert.equal(sharedDisposed, false, 'GrassSystem.dispose() must not dispose shared AssetManager Foliage001 textures');
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('Bark012, LeafSet001, and PineNeedles001 tree PBR integration: UVs, seamless bark wrapping, loaders, materials, and shared reuse', async () => {
  const { NullEngine, PBRMaterial, RawTexture, Scene, Texture, Vector3, VertexBuffer } = await import('@babylonjs/core');
  const {
    LEAFSET001_LEAF_UVS,
    PINENEEDLES001_CLUSTER_UVS,
    createBroadleafTrunkPrototype,
    createBroadleafVolumetricClusterPrototype,
    createConiferTrunkPrototype,
    createConiferVolumetricWhorlPrototype,
  } = await import('./assets/geometry/NatureGeometryBuilders');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');
  const { ProceduralMaterialLibrary } = await import('./assets/ProceduralMaterialLibrary');
  const { ProceduralGeometryLibrary } = await import('./assets/ProceduralGeometryLibrary');
  const { createDefaultCloudShadowState } = await import('./environments/CloudShadowPlugin');
  const { buildForestVegetation } = await import('./environments/VegetationGenerator');

  assert.equal(LEAFSET001_LEAF_UVS.length, 6);
  for (const r of LEAFSET001_LEAF_UVS) {
    assert.ok(r.u0 >= 0 && r.u1 <= 1 && r.u0 < r.u1, 'LeafSet001 U bounds must stay in [0, 1]');
    assert.ok(r.v0 >= 0 && r.v1 <= 1 && r.v0 < r.v1, 'LeafSet001 V bounds must stay in [0, 1]');
  }

  assert.equal(PINENEEDLES001_CLUSTER_UVS.length, 10);
  for (const r of PINENEEDLES001_CLUSTER_UVS) {
    assert.ok(r.u0 >= 0 && r.u1 <= 1 && r.u0 < r.u1, 'PineNeedles001 U bounds must stay in [0, 1]');
    assert.ok(r.v0 >= 0 && r.v1 <= 1 && r.v0 < r.v1, 'PineNeedles001 V bounds must stay in [0, 1]');
  }

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    // 1. Verify cylindrical Bark012 trunk & branch UVs wrap seamlessly with integer U repeats & physical V length
    const pineTrunk = createConiferTrunkPrototype('test_pineTrunk', 8.8, 0.42, scene, 101, false);
    const pineUvs = pineTrunk.getVerticesData(VertexBuffer.UVKind)!;
    let maxU = 0;
    let maxV = 0;
    for (let i = 0; i < pineUvs.length; i += 2) {
      maxU = Math.max(maxU, pineUvs[i]);
      maxV = Math.max(maxV, pineUvs[i + 1]);
    }
    assert.ok(Math.abs(maxU - Math.round(maxU)) < 1e-5 && maxU >= 1, `Trunk U wrap must be integer >= 1, got ${maxU}`);
    assert.ok(maxV > 5.0, `Tall 8.8m trunk must tile Bark012 physically without vertical stretching, got maxV=${maxV}`);
    pineTrunk.dispose();

    const oakTrunk = createBroadleafTrunkPrototype('test_oakTrunk', scene, 707, false);
    assert.ok(oakTrunk.getTotalVertices() > 0);
    oakTrunk.dispose();

    // 2. Verify LeafSet001 & PineNeedles001 volumetric clusters map cleanly inside [0..1] atlas rects
    const oakCrown = createBroadleafVolumetricClusterPrototype('test_oakCrown', 2.15, scene, 909, 2);
    const oakUvs = oakCrown.getVerticesData(VertexBuffer.UVKind)!;
    assert.ok(oakUvs.length > 0);
    for (let i = 0; i < oakUvs.length; i++) {
      assert.ok(oakUvs[i] >= 0 && oakUvs[i] <= 1, `Broadleaf crown UV out of [0,1]: ${oakUvs[i]}`);
    }
    oakCrown.dispose();

    const pineWhorl = createConiferVolumetricWhorlPrototype('test_pineWhorl', 3.2, 1.05, 0.48, 6, scene, 303, 2);
    const whorlUvs = pineWhorl.getVerticesData(VertexBuffer.UVKind)!;
    assert.ok(whorlUvs.length > 0);
    for (let i = 0; i < whorlUvs.length; i++) {
      assert.ok(whorlUvs[i] >= 0 && whorlUvs[i] <= 1, `Pine whorl UV out of [0,1]: ${whorlUvs[i]}`);
    }
    pineWhorl.dispose();

    // 3. Verify texture sets & cache reuse in ProceduralTextureLibrary
    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, true);
    const barkSet = texLib.getBark012Textures();
    assert.equal(barkSet, texLib.getBark012Textures(), 'Bark012 texture set must be cached & shared');
    assert.equal(barkSet.albedo.wrapU, Texture.WRAP_ADDRESSMODE);
    assert.equal(barkSet.ao.wrapV, Texture.WRAP_ADDRESSMODE);

    const leafSet = texLib.getLeafSet001Textures();
    assert.equal(leafSet, texLib.getLeafSet001Textures(), 'LeafSet001 texture set must be cached & shared');
    assert.equal(leafSet.opacity.getAlphaFromRGB, true);
    assert.equal(leafSet.albedo.wrapU, Texture.CLAMP_ADDRESSMODE);

    const pineSet = texLib.getPineNeedles001Textures();
    assert.equal(pineSet, texLib.getPineNeedles001Textures(), 'PineNeedles001 texture set must be cached & shared');
    assert.equal(pineSet.opacity.getAlphaFromRGB, true);
    assert.equal(pineSet.albedo.wrapV, Texture.CLAMP_ADDRESSMODE);

    // 4. Verify shared material creation & protection across buildForestVegetation lifecycle
    const matLib = new ProceduralMaterialLibrary(scene, registry, texLib, true);
    const geoLib = new ProceduralGeometryLibrary(scene, registry, true);
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    let sharedDisposed = false;
    const origDispose = barkSet.albedo.dispose.bind(barkSet.albedo);
    barkSet.albedo.dispose = () => {
      sharedDisposed = true;
      origDispose();
    };

    const sharedWind = { timeSec: 0, windVec: new Vector3(0.45, 0.55, 0.25) };
    const sharedCloud = createDefaultCloudShadowState(true);
    const mockAssets = {
      bark012Albedo: barkSet.albedo,
      bark012Normal: barkSet.normal,
      bark012Roughness: barkSet.roughness,
      bark012Ao: barkSet.ao,
      leafSet001Albedo: leafSet.albedo,
      leafSet001Normal: leafSet.normal,
      leafSet001Roughness: leafSet.roughness,
      leafSet001Opacity: leafSet.opacity,
      pineNeedles001Albedo: pineSet.albedo,
      pineNeedles001Normal: pineSet.normal,
      pineNeedles001Roughness: pineSet.roughness,
      pineNeedles001Opacity: pineSet.opacity,
      fernFrondTex: dummyTex,
      geometryLibrary: geoLib,
      sharedCloudShadow: sharedCloud,
      createPBRMaterial: (name: string, opts: import('./assets/ProceduralMaterialLibrary').PBRMaterialCreateOptions) =>
        matLib.getOrCreatePBRMaterial(name, opts),
      getMaterialPreset: (preset: import('./assets/ProceduralMaterialLibrary').MaterialPresetType, opts?: import('./assets/ProceduralMaterialLibrary').MaterialPresetOptions) =>
        matLib.getPresetMaterial(preset, opts),
      getGeometry: (id: import('./assets/ProceduralGeometryLibrary').GeometryAssetId, opts?: import('./assets/ProceduralGeometryLibrary').GeometryRequestOptions) =>
        geoLib.getGeometry(id, opts),
    } as unknown as import('./core/AssetManager').AssetManager;

    const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    const veg = buildForestVegetation(track, scene, mockAssets, null, 'low', true, sharedWind, sharedCloud);
    assert.ok(veg.treeCount > 50, 'Forest must spawn pine, spruce, and broadleaf trees');
    assert.ok(veg.treeMeshes.length >= 6 && veg.treeMeshes.length <= 32, `Expected batched LOD tree pools, got ${veg.treeMeshes.length}`);

    type PBRMat = import('@babylonjs/core').PBRMaterial;
    const barkMat = scene.materials.find((m) => m.name === 'bark012SharedMat') as PBRMat;
    const pineMat = scene.materials.find((m) => m.name === 'pineNeedles001PineMat') as PBRMat;
    const spruceMat = scene.materials.find((m) => m.name === 'pineNeedles001SpruceMat') as PBRMat;
    const oakMat = scene.materials.find((m) => m.name === 'leafSet001BroadleafMat') as PBRMat;

    assert.ok(barkMat && barkMat.albedoTexture === barkSet.albedo && barkMat.ambientTexture === barkSet.ao);
    assert.ok(pineMat && pineMat.opacityTexture === pineSet.opacity && pineMat.transparencyMode === PBRMaterial.MATERIAL_ALPHATEST);
    assert.ok(spruceMat && spruceMat.opacityTexture === pineSet.opacity && spruceMat.bumpTexture === pineSet.normal);
    assert.ok(oakMat && oakMat.opacityTexture === leafSet.opacity && oakMat.transparencyMode === PBRMaterial.MATERIAL_ALPHATEST);

    veg.dispose();
    assert.equal(sharedDisposed, false, 'VegetationResult.dispose() must not dispose shared AssetManager tree textures');
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('Level 05 Cascade Creek catalog entry, closed track geometry, 5 river fords, and AI autonomous completion', async () => {
  const { ENVIRONMENT_CATALOG } = await import('./tracks/TrackConfig');
  const { CASCADE_CREEK_TRACK } = await import('./levels/cascadeCreek');
  const { CASCADE_WATER_LEVEL_Y } = await import('./environments/CascadeHydrology');

  assert.equal(ENVIRONMENT_CATALOG.length, 5);
  const cascadeEntry = ENVIRONMENT_CATALOG.find((e) => e.id === 'cascade');
  assert.ok(cascadeEntry, 'ENVIRONMENT_CATALOG must include Cascade Creek as 5th circuit');
  assert.equal(cascadeEntry!.locked, false);
  assert.equal(cascadeEntry!.trackId, 'cascade-creek');
  assert.equal(cascadeEntry!.name, 'Cascade Creek');

  const track = createTrackFromDefinition(CASCADE_CREEK_TRACK);
  assert.ok(track.totalLength > 680, `Expected Cascade Creek > 680m, got ${track.totalLength}`);
  assert.equal(track.checkpoints.length, CASCADE_CREEK_TRACK.checkpointCount);

  const start = track.sampleAtDistance(0);
  const end = track.sampleAtDistance(track.totalLength - 0.01);
  const gap = Math.hypot(
    start.position.x - end.position.x,
    start.position.y - end.position.y,
    start.position.z - end.position.z,
  );
  assert.ok(gap < 1.0, `Cascade Creek loop must close cleanly, gap was ${gap}`);

  assert.ok(track.samples.some((s) => s.isBridge), 'Cascade Creek must have an elevated timber bridge');
  assert.ok(track.samples.some((s) => s.isRamp), 'Cascade Creek must have jump ramps');

  // Verify all 5 stream ford clusters detect 'puddle' across full lateral road width and sit below water level
  const fordDistances = [54.1, 154.7, 342.4, 542.4, 653.0];
  for (const dist of fordDistances) {
    const s = track.sampleAtDistance(dist);
    assert.ok(
      s.position.y < CASCADE_WATER_LEVEL_Y,
      `Ford at dist=${dist} road crown (${s.position.y}) must dip below water level (${CASCADE_WATER_LEVEL_Y})`,
    );
    for (const lat of [-3.0, 0, 3.0]) {
      const wx = s.position.x + s.flatRight.x * lat;
      const wz = s.position.z + s.flatRight.z * lat;
      const info = track.getSurfaceInfo(wx, wz, dist);
      assert.equal(info.surface, 'puddle', `Ford at dist=${dist}, lat=${lat} must report puddle surface`);
    }
  }

  // Verify AI navigates Cascade Creek autonomously across 5 river fords & bridge without getting stuck
  const aiState = createVehiclePhysicsState('ai_cascade', false, VEHICLE_SPECS.truggy, track, 4, 1.5);
  const ai = new AIDriver(DEFAULT_AI_CONFIGS[0]);
  const manager = new RaceProgressManager(track, 1, [
    { id: 'ai_cascade', name: 'Cascade Rival', isPlayer: false, archetype: 'truggy', paint: PAINT_OPTIONS[2] },
  ]);

  let finished = false;
  for (let frame = 0; frame < 60 * 75; frame++) {
    const input = ai.computeInput(aiState, [aiState], track, 'normal', 1 / 60);
    stepVehiclePhysics(aiState, input, track, [], 1 / 60);
    const res = manager.updateRacer(aiState, (frame * 1000) / 60);
    if (res.raceFinished) {
      finished = true;
      break;
    }
  }
  assert.equal(finished, true, 'AI must complete a full lap of Cascade Creek autonomously');
});

test('CascadeHydrology, Cascade WaterSystem waterfall & streams, multi-scale GrassSystem/Vegetation, and Waterfall audio', async () => {
  const { NullEngine, RawTexture, Scene, Vector3 } = await import('@babylonjs/core');
  const { CASCADE_CREEK_TRACK } = await import('./levels/cascadeCreek');
  const {
    CASCADE_WATERFALL,
    CASCADE_WATER_LEVEL_Y,
    evaluateCascadeSurroundingTerrain,
    sampleCascadeHydrology,
  } = await import('./environments/CascadeHydrology');
  const { WaterSystem } = await import('./environments/WaterSystem');
  const { generateGrassPlacements } = await import('./environments/GrassSystem');
  const { buildForestVegetation } = await import('./environments/VegetationGenerator');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');
  const { ProceduralMaterialLibrary } = await import('./assets/ProceduralMaterialLibrary');
  const { ProceduralGeometryLibrary } = await import('./assets/ProceduralGeometryLibrary');

  const track = createTrackFromDefinition(CASCADE_CREEK_TRACK);

  // 1. Verify hydrology terrain sculpting: waterfall cliff behind crest, deep plunge pool, bridge gorge clearance
  const cliffSample = track.findClosestSample(CASCADE_WATERFALL.crestX, 173);
  const cliffY = evaluateCascadeSurroundingTerrain(
    CASCADE_WATERFALL.crestX,
    173,
    cliffSample.sample,
    Math.abs(cliffSample.lateralOffset),
    cliffSample.sample.width * 0.5,
    track.bounds,
  );
  assert.ok(cliffY > 11.5, `Waterfall cliff behind crest must rise high (>11.5m), got ${cliffY}`);

  const poolHydro = sampleCascadeHydrology(CASCADE_WATERFALL.poolX, CASCADE_WATERFALL.poolZ);
  assert.equal(poolHydro.inPool, true);
  assert.equal(poolHydro.inStreamChannel, true);
  const poolSample = track.findClosestSample(CASCADE_WATERFALL.poolX, CASCADE_WATERFALL.poolZ);
  const poolBedY = evaluateCascadeSurroundingTerrain(
    CASCADE_WATERFALL.poolX,
    CASCADE_WATERFALL.poolZ,
    poolSample.sample,
    Math.abs(poolSample.lateralOffset),
    poolSample.sample.width * 0.5,
    track.bounds,
  );
  assert.ok(poolBedY < CASCADE_WATER_LEVEL_Y - 0.3, `Plunge pool bed (${poolBedY}) must sit below water level`);

  // 2. Verify WaterSystem constructs 3 stream ribbons, plunge pool, and animated waterfall cleanly
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const water = new WaterSystem(
      track,
      scene,
      new Vector3(0.45, 0.78, 0.42).normalize(),
      false,
      true,
      { quality: 'high' },
    );
    const streamMeshCount = scene.meshes.filter((m) => m.name.startsWith('cascadeStream_')).length;
    assert.equal(streamMeshCount, 3, 'Cascade Creek must construct all 3 cross-stream ribbons');
    assert.ok(scene.getMeshByName('cascadePlungePool'), 'Cascade Creek must construct plunge pool disk');
    assert.ok(scene.getMeshByName('cascadeWaterfallUpper'), 'Cascade Creek must construct upper waterfall sheet');
    assert.ok(scene.getMeshByName('cascadeWaterfallLower'), 'Cascade Creek must construct lower waterfall sheet');
    assert.equal(water.puddles.length, 15, 'All 15 ford splash zones must stay active for vehicle splash detection');
    assert.equal(
      scene.meshes.filter((m) => m.name.startsWith('puddle_')).length,
      0,
      'Stream fords must reuse flowing river ribbon instead of duplicate floating puddle discs',
    );
    water.dispose();

    // 3. Verify GrassSystem stream exclusion & wider randomized scale ratio on cascade
    const grass = generateGrassPlacements(track, { targetCount: 900, seed: 99, preset: 'forest' });
    let minScaleY = Infinity;
    let maxScaleY = 0;
    for (const g of grass) {
      const h = sampleCascadeHydrology(g.x, g.z);
      assert.equal(h.inPool, false, 'Grass must not grow inside waterfall plunge pool');
      assert.ok(h.distToStream >= h.streamHalfWidth - 0.5, 'Grass must stay clear of submerged stream centerlines');
      minScaleY = Math.min(minScaleY, g.scaleY);
      maxScaleY = Math.max(maxScaleY, g.scaleY);
    }
    assert.ok(maxScaleY / minScaleY > 2.2, `Cascade grass must have wide size variation, got ${minScaleY.toFixed(2)}..${maxScaleY.toFixed(2)}`);

    // 4. Verify VegetationGenerator spawns waterfall cliffs, multi-scale boulders, and varied-scale trees
    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, true);
    const matLib = new ProceduralMaterialLibrary(scene, registry, texLib, true);
    const geoLib = new ProceduralGeometryLibrary(scene, registry, true);
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    const barkSet = texLib.getBark012Textures();
    const leafSet = texLib.getLeafSet001Textures();
    const pineSet = texLib.getPineNeedles001Textures();
    const sharedWind = { timeSec: 0, windVec: new Vector3(0.4, 0.5, 0.2) };
    const sharedCloud = createDefaultCloudShadowState(true);
    const mockAssets = {
      bark012Albedo: barkSet.albedo,
      bark012Normal: barkSet.normal,
      bark012Roughness: barkSet.roughness,
      bark012Ao: barkSet.ao,
      leafSet001Albedo: leafSet.albedo,
      leafSet001Normal: leafSet.normal,
      leafSet001Roughness: leafSet.roughness,
      leafSet001Opacity: leafSet.opacity,
      pineNeedles001Albedo: pineSet.albedo,
      pineNeedles001Normal: pineSet.normal,
      pineNeedles001Roughness: pineSet.roughness,
      pineNeedles001Opacity: pineSet.opacity,
      fernFrondTex: dummyTex,
      geometryLibrary: geoLib,
      sharedCloudShadow: sharedCloud,
      createPBRMaterial: (name: string, opts: import('./assets/ProceduralMaterialLibrary').PBRMaterialCreateOptions) =>
        matLib.getOrCreatePBRMaterial(name, opts),
      getMaterialPreset: (preset: import('./assets/ProceduralMaterialLibrary').MaterialPresetType, opts?: import('./assets/ProceduralMaterialLibrary').MaterialPresetOptions) =>
        matLib.getPresetMaterial(preset, opts),
      getGeometry: (id: import('./assets/ProceduralGeometryLibrary').GeometryAssetId, opts?: import('./assets/ProceduralGeometryLibrary').GeometryRequestOptions) =>
        geoLib.getGeometry(id, opts),
    } as unknown as import('./core/AssetManager').AssetManager;

    const veg = buildForestVegetation(track, scene, mockAssets, null, 'low', true, sharedWind, sharedCloud);
    const treeColliders = veg.colliders.filter((c) => c.kind === 'tree');
    const rockColliders = veg.colliders.filter((c) => c.kind === 'rock');
    assert.ok(treeColliders.length > 40);
    assert.ok(rockColliders.length > 35, 'Cascade must generate multi-scale canyon boulders & waterfall cliff outcrops');

    let minTreeR = Infinity;
    let maxTreeR = 0;
    for (const c of treeColliders) {
      const h = sampleCascadeHydrology(c.x, c.z);
      assert.equal(h.inStreamChannel, false, `Tree collider at (${c.x.toFixed(1)}, ${c.z.toFixed(1)}) must not stand inside water channel`);
      minTreeR = Math.min(minTreeR, c.radius);
      maxTreeR = Math.max(maxTreeR, c.radius);
    }
    assert.ok(maxTreeR / minTreeR > 2.2, `Cascade trees must show wide randomized trunk sizes, got ${minTreeR.toFixed(2)}..${maxTreeR.toFixed(2)}`);

    const hasWaterfallCliff = scene.meshes.some((m) => m.name.startsWith('wfCliff_'));
    assert.equal(hasWaterfallCliff, true, 'Cascade Creek must construct sculpted waterfall cliff crags');
    veg.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }

  // 5. Verify Cascade spatial water audio gain responds near waterfall & fords while preserving Forest preset
  const nearWaterfall = computeStreamAudioGain(CASCADE_WATERFALL.poolX, CASCADE_WATERFALL.poolZ + 4, 'cascade');
  const nearFord1 = computeStreamAudioGain(0, 44, 'cascade');
  const farCascade = computeStreamAudioGain(500, 500, 'cascade');
  assert.ok(nearWaterfall > 0.9, `Expected high waterfall audio gain near plunge pool, got ${nearWaterfall}`);
  assert.ok(nearFord1 > 0.5, `Expected clear stream audio gain at Ford #1, got ${nearFord1}`);
  assert.equal(farCascade, 0);
  assert.equal(computeStreamAudioGain(140, 125, 'forest'), 1);
});

test('Track spatial grid matches brute-force closest sample across all 4 tracks including seam and finite-diff probes', async () => {
  const { CASCADE_CREEK_TRACK } = await import('./levels/cascadeCreek');
  const { METRO_MINI_PRIX_TRACK } = await import('./levels/cityStreet');
  const { SCHOOL_YARD_TRACK } = await import('./levels/schoolYard');
  const { createClosestSampleScratch } = await import('./tracks/TrackGenerator');

  const bruteForceClosest = (track: ReturnType<typeof createTrackFromDefinition>, x: number, z: number) => {
    const samples = track.samples;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i].position;
      const dx = x - p.x;
      const dz = z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    const center = samples[bestIdx];
    const proj = (x - center.position.x) * center.tangent.x + (z - center.position.z) * center.tangent.z;
    const segStep = track.totalLength / samples.length;
    const refined = track.sampleAtDistance(center.distance + Math.max(-segStep, Math.min(segStep, proj)));
    const dx = x - refined.position.x;
    const dz = z - refined.position.z;
    return {
      bestIdx,
      distSqXZ: dx * dx + dz * dz,
      lateralOffset: dx * refined.flatRight.x + dz * refined.flatRight.z,
    };
  };

  const defs = [FOREST_RUSH_TRACK, CASCADE_CREEK_TRACK, METRO_MINI_PRIX_TRACK, SCHOOL_YARD_TRACK];
  for (const def of defs) {
    const track = createTrackFromDefinition(def);
    assert.ok(track.generationStats.trackMs > 0, `${def.id} must record positive trackMs`);
    assert.ok(track.generationStats.spatialIndexMs >= 0, `${def.id} must record spatialIndexMs`);

    const scratch = createClosestSampleScratch();
    const nearbyScratch = createClosestSampleScratch();
    const testCoords: Array<[number, number]> = [];

    // Sample points around track centerline, lateral edges, and loop seam (distance ~ 0 and totalLength)
    const numAnchors = 24;
    for (let k = 0; k < numAnchors; k++) {
      const s = track.samples[Math.floor((k / numAnchors) * track.samples.length)];
      testCoords.push([s.position.x, s.position.z]);
      testCoords.push([s.position.x + s.flatRight.x * 7.5, s.position.z + s.flatRight.z * 7.5]);
      testCoords.push([s.position.x - s.flatRight.x * 10.0, s.position.z - s.flatRight.z * 10.0]);
    }
    // Seam wrap checks
    const s0 = track.samples[0];
    const sLast = track.samples[track.samples.length - 1];
    testCoords.push([(s0.position.x + sLast.position.x) * 0.5, (s0.position.z + sLast.position.z) * 0.5]);
    // Far outer perimeter points across [-220..220]
    for (let gx = -220; gx <= 220; gx += 55) {
      for (let gz = -220; gz <= 220; gz += 55) {
        testCoords.push([gx, gz]);
      }
    }

    for (const [qx, qz] of testCoords) {
      const bf = bruteForceClosest(track, qx, qz);
      const gridRes = track.findClosestSample(qx, qz);
      const intoRes = track.findClosestSampleInto(qx, qz, scratch);

      assert.equal(gridRes.sampleIndex, bf.bestIdx, `${def.id} grid sampleIndex mismatch at (${qx.toFixed(2)}, ${qz.toFixed(2)})`);
      assert.equal(intoRes.sampleIndex, bf.bestIdx, `${def.id} findClosestSampleInto sampleIndex mismatch at (${qx.toFixed(2)}, ${qz.toFixed(2)})`);
      assert.ok(Math.abs(gridRes.distSqXZ - bf.distSqXZ) < 1e-6);
      assert.ok(Math.abs(intoRes.distSqXZ - bf.distSqXZ) < 1e-6);
      assert.ok(Math.abs(intoRes.lateralOffset - bf.lateralOffset) < 1e-5);

      // Verify finite-difference nearby probe (+0.35m X) matches brute-force when staying on the same local branch
      const px = qx + 0.35;
      const bfPx = bruteForceClosest(track, px, qz);
      const nearPx = track.findClosestSampleNearbyInto(px, qz, intoRes.sampleIndex, nearbyScratch);
      const idxDiff = Math.abs(bfPx.bestIdx - intoRes.sampleIndex);
      if (Math.min(idxDiff, track.samples.length - idxDiff) <= 2) {
        assert.equal(nearPx.sampleIndex, bfPx.bestIdx, `${def.id} nearby +X probe mismatch at (${px.toFixed(2)}, ${qz.toFixed(2)})`);
      }
    }
  }
});

test('Environment subsystems record non-negative buildDurationMs profiling timings', async () => {
  const { NullEngine, RawTexture, Scene, Vector3 } = await import('@babylonjs/core');
  const { GrassSystem } = await import('./environments/GrassSystem');
  const { WaterSystem } = await import('./environments/WaterSystem');
  const { buildForestVegetation } = await import('./environments/VegetationGenerator');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');
  const { ProceduralMaterialLibrary } = await import('./assets/ProceduralMaterialLibrary');
  const { ProceduralGeometryLibrary } = await import('./assets/ProceduralGeometryLibrary');

  const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, true);
    const matLib = new ProceduralMaterialLibrary(scene, registry, texLib, true);
    const geoLib = new ProceduralGeometryLibrary(scene, registry, true);
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    const barkSet = texLib.getBark012Textures();
    const leafSet = texLib.getLeafSet001Textures();
    const pineSet = texLib.getPineNeedles001Textures();
    const sharedWind = { timeSec: 0, windVec: new Vector3(0.4, 0.5, 0.2) };
    const sharedCloud = createDefaultCloudShadowState(true);
    const mockAssets = {
      bark012Albedo: barkSet.albedo,
      bark012Normal: barkSet.normal,
      bark012Roughness: barkSet.roughness,
      bark012Ao: barkSet.ao,
      leafSet001Albedo: leafSet.albedo,
      leafSet001Normal: leafSet.normal,
      leafSet001Roughness: leafSet.roughness,
      leafSet001Opacity: leafSet.opacity,
      pineNeedles001Albedo: pineSet.albedo,
      pineNeedles001Normal: pineSet.normal,
      pineNeedles001Roughness: pineSet.roughness,
      pineNeedles001Opacity: pineSet.opacity,
      fernFrondTex: dummyTex,
      geometryLibrary: geoLib,
      sharedCloudShadow: sharedCloud,
      createPBRMaterial: (name: string, opts: import('./assets/ProceduralMaterialLibrary').PBRMaterialCreateOptions) =>
        matLib.getOrCreatePBRMaterial(name, opts),
      getMaterialPreset: (preset: import('./assets/ProceduralMaterialLibrary').MaterialPresetType, opts?: import('./assets/ProceduralMaterialLibrary').MaterialPresetOptions) =>
        matLib.getPresetMaterial(preset, opts),
      getGeometry: (id: import('./assets/ProceduralGeometryLibrary').GeometryAssetId, opts?: import('./assets/ProceduralGeometryLibrary').GeometryRequestOptions) =>
        geoLib.getGeometry(id, opts),
    } as unknown as import('./core/AssetManager').AssetManager;

    const sunDir = new Vector3(0.45, 0.78, 0.42).normalize();
    const grass = new GrassSystem(track, scene, sunDir, 'low', true, 'forest', mockAssets);
    const water = new WaterSystem(track, scene, sunDir, true, true, { quality: 'low' });
    const veg = buildForestVegetation(track, scene, mockAssets, null, 'low', true, sharedWind, sharedCloud);

    assert.ok(grass.placementDurationMs >= 0);
    assert.ok(grass.meshBuildDurationMs >= 0);
    assert.ok(water.buildDurationMs >= 0);
    assert.ok((veg.buildDurationMs ?? -1) >= 0);

    veg.dispose();
    water.dispose();
    grass.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('Phase 2 Tree LOD hysteresis, geometry reduction across LOD 0/1/2, wind differentiation, and shadow optimization', async () => {
  const { DirectionalLight, NullEngine, RawTexture, Scene, ShadowGenerator, Vector3, VertexBuffer } = await import('@babylonjs/core');
  const { getTreeLodThresholds, selectTreeLodWithHysteresis } = await import('./environments/TreeLod');
  const { createBroadleafTrunkPrototype, createConiferTrunkPrototype } = await import('./assets/geometry/NatureGeometryBuilders');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');
  const { ProceduralMaterialLibrary } = await import('./assets/ProceduralMaterialLibrary');
  const { ProceduralGeometryLibrary } = await import('./assets/ProceduralGeometryLibrary');
  const { buildForestVegetation, buildParkTreesAndShrubs } = await import('./environments/VegetationGenerator');
  const { CASCADE_CREEK_TRACK } = await import('./levels/cascadeCreek');
  const { METRO_MINI_PRIX_TRACK } = await import('./levels/cityStreet');
  const { SCHOOL_YARD_TRACK } = await import('./levels/schoolYard');

  // 1. Hysteresis stability & quality threshold scaling
  const highTh = getTreeLodThresholds('high', false);
  const lowTh = getTreeLodThresholds('low', false);
  const swTh = getTreeLodThresholds('ultra', true);
  assert.ok(highTh.lod0Dist > lowTh.lod0Dist);
  assert.ok(highTh.lod1Dist > lowTh.lod1Dist);
  assert.equal(swTh.lod0Dist, lowTh.lod0Dist, 'Software WebGL must clamp to low LOD thresholds');

  // Verify deadband prevents oscillation when hovering around lod0Dist (48 +/- 4.5m)
  let lod: 0 | 1 | 2 = 0;
  lod = selectTreeLodWithHysteresis(lod, 49 * 49, highTh);
  assert.equal(lod, 0, 'Tree at LOD0 must remain LOD0 inside hysteresis exit band (49m < 52.5m)');
  lod = selectTreeLodWithHysteresis(lod, 53 * 53, highTh);
  assert.equal(lod, 1, 'Tree at LOD0 must demote to LOD1 past exit threshold (53m > 52.5m)');
  lod = selectTreeLodWithHysteresis(lod, 46 * 46, highTh);
  assert.equal(lod, 1, 'Tree at LOD1 must remain LOD1 inside hysteresis enter band (46m > 43.5m)');
  lod = selectTreeLodWithHysteresis(lod, 42 * 42, highTh);
  assert.equal(lod, 0, 'Tree at LOD1 must promote to LOD0 below enter threshold (42m < 43.5m)');

  // Verify LOD1 <-> LOD2 transitions and direct jumps
  lod = selectTreeLodWithHysteresis(0, 140 * 140, highTh);
  assert.equal(lod, 2, 'Sudden camera teleport must jump directly from LOD0 to LOD2');
  lod = selectTreeLodWithHysteresis(2, 114 * 114, highTh);
  assert.equal(lod, 2, 'Tree at LOD2 must hold inside enterLod1 deadband');
  lod = selectTreeLodWithHysteresis(2, 105 * 105, highTh);
  assert.equal(lod, 1, 'Tree at LOD2 must promote cleanly to LOD1 below enterLod1');
  lod = selectTreeLodWithHysteresis(2, 20 * 20, highTh);
  assert.equal(lod, 0, 'Sudden camera teleport close to distant tree must jump LOD2 -> LOD0');

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    // 2. Verify vertex color.a branch stiffness tier on broadleaf trunk/branches + progressive LOD triangle reduction
    const oakL0 = createBroadleafTrunkPrototype('oak_l0', scene, 707, false, 0);
    const oakL1 = createBroadleafTrunkPrototype('oak_l1', scene, 707, false, 1);
    const oakL2 = createBroadleafTrunkPrototype('oak_l2', scene, 707, false, 2);
    const oakColors = oakL0.getVerticesData(VertexBuffer.ColorKind)!;
    let minAlpha = 1;
    let maxAlpha = 0;
    for (let i = 3; i < oakColors.length; i += 4) {
      minAlpha = Math.min(minAlpha, oakColors[i]);
      maxAlpha = Math.max(maxAlpha, oakColors[i]);
    }
    assert.ok(minAlpha < 0.25 && maxAlpha > 0.85, `Broadleaf wood must encode trunk vs small branch wind stiffness in color.a, got [${minAlpha}, ${maxAlpha}]`);
    assert.ok(oakL0.getTotalIndices() > oakL1.getTotalIndices(), 'Broadleaf trunk LOD1 must have fewer triangles than LOD0');
    assert.ok(oakL1.getTotalIndices() > oakL2.getTotalIndices(), 'Broadleaf trunk LOD2 must have fewer triangles than LOD1');
    assert.ok(oakL2.getTotalIndices() / 3 <= 70, `LOD2 oak trunk should stay <= 70 tris, got ${oakL2.getTotalIndices() / 3}`);
    oakL0.dispose();
    oakL1.dispose();
    oakL2.dispose();

    const pineL0 = createConiferTrunkPrototype('pine_l0', 8.8, 0.42, scene, 101, false, 0);
    const pineL1 = createConiferTrunkPrototype('pine_l1', 8.8, 0.42, scene, 101, false, 1);
    const pineL2 = createConiferTrunkPrototype('pine_l2', 8.8, 0.42, scene, 101, false, 2);
    assert.ok(pineL0.getTotalIndices() > pineL1.getTotalIndices() && pineL1.getTotalIndices() > pineL2.getTotalIndices());
    pineL0.dispose();
    pineL1.dispose();
    pineL2.dispose();

    // 3. Verify ProceduralGeometryLibrary LOD0 -> LOD1 -> LOD2 foliage & canopy proxies
    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, false);
    const matLib = new ProceduralMaterialLibrary(scene, registry, texLib, false);
    const geoLib = new ProceduralGeometryLibrary(scene, registry, false);

    const oakCrown0 = geoLib.getGeometry('tree:broadleafCrown', { quality: 'high', seed: 909, lodLevel: 0 });
    const oakCrown1 = geoLib.getGeometry('tree:broadleafCrown', { quality: 'high', seed: 909, lodLevel: 1 });
    const oakCanopy2 = geoLib.getGeometry('tree:broadleafLod2Canopy', { quality: 'high', seed: 909, lodLevel: 2 });
    assert.ok(oakCrown0.getTotalIndices() > oakCrown1.getTotalIndices() * 2, 'Broadleaf crown LOD1 must cut triangles sharply');
    assert.ok(oakCanopy2.getTotalIndices() / 3 <= 60, 'Broadleaf LOD2 canopy proxy must stay <= 60 tris');

    const pineWhorl0 = geoLib.getGeometry('tree:pineBoughLow', { quality: 'high', seed: 303, lodLevel: 0 });
    const pineWhorl1 = geoLib.getGeometry('tree:pineBoughLow', { quality: 'high', seed: 303, lodLevel: 1 });
    const pineCanopy2 = geoLib.getGeometry('tree:pineLod2Canopy', { quality: 'high', seed: 303, lodLevel: 2 });
    assert.ok(pineWhorl0.getTotalIndices() > pineWhorl1.getTotalIndices() * 2, 'Pine bough LOD1 must cut triangles sharply');
    assert.ok(pineCanopy2.getTotalIndices() / 3 <= 60, 'Pine LOD2 canopy proxy must stay <= 60 tris');

    const uv2 = pineCanopy2.getVerticesData(VertexBuffer.UVKind)!;
    for (let i = 0; i < uv2.length; i++) {
      assert.ok(uv2[i] >= 0 && uv2[i] <= 1, 'LOD2 canopy UVs must remain inside [0,1]');
    }

    // 4. Verify live LOD distribution, shadow caster reduction, and camera update across tracks
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    const barkSet = texLib.getBark012Textures();
    const leafSet = texLib.getLeafSet001Textures();
    const pineSet = texLib.getPineNeedles001Textures();
    const sharedWind = { timeSec: 0, windVec: new Vector3(0.45, 0.55, 0.25) };
    const sharedCloud = createDefaultCloudShadowState(false);
    const mockAssets = {
      bark012Albedo: barkSet.albedo,
      bark012Normal: barkSet.normal,
      bark012Roughness: barkSet.roughness,
      bark012Ao: barkSet.ao,
      leafSet001Albedo: leafSet.albedo,
      leafSet001Normal: leafSet.normal,
      leafSet001Roughness: leafSet.roughness,
      leafSet001Opacity: leafSet.opacity,
      pineNeedles001Albedo: pineSet.albedo,
      pineNeedles001Normal: pineSet.normal,
      pineNeedles001Roughness: pineSet.roughness,
      pineNeedles001Opacity: pineSet.opacity,
      fernFrondTex: dummyTex,
      geometryLibrary: geoLib,
      sharedCloudShadow: sharedCloud,
      createPBRMaterial: (name: string, opts: import('./assets/ProceduralMaterialLibrary').PBRMaterialCreateOptions) =>
        matLib.getOrCreatePBRMaterial(name, opts),
      getMaterialPreset: (preset: import('./assets/ProceduralMaterialLibrary').MaterialPresetType, opts?: import('./assets/ProceduralMaterialLibrary').MaterialPresetOptions) =>
        matLib.getPresetMaterial(preset, opts),
      getGeometry: (id: import('./assets/ProceduralGeometryLibrary').GeometryAssetId, opts?: import('./assets/ProceduralGeometryLibrary').GeometryRequestOptions) =>
        geoLib.getGeometry(id, opts),
    } as unknown as import('./core/AssetManager').AssetManager;

    const sun = new DirectionalLight('testSun', new Vector3(-0.45, -0.78, -0.42).normalize(), scene);
    const sg = new ShadowGenerator(1024, sun);
    const cascadeTrack = createTrackFromDefinition(CASCADE_CREEK_TRACK);
    const cascadeVeg = buildForestVegetation(cascadeTrack, scene, mockAssets, sg, 'high', false, sharedWind, sharedCloud);

    const initStats = cascadeVeg.getLodStats();
    assert.equal(initStats.lod0 + initStats.lod1 + initStats.lod2, cascadeVeg.treeCount);
    assert.ok(initStats.lod0 > 0 && initStats.lod1 > 0 && initStats.lod2 > 0, `Cascade must distribute trees across LOD 0/1/2, got ${JSON.stringify(initStats)}`);
    assert.ok(initStats.activeTreeDrawBatches <= 30, `Active batched tree draw calls must stay compact, got ${initStats.activeTreeDrawBatches}`);
    assert.ok(initStats.treeShadowCasters <= 12, `Tree shadow caster batches must stay <= 12, got ${initStats.treeShadowCasters}`);
    assert.ok((sg.getShadowMap()?.renderList?.length ?? 0) <= 50, `Total shadow caster list must stay compact (<50), got ${sg.getShadowMap()?.renderList?.length}`);

    // Verify LOD2 materials have zero VegetationWindPlugin attached
    const barkLod2 = scene.materials.find((m) => m.name === 'bark012Lod2Mat');
    const pineLod2 = scene.materials.find((m) => m.name === 'pineNeedles001PineLod2Mat');
    assert.ok(barkLod2 && !barkLod2.pluginManager?.getPlugin('VegetationWindPlugin'), 'LOD2 bark material must disable wind shader plugin');
    assert.ok(pineLod2 && !pineLod2.pluginManager?.getPlugin('VegetationWindPlugin'), 'LOD2 foliage material must disable wind shader plugin');

    // Verify far camera forces all trees to LOD2 with zero active tree shadow casters
    const changedFar = cascadeVeg.update(new Vector3(950, 20, 950));
    assert.equal(changedFar, true);
    const farStats = cascadeVeg.getLodStats();
    assert.equal(farStats.lod0, 0);
    assert.equal(farStats.lod1, 0);
    assert.equal(farStats.lod2, cascadeVeg.treeCount);
    assert.equal(farStats.treeShadowCasters, 0, 'Far LOD2-only view must cast zero tree shadows');
    // Second identical update must early-exit cleanly (no buffer reupload)
    assert.equal(cascadeVeg.update(new Vector3(950, 20, 950)), false);

    // Park tracks (City & School) also run cleanly through unified Tree LOD controller
    const cityTrack = createTrackFromDefinition(METRO_MINI_PRIX_TRACK);
    const cityVeg = buildParkTreesAndShrubs(cityTrack, scene, mockAssets, sg, 'high', false, sharedWind, sharedCloud, {
      preset: 'city',
      seed: 6613,
      treeCount: 28,
      shrubCount: 36,
      minRoadClearance: 6.2,
      maxRoadDistance: 22,
      maxArenaRadius: 94,
      evaluateGroundY: () => 0.14,
    });
    assert.ok(cityVeg.treeCount >= 18);
    cityVeg.update(new Vector3(500, 10, 500));
    assert.equal(cityVeg.getLodStats().lod2, cityVeg.treeCount);

    const schoolTrack = createTrackFromDefinition(SCHOOL_YARD_TRACK);
    const schoolVeg = buildParkTreesAndShrubs(schoolTrack, scene, mockAssets, sg, 'medium', false, sharedWind, sharedCloud, {
      preset: 'school',
      seed: 8821,
      treeCount: 38,
      shrubCount: 48,
      minRoadClearance: 5.5,
      maxRoadDistance: 24,
      maxArenaRadius: 94,
      evaluateGroundY: () => 0.2,
    });
    assert.ok(schoolVeg.treeCount >= 22);

    schoolVeg.dispose();
    cityVeg.dispose();
    cascadeVeg.dispose();
    sg.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('Phase 3 nature realism: PBR gammaSpace, pine vs spruce trunks, rock triplanar UVs, grounded shrubs & tree stumps', async () => {
  const { NullEngine, RawTexture, Scene, Vector3, VertexBuffer } = await import('@babylonjs/core');
  const {
    createAngularGranitePrototype,
    createCobblePrototype,
    createConiferTrunkPrototype,
    createFracturedSedimentaryPrototype,
    createRiverStonePrototype,
    createShrubPrototype,
    createTreeStumpPrototype,
    createWeatheredBoulderPrototype,
  } = await import('./assets/geometry/NatureGeometryBuilders');
  const { AssetRegistry } = await import('./assets/AssetRegistry');
  const { ProceduralTextureLibrary } = await import('./assets/ProceduralTextureLibrary');
  const { ProceduralMaterialLibrary } = await import('./assets/ProceduralMaterialLibrary');
  const { ProceduralGeometryLibrary } = await import('./assets/ProceduralGeometryLibrary');
  const { buildForestVegetation } = await import('./environments/VegetationGenerator');

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const registry = new AssetRegistry();
    const texLib = new ProceduralTextureLibrary(scene, registry, false);
    const matLib = new ProceduralMaterialLibrary(scene, registry, texLib, false);
    const geoLib = new ProceduralGeometryLibrary(scene, registry, false);

    // 1. Explicit color-space enforcement across all 5 PBR texture sets
    const bark = texLib.getBark012Textures();
    assert.equal(bark.albedo.gammaSpace, true);
    assert.equal(bark.normal.gammaSpace, false);
    assert.equal(bark.roughness.gammaSpace, false);
    assert.equal(bark.ao.gammaSpace, false);

    const leaf = texLib.getLeafSet001Textures();
    assert.equal(leaf.albedo.gammaSpace, true);
    assert.equal(leaf.normal.gammaSpace, false);
    assert.equal(leaf.roughness.gammaSpace, false);
    assert.equal(leaf.opacity.gammaSpace, false);

    const pineTex = texLib.getPineNeedles001Textures();
    assert.equal(pineTex.albedo.gammaSpace, true);
    assert.equal(pineTex.normal.gammaSpace, false);
    assert.equal(pineTex.roughness.gammaSpace, false);
    assert.equal(pineTex.opacity.gammaSpace, false);

    const grassTex = texLib.getGrass005Textures();
    assert.equal(grassTex.albedo.gammaSpace, true);
    assert.equal(grassTex.normal.gammaSpace, false);
    assert.equal(grassTex.roughness.gammaSpace, false);
    assert.equal(grassTex.ao.gammaSpace, false);

    const foliageTex = texLib.getFoliage001Textures();
    assert.equal(foliageTex.albedo.gammaSpace, true);
    assert.equal(foliageTex.normal.gammaSpace, false);
    assert.equal(foliageTex.roughness.gammaSpace, false);
    assert.equal(foliageTex.opacity.gammaSpace, false);

    // 2. Species-distinct pine vs spruce trunk prototypes
    const pineL0 = createConiferTrunkPrototype('p3_pine', 8.8, 0.42, scene, 101, false, 0, 'pine');
    const spruceL0 = createConiferTrunkPrototype('p3_spruce', 7.4, 0.36, scene, 202, false, 0, 'spruce');
    assert.notEqual(
      pineL0.getTotalIndices(),
      spruceL0.getTotalIndices(),
      'Scots pine and Norway spruce trunks must construct distinct branch structures',
    );
    pineL0.dispose();
    spruceL0.dispose();

    // 3. Rock builders must expose valid triplanar/box-projected UVs and non-empty normals
    const rockProtos = [
      createAngularGranitePrototype('p3_granite', scene, 17, 2),
      createRiverStonePrototype('p3_river', scene, 31, 2),
      createFracturedSedimentaryPrototype('p3_sed', scene, 48, 3),
      createWeatheredBoulderPrototype('p3_boulder', scene, 53, 3),
      createCobblePrototype('p3_cobble', scene, 71, 2),
    ];
    for (const r of rockProtos) {
      const uvs = r.getVerticesData(VertexBuffer.UVKind);
      const norms = r.getVerticesData(VertexBuffer.NormalKind);
      assert.ok(uvs && uvs.length > 0, `${r.name} must have triplanar UVs`);
      assert.ok(norms && norms.length > 0, `${r.name} must have valid normals`);
      for (let i = 0; i < uvs.length; i++) {
        assert.ok(Number.isFinite(uvs[i]), `${r.name} UV must be finite`);
      }
      r.dispose();
    }

    // 4. Shrub grounding & tree stump heartwood cut-face contrast
    const shrub = createShrubPrototype('p3_shrub', scene, 1010, 2);
    shrub.computeWorldMatrix(true);
    const shrubBounds = shrub.getBoundingInfo().boundingBox;
    assert.ok(
      shrubBounds.minimum.y >= -0.25 && shrubBounds.minimum.y <= 0.15,
      `Shrub base must anchor near y=0, got min.y=${shrubBounds.minimum.y}`,
    );
    assert.ok(shrubBounds.maximum.y >= 0.45, 'Shrub canopy must rise cleanly above ground');
    shrub.dispose();

    const stump = createTreeStumpPrototype('p3_stump', scene, 71, false);
    const stumpColors = stump.getVerticesData(VertexBuffer.ColorKind)!;
    let maxRed = 0;
    for (let i = 0; i < stumpColors.length; i += 4) {
      maxRed = Math.max(maxRed, stumpColors[i]);
    }
    assert.ok(maxRed > 1.0, `Tree stump cut face must highlight pale heartwood contrast (>1.0), got ${maxRed}`);
    stump.dispose();

    assert.ok(geoLib.listGeometryIds().includes('detail:treeStump'), 'detail:treeStump must be registered');

    // 5. Forest vegetation uses static deadwood bark012StaticMat & spawns tree stumps
    const dummyTex = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false, false);
    const sharedWind = { timeSec: 0, windVec: new Vector3(0.45, 0.55, 0.25) };
    const sharedCloud = createDefaultCloudShadowState(false);
    const mockAssets = {
      bark012Albedo: bark.albedo,
      bark012Normal: bark.normal,
      bark012Roughness: bark.roughness,
      bark012Ao: bark.ao,
      leafSet001Albedo: leaf.albedo,
      leafSet001Normal: leaf.normal,
      leafSet001Roughness: leaf.roughness,
      leafSet001Opacity: leaf.opacity,
      pineNeedles001Albedo: pineTex.albedo,
      pineNeedles001Normal: pineTex.normal,
      pineNeedles001Roughness: pineTex.roughness,
      pineNeedles001Opacity: pineTex.opacity,
      fernFrondTex: dummyTex,
      geometryLibrary: geoLib,
      sharedCloudShadow: sharedCloud,
      createPBRMaterial: (name: string, opts: import('./assets/ProceduralMaterialLibrary').PBRMaterialCreateOptions) =>
        matLib.getOrCreatePBRMaterial(name, opts),
      getMaterialPreset: (preset: import('./assets/ProceduralMaterialLibrary').MaterialPresetType, opts?: import('./assets/ProceduralMaterialLibrary').MaterialPresetOptions) =>
        matLib.getPresetMaterial(preset, opts),
      getGeometry: (id: import('./assets/ProceduralGeometryLibrary').GeometryAssetId, opts?: import('./assets/ProceduralGeometryLibrary').GeometryRequestOptions) =>
        geoLib.getGeometry(id, opts),
    } as unknown as import('./core/AssetManager').AssetManager;

    const track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    const veg = buildForestVegetation(track, scene, mockAssets, null, 'high', false, sharedWind, sharedCloud);
    const barkStaticMat = scene.materials.find((m) => m.name === 'bark012StaticMat');
    assert.ok(barkStaticMat, 'bark012StaticMat must be created for stumps, logs, and roots');
    assert.ok(!barkStaticMat!.pluginManager?.getPlugin('VegetationWindPlugin'), 'bark012StaticMat must not sway with wind');
    assert.ok(
      scene.meshes.some((m) => m.name.startsWith('veg_stumps')),
      'Forest vegetation must spawn batched weathered tree stumps',
    );
    veg.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('WebGPU exclusive runtime: loading stages, failure classification, WGSL plugins, and compute pipelines', async () => {
  const {
    LOADING_STAGES,
    computeStageProgress,
    classifyWebGPUFailure,
    WebGPUUnsupportedError,
  } = await import('./core/WebGPURuntime');
  const {
    WAKE_FIELD_COMPUTE_WGSL,
    WebGPUComputeField,
    packComputeVehiclesPayload,
    registerSceneComputeField,
    getSceneComputeField,
  } = await import('./core/WebGPUComputeField');
  const {
    COMPUTE_SWARM_WGSL,
    WebGPUComputeParticles,
    getComputeSwarmParticleCount,
    buildInitialParticleSwarmData,
  } = await import('./environments/WebGPUComputeParticles');
  const { DirtShaderPlugin } = await import('./tracks/DirtShaderPlugin');
  const { GrassBladePlugin } = await import('./environments/GrassSystem');
  const { CloudShadowPlugin } = await import('./environments/CloudShadowPlugin');
  const { VegetationWindPlugin } = await import('./environments/VegetationWindPlugin');
  const { TreeFoliagePlugin } = await import('./environments/TreeFoliagePlugin');
  const { NullEngine, PBRMaterial, Scene, ShaderLanguage, Vector3, Vector4 } = await import('@babylonjs/core');

  // 1. Staged progress bar monotonicity & bounds
  let prevMax = 0;
  for (const s of LOADING_STAGES) {
    assert.ok(s.minProgress >= prevMax, `Stage ${s.id} must not regress progress`);
    assert.ok(s.maxProgress >= s.minProgress && s.maxProgress <= 100);
    assert.ok(s.label.length > 0);
    prevMax = s.maxProgress;
  }
  assert.equal(computeStageProgress('ready', 1), 100);
  assert.equal(computeStageProgress('checking', 0), LOADING_STAGES[0].minProgress);

  // 2. Failure classification for unsupported browsers / adapters / insecure context
  const insecure = classifyWebGPUFailure(null, { isSecureContext: false, hasNavigatorGpu: false });
  assert.equal(insecure.reason, 'insecure-context');
  assert.equal(insecure.supported, false);

  const noGpu = classifyWebGPUFailure(null, { isSecureContext: true, hasNavigatorGpu: false });
  assert.equal(noGpu.reason, 'no-navigator-gpu');
  assert.match(noGpu.message, /no WebGL fallback/i);

  const noAdapter = classifyWebGPUFailure(new Error('No suitable GPU adapter found'), {
    isSecureContext: true,
    hasNavigatorGpu: true,
  });
  assert.equal(noAdapter.reason, 'no-adapter');

  const devErr = classifyWebGPUFailure(new Error('WebGPU device lost during creation'), {
    isSecureContext: true,
    hasNavigatorGpu: true,
  });
  assert.equal(devErr.reason, 'device-failed');

  const wrapped = new WebGPUUnsupportedError(noGpu);
  assert.equal(wrapped.name, 'WebGPUUnsupportedError');
  assert.equal(wrapped.info.reason, 'no-navigator-gpu');

  // 3. Verify all MaterialPluginBase classes declare native WGSL support + valid WGSL code
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const computeField = new WebGPUComputeField(scene);
    registerSceneComputeField(scene, computeField);
    assert.equal(getSceneComputeField(scene), computeField);
    assert.equal(computeField.supported, false, 'NullEngine has no WebGPU compute hardware');

    const matA = new PBRMaterial('wgslDirtMat', scene);
    const dirtPlugin = new DirtShaderPlugin(matA, 'forestFloor');
    assert.equal(dirtPlugin.isCompatible(ShaderLanguage.WGSL), true);
    const dirtVertWgsl = dirtPlugin.getCustomCode('vertex', ShaderLanguage.WGSL);
    const dirtFragWgsl = dirtPlugin.getCustomCode('fragment', ShaderLanguage.WGSL);
    assert.ok(dirtVertWgsl?.CUSTOM_VERTEX_DEFINITIONS?.includes('vDirtParams'));
    assert.ok(dirtFragWgsl?.CUSTOM_FRAGMENT_DEFINITIONS?.includes('uWakeFieldTex'));
    assert.ok(dirtFragWgsl?.CUSTOM_FRAGMENT_DEFINITIONS?.includes('textureSampleLevel'));

    const matB = new PBRMaterial('wgslGrassMat', scene);
    const grassPlugin = new GrassBladePlugin(
      matB,
      {
        timeSec: 0,
        windVec: new Vector3(0.4, 0.5, 0.2),
        cameraVec: new Vector3(0, 10, -20),
        csOffsetSun: new Vector4(0, 0, 0.5, 0.5),
        csParams: new Vector4(0, 0.45, 0.4, 0),
        carVecs: [new Vector4(), new Vector4(), new Vector4(), new Vector4()],
      },
      true,
    );
    assert.equal(grassPlugin.isCompatible(ShaderLanguage.WGSL), true);
    const grassVertWgsl = grassPlugin.getCustomCode('vertex', ShaderLanguage.WGSL);
    const grassFragWgsl = grassPlugin.getCustomCode('fragment', ShaderLanguage.WGSL);
    assert.ok(grassVertWgsl?.CUSTOM_VERTEX_DEFINITIONS?.includes('aGrassTint'));
    assert.ok(grassVertWgsl?.CUSTOM_VERTEX_UPDATE_WORLDPOS?.includes('uWakeFieldTex'));
    assert.ok(grassFragWgsl?.CUSTOM_FRAGMENT_BEFORE_LIGHTS?.includes('fragmentInputs.vGrassParams'));

    const matC = new PBRMaterial('wgslCloudMat', scene);
    const cloudPlugin = new CloudShadowPlugin(matC, createDefaultCloudShadowState(false));
    assert.equal(cloudPlugin.isCompatible(ShaderLanguage.WGSL), true);
    assert.ok(cloudPlugin.getCustomCode('fragment', ShaderLanguage.WGSL)?.CUSTOM_FRAGMENT_BEFORE_LIGHTS?.includes('csSampleCloudMask'));

    const matD = new PBRMaterial('wgslVegMat', scene);
    const vegPlugin = new VegetationWindPlugin(
      matD,
      { timeSec: 0, windVec: new Vector3(0.4, 0.5, 0.2) },
      { swayAmplitude: 0.14, partMode: 'broadleaf' },
    );
    assert.equal(vegPlugin.isCompatible(ShaderLanguage.WGSL), true);
    assert.ok(vegPlugin.getCustomCode('vertex', ShaderLanguage.WGSL)?.CUSTOM_VERTEX_UPDATE_WORLDPOS?.includes('worldPos'));

    const matE = new PBRMaterial('wgslFoliageMat', scene);
    const foliagePlugin = new TreeFoliagePlugin(matE, 'pine');
    assert.equal(foliagePlugin.isCompatible(ShaderLanguage.WGSL), true);
    assert.ok(foliagePlugin.getCustomCode('fragment', ShaderLanguage.WGSL)?.CUSTOM_FRAGMENT_BEFORE_LIGHTS?.includes('surfaceAlbedo'));

    // 4. Verify WGSL compute shader kernels & vehicle wake packing math
    assert.ok(WAKE_FIELD_COMPUTE_WGSL.includes('@compute @workgroup_size(8, 8, 1)'));
    assert.ok(WAKE_FIELD_COMPUTE_WGSL.includes('textureStore(outTex'));
    assert.ok(COMPUTE_SWARM_WGSL.includes('@compute @workgroup_size(64, 1, 1)'));

    const carPos = new Float32Array(16);
    const carKin = new Float32Array(16);
    packComputeVehiclesPayload(
      [{ x: 10, y: 1, z: -20, dirX: 3, dirZ: 4, speed: 18, slip: 0.35, grounded: true, wetnessCarry: 0.75 }],
      carPos,
      carKin,
    );
    assert.equal(carPos[0], 10);
    assert.equal(carPos[1], -20);
    assert.ok(Math.abs(carPos[2] - 0.6) < 1e-5 && Math.abs(carPos[3] - 0.8) < 1e-5, 'Direction must normalize cleanly');
    assert.equal(carKin[0], 18);
    assert.equal(carKin[2], 1);
    assert.equal(carKin[3], 0.75);

    computeField.update(1 / 60, 1.0, [{ x: 0, y: 0, z: 0, dirX: 0, dirZ: 1, speed: 5, slip: 0.1, grounded: true }]);
    computeField.reset();

    // 5. Verify GPU Compute particle swarm counts & initial buffer layout
    assert.ok(getComputeSwarmParticleCount('ultra') > getComputeSwarmParticleCount('low'));
    const initBuf = buildInitialParticleSwarmData(getComputeSwarmParticleCount('medium'), 'forest');
    assert.equal(initBuf.length, getComputeSwarmParticleCount('medium') * 12);
    const swarm = new WebGPUComputeParticles(scene, 'medium', 'forest');
    assert.equal(swarm.supported, false);
    swarm.update(1 / 60, 1.0, { velX: 1, velZ: 0.5, dirX: 0.89, dirZ: 0.45, strength: 0.6, gustFactor: 0.2 }, new Vector3(), scene);
    swarm.dispose();
    computeField.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('WebGPUComputeParticles resolves activeCamera view matrix pre-render and skips safely without corrupting state', async () => {
  const {
    WebGPUComputeParticles,
    resolveParticleCameraBasis,
  } = await import('./environments/WebGPUComputeParticles');
  const { NullEngine, Scene, TargetCamera, Vector3 } = await import('@babylonjs/core');

  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    // 1. Before scene.render(), scene.getViewMatrix() is undefined and activeCamera is null
    assert.equal(scene.getViewMatrix(), undefined);
    const camRight = new Vector3();
    const camUp = new Vector3();
    assert.equal(resolveParticleCameraBasis(scene, camRight, camUp), null);

    // 2. Attach TargetCamera without calling scene.render() yet (reproducing pre-render frame 1 state)
    const camera = new TargetCamera('testCam', new Vector3(0, 5, -10), scene);
    camera.setTarget(new Vector3(0, 0, 0));
    scene.activeCamera = camera;
    assert.equal(scene.getViewMatrix(), undefined, 'scene._viewMatrix stays undefined until transform matrix updates');

    const vp = resolveParticleCameraBasis(scene, camRight, camUp);
    assert.ok(vp !== null, 'resolveParticleCameraBasis must compute camera view matrix pre-render');
    assert.ok(scene.getViewMatrix() !== undefined, 'scene.getViewMatrix() must now be synchronized');
    assert.ok(Math.abs(camRight.x - 1) < 1e-4 && Math.abs(camRight.y) < 1e-4 && Math.abs(camRight.z) < 1e-4, `Expected camRight=(1,0,0), got ${camRight.toString()}`);
    assert.ok(camUp.y > 0.8 && Math.abs(Vector3.Dot(camRight, camUp)) < 1e-4, `Expected orthogonal camUp, got ${camUp.toString()}`);
    assert.ok(vp!.m.some((v) => Math.abs(v) > 1e-4), 'Synchronized viewProjection matrix must be non-zero');

    // 3. Verify WebGPUComputeParticles.update skips cleanly without clearing needsInitReset when camera is unavailable
    const swarm = new WebGPUComputeParticles(scene, 'low', 'forest');
    const dispatches: Array<{ resetFlag: number; vpSet: boolean }> = [];
    const swarmInternal = swarm as unknown as {
      computeShader: { isReady: () => boolean; dispatch: () => void };
      paramsUbo: { updateFloat4: (name: string, x: number, y: number, z: number, w: number) => void; update: () => void };
      mat: { setMatrix: (name: string, m: unknown) => void; setVector3: (name: string, v: unknown) => void };
      needsInitReset: number;
    };

    let lastResetFlag = -1;
    let vpSet = false;
    swarmInternal.computeShader = {
      isReady: () => true,
      dispatch: () => {
        dispatches.push({ resetFlag: lastResetFlag, vpSet });
      },
    };
    swarmInternal.paramsUbo = {
      updateFloat4: (name, _x, _y, _z, w) => {
        if (name === 'simDtTime') lastResetFlag = w;
      },
      update: () => {},
    };
    swarmInternal.mat = {
      setMatrix: (name) => {
        if (name === 'viewProjection') vpSet = true;
      },
      setVector3: () => {},
    };

    const wind = { velX: 1, velZ: 0.4, dirX: 0.9, dirZ: 0.4, strength: 0.5, gustFactor: 0.2 };

    // Frame with missing activeCamera: must skip cleanly without clearing needsInitReset or dispatching
    scene.activeCamera = null;
    swarm.update(1 / 60, 0.5, wind, new Vector3(1, 2, 3), scene);
    assert.equal(dispatches.length, 0);
    assert.equal(swarmInternal.needsInitReset, 1.0, 'Skipping frame must preserve initial reset flag');

    // Frame once camera becomes available: must dispatch with needsInitReset=1.0, then clear to 0.0
    scene.activeCamera = camera;
    swarm.update(1 / 60, 0.52, wind, new Vector3(1, 2, 3), scene);
    assert.equal(dispatches.length, 1);
    assert.equal(dispatches[0].resetFlag, 1.0);
    assert.equal(vpSet, true);
    assert.equal(swarmInternal.needsInitReset, 0.0);

    // Subsequent frame dispatches normally with needsInitReset=0.0
    swarm.update(1 / 60, 0.54, wind, new Vector3(1, 2, 3), scene);
    assert.equal(dispatches.length, 2);
    assert.equal(dispatches[1].resetFlag, 0.0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
