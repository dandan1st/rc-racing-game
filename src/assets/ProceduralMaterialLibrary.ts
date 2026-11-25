import {
  BaseTexture,
  Color3,
  PBRMaterial,
  Scene,
} from '@babylonjs/core';
import { DirtShaderPlugin, type GroundSurfaceMode as DirtSurfaceMode } from '../tracks/DirtShaderPlugin';
import {
  CloudShadowPlugin,
  type CloudShadowUniformState,
} from '../environments/CloudShadowPlugin';
import {
  VegetationWindPlugin,
  type WindUniformState,
} from '../environments/VegetationWindPlugin';
import type { GraphicsQuality } from '../types/game';
import type { AssetRegistry } from './AssetRegistry';
import type { ProceduralTextureLibrary, SurfaceTextureKind } from './ProceduralTextureLibrary';

export type MaterialPresetType =
  | 'dirt'
  | 'gravel'
  | 'asphalt'
  | 'mud'
  | 'grass'
  | 'soil'
  | 'rock'
  | 'wood'
  | 'metal'
  | 'concrete'
  | 'water'
  | 'sand'
  | 'forestFloor';

export interface PBRMaterialCreateOptions {
  color?: Color3;
  albedoTex?: BaseTexture;
  bumpTex?: BaseTexture;
  metallicTex?: BaseTexture;
  roughness?: number;
  metallic?: number;
  emissive?: Color3;
  alpha?: number;
  alphaCutout?: boolean;
  backFaceCulling?: boolean;
  bumpLevel?: number;
  dirtMode?: DirtSurfaceMode;
  cloudShadow?: CloudShadowUniformState;
  cloudShadowIntensity?: number;
  wind?: WindUniformState;
  windConfig?: {
    swayAmplitude: number;
    heightOrigin: number;
    flutterFreq: number;
  };
  variant?: string;
  quality?: GraphicsQuality;
  pinned?: boolean;
  cacheable?: boolean;
}

export interface MaterialPresetOptions {
  variant?: string;
  quality?: GraphicsQuality;
  tint?: Color3;
  roughness?: number;
  metallic?: number;
  emissive?: Color3;
  alpha?: number;
  backFaceCulling?: boolean;
  uScale?: number;
  vScale?: number;
  dirtMode?: DirtSurfaceMode | false;
  cloudShadow?: CloudShadowUniformState;
  cloudShadowIntensity?: number;
  wind?: WindUniformState;
  windConfig?: {
    swayAmplitude: number;
    heightOrigin: number;
    flutterFreq: number;
  };
  pinned?: boolean;
  tintSig?: string;
  emissiveSig?: string;
  dirtSig?: string | false;
  hasCloudShadow?: boolean;
  hasWind?: boolean;
}

interface PresetDefaults {
  surfaceKind: SurfaceTextureKind;
  color: [number, number, number];
  roughness: number;
  metallic: number;
  alpha?: number;
  bumpLevel?: number;
  defaultDirtMode?: DirtSurfaceMode;
}

const MATERIAL_PRESET_DEFAULTS: Record<MaterialPresetType, PresetDefaults> = {
  dirt: {
    surfaceKind: 'dirt',
    color: [1, 1, 1],
    roughness: 1.0,
    metallic: 0.0,
    defaultDirtMode: 'dirt',
  },
  gravel: {
    surfaceKind: 'gravel',
    color: [1, 1, 1],
    roughness: 1.0,
    metallic: 0.02,
    defaultDirtMode: 'gravel',
  },
  asphalt: {
    surfaceKind: 'asphalt',
    color: [1, 1, 1],
    roughness: 1.0,
    metallic: 0.03,
    defaultDirtMode: 'asphalt',
  },
  mud: {
    surfaceKind: 'mud',
    color: [1, 1, 1],
    roughness: 0.34,
    metallic: 0.04,
    defaultDirtMode: 'mud',
  },
  grass: {
    surfaceKind: 'grass',
    color: [0.9, 0.94, 0.86],
    roughness: 0.86,
    metallic: 0.0,
  },
  soil: {
    surfaceKind: 'soil',
    color: [0.92, 0.88, 0.84],
    roughness: 0.9,
    metallic: 0.0,
    defaultDirtMode: 'dirt',
  },
  rock: {
    surfaceKind: 'rock',
    color: [0.92, 0.9, 0.87],
    roughness: 0.88,
    metallic: 0.03,
  },
  wood: {
    surfaceKind: 'wood',
    color: [1, 1, 1],
    roughness: 1.0,
    metallic: 0.08,
    defaultDirtMode: 'wood',
  },
  metal: {
    surfaceKind: 'metal',
    color: [0.82, 0.85, 0.89],
    roughness: 0.36,
    metallic: 0.85,
  },
  concrete: {
    surfaceKind: 'concrete',
    color: [1, 1, 1],
    roughness: 1.0,
    metallic: 0.03,
    defaultDirtMode: 'concrete',
  },
  water: {
    surfaceKind: 'water',
    color: [0.85, 0.94, 0.98],
    roughness: 0.08,
    metallic: 0.05,
    alpha: 0.88,
    bumpLevel: 0.65,
  },
  sand: {
    surfaceKind: 'sand',
    color: [1, 0.96, 0.88],
    roughness: 0.86,
    metallic: 0.01,
  },
  forestFloor: {
    surfaceKind: 'forestFloor',
    color: [1, 1, 1],
    roughness: 1.0,
    metallic: 0.0,
    defaultDirtMode: 'forestFloor',
  },
};

