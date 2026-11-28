import {
  BaseTexture,
  Color3,
  DynamicTexture,
  Mesh,
  PBRMaterial,
  RawCubeTexture,
  RawTexture,
  Scene,
  SceneLoader,
  Texture,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import type { SkyAtmospherePreset } from '../environments/ProceduralSky';
import {
  createDefaultCloudShadowState,
  type CloudShadowUniformState,
} from '../environments/CloudShadowPlugin';
import type { WindUniformState } from '../environments/VegetationWindPlugin';
import type { GraphicsQuality } from '../types/game';
import { AssetRegistry, type AssetRegistryStats } from '../assets/AssetRegistry';
import {
  ProceduralTextureLibrary,
  createAtmosphereCubeTexture,
  createFoliageCutoutTextures,
  createGraphicAndParticleTextures,
  createNumberDecalTexture as buildNumberDecalTexture,
  generateAtmosphereCubeFaces,
  generateSurfaceTextureMaps,
  paintBannerCanvas,
  type SurfaceTextureKind,
  type SurfaceTextureMaps,
} from '../assets/ProceduralTextureLibrary';
import {
  ProceduralMaterialLibrary,
  type MaterialPresetOptions,
  type MaterialPresetType,
  type PBRMaterialCreateOptions,
} from '../assets/ProceduralMaterialLibrary';
import {
  ProceduralGeometryLibrary,
  type GeometryAssetId,
  type GeometryRequestOptions,
} from '../assets/ProceduralGeometryLibrary';
import {
  EffectsLibrary,
  type EffectPresetId,
  type WeatherPresetId,
} from '../assets/EffectsLibrary';

export {
  generateAtmosphereCubeFaces,
  generateSurfaceTextureMaps,
  type SurfaceTextureKind,
  type SurfaceTextureMaps,
  type MaterialPresetType,
  type GeometryAssetId,
  type EffectPresetId,
  type WeatherPresetId,
};

export interface AssetCoordinatorStats {
  registry: AssetRegistryStats;
  effects: ReturnType<EffectsLibrary['getStats']>;
}

/**
 * Central Asset Library Coordinator.
 * Delegates procedural generation to dedicated Texture, Material, Geometry, and Effects modules
 * backed by AssetRegistry caching, sharing, quality scaling, and lifecycle disposal.
 */
export class AssetManager {
  public readonly scene: Scene;
  private readonly isSoftwareGl: boolean;
  private readonly defaultQuality: GraphicsQuality;

  public readonly registry: AssetRegistry;
  public readonly textureLibrary: ProceduralTextureLibrary;
  public readonly materialLibrary: ProceduralMaterialLibrary;
  public readonly geometryLibrary: ProceduralGeometryLibrary;
  public readonly effectsLibrary: EffectsLibrary;

  // Persistent shared uniform states mutated in-place by active environment so cached materials never go stale across track switches
  public readonly sharedWind: WindUniformState;
  public readonly sharedCloudShadow: CloudShadowUniformState;

  private envCubeCache: Partial<Record<SkyAtmospherePreset, RawCubeTexture>> = {};
  public envCubeTex!: RawCubeTexture;

  public dirtAlbedo!: RawTexture;
  public dirtNormal!: RawTexture;
  public dirtOrm!: RawTexture;

  public asphaltAlbedo!: RawTexture;
  public asphaltNormal!: RawTexture;
  public asphaltOrm!: RawTexture;

  public concreteAlbedo!: RawTexture;
  public concreteNormal!: RawTexture;
  public concreteOrm!: RawTexture;

  public woodAlbedo!: RawTexture;
  public woodNormal!: RawTexture;
  public woodOrm!: RawTexture;

  public gravelAlbedo!: RawTexture;
  public gravelNormal!: RawTexture;
  public gravelOrm!: RawTexture;

  public mudAlbedo!: RawTexture;
  public mudNormal!: RawTexture;
  public mudOrm!: RawTexture;

  public terrainAlbedo!: RawTexture;
  public terrainNormal!: RawTexture;
  public terrainOrm!: RawTexture;

  public barkAlbedo!: RawTexture;
  public barkNormal!: RawTexture;

  public rockAlbedo!: RawTexture;
  public rockNormal!: RawTexture;

  public tireTreadAlbedo!: RawTexture;
  public tireTreadNormal!: RawTexture;

  public carbonTex!: DynamicTexture;
  public checkeredTex!: DynamicTexture;
  public bannerTex!: DynamicTexture;
  public sponsorTex!: DynamicTexture;
  public chevronTex!: DynamicTexture;
  public waterTex!: DynamicTexture;
  public waterNormalTex!: RawTexture;
  public puddleTex!: DynamicTexture;

  public pineBranchTex!: DynamicTexture;
  public leafClusterTex!: DynamicTexture;
  public fernFrondTex!: DynamicTexture;
  public grassTuftTex!: DynamicTexture;

  public grass005Albedo!: Texture;
  public grass005Normal!: Texture;
  public grass005Roughness!: Texture;
  public grass005Ao!: Texture;

  public foliage001Albedo!: Texture;
  public foliage001Normal!: Texture;
  public foliage001Roughness!: Texture;
  public foliage001Opacity!: Texture;

  public bark012Albedo!: Texture;
  public bark012Normal!: Texture;
  public bark012Roughness!: Texture;
  public bark012Ao!: Texture;

  public leafSet001Albedo!: Texture;
  public leafSet001Normal!: Texture;
  public leafSet001Roughness!: Texture;
  public leafSet001Opacity!: Texture;

  public pineNeedles001Albedo!: Texture;
  public pineNeedles001Normal!: Texture;
  public pineNeedles001Roughness!: Texture;
  public pineNeedles001Opacity!: Texture;

  public particleSoftTex!: DynamicTexture;
  public particleDustTex!: DynamicTexture;
  public particleSmokeTex!: DynamicTexture;
  public particleGravelTex!: DynamicTexture;
  public particleMudTex!: DynamicTexture;
  public particleLeafTex!: DynamicTexture;
  public particleWaterTex!: DynamicTexture;
  public contactShadowTex!: DynamicTexture;

  constructor(scene: Scene, isSoftwareGl = false, quality?: GraphicsQuality) {
    this.scene = scene;
    this.isSoftwareGl = isSoftwareGl;
    this.defaultQuality = quality ?? (isSoftwareGl ? 'low' : 'high');

    this.sharedWind = {
      timeSec: 0,
      windVec: new Vector3(0.45, 0.55, 0.25),
    };
    this.sharedCloudShadow = createDefaultCloudShadowState(isSoftwareGl || this.defaultQuality === 'low');

    this.registry = new AssetRegistry();
    this.textureLibrary = new ProceduralTextureLibrary(scene, this.registry, isSoftwareGl);
    this.materialLibrary = new ProceduralMaterialLibrary(scene, this.registry, this.textureLibrary, isSoftwareGl);
    this.geometryLibrary = new ProceduralGeometryLibrary(scene, this.registry, isSoftwareGl);

    this.initCoreTextures();

    this.effectsLibrary = new EffectsLibrary(
      scene,
      this.registry,
      this.textureLibrary,
      {
        soft: this.particleSoftTex,
        dust: this.particleDustTex,
        smoke: this.particleSmokeTex,
        gravel: this.particleGravelTex,
        mud: this.particleMudTex,
        leaf: this.particleLeafTex,
        water: this.particleWaterTex,
      },
      isSoftwareGl,
    );
  }

  private initCoreTextures(): void {
    const texQuality = this.isSoftwareGl ? 'low' : this.defaultQuality;

    const dirt = this.textureLibrary.getSurfaceMaps('dirt', { quality: texQuality });
    this.dirtAlbedo = dirt.albedo;
    this.dirtNormal = dirt.normal;
    this.dirtOrm = dirt.orm;

    const asphalt = this.textureLibrary.getSurfaceMaps('asphalt', { quality: texQuality });
    this.asphaltAlbedo = asphalt.albedo;
    this.asphaltNormal = asphalt.normal;
    this.asphaltOrm = asphalt.orm;

    const concrete = this.textureLibrary.getSurfaceMaps('concrete', { quality: texQuality });
    this.concreteAlbedo = concrete.albedo;
    this.concreteNormal = concrete.normal;
    this.concreteOrm = concrete.orm;

    const wood = this.textureLibrary.getSurfaceMaps('wood', { quality: texQuality });
    this.woodAlbedo = wood.albedo;
    this.woodNormal = wood.normal;
    this.woodOrm = wood.orm;

    const gravel = this.textureLibrary.getSurfaceMaps('gravel', { quality: texQuality });
    this.gravelAlbedo = gravel.albedo;
    this.gravelNormal = gravel.normal;
    this.gravelOrm = gravel.orm;

    const mud = this.textureLibrary.getSurfaceMaps('mud', { quality: texQuality });
    this.mudAlbedo = mud.albedo;
    this.mudNormal = mud.normal;
    this.mudOrm = mud.orm;

    const terrain = this.textureLibrary.getSurfaceMaps('forestFloor', {
      quality: texQuality,
      uScale: 64,
      vScale: 64,
    });
    this.terrainAlbedo = terrain.albedo;
    this.terrainNormal = terrain.normal;
    this.terrainOrm = terrain.orm;

    const bark = this.textureLibrary.getBarkTextures();
    this.barkAlbedo = bark.albedo;
    this.barkNormal = bark.normal;

    const rock = this.textureLibrary.getSurfaceMaps('rock', { quality: 'low' });
    this.rockAlbedo = rock.albedo;
    this.rockNormal = rock.normal;

    const tire = this.textureLibrary.getTireTreadTextures();
    this.tireTreadAlbedo = tire.albedo;
    this.tireTreadNormal = tire.normal;

    const water = this.textureLibrary.getSurfaceMaps('water', {
      quality: 'low',
      uScale: 5,
      vScale: 2,
    });
    this.waterNormalTex = water.normal;

    const cutouts = createFoliageCutoutTextures(this.scene);
    this.pineBranchTex = this.textureLibrary.registerSingleTexture('cutout:pine', cutouts.pineBranchTex);
    this.leafClusterTex = this.textureLibrary.registerSingleTexture('cutout:leaf', cutouts.leafClusterTex);
    this.fernFrondTex = this.textureLibrary.registerSingleTexture('cutout:fern', cutouts.fernFrondTex);
    this.grassTuftTex = this.textureLibrary.registerSingleTexture('cutout:grass', cutouts.grassTuftTex);

    const grass005 = this.textureLibrary.getGrass005Textures(110, 110);
    this.grass005Albedo = grass005.albedo;
    this.grass005Normal = grass005.normal;
    this.grass005Roughness = grass005.roughness;
    this.grass005Ao = grass005.ao;

    const foliage001 = this.textureLibrary.getFoliage001Textures();
    this.foliage001Albedo = foliage001.albedo;
    this.foliage001Normal = foliage001.normal;
    this.foliage001Roughness = foliage001.roughness;
    this.foliage001Opacity = foliage001.opacity;

    const bark012 = this.textureLibrary.getBark012Textures(1, 1);
    this.bark012Albedo = bark012.albedo;
    this.bark012Normal = bark012.normal;
    this.bark012Roughness = bark012.roughness;
    this.bark012Ao = bark012.ao;

    const leafSet001 = this.textureLibrary.getLeafSet001Textures();
    this.leafSet001Albedo = leafSet001.albedo;
    this.leafSet001Normal = leafSet001.normal;
    this.leafSet001Roughness = leafSet001.roughness;
    this.leafSet001Opacity = leafSet001.opacity;

    const pineNeedles001 = this.textureLibrary.getPineNeedles001Textures();
    this.pineNeedles001Albedo = pineNeedles001.albedo;
    this.pineNeedles001Normal = pineNeedles001.normal;
    this.pineNeedles001Roughness = pineNeedles001.roughness;
    this.pineNeedles001Opacity = pineNeedles001.opacity;

    const graphics = createGraphicAndParticleTextures(this.scene);
    this.carbonTex = this.textureLibrary.registerSingleTexture('graphic:carbon', graphics.carbonTex);
    this.checkeredTex = this.textureLibrary.registerSingleTexture('graphic:checkered', graphics.checkeredTex);
    this.bannerTex = this.textureLibrary.registerSingleTexture('graphic:banner', graphics.bannerTex);
    this.sponsorTex = this.textureLibrary.registerSingleTexture('graphic:sponsor', graphics.sponsorTex);
    this.chevronTex = this.textureLibrary.registerSingleTexture('graphic:chevron', graphics.chevronTex);
    this.waterTex = this.textureLibrary.registerSingleTexture('graphic:waterStream', graphics.waterTex);
    this.puddleTex = this.textureLibrary.registerSingleTexture('graphic:puddle', graphics.puddleTex);
    this.particleSoftTex = graphics.particleSoftTex;
    this.particleDustTex = graphics.particleDustTex;
    this.particleSmokeTex = graphics.particleSmokeTex;
    this.particleGravelTex = graphics.particleGravelTex;
    this.particleMudTex = graphics.particleMudTex;
    this.particleLeafTex = graphics.particleLeafTex;
    this.particleWaterTex = graphics.particleWaterTex;
    this.contactShadowTex = this.textureLibrary.registerSingleTexture('graphic:contactShadow', graphics.contactShadowTex);

    this.setAtmospherePreset('forest', new Vector3(0.45, 0.78, 0.42));
  }

  public setAtmospherePreset(
    preset: SkyAtmospherePreset,
    sunDirToSky: Vector3,
    bannerPreset?: SkyAtmospherePreset | 'cascade',
  ): void {
    if (this.bannerTex) {
      paintBannerCanvas(this.bannerTex, bannerPreset ?? preset);
    }

    const cached = this.envCubeCache[preset];
    if (cached) {
      this.envCubeTex = cached;
      this.scene.environmentTexture = cached;
      this.scene.environmentIntensity = preset === 'city' ? 0.92 : 0.88;
      return;
    }

    const cube = createAtmosphereCubeTexture(
      this.scene,
      preset,
      { x: sunDirToSky.x, y: sunDirToSky.y, z: sunDirToSky.z },
      this.isSoftwareGl,
    );
    this.envCubeCache[preset] = cube;
    this.textureLibrary.registerSingleTexture(`envCube:${preset}`, cube);
    this.envCubeTex = cube;
    this.scene.environmentTexture = cube;
    this.scene.environmentIntensity = preset === 'city' ? 0.92 : 0.88;
  }

  public createNumberDecalTexture(numText: string, bgHex: string, fgHex: string): DynamicTexture {
    return this.registry.getOrCreate<DynamicTexture>(
      {
        category: 'texture',
        id: 'decal:number',
        variant: `${numText}_${bgHex}_${fgHex}`,
        pinned: true,
      },
      () => buildNumberDecalTexture(this.scene, numText, bgHex, fgHex),
    );
  }

  public createPBRMaterial(
    name: string,
    opts: PBRMaterialCreateOptions & {
      color?: Color3;
      albedoTex?: BaseTexture;
      bumpTex?: BaseTexture;
      metallicTex?: BaseTexture;
    },
  ): PBRMaterial {
    return this.materialLibrary.getOrCreatePBRMaterial(name, opts);
  }

  public getMaterialPreset(
    preset: MaterialPresetType,
    opts: MaterialPresetOptions = {},
  ): PBRMaterial {
    return this.materialLibrary.getPresetMaterial(preset, opts);
  }

  public getGeometry(id: GeometryAssetId, opts?: GeometryRequestOptions): Mesh {
    return this.geometryLibrary.getGeometry(id, opts);
  }

  public getStats(): AssetCoordinatorStats {
    return {
      registry: this.registry.getStats(),
      effects: this.effectsLibrary.getStats(),
    };
  }

  public async loadBlenderModel(rootUrl: string, sceneFilename: string) {
    return SceneLoader.ImportMeshAsync('', rootUrl, sceneFilename, this.scene);
  }

  public dispose(): void {
    this.effectsLibrary.disposeAll();
    this.registry.disposeAll();
    this.envCubeCache = {};
  }
}
