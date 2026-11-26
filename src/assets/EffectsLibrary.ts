import {
  Color4,
  GPUParticleSystem,
  IParticleSystem,
  Matrix,
  ParticleSystem,
  Scene,
  Texture,
  Vector3,
} from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';
import type { AssetRegistry } from './AssetRegistry';
import type { ProceduralTextureLibrary } from './ProceduralTextureLibrary';

export type EffectPresetId =
  | 'dust'
  | 'dirt'
  | 'roadDust'
  | 'smoke'
  | 'gravel'
  | 'mud'
  | 'waterSplash'
  | 'grassLeaf'
  | 'pollen'
  | 'fallingLeaves'
  | 'streamMist'
  | 'insects'
  | 'weatherRain';

export type WeatherPresetId = 'clear' | 'breezy' | 'lightRain' | 'misty' | 'pollenDrift';

export interface EffectTextureBundle {
  soft: Texture;
  dust: Texture;
  smoke: Texture;
  gravel: Texture;
  mud: Texture;
  leaf: Texture;
  water: Texture;
}

export interface CreateEffectOptions {
  instanceName: string;
  preset: EffectPresetId;
  quality?: GraphicsQuality;
  capacityOverride?: number;
  allowGpu?: boolean;
  startImmediately?: boolean;
  emitter?: Vector3 | import('@babylonjs/core').AbstractMesh;
  startPositionFunction?: (
    worldMatrix: Matrix,
    positionToUpdate: Vector3,
    particle: unknown,
    isLocal: boolean,
  ) => void;
}

export interface EffectPresetConfig {
  textureKey: keyof EffectTextureBundle;
  baseCapacity: number;
  blendMode: number;
  color1: [number, number, number, number];
  color2: [number, number, number, number];
  colorDead: [number, number, number, number];
  minSize: number;
  maxSize: number;
  sizeGradients?: Array<[number, number]>;
  minLifeTime: number;
  maxLifeTime: number;
  minAngularSpeed?: number;
  maxAngularSpeed?: number;
  minInitialRotation?: number;
  maxInitialRotation?: number;
  gravity: [number, number, number];
  direction1?: [number, number, number];
  direction2?: [number, number, number];
  minEmitBox?: [number, number, number];
  maxEmitBox?: [number, number, number];
  minEmitPower: number;
  maxEmitPower: number;
  defaultEmitRate: number;
  isAnimationSheetEnabled?: boolean;
  spriteCellWidth?: number;
  spriteCellHeight?: number;
  startSpriteCellID?: number;
  endSpriteCellID?: number;
  spriteCellChangeSpeed?: number;
  spriteRandomStartCell?: boolean;
}