export const CORE_MATERIAL_PRESETS: ReadonlyArray<MaterialPresetType> = [
  'dirt',
  'gravel',
  'asphalt',
  'mud',
  'grass',
  'soil',
  'rock',
  'wood',
  'metal',
  'concrete',
  'water',
  'sand',
];

function colorSig(c?: Color3): string {
  if (!c) return 'default';
  return `${c.r.toFixed(3)},${c.g.toFixed(3)},${c.b.toFixed(3)}`;
}

export class ProceduralMaterialLibrary {
  constructor(
    private readonly scene: Scene,
    private readonly registry: AssetRegistry,
    private readonly textures: ProceduralTextureLibrary,
    private readonly isSoftwareGl: boolean,
  ) {
    this.registerPresetFactories();
  }

  private registerPresetFactories(): void {
    const allTypes = Object.keys(MATERIAL_PRESET_DEFAULTS) as MaterialPresetType[];
    for (const preset of allTypes) {
      this.registry.registerFactory<PBRMaterial, MaterialPresetOptions>(
        'material',
        `preset:${preset}`,
        (desc) => {
          const opts = desc.params ?? {};
          const defaults = MATERIAL_PRESET_DEFAULTS[preset];
          const quality = (desc.quality as GraphicsQuality | undefined) ?? (this.isSoftwareGl ? 'low' : 'high');
          const maps = this.textures.getSurfaceMaps(defaults.surfaceKind, {
            quality,
            uScale: opts.uScale,
            vScale: opts.vScale,
            pinned: true,
          });
          const dirtMode =
            opts.dirtMode === false
              ? undefined
              : opts.dirtMode ?? defaults.defaultDirtMode;

          return this.buildPBRMaterialInstance(
            `${preset}_${desc.variant ?? 'default'}_mat`,
            {
              color:
                opts.tint ??
                new Color3(defaults.color[0], defaults.color[1], defaults.color[2]),
              albedoTex: maps.albedo,
              bumpTex: maps.normal,
              metallicTex: maps.orm,
              roughness: opts.roughness ?? defaults.roughness,
              metallic: opts.metallic ?? defaults.metallic,
              emissive: opts.emissive,
              alpha: opts.alpha ?? defaults.alpha,
              backFaceCulling: opts.backFaceCulling,
              bumpLevel: defaults.bumpLevel,
              dirtMode,
              cloudShadow: opts.cloudShadow,
              cloudShadowIntensity: opts.cloudShadowIntensity,
              wind: opts.wind,
              windConfig: opts.windConfig,
            },
          );
        },
      );
    }
  }

  public getPresetMaterial(
    preset: MaterialPresetType,
    opts: MaterialPresetOptions = {},
  ): PBRMaterial {
    const quality = opts.quality ?? (this.isSoftwareGl ? 'low' : 'high');
    const defaults = MATERIAL_PRESET_DEFAULTS[preset];
    const dirtMode =
      opts.dirtMode === false ? 'none' : opts.dirtMode ?? defaults.defaultDirtMode ?? 'none';

    return this.registry.getOrCreate<PBRMaterial, MaterialPresetOptions>({
      category: 'material',
      id: `preset:${preset}`,
      variant: opts.variant ?? 'default',
      quality,
      pinned: opts.pinned ?? true,
      params: {
        tintSig: colorSig(opts.tint),
        tint: opts.tint,
        roughness: opts.roughness ?? defaults.roughness,
        metallic: opts.metallic ?? defaults.metallic,
        emissiveSig: colorSig(opts.emissive),
        emissive: opts.emissive,
        alpha: opts.alpha ?? defaults.alpha ?? 1,
        backFaceCulling: opts.backFaceCulling ?? true,
        uScale: opts.uScale,
        vScale: opts.vScale,
        dirtMode: opts.dirtMode,
        dirtSig: dirtMode,
        hasCloudShadow: Boolean(opts.cloudShadow),
        cloudShadow: opts.cloudShadow,
        cloudShadowIntensity: opts.cloudShadowIntensity ?? 1.0,
        hasWind: Boolean(opts.wind && opts.windConfig),
        wind: opts.wind,
        windConfig: opts.windConfig,
      },
    });
  }

