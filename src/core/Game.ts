import {
  AbstractEngine,
  AbstractMesh,
  Scene,
  ShadowGenerator,
  Vector3,
  WebGPUEngine,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { AssetManager } from './AssetManager';
import {
  computeStageProgress,
  createExclusiveWebGPUEngine,
  type LoadingProgress,
} from './WebGPURuntime';
import {
  registerSceneComputeField,
  WebGPUComputeField,
} from './WebGPUComputeField';
import { FOREST_RUSH_TRACK } from '../levels/forestRush';
import { METRO_MINI_PRIX_TRACK } from '../levels/cityStreet';
import { SCHOOL_YARD_TRACK } from '../levels/schoolYard';
import { CASCADE_CREEK_TRACK } from '../levels/cascadeCreek';
import { createTrackFromDefinition, GeneratedTrack } from '../tracks/TrackGenerator';
import { PAINT_OPTIONS, VEHICLE_SPECS } from '../tracks/TrackConfig';
import {
  ActiveEnvironment,
  EnvironmentBuildProfile,
  EnvironmentManager,
} from '../environments/EnvironmentManager';
import { createRCVehicleRig, syncVehicleRig, VehicleRig } from '../vehicles/VehicleFactory';
import { VehicleEffects } from '../vehicles/VehicleEffects';
import {
  createVehiclePhysicsState,
  resetVehicleToTrack,
  resolveVehicleCollisions,
  stepVehiclePhysics,
} from '../vehicles/VehiclePhysics';
import { RaceProgressManager, RacerIdentity } from '../racing/CheckpointManager';
import { AIDriver, DEFAULT_AI_CONFIGS } from '../ai/AIDriver';
import { RacingCamera } from '../camera/RacingCamera';
import { AudioManager } from '../audio/AudioManager';
import type {
  CameraMode,
  GameScreenState,
  GameSettings,
  PaintOption,
  PlayableEnvironmentId,
  RaceHUDData,
  VehicleArchetypeId,
  VehicleInput,
  VehiclePhysicsState,
} from '../types/game';

export interface GameCallbacks {
  onScreenChange: (screen: GameScreenState) => void;
  onHUDUpdate: (hud: RaceHUDData) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onLoadingProgress?: (progress: LoadingProgress) => void;
  onDeviceLost?: (reason: string) => void;
}

interface ActiveRacer {
  id: string;
  name: string;
  isPlayer: boolean;
  archetype: VehicleArchetypeId;
  paint: PaintOption;
  physics: VehiclePhysicsState;
  rig: VehicleRig;
  effects: VehicleEffects;
  ai: AIDriver | null;
}

export class Game {
  private canvas: HTMLCanvasElement;
  private engine: AbstractEngine;
  private scene: Scene;
  private computeField: WebGPUComputeField;
  private assets: AssetManager;
  private envManager: EnvironmentManager;
  private activeEnv!: ActiveEnvironment;
  private shadowGenerator: ShadowGenerator | null = null;
  private racingCamera: RacingCamera;
  public readonly audio: AudioManager;
  private callbacks: GameCallbacks;

  public selectedEnvironment: PlayableEnvironmentId = 'forest';
  public readonly isSoftwareGl = false;
  public track: GeneratedTrack;
  public lastBuildProfile: EnvironmentBuildProfile | null = null;

  private screenState: GameScreenState = 'title';
  private garageOpen = false;
  private settings: GameSettings;
  private selectedArchetype: VehicleArchetypeId = 'buggy';
  private selectedPaint: PaintOption = PAINT_OPTIONS[0];

  private racers: ActiveRacer[] = [];
  private raceManager!: RaceProgressManager;
  private racePhase: 'countdown' | 'racing' | 'finished' = 'countdown';
  private countdownTimer = 3.2;
  private lastCountdownInt = 4;
  private raceElapsedMs = 0;
  private checkpointBanner: string | null = null;
  private lapBanner: string | null = null;
  private bannerTimer = 0;

  private keysHeld = new Set<string>();
  private touchInput: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private hudEmitAccum = 0;
  private elapsedTotalSec = 0;
  private impactAudioCooldown = 0;
  private disposed = false;

  public static async create(
    canvas: HTMLCanvasElement,
    initialSettings: GameSettings,
    callbacks: GameCallbacks,
  ): Promise<Game> {
    const webgpuEngine: WebGPUEngine = await createExclusiveWebGPUEngine(
      canvas,
      initialSettings.graphicsQuality,
      callbacks.onLoadingProgress,
    );

    const game = new Game(canvas, initialSettings, callbacks, webgpuEngine);
    callbacks.onLoadingProgress?.({
      stage: 'shaders',
      progress: computeStageProgress('shaders', 0.45),
      label: 'Compiling WGSL shaders & shadows',
    });
    await game.waitUntilSceneReady();
    callbacks.onLoadingProgress?.({
      stage: 'ready',
      progress: computeStageProgress('ready', 1),
      label: 'Track ready',
    });
    return game;
  }

  public getRenderingCanvas(): HTMLCanvasElement {
    return (this.engine.getRenderingCanvas() as HTMLCanvasElement) || this.canvas;
  }

  public async waitUntilSceneReady(): Promise<void> {
    try {
      await Promise.race([
        this.scene.whenReadyAsync(),
        new Promise<void>((resolve) => setTimeout(resolve, 6000)),
      ]);
    } catch {
      // Allow launch even if an optional resource finishes compiling on first draw
    }
  }

  constructor(
    canvas: HTMLCanvasElement,
    initialSettings: GameSettings,
    callbacks: GameCallbacks,
    providedEngine: AbstractEngine,
  ) {
    this.canvas = canvas;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;
    this.engine = providedEngine;
    this.applyHardwareScaling();

    this.scene = new Scene(this.engine);
    callbacks.onLoadingProgress?.({
      stage: 'compute',
      progress: computeStageProgress('compute', 0.65),
      label: 'Preparing GPU compute pipelines',
    });
    this.computeField = new WebGPUComputeField(this.scene);
    registerSceneComputeField(this.scene, this.computeField);

    callbacks.onLoadingProgress?.({
      stage: 'assets',
      progress: computeStageProgress('assets', 0.6),
      label: 'Generating procedural PBR textures',
    });
    this.assets = new AssetManager(this.scene, false);
    this.envManager = new EnvironmentManager();
    this.track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    this.racingCamera = new RacingCamera(this.scene);
    this.audio = new AudioManager();
    this.audio.setVolume(this.settings.masterVolume);
    this.audio.setMuted(this.settings.muted);

    callbacks.onLoadingProgress?.({
      stage: 'world',
      progress: computeStageProgress('world', 0.65),
      label: 'Building track, terrain & foliage',
    });
    this.buildWorld();

    callbacks.onLoadingProgress?.({
      stage: 'racers',
      progress: computeStageProgress('racers', 0.7),
      label: 'Tuning RC suspension & grid',
    });
    this.spawnRacers();
    this.racingCamera.snapFlyoverTo(this.track, 0);
    this.scene.updateTransformMatrix(true);
    this.bindEvents();

    if (typeof window !== 'undefined') {
      (window as unknown as { __rcRushEngineInfo?: Record<string, unknown> }).__rcRushEngineInfo = {
        isWebGPU: Boolean(this.engine.isWebGPU),
        backend: this.engine.isWebGPU ? 'webgpu' : 'unknown',
        computeFieldSupported: this.computeField.supported,
      };
    }

    Scene.MaxDeltaTime = 100;

    let prevTime = performance.now();
    const stepAndRender = () => {
      if (this.disposed) return;
      const now = performance.now();
      const rawDt = (now - prevTime) / 1000;
      prevTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      const wallDt = Math.min(Math.max(rawDt, 0.001), 0.6);
      this.tick(dt, wallDt);
      this.scene.render();
    };

    this.engine.runRenderLoop(stepAndRender);
  }

  public setEnvironment(envId: PlayableEnvironmentId): void {
    this.selectedEnvironment = envId;
    const def =
      envId === 'city'
        ? METRO_MINI_PRIX_TRACK
        : envId === 'school'
          ? SCHOOL_YARD_TRACK
          : envId === 'cascade'
            ? CASCADE_CREEK_TRACK
            : FOREST_RUSH_TRACK;
    this.track = createTrackFromDefinition(def);
    this.computeField.reset();
    this.buildWorld();
    this.spawnRacers();
  }

  public setFlyoverDistance(dist: number): void {
    this.racingCamera.snapFlyoverTo(this.track, dist);
  }

  private buildWorld(): void {
    if (this.activeEnv) {
      this.activeEnv.dispose();
    }
    const built = this.envManager.buildEnvironment(
      this.selectedEnvironment,
      this.track,
      this.scene,
      this.assets,
      this.isSoftwareGl,
      this.settings.graphicsQuality,
    );
    this.activeEnv = built.env;
    this.shadowGenerator = built.shadowGenerator;
    this.lastBuildProfile = built.env.profile ?? null;
    const isDev =
      typeof import.meta !== 'undefined' &&
      Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
    if (isDev && typeof window !== 'undefined' && built.env.profile) {
      const win = window as unknown as {
        __rcRushPerf?: EnvironmentBuildProfile;
        __rcRushStats?: () => Record<string, unknown>;
      };
      win.__rcRushPerf = built.env.profile;
      win.__rcRushStats = () => ({
        environmentId: this.selectedEnvironment,
        quality: this.settings.graphicsQuality,
        isSoftwareGl: this.isSoftwareGl,
        totalMeshes: this.scene.meshes.length,
        activeMeshes: this.scene.getActiveMeshes().length,
        totalVertices: this.scene.getTotalVertices(),
        activeIndices: this.scene.getActiveIndices(),
        drawCalls: (this.engine as unknown as { _drawCalls?: { current?: number } })._drawCalls?.current ?? null,
        shadowCasters: this.shadowGenerator?.getShadowMap()?.renderList?.length ?? 0,
        treeCount: built.env.profile?.treeCount ?? 0,
        treeLodStats: built.env.profile?.treeLodStats ?? null,
        cameraPos: {
          x: Number(this.racingCamera.camera.position.x.toFixed(1)),
          y: Number(this.racingCamera.camera.position.y.toFixed(1)),
          z: Number(this.racingCamera.camera.position.z.toFixed(1)),
        },
      });
    }
    this.activeEnv.setGarageDepthOfField?.(this.garageOpen);
    this.audio.setEnvironmentPreset(this.selectedEnvironment);
  }

  private applyHardwareScaling(): void {
    const maxDpr =
      this.settings.graphicsQuality === 'low'
        ? 1.0
        : this.settings.graphicsQuality === 'medium'
          ? 1.5
          : 2.0;
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    this.engine.setHardwareScalingLevel(1 / Math.min(dpr, maxDpr));
  }

  private clearRacers(): void {
    this.racers.forEach((r) => {
      this.activeEnv?.unregisterWaterReflectors?.(r.rig.root.getChildMeshes(false));
      r.effects.dispose();
      r.rig.dispose();
    });
    this.racers = [];
  }

  private spawnRacers(): void {
    this.clearRacers();

    // Grid slots behind finish line (P4 at front-left, P1/Player starts P4 row for fun overtaking!)
    const aiArchetypes: VehicleArchetypeId[] = (['truggy', 'rally', 'monster'] as VehicleArchetypeId[]).filter(
      (a) => a !== this.selectedArchetype,
    );
    while (aiArchetypes.length < 3) {
      aiArchetypes.push('buggy');
    }

    const aiPaints = PAINT_OPTIONS.filter((p) => p.id !== this.selectedPaint.id);
    const aiNames = ['K. Vance', 'M. Sato', 'L. Novak'];

    const gridConfigs: Array<{
      id: string;
      name: string;
      isPlayer: boolean;
      archetype: VehicleArchetypeId;
      paint: PaintOption;
      distOffset: number;
      latOffset: number;
      aiIdx: number;
    }> = [
      {
        id: 'ai_1',
        name: aiNames[0],
        isPlayer: false,
        archetype: aiArchetypes[0],
        paint: aiPaints[0],
        distOffset: -4.5,
        latOffset: -2.2,
        aiIdx: 0,
      },
      {
        id: 'ai_2',
        name: aiNames[1],
        isPlayer: false,
        archetype: aiArchetypes[1],
        paint: aiPaints[1],
        distOffset: -4.5,
        latOffset: 2.2,
        aiIdx: 1,
      },
      {
        id: 'ai_3',
        name: aiNames[2],
        isPlayer: false,
        archetype: aiArchetypes[2],
        paint: aiPaints[2],
        distOffset: -8.3,
        latOffset: -2.2,
        aiIdx: 2,
      },
      {
        id: 'player',
        name: 'You',
        isPlayer: true,
        archetype: this.selectedArchetype,
        paint: this.selectedPaint,
        distOffset: -8.3,
        latOffset: 2.2,
        aiIdx: -1,
      },
    ];

    const identities: RacerIdentity[] = gridConfigs.map((g) => ({
      id: g.id,
      name: g.name,
      isPlayer: g.isPlayer,
      archetype: g.archetype,
      paint: g.paint,
    }));

    this.raceManager = new RaceProgressManager(
      this.track,
      this.track.definition.laps,
      identities,
    );

    const carReflectors: AbstractMesh[] = [];
    gridConfigs.forEach((g) => {
      const spec = VEHICLE_SPECS[g.archetype];
      const physics = createVehiclePhysicsState(
        g.id,
        g.isPlayer,
        spec,
        this.track,
        g.distOffset,
        g.latOffset,
      );
      const rig = createRCVehicleRig(
        g.id,
        physics,
        g.paint,
        this.scene,
        this.assets,
        this.shadowGenerator,
      );
      syncVehicleRig(rig, physics, false, 0);
      const effects = new VehicleEffects(
        g.id,
        rig.root,
        this.scene,
        this.assets,
        this.isSoftwareGl,
        rig.tireMat,
        spec.trackWidth,
        spec.wheelbase,
        this.track,
      );

      this.racers.push({
        id: g.id,
        name: g.name,
        isPlayer: g.isPlayer,
        archetype: g.archetype,
        paint: g.paint,
        physics,
        rig,
        effects,
        ai: g.isPlayer ? null : new AIDriver(DEFAULT_AI_CONFIGS[g.aiIdx]),
      });
      carReflectors.push(...rig.root.getChildMeshes(false));
      if (!g.isPlayer && this.garageOpen) {
        rig.root.setEnabled(false);
      }
    });

    this.activeEnv?.registerWaterReflectors?.(carReflectors);
    this.updateStartLights(0);
  }

  public setVehicleSelection(archetype: VehicleArchetypeId, paint: PaintOption): void {
    this.selectedArchetype = archetype;
    this.selectedPaint = paint;
    if (this.screenState === 'title') {
      this.spawnRacers();
    }
  }

  public setGarageOpen(open: boolean): void {
    this.garageOpen = open;
    this.activeEnv?.setGarageDepthOfField?.(open);
    this.racers.forEach((r) => {
      if (!r.isPlayer) {
        r.rig.root.setEnabled(!open);
      }
    });
    if (open) {
      const player = this.getPlayerRacer();
      if (player) {
        this.racingCamera.snapToTurntable(player.physics);
      }
    }
  }

  public updateSettings(next: GameSettings): void {
    const prevQuality = this.settings.graphicsQuality;
    this.settings = { ...next };
    this.audio.setVolume(next.masterVolume);
    this.audio.setMuted(next.muted);

    if (prevQuality !== next.graphicsQuality) {
      this.applyHardwareScaling();
      this.buildWorld();
      if (this.screenState === 'title') {
        this.spawnRacers();
      } else {
        // Rebuild rigs & effects in place so mid-race quality tweaks never reset race progress
        const carReflectors: AbstractMesh[] = [];
        this.racers.forEach((r) => {
          r.effects.dispose();
          r.rig.dispose();
          r.rig = createRCVehicleRig(
            r.id,
            r.physics,
            r.paint,
            this.scene,
            this.assets,
            this.shadowGenerator,
          );
          syncVehicleRig(r.rig, r.physics, false, this.elapsedTotalSec);
          r.effects = new VehicleEffects(
            r.id,
            r.rig.root,
            this.scene,
            this.assets,
            this.isSoftwareGl,
            r.rig.tireMat,
            r.physics.spec.trackWidth,
            r.physics.spec.wheelbase,
            this.track,
          );
          carReflectors.push(...r.rig.root.getChildMeshes(false));
        });
        this.activeEnv?.registerWaterReflectors?.(carReflectors);
      }
    }
  }

  public startRace(): void {
    this.audio.unlock();
    this.garageOpen = false;
    this.activeEnv?.setGarageDepthOfField?.(false);
    this.computeField.reset();
    this.spawnRacers();
    this.racePhase = 'countdown';
    this.countdownTimer = 3.2;
    this.lastCountdownInt = 4;
    this.raceElapsedMs = 0;
    this.checkpointBanner = null;
    this.lapBanner = null;
    this.bannerTimer = 0;
    this.keysHeld.clear();

    const player = this.getPlayerRacer();
    if (player) {
      this.racingCamera.snapToVehicle(player.physics);
    }

    this.setScreenState('playing');
    this.audio.setRaceActive(true);
    this.emitHUD(true);
  }

  public pauseRace(): void {
    if (this.screenState !== 'playing') return;
    this.keysHeld.clear();
    this.audio.setRaceActive(false);
    this.setScreenState('paused');
  }

  public resumeRace(): void {
    if (this.screenState !== 'paused') return;
    this.audio.unlock();
    this.audio.setRaceActive(true);
    this.setScreenState('playing');
  }

  public returnToTitle(): void {
    this.keysHeld.clear();
    this.audio.setRaceActive(false);
    this.garageOpen = false;
    this.activeEnv?.setGarageDepthOfField?.(false);
    this.computeField.reset();
    this.spawnRacers();
    this.setScreenState('title');
  }

  public resetPlayerVehicle(): void {
    if (this.screenState !== 'playing' || this.racePhase === 'countdown') return;
    const player = this.getPlayerRacer();
    if (!player || player.physics.resetCooldown > 0) return;
    resetVehicleToTrack(player.physics, this.track);
    this.racingCamera.snapToVehicle(player.physics);
  }

  public cycleCamera(): void {
    const mode = this.racingCamera.cycleMode();
    this.callbacks.onCameraModeChange(mode);
  }

  public setTouchInput(input: Partial<VehicleInput>): void {
    this.touchInput = { ...this.touchInput, ...input };
  }

  private setScreenState(next: GameScreenState): void {
    this.screenState = next;
    document.body.dataset.state = next;
    this.callbacks.onScreenChange(next);
  }

  private getPlayerRacer(): ActiveRacer | undefined {
    return this.racers.find((r) => r.isPlayer);
  }

  private readPlayerInput(): VehicleInput {
    let throttle = this.touchInput.throttle;
    let brake = this.touchInput.brake;
    let steer = this.touchInput.steer;
    let handbrake = this.touchInput.handbrake;

    if (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp')) throttle = 1;
    if (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown')) brake = 1;
    if (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft')) steer -= 1;
    if (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight')) steer += 1;
    if (this.keysHeld.has('Space')) handbrake = true;

    return {
      throttle: Math.max(0, Math.min(1, throttle)),
      brake: Math.max(0, Math.min(1, brake)),
      steer: Math.max(-1, Math.min(1, steer)),
      handbrake,
    };
  }

  private updateStartLights(litRedCount: number, green = false): void {
    this.activeEnv.startLights.forEach((mat, idx) => {
      if (green) {
        mat.emissiveColor.set(0.1, 1.8, 0.35);
        mat.albedoColor.set(0.2, 0.95, 0.4);
      } else if (idx < litRedCount) {
        mat.emissiveColor.set(1.9, 0.12, 0.08);
        mat.albedoColor.set(0.95, 0.15, 0.1);
      } else {
        mat.emissiveColor.set(0.08, 0.08, 0.08);
        mat.albedoColor.set(0.18, 0.18, 0.18);
      }
    });
  }

  private tick(dt: number, wallDt = dt): void {
    this.elapsedTotalSec += dt;
    if (this.impactAudioCooldown > 0) {
      this.impactAudioCooldown = Math.max(0, this.impactAudioCooldown - dt);
    }
    const player = this.getPlayerRacer();
    const camPos = this.racingCamera.camera.position;

    const getVehicleEnvStates = () =>
      this.racers.map((r) => ({
        x: r.physics.position.x,
        y: r.physics.position.y,
        z: r.physics.position.z,
        speed: r.physics.speed,
        grounded: r.physics.grounded,
      }));

    const updateComputeWakeField = () => {
      this.computeField.update(
        dt,
        this.elapsedTotalSec,
        this.racers.map((r) => ({
          x: r.physics.position.x,
          y: r.physics.position.y,
          z: r.physics.position.z,
          dirX: Math.sin(r.physics.yaw),
          dirZ: Math.cos(r.physics.yaw),
          speed: r.physics.speed,
          slip: r.physics.slipRatio,
          grounded: r.physics.grounded,
          wetnessCarry: Math.min(1, r.effects.getWetTireTimer() / 2.5),
        })),
      );
    };

    if (this.screenState === 'title') {
      updateComputeWakeField();
      if (this.garageOpen && player) {
        this.racingCamera.updateTurntable(player.physics, dt);
        this.scene.updateTransformMatrix();
        const focus = new Vector3(
          player.physics.position.x,
          player.physics.position.y,
          player.physics.position.z,
        );
        const envRes = this.activeEnv.update(
          dt,
          this.elapsedTotalSec,
          focus,
          camPos,
          getVehicleEnvStates(),
        );
        this.audio.updateEnvironmentAudio(dt, envRes.wind, focus);
      } else {
        this.racingCamera.updateFlyover(this.track, dt);
        this.scene.updateTransformMatrix();
        const envRes = this.activeEnv.update(
          dt,
          this.elapsedTotalSec,
          camPos,
          camPos,
          getVehicleEnvStates(),
        );
        this.audio.updateEnvironmentAudio(dt, envRes.wind, camPos);
      }
      return;
    }

    if (this.screenState === 'paused') {
      return;
    }

    // Playing or Post-finish coasting
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.checkpointBanner = null;
        this.lapBanner = null;
      }
    }

    if (this.racePhase === 'countdown') {
      this.countdownTimer -= wallDt;
      const ceilVal = Math.max(0, Math.ceil(this.countdownTimer));
      if (ceilVal < this.lastCountdownInt && ceilVal >= 1 && ceilVal <= 3) {
        this.lastCountdownInt = ceilVal;
        this.audio.playCountdownBeep(false);
        this.updateStartLights(4 - ceilVal, false);
      }
      if (this.countdownTimer <= 0) {
        this.racePhase = 'racing';
        this.audio.playCountdownBeep(true);
        this.updateStartLights(4, true);
      }
    } else if (this.racePhase === 'racing') {
      this.raceElapsedMs += dt * 1000;
    }

    // Physics sub-step (2x normal, 4x on slower software dt for rock-solid collision & suspension)
    const subSteps = dt > 0.06 ? 4 : 2;
    const subDt = dt / subSteps;
    const playerInput =
      this.racePhase === 'countdown' || this.racePhase === 'finished'
        ? { throttle: 0, brake: 0, steer: 0, handbrake: false }
        : this.readPlayerInput();

    const allPhysics = this.racers.map((r) => r.physics);

    for (let s = 0; s < subSteps; s++) {
      for (const racer of this.racers) {
        let input: VehicleInput;
        if (this.racePhase === 'countdown') {
          input = { throttle: 0, brake: 0.4, steer: 0, handbrake: false };
        } else if (racer.isPlayer && this.racePhase === 'racing') {
          input = playerInput;
        } else if (racer.ai) {
          input = racer.ai.computeInput(
            racer.physics,
            allPhysics,
            this.track,
            this.settings.difficulty,
            subDt,
          );
        } else {
          // Player car smoothly coasts after finish
          input = { throttle: 0, brake: 0.35, steer: 0, handbrake: false };
        }

        // Subtle AI difficulty speed multiplier
        const speedMul = racer.isPlayer
          ? 1.0
          : this.settings.difficulty === 'easy'
            ? 0.88
            : this.settings.difficulty === 'hard'
              ? 1.04
              : 0.96;

        stepVehiclePhysics(
          racer.physics,
          input,
          this.track,
          this.activeEnv.colliders,
          subDt,
          speedMul,
        );
      }

      const collisionImpact = resolveVehicleCollisions(allPhysics);
      if (collisionImpact > 3.5) {
        if (this.impactAudioCooldown <= 0) {
          this.audio.playCollision('car', Math.min(1, collisionImpact / 14));
          this.impactAudioCooldown = 0.14;
        }
        if (player) this.racingCamera.addTrauma(Math.min(0.45, collisionImpact / 20));
        for (const racer of this.racers) {
          if (racer.physics.speed > 2.5) {
            racer.effects.triggerCollisionBurst(collisionImpact);
          }
        }
      }
    }

    // Update WebGPU compute wake field + living environment (wind, sky/clouds, grass flattening, puddle splashes)
    updateComputeWakeField();
    const focusPos = player
      ? new Vector3(player.physics.position.x, player.physics.position.y, player.physics.position.z)
      : camPos;
    if (player) {
      this.racingCamera.updateChase(player.physics, this.track, dt);
    }
    this.scene.updateTransformMatrix();
    const envRes = this.activeEnv.update(
      dt,
      this.elapsedTotalSec,
      focusPos,
      this.racingCamera.camera.position,
      getVehicleEnvStates(),
    );

    if (player) {
      for (const sp of envRes.splashes) {
        const dPlayer = Math.hypot(
          sp.splashX - player.physics.position.x,
          sp.splashZ - player.physics.position.z,
        );
        if (dPlayer < 12) {
          this.audio.playWaterSplash(sp.intensity * (1 - dPlayer / 14));
        }
      }
    }

    // Sync 3D visuals, wind-reactive particles, progress & audio
    for (const racer of this.racers) {
      const braking = racer.isPlayer && playerInput.brake > 0.1;
      syncVehicleRig(racer.rig, racer.physics, braking, this.elapsedTotalSec);
      racer.effects.update(
        racer.physics,
        this.settings.graphicsQuality,
        this.isSoftwareGl,
        envRes.wind,
      );

      if (racer.isPlayer) {
        if (racer.physics.landingImpact > 0.25) {
          this.audio.playCollision('landing', racer.physics.landingImpact * 0.75);
          this.racingCamera.addTrauma(racer.physics.landingImpact * 0.38);
          racer.physics.landingImpact = 0;
        }
        if (racer.physics.obstacleImpact > 0.16 && this.impactAudioCooldown <= 0) {
          this.audio.playCollision(
            'obstacle',
            racer.physics.obstacleImpact,
            racer.physics.obstacleImpactKind,
          );
          this.racingCamera.addTrauma(racer.physics.obstacleImpact * 0.42);
          racer.effects.triggerCollisionBurst(racer.physics.obstacleImpact * 10);
          racer.physics.obstacleImpact = 0;
          this.impactAudioCooldown = 0.16;
        }
        if (racer.physics.wallImpact > 0.16 && this.impactAudioCooldown <= 0) {
          this.audio.playCollision('wall', racer.physics.wallImpact);
          this.racingCamera.addTrauma(racer.physics.wallImpact * 0.28);
          racer.physics.wallImpact = 0;
          this.impactAudioCooldown = 0.16;
        }
      }

      if (this.racePhase === 'racing') {
        const res = this.raceManager.updateRacer(racer.physics, this.raceElapsedMs);
        if (racer.isPlayer) {
          if (res.checkpointReached) {
            this.checkpointBanner = 'Checkpoint';
            this.bannerTimer = 1.1;
          }
          if (res.lapCompleted && !res.raceFinished) {
            const pRaceState = this.raceManager.racers.get('player');
            this.lapBanner = `Lap ${pRaceState?.currentLap ?? 2} / ${this.track.definition.laps}`;
            this.bannerTimer = 2.0;
            this.audio.playLapChime();
          }
          if (res.raceFinished) {
            this.finishRace();
          }
        }
      }
    }

    this.raceManager.computeStandings();

    if (player) {
      this.audio.updateVehicleAudio(
        player.physics,
        this.racePhase === 'racing' ? playerInput.throttle : 0,
      );
      this.audio.updateEnvironmentAudio(dt, envRes.wind, focusPos);
    }

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.065) {
      this.hudEmitAccum = 0;
      this.emitHUD(false);
    }
  }

  private finishRace(): void {
    this.racePhase = 'finished';
    this.audio.setRaceActive(false);
    this.audio.playFinishFanfare();
    const standings = this.raceManager.computeStandings();
    // Estimate finish times for AI opponents still on track so Results table is complete
    standings.forEach((r) => {
      if (!r.finished) {
        const remainingMeters = Math.max(
          10,
          this.track.definition.laps * this.track.totalLength - r.totalProgress,
        );
        r.finishTimeMs = this.raceElapsedMs + (remainingMeters / 26) * 1000;
      }
    });
    standings.sort((a, b) => a.finishTimeMs - b.finishTimeMs);
    standings.forEach((r, i) => {
      r.position = i + 1;
    });

    this.emitHUD(true);
    this.setScreenState('gameover');
  }

  private emitHUD(force: boolean): void {
    void force;
    const player = this.getPlayerRacer();
    if (!player) return;

    const pRace = this.raceManager.racers.get('player');
    const standings = this.raceManager.computeStandings();

    // Scale world units/s to believable RC scale display KM/H (top ~85 km/h for fast 1:10 brushless RC)
    const speedKmh = Math.round(player.physics.speed * 2.25);
    const rpmRatio = Math.min(1, player.physics.speed / player.physics.spec.maxSpeed);

    const hud: RaceHUDData = {
      phase: this.racePhase,
      countdownValue: Math.max(0, Math.ceil(this.countdownTimer)),
      position: pRace?.position ?? 1,
      totalRacers: this.racers.length,
      lap: pRace?.currentLap ?? 1,
      totalLaps: this.track.definition.laps,
      raceTimeMs: this.raceElapsedMs,
      currentLapTimeMs: Math.max(0, this.raceElapsedMs - (pRace?.lapStartTimeMs ?? 0)),
      bestLapMs: pRace?.bestLapMs ?? null,
      speedKmh,
      rpmRatio,
      surface: player.physics.currentSurface,
      airborne: !player.physics.grounded && player.physics.airborneTime > 0.12,
      drifting: player.physics.slipRatio > 0.28 && player.physics.speed > 6,
      wrongWay: pRace?.wrongWay ?? false,
      cameraMode: this.racingCamera.mode,
      checkpointBanner: this.checkpointBanner,
      lapBanner: this.lapBanner,
      racers: this.racers.map((r) => ({
        id: r.id,
        x: r.physics.position.x,
        z: r.physics.position.z,
        isPlayer: r.isPlayer,
        color: r.paint.primaryHex,
      })),
      standings: standings.map((s) => ({ ...s, lapTimesMs: [...s.lapTimesMs] })),
    };

    this.callbacks.onHUDUpdate(hud);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.keysHeld.add(e.code);

    if (e.repeat) return;

    if (e.code === 'F9') {
      e.preventDefault();
      void import('@babylonjs/inspector').then(() => {
        if (this.disposed) return;
        if (this.scene.debugLayer.isVisible()) {
          this.scene.debugLayer.hide();
        } else {
          void this.scene.debugLayer.show({ embedMode: true });
        }
      });
      return;
    }

    if (this.screenState === 'playing') {
      if (e.code === 'KeyC') {
        this.cycleCamera();
      } else if (e.code === 'KeyR') {
        this.resetPlayerVehicle();
      } else if (e.code === 'Escape' || e.code === 'KeyP') {
        this.pauseRace();
      } else if (e.code === 'KeyM') {
        this.updateSettings({ ...this.settings, muted: !this.settings.muted });
      }
    } else if (this.screenState === 'paused') {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        this.resumeRace();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  private onBlur = (): void => {
    this.keysHeld.clear();
    this.touchInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) {
      this.keysHeld.clear();
    }
  };

  private onResize = (): void => {
    this.engine.resize();
  };

  private bindEvents(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.onBlur);
      window.addEventListener('resize', this.onResize);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    const gpuDevice = (this.engine as unknown as { _device?: GPUDevice })._device;
    if (gpuDevice?.lost) {
      void gpuDevice.lost.then((info) => {
        if (!this.disposed) {
          this.callbacks.onDeviceLost?.(info.message || 'WebGPU graphics device was lost.');
        }
      });
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
      window.removeEventListener('resize', this.onResize);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.clearRacers();
    this.activeEnv?.dispose();
    this.computeField.dispose();
    this.assets.dispose();
    this.audio.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}
