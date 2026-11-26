import { AbstractMesh, Engine, Logger, WebGPUEngine, Scene, ShadowGenerator, Vector3 } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import '@babylonjs/core/Engines/WebGPU/webgpuShaderProcessorsGLSL';
import { AssetManager } from './AssetManager';
import { FOREST_RUSH_TRACK } from '../levels/forestRush';
import { METRO_MINI_PRIX_TRACK } from '../levels/cityStreet';
import { SCHOOL_YARD_TRACK } from '../levels/schoolYard';
import { createTrackFromDefinition, GeneratedTrack } from '../tracks/TrackGenerator';
import { PAINT_OPTIONS, VEHICLE_SPECS } from '../tracks/TrackConfig';
import { ActiveEnvironment, EnvironmentManager } from '../environments/EnvironmentManager';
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
  RaceHUDData,
  VehicleArchetypeId,
  VehicleInput,
  VehiclePhysicsState,
} from '../types/game';

export interface GameCallbacks {
  onScreenChange: (screen: GameScreenState) => void;
  onHUDUpdate: (hud: RaceHUDData) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onWebGLContextLost?: (lost: boolean) => void;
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

function detectSoftwareWebGL(): boolean {
  try {
    if (typeof navigator !== 'undefined' && navigator.webdriver) return true;
    if (typeof document === 'undefined') return false;
    const scratch = document.createElement('canvas');
    const gl =
      (scratch.getContext('webgl2') as WebGLRenderingContext | null) ||
      (scratch.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return false;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '');
      if (/SwiftShader|llvmpipe|Software|Mesa/i.test(renderer)) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

async function canUseWebGPU(canvas: HTMLCanvasElement): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
      return false;
    }
    if (typeof document === 'undefined') return false;

    // Verify canvas element supports webgpu context
    if (typeof canvas.getContext !== 'function') return false;
    const testCanvas = document.createElement('canvas');
    if (!testCanvas.getContext || !testCanvas.getContext('webgpu')) {
      return false;
    }

    // Check adapter availability
    const adapter =
      (await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })) ||
      (await navigator.gpu.requestAdapter());
    if (!adapter) return false;

    // Validate that device creation is permitted and hardware limits are supported
    const testDevice = await adapter.requestDevice();
    if (!testDevice) return false;
    testDevice.destroy();

    return true;
  } catch {
    return false;
  }
}

export class Game {
  private canvas: HTMLCanvasElement;
  private engine: Engine | WebGPUEngine;
  private scene: Scene;
  private assets: AssetManager;
  private envManager: EnvironmentManager;
  private activeEnv!: ActiveEnvironment;
  private shadowGenerator: ShadowGenerator | null = null;
  private racingCamera: RacingCamera;
  public readonly audio: AudioManager;
  private callbacks: GameCallbacks;

  public selectedEnvironment: 'forest' | 'city' | 'school' = 'forest';
  public readonly isSoftwareGl: boolean;
  public track: GeneratedTrack;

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
  private swTimer: number | null = null;
  private swRaf: number | null = null;
  private disposed = false;

  public static async create(
    canvas: HTMLCanvasElement,
    initialSettings: GameSettings,
    callbacks: GameCallbacks,
  ): Promise<Game> {
    const isSoftwareGl = detectSoftwareWebGL();
    let engine: Engine | WebGPUEngine;
    let actualCanvas = canvas;

    const webgpuSupported = !isSoftwareGl && (await canUseWebGPU(canvas));

    if (webgpuSupported) {
      const origError = Logger.Error;
      try {
        Logger.Error = () => {};
        const webgpuEngine = new WebGPUEngine(actualCanvas, {
          adaptToDeviceRatio: true,
          antialias: true,
          powerPreference: 'high-performance',
        });
        await webgpuEngine.initAsync();
        Logger.Error = origError;
        engine = webgpuEngine;
      } catch (err) {
        Logger.Error = origError;
        console.warn('WebGPUEngine initialization failed, falling back to WebGL 2:', err);
        const parent = actualCanvas.parentElement;
        if (parent) {
          const freshCanvas = actualCanvas.cloneNode(false) as HTMLCanvasElement;
          parent.replaceChild(freshCanvas, actualCanvas);
          actualCanvas = freshCanvas;
        }
        try {
          engine = new Engine(actualCanvas, !isSoftwareGl, {
            preserveDrawingBuffer: false,
            stencil: true,
            antialias: !isSoftwareGl,
            powerPreference: 'high-performance',
          });
        } catch {
          const { NullEngine } = await import('@babylonjs/core');
          engine = new NullEngine() as unknown as Engine;
        }
      }
    } else {
      try {
        engine = new Engine(actualCanvas, !isSoftwareGl, {
          preserveDrawingBuffer: false,
          stencil: true,
          antialias: !isSoftwareGl,
          powerPreference: 'high-performance',
        });
      } catch {
        const { NullEngine } = await import('@babylonjs/core');
        engine = new NullEngine() as unknown as Engine;
      }
    }

    return new Game(actualCanvas, initialSettings, callbacks, engine, isSoftwareGl);
  }