  public getOrCreatePBRMaterial(
    name: string,
    opts: PBRMaterialCreateOptions,
  ): PBRMaterial {
    if (opts.cacheable === false) {
      const mat = this.buildPBRMaterialInstance(name, opts);
      this.registry.registerExisting(
        {
          category: 'material',
          id: name,
          variant: opts.variant ?? `unique_${Date.now()}_${Math.random()}`,
          quality: opts.quality ?? 'default',
          pinned: false,
        },
        mat,
      );
      return mat;
    }

    return this.registry.getOrCreate<PBRMaterial>(
      {
        category: 'material',
        id: `custom:${name}`,
        variant: opts.variant ?? 'default',
        quality: opts.quality ?? (this.isSoftwareGl ? 'low' : 'high'),
        pinned: opts.pinned ?? true,
        params: {
          color: colorSig(opts.color),
          albedo: opts.albedoTex?.name ?? 'none',
          bump: opts.bumpTex?.name ?? 'none',
          metallicTex: opts.metallicTex?.name ?? 'none',
          roughness: opts.roughness ?? 0.65,
          metallic: opts.metallic ?? 0.04,
          emissive: colorSig(opts.emissive),
          alpha: opts.alpha ?? 1,
          alphaCutout: Boolean(opts.alphaCutout),
          backFaceCulling: opts.backFaceCulling ?? true,
          dirtMode: opts.dirtMode ?? 'none',
          hasCloudShadow: Boolean(opts.cloudShadow),
          cloudShadowIntensity: opts.cloudShadowIntensity ?? 1.0,
          windConfig: opts.windConfig ?? null,
        },
      },
      () => this.buildPBRMaterialInstance(name, opts),
    );
  }

  private buildPBRMaterialInstance(
    name: string,
    opts: PBRMaterialCreateOptions,
  ): PBRMaterial {
    const mat = new PBRMaterial(name, this.scene);
    mat.albedoColor = opts.color ? opts.color.clone() : Color3.White();
    if (opts.albedoTex) mat.albedoTexture = opts.albedoTex;
    if (opts.bumpTex) {
      mat.bumpTexture = opts.bumpTex;
      mat.bumpTexture.level = opts.bumpLevel ?? 0.85;
    }
    if (opts.metallicTex) {
      mat.metallicTexture = opts.metallicTex;
      mat.useRoughnessFromMetallicTextureAlpha = false;
      mat.useRoughnessFromMetallicTextureGreen = true;
      mat.useAmbientOcclusionFromMetallicTextureRed = true;
    }
    mat.roughness = opts.roughness ?? 0.65;
    mat.metallic = opts.metallic ?? 0.04;
    if (opts.emissive) mat.emissiveColor = opts.emissive.clone();
    if (opts.alphaCutout && opts.albedoTex) {
      mat.albedoTexture = opts.albedoTex;
      mat.useAlphaFromAlbedoTexture = true;
      mat.transparencyMode = PBRMaterial.MATERIAL_ALPHATEST;
      mat.alphaCutOff = 0.38;
      if (!this.isSoftwareGl) {
        mat.subSurface.isTranslucencyEnabled = true;
        mat.subSurface.translucencyIntensity = 0.35;
      } else {
        mat.maxSimultaneousLights = 2;
        mat.environmentIntensity = 0.55;
      }
    } else if (opts.alpha !== undefined && opts.alpha < 1) {
      mat.alpha = opts.alpha;
      mat.transparencyMode = PBRMaterial.MATERIAL_ALPHABLEND;
    }
    if (opts.backFaceCulling !== undefined) {
      mat.backFaceCulling = opts.backFaceCulling;
    }
    if (opts.dirtMode) {
      new DirtShaderPlugin(mat, opts.dirtMode);
    }
    if (opts.wind && opts.windConfig) {
      new VegetationWindPlugin(mat, opts.wind, opts.windConfig);
    }
    if (opts.cloudShadow) {
      new CloudShadowPlugin(mat, opts.cloudShadow, opts.cloudShadowIntensity ?? 1.0);
    }
    return mat;
  }
}