const EFFECT_PRESET_CONFIGS: Record<EffectPresetId, EffectPresetConfig> = {
  dust: {
    textureKey: 'dust',
    baseCapacity: 190,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.56, 0.41, 0.28, 0.56],
    color2: [0.68, 0.52, 0.36, 0.44],
    colorDead: [0.54, 0.42, 0.3, 0],
    minSize: 0.22,
    maxSize: 0.58,
    sizeGradients: [[0, 0.24], [0.45, 0.56], [1.0, 0.92]],
    minLifeTime: 0.38,
    maxLifeTime: 0.82,
    minAngularSpeed: -1.8,
    maxAngularSpeed: 1.8,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0, -1.85, 0],
    direction1: [-0.65, 0.35, -1.4],
    direction2: [0.65, 0.95, -2.8],
    minEmitPower: 0.55,
    maxEmitPower: 1.35,
    defaultEmitRate: 0,
    isAnimationSheetEnabled: true,
    spriteCellWidth: 128,
    spriteCellHeight: 128,
    startSpriteCellID: 0,
    endSpriteCellID: 15,
    spriteCellChangeSpeed: 1.4,
    spriteRandomStartCell: true,
  },
  dirt: {
    textureKey: 'dust',
    baseCapacity: 190,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.56, 0.41, 0.28, 0.56],
    color2: [0.68, 0.52, 0.36, 0.44],
    colorDead: [0.54, 0.42, 0.3, 0],
    minSize: 0.22,
    maxSize: 0.58,
    sizeGradients: [[0, 0.24], [0.45, 0.56], [1.0, 0.92]],
    minLifeTime: 0.38,
    maxLifeTime: 0.82,
    minAngularSpeed: -1.8,
    maxAngularSpeed: 1.8,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0, -1.85, 0],
    direction1: [-0.65, 0.35, -1.4],
    direction2: [0.65, 0.95, -2.8],
    minEmitPower: 0.55,
    maxEmitPower: 1.35,
    defaultEmitRate: 0,
    isAnimationSheetEnabled: true,
    spriteCellWidth: 128,
    spriteCellHeight: 128,
    startSpriteCellID: 0,
    endSpriteCellID: 15,
    spriteCellChangeSpeed: 1.4,
    spriteRandomStartCell: true,
  },
  roadDust: {
    textureKey: 'dust',
    baseCapacity: 110,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.72, 0.72, 0.74, 0.44],
    color2: [0.82, 0.82, 0.84, 0.34],
    colorDead: [0.68, 0.68, 0.7, 0],
    minSize: 0.18,
    maxSize: 0.44,
    minLifeTime: 0.28,
    maxLifeTime: 0.56,
    minAngularSpeed: -1.6,
    maxAngularSpeed: 1.6,
    gravity: [0, -1.5, 0],
    direction1: [-0.6, 0.3, -1.3],
    direction2: [0.6, 0.85, -2.4],
    minEmitPower: 0.55,
    maxEmitPower: 1.35,
    defaultEmitRate: 0,
    isAnimationSheetEnabled: true,
    spriteCellWidth: 128,
    spriteCellHeight: 128,
    startSpriteCellID: 0,
    endSpriteCellID: 15,
    spriteCellChangeSpeed: 1.2,
    spriteRandomStartCell: true,
  },
  smoke: {
    textureKey: 'smoke',
    baseCapacity: 95,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.95, 0.94, 0.93, 0.64],
    color2: [0.86, 0.85, 0.84, 0.5],
    colorDead: [0.85, 0.85, 0.85, 0],
    minSize: 0.24,
    maxSize: 0.68,
    sizeGradients: [[0, 0.26], [0.5, 0.64], [1.0, 0.98]],
    minLifeTime: 0.44,
    maxLifeTime: 0.92,
    minAngularSpeed: -2.2,
    maxAngularSpeed: 2.2,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0, 0.3, 0],
    direction1: [-0.6, 0.28, -1.2],
    direction2: [0.6, 0.8, -2.2],
    minEmitPower: 0.5,
    maxEmitPower: 1.2,
    defaultEmitRate: 0,
  },
  gravel: {
    textureKey: 'gravel',
    baseCapacity: 95,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.4, 0.35, 0.3, 0.95],
    color2: [0.58, 0.5, 0.42, 0.9],
    colorDead: [0.44, 0.38, 0.32, 0],
    minSize: 0.045,
    maxSize: 0.105,
    minLifeTime: 0.32,
    maxLifeTime: 0.62,
    minAngularSpeed: -9.5,
    maxAngularSpeed: 9.5,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0, -14.5, 0],
    direction1: [-1.0, 1.3, -1.8],
    direction2: [1.0, 2.7, -3.6],
    minEmitPower: 1.25,
    maxEmitPower: 2.6,
    defaultEmitRate: 0,
  },
  mud: {
    textureKey: 'mud',
    baseCapacity: 80,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.24, 0.17, 0.1, 0.96],
    color2: [0.36, 0.25, 0.16, 0.92],
    colorDead: [0.26, 0.18, 0.12, 0],
    minSize: 0.12,
    maxSize: 0.26,
    minLifeTime: 0.32,
    maxLifeTime: 0.68,
    minAngularSpeed: -7.0,
    maxAngularSpeed: 7.0,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0, -16.0, 0],
    direction1: [-2.1, 2.5, -2.2],
    direction2: [2.1, 4.8, 0.4],
    minEmitPower: 1.8,
    maxEmitPower: 4.0,
    defaultEmitRate: 0,
  },
  waterSplash: {
    textureKey: 'water',
    baseCapacity: 130,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.88, 0.96, 1.0, 0.62],
    color2: [0.94, 0.99, 1.0, 0.42],
    colorDead: [0.9, 0.98, 1.0, 0],
    minSize: 0.045,
    maxSize: 0.14,
    minLifeTime: 0.35,
    maxLifeTime: 0.7,
    minAngularSpeed: -3.0,
    maxAngularSpeed: 3.0,
    gravity: [0, -18.5, 0],
    direction1: [-2.0, 1.2, -2.6],
    direction2: [2.0, 2.6, -0.5],
    minEmitPower: 1.4,
    maxEmitPower: 3.0,
    defaultEmitRate: 0,
    isAnimationSheetEnabled: true,
    spriteCellWidth: 64,
    spriteCellHeight: 64,
    startSpriteCellID: 0,
    endSpriteCellID: 15,
    spriteCellChangeSpeed: 1.6,
    spriteRandomStartCell: true,
  },
  grassLeaf: {
    textureKey: 'leaf',
    baseCapacity: 85,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.26, 0.54, 0.2, 0.95],
    color2: [0.44, 0.66, 0.28, 0.9],
    colorDead: [0.24, 0.42, 0.18, 0],
    minSize: 0.12,
    maxSize: 0.28,
    minLifeTime: 0.34,
    maxLifeTime: 0.72,
    minAngularSpeed: -8.0,
    maxAngularSpeed: 8.0,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0, -7.5, 0],
    direction1: [-1.4, 1.6, -1.9],
    direction2: [1.4, 3.4, -3.6],
    minEmitPower: 1.3,
    maxEmitPower: 3.2,
    defaultEmitRate: 0,
  },
  pollen: {
    textureKey: 'soft',
    baseCapacity: 105,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.96, 0.92, 0.72, 0.38],
    color2: [0.84, 0.92, 0.76, 0.26],
    colorDead: [0.95, 0.95, 0.85, 0],
    minSize: 0.06,
    maxSize: 0.14,
    minLifeTime: 2.4,
    maxLifeTime: 4.8,
    gravity: [0.25, -0.05, 0.15],
    minEmitBox: [-24, 0.4, -24],
    maxEmitBox: [24, 8.5, 24],
    minEmitPower: 0.15,
    maxEmitPower: 0.45,
    defaultEmitRate: 22,
  },
  fallingLeaves: {
    textureKey: 'leaf',
    baseCapacity: 52,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.54, 0.64, 0.24, 0.88],
    color2: [0.76, 0.46, 0.18, 0.82],
    colorDead: [0.48, 0.34, 0.16, 0],
    minSize: 0.16,
    maxSize: 0.3,
    minLifeTime: 2.6,
    maxLifeTime: 5.0,
    minAngularSpeed: -2.8,
    maxAngularSpeed: 2.8,
    minInitialRotation: 0,
    maxInitialRotation: Math.PI * 2,
    gravity: [0.8, -1.5, 0.5],
    minEmitBox: [-26, 4.5, -26],
    maxEmitBox: [26, 12.5, 26],
    minEmitPower: 0.3,
    maxEmitPower: 1.0,
    defaultEmitRate: 14,
  },
  streamMist: {
    textureKey: 'dust',
    baseCapacity: 36,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.86, 0.93, 0.96, 0.15],
    color2: [0.78, 0.88, 0.92, 0.1],
    colorDead: [0.85, 0.92, 0.94, 0],
    minSize: 0.7,
    maxSize: 1.5,
    minLifeTime: 3.2,
    maxLifeTime: 6.2,
    gravity: [0.3, 0.14, 0.1],
    minEmitBox: [-34, 0.0, -6],
    maxEmitBox: [34, 0.45, 6],
    minEmitPower: 0.15,
    maxEmitPower: 0.4,
    defaultEmitRate: 8,
    isAnimationSheetEnabled: true,
    spriteCellWidth: 128,
    spriteCellHeight: 128,
    startSpriteCellID: 0,
    endSpriteCellID: 15,
    spriteCellChangeSpeed: 0.65,
    spriteRandomStartCell: true,
  },
  insects: {
    textureKey: 'soft',
    baseCapacity: 28,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.72, 0.76, 0.56, 0.62],
    color2: [0.54, 0.6, 0.44, 0.5],
    colorDead: [0.65, 0.68, 0.52, 0],
    minSize: 0.035,
    maxSize: 0.075,
    minLifeTime: 1.2,
    maxLifeTime: 2.4,
    gravity: [0.0, 0.12, 0.0],
    minEmitBox: [-16, 0.35, -16],
    maxEmitBox: [16, 2.4, 16],
    minEmitPower: 0.45,
    maxEmitPower: 1.2,
    defaultEmitRate: 9,
  },
  weatherRain: {
    textureKey: 'water',
    baseCapacity: 180,
    blendMode: ParticleSystem.BLENDMODE_STANDARD,
    color1: [0.8, 0.88, 0.96, 0.58],
    color2: [0.88, 0.94, 1.0, 0.44],
    colorDead: [0.85, 0.92, 0.98, 0],
    minSize: 0.06,
    maxSize: 0.12,
    minLifeTime: 0.75,
    maxLifeTime: 1.35,
    gravity: [-1.4, -22.0, -0.8],
    minEmitBox: [-28, 12, -28],
    maxEmitBox: [28, 20, 28],
    minEmitPower: 1.5,
    maxEmitPower: 3.2,
    defaultEmitRate: 0,
  },
};

