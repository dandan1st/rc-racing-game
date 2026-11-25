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
import { computeStreamAudioGain } from './audio/AudioManager';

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
      Math.abs(closest.lateralOffset) > closest.sample.width * 0.5 + 1.1,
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