  public getRenderingCanvas(): HTMLCanvasElement {
    return (this.engine.getRenderingCanvas() as HTMLCanvasElement) || this.canvas;
  }

  constructor(
    canvas: HTMLCanvasElement,
    initialSettings: GameSettings,
    callbacks: GameCallbacks,
    providedEngine?: Engine | WebGPUEngine,
    providedSoftwareGl?: boolean,
  ) {
    this.canvas = canvas;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;
    this.isSoftwareGl = providedSoftwareGl ?? detectSoftwareWebGL();

    if (providedEngine) {
      this.engine = providedEngine;
    } else {
      this.engine = new Engine(canvas, !this.isSoftwareGl, {
        preserveDrawingBuffer: false,
        stencil: true,
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
      });
    }
    this.applyHardwareScaling();

    this.scene = new Scene(this.engine);
    this.assets = new AssetManager(this.scene, this.isSoftwareGl);
    this.envManager = new EnvironmentManager();
    this.track = createTrackFromDefinition(FOREST_RUSH_TRACK);
    this.racingCamera = new RacingCamera(this.scene);
    this.audio = new AudioManager();
    this.audio.setVolume(this.settings.masterVolume);
    this.audio.setMuted(this.settings.muted);

    // Build initial Forest Rush environment & starting grid
    this.buildWorld();
    this.spawnRacers();
    this.bindEvents();

    // Ensure ParticleSystem / scene animation delta never returns 0 or explodes across slow frames
    Scene.MaxDeltaTime = this.isSoftwareGl ? 120 : 100;

    // Render loop: on software WebGL, pace with fenceSync afterDraw() gap so Chromium compositor never starves
    let prevTime = performance.now();
    const stepAndRender = () => {
      if (this.disposed) return;
      const now = performance.now();
      const rawDt = (now - prevTime) / 1000;
      prevTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), this.isSoftwareGl ? 0.12 : 0.05);
      const wallDt = Math.min(Math.max(rawDt, 0.001), 0.6);
      if (this.isSoftwareGl) {
        this.engine.beginFrame();
      }
      this.tick(dt, wallDt);
      this.scene.render();
      if (this.isSoftwareGl) {
        this.engine.endFrame();
      }
    };

    const afterDraw = (cb: () => void) => {
      const gl = (this.engine as unknown as { _gl?: WebGL2RenderingContext })._gl ?? null;
      if (!gl || typeof gl.fenceSync !== 'function') {
        this.swTimer = window.setTimeout(cb, 120);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.swTimer = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.swTimer = window.setTimeout(cb, 80);
        }
      };
      this.swTimer = window.setTimeout(poll, 5);
    };

    if (this.isSoftwareGl) {
      const tickSoftware = () => {
        if (this.disposed) return;
        this.swRaf = requestAnimationFrame(() => {
          stepAndRender();
          afterDraw(tickSoftware);
        });
      };
      tickSoftware();
    } else {
      this.engine.runRenderLoop(stepAndRender);
    }
  }

  public setEnvironment(envId: 'forest' | 'city' | 'school'): void {
    this.selectedEnvironment = envId;
    const def =
      envId === 'city'
        ? METRO_MINI_PRIX_TRACK
        : envId === 'school'
          ? SCHOOL_YARD_TRACK
          : FOREST_RUSH_TRACK;
    this.track = createTrackFromDefinition(def);
    this.buildWorld();
    this.spawnRacers();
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
    this.activeEnv.setGarageDepthOfField?.(this.garageOpen);
    this.audio.setEnvironmentPreset(this.selectedEnvironment);
  }

  private applyHardwareScaling(): void {
    if (this.isSoftwareGl) {
      this.engine.setHardwareScalingLevel(2.0);
      return;
    }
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

    if (this.screenState === 'title') {
      if (this.garageOpen && player) {
        this.racingCamera.updateTurntable(player.physics, dt);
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

    // Update living environment (wind, sky/clouds, 3D grass flattening, puddle splashes)
    const focusPos = player
      ? new Vector3(player.physics.position.x, player.physics.position.y, player.physics.position.z)
      : camPos;
    if (player) {
      this.racingCamera.updateChase(player.physics, this.track, dt);
    }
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

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onWebGLContextLost?.(true);
  };

  private onContextRestored = (): void => {
    this.callbacks.onWebGLContextLost?.(false);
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
    if (this.canvas?.addEventListener) {
      this.canvas.addEventListener('webglcontextlost', this.onContextLost);
      this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.swTimer !== null && typeof clearTimeout !== 'undefined') clearTimeout(this.swTimer);
    if (this.swRaf !== null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.swRaf);
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onBlur);
      window.removeEventListener('resize', this.onResize);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.canvas?.removeEventListener) {
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    }

    this.clearRacers();
    this.activeEnv?.dispose();
    this.assets.dispose();
    this.audio.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}