export interface WeatherRates {
  pollenScale: number;
  leavesScale: number;
  mistScale: number;
  rainRate: number;
}

export function getWeatherPresetModifiers(preset: WeatherPresetId): WeatherRates {
  switch (preset) {
    case 'breezy':
      return { pollenScale: 1.15, leavesScale: 2.1, mistScale: 0.8, rainRate: 0 };
    case 'lightRain':
      return { pollenScale: 0.15, leavesScale: 0.65, mistScale: 1.9, rainRate: 95 };
    case 'misty':
      return { pollenScale: 0.4, leavesScale: 0.8, mistScale: 2.4, rainRate: 0 };
    case 'pollenDrift':
      return { pollenScale: 2.2, leavesScale: 1.2, mistScale: 0.9, rainRate: 0 };
    default:
      return { pollenScale: 1.0, leavesScale: 1.0, mistScale: 1.0, rainRate: 0 };
  }
}

export const ALL_EFFECT_PRESETS: ReadonlyArray<EffectPresetId> = Object.keys(
  EFFECT_PRESET_CONFIGS,
) as EffectPresetId[];

export class EffectsLibrary {
  private readonly activeSystems = new Set<IParticleSystem>();
  private createdCount = 0;
  private disposedCount = 0;

  constructor(
    private readonly scene: Scene,
    private readonly registry: AssetRegistry,
    private readonly _textures: ProceduralTextureLibrary,
    private readonly texBundle: EffectTextureBundle,
    private readonly isSoftwareGl: boolean,
  ) {
    // Pin shared effect sprite textures so effect disposal never drops them
    this.registry.registerExisting({ category: 'texture', id: 'fx:soft', pinned: true }, texBundle.soft);
    this.registry.registerExisting({ category: 'texture', id: 'fx:dust', pinned: true }, texBundle.dust);
    this.registry.registerExisting({ category: 'texture', id: 'fx:smoke', pinned: true }, texBundle.smoke);
    this.registry.registerExisting({ category: 'texture', id: 'fx:gravel', pinned: true }, texBundle.gravel);
    this.registry.registerExisting({ category: 'texture', id: 'fx:mud', pinned: true }, texBundle.mud);
    this.registry.registerExisting({ category: 'texture', id: 'fx:leaf', pinned: true }, texBundle.leaf);
    this.registry.registerExisting({ category: 'texture', id: 'fx:water', pinned: true }, texBundle.water);
  }

  public getQualityScale(quality: GraphicsQuality): number {
    if (this.isSoftwareGl) return 0.45;
    if (quality === 'low') return 0.55;
    if (quality === 'medium') return 0.85;
    if (quality === 'ultra') return 1.35;
    return 1.0;
  }

  public canUseGpuParticles(quality: GraphicsQuality, allowGpu?: boolean): boolean {
    if (!allowGpu || this.isSoftwareGl) return false;
    if (quality !== 'high' && quality !== 'ultra') return false;
    return typeof GPUParticleSystem !== 'undefined' && GPUParticleSystem.IsSupported;
  }

  public getPresetConfig(preset: EffectPresetId): EffectPresetConfig {
    return EFFECT_PRESET_CONFIGS[preset];
  }

  public createParticleSystem(opts: CreateEffectOptions): {
    system: IParticleSystem;
    isGpu: boolean;
  } {
    const cfg = EFFECT_PRESET_CONFIGS[opts.preset];
    const quality = opts.quality ?? (this.isSoftwareGl ? 'low' : 'high');
    const qScale = this.getQualityScale(quality);
    const capacity = Math.max(
      8,
      Math.round(opts.capacityOverride ?? cfg.baseCapacity * qScale),
    );

    const useGpu = this.canUseGpuParticles(quality, opts.allowGpu) && !opts.startPositionFunction;
    const ps: IParticleSystem = useGpu
      ? new GPUParticleSystem(opts.instanceName, { capacity }, this.scene)
      : new ParticleSystem(opts.instanceName, capacity, this.scene);

    ps.particleTexture = this.texBundle[cfg.textureKey];
    ps.blendMode = cfg.blendMode;
    if (cfg.isAnimationSheetEnabled) {
      ps.isAnimationSheetEnabled = true;
      ps.spriteCellWidth = cfg.spriteCellWidth ?? 128;
      ps.spriteCellHeight = cfg.spriteCellHeight ?? 128;
      ps.startSpriteCellID = cfg.startSpriteCellID ?? 0;
      ps.endSpriteCellID = cfg.endSpriteCellID ?? 15;
      ps.spriteCellChangeSpeed = cfg.spriteCellChangeSpeed ?? 1.0;
      if (cfg.spriteRandomStartCell !== undefined) {
        ps.spriteRandomStartCell = cfg.spriteRandomStartCell;
      }
    }
    if (opts.emitter) {
      ps.emitter = opts.emitter;
    }

    ps.color1 = new Color4(...cfg.color1);
    ps.color2 = new Color4(...cfg.color2);
    ps.colorDead = new Color4(...cfg.colorDead);
    ps.minSize = cfg.minSize;
    ps.maxSize = cfg.maxSize;
    if (cfg.sizeGradients && ps instanceof ParticleSystem) {
      for (const [t, sz] of cfg.sizeGradients) {
        ps.addSizeGradient(t, sz);
      }
    }
    ps.minLifeTime = cfg.minLifeTime;
    ps.maxLifeTime = cfg.maxLifeTime;
    if (cfg.minAngularSpeed !== undefined) ps.minAngularSpeed = cfg.minAngularSpeed;
    if (cfg.maxAngularSpeed !== undefined) ps.maxAngularSpeed = cfg.maxAngularSpeed;
    if (cfg.minInitialRotation !== undefined) ps.minInitialRotation = cfg.minInitialRotation;
    if (cfg.maxInitialRotation !== undefined) ps.maxInitialRotation = cfg.maxInitialRotation;

    ps.gravity = new Vector3(...cfg.gravity);
    const pSys = ps as ParticleSystem;
    if (cfg.direction1) pSys.direction1 = new Vector3(...cfg.direction1);
    if (cfg.direction2) pSys.direction2 = new Vector3(...cfg.direction2);
    if (cfg.minEmitBox) pSys.minEmitBox = new Vector3(...cfg.minEmitBox);
    if (cfg.maxEmitBox) pSys.maxEmitBox = new Vector3(...cfg.maxEmitBox);
    ps.minEmitPower = cfg.minEmitPower;
    ps.maxEmitPower = cfg.maxEmitPower;
    ps.emitRate = cfg.defaultEmitRate > 0 ? Math.round(cfg.defaultEmitRate * qScale) : 0;
    ps.updateSpeed = 1 / 60;

    if (opts.startPositionFunction && ps instanceof ParticleSystem) {
      ps.startPositionFunction = opts.startPositionFunction as ParticleSystem['startPositionFunction'];
    }

    if (opts.startImmediately !== false) {
      ps.start();
    }

    this.activeSystems.add(ps);
    this.createdCount++;
    return { system: ps, isGpu: useGpu };
  }

  public disposeSystem(system: IParticleSystem | null | undefined): void {
    if (!system) return;
    if (this.activeSystems.has(system)) {
      this.activeSystems.delete(system);
      this.disposedCount++;
    }
    try {
      // Never dispose shared textures cached by AssetManager / ProceduralTextureLibrary
      system.dispose(false);
    } catch {
      // ignore double-dispose on scene teardown
    }
  }

  public disposeAll(): number {
    const count = this.activeSystems.size;
    for (const ps of Array.from(this.activeSystems)) {
      this.disposeSystem(ps);
    }
    return count;
  }

  public getActiveSystemCount(): number {
    return this.activeSystems.size;
  }

  public getStats(): {
    activeSystems: number;
    totalCreated: number;
    totalDisposed: number;
    gpuSupported: boolean;
  } {
    return {
      activeSystems: this.activeSystems.size,
      totalCreated: this.createdCount,
      totalDisposed: this.disposedCount,
      gpuSupported: typeof GPUParticleSystem !== 'undefined' && GPUParticleSystem.IsSupported,
    };
  }
}
