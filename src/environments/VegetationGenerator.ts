import {
  AbstractMesh,
  Color3,
  InstancedMesh,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { createSeededRandom } from '../assets/geometry/NatureGeometryBuilders';
import { AssetManager } from '../core/AssetManager';
import {
  type ClosestTrackSampleResult,
  createClosestSampleScratch,
  createTrackSampleScratch,
  GeneratedTrack,
} from '../tracks/TrackGenerator';
import { WindUniformState } from './VegetationWindPlugin';
import { CloudShadowUniformState } from './CloudShadowPlugin';
import { evaluateForestTerrainHeight } from './TerrainGenerator';
import {
  CASCADE_STREAMS,
  CASCADE_WATERFALL,
  type CascadeHydrologySample,
  createCascadeHydrologyScratch,
  sampleCascadeHydrologyInto,
} from './CascadeHydrology';
import {
  DynamicThinInstancePool,
  getTreeLodThresholds,
  selectTreeLodWithHysteresis,
  type TreeLodThresholds,
  type TreeLodTier,
  type TreeSpeciesKind,
} from './TreeLod';
import type { GraphicsQuality, ObstacleCollider, TrackSample } from '../types/game';

export interface TreeLodRuntimeStats {
  lod0: number;
  lod1: number;
  lod2: number;
  activeTreeDrawBatches: number;
  treeShadowCasters: number;
}

export interface VegetationResult {
  root: TransformNode;
  colliders: ObstacleCollider[];
  swayingFoliage: TransformNode[];
  treeMeshes: AbstractMesh[];
  treeCount: number;
  lodCounts: [number, number, number];
  activeShadowCasterCount: number;
  buildDurationMs?: number;
  update: (cameraPos: { x: number; y: number; z: number }) => boolean;
  getLodStats: () => TreeLodRuntimeStats;
  dispose: () => void;
}

class SpatialSpacingHash {
  private readonly invCell: number;
  private readonly minDistSq: number;
  private readonly cells = new Map<number, number[]>();
  private readonly xs: number[] = [];
  private readonly zs: number[] = [];

  constructor(cellSize: number, minDistSq: number) {
    this.invCell = 1 / cellSize;
    this.minDistSq = minDistSq;
  }

  public isTooClose(x: number, z: number): boolean {
    const cx = Math.floor(x * this.invCell);
    const cz = Math.floor(z * this.invCell);
    const minSq = this.minDistSq;
    for (let dz = -1; dz <= 1; dz++) {
      const rowKey = (cz + dz + 512) * 1024;
      for (let dx = -1; dx <= 1; dx++) {
        const list = this.cells.get(rowKey + (cx + dx + 512));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          const px = x - this.xs[idx];
          const pz = z - this.zs[idx];
          if (px * px + pz * pz < minSq) return true;
        }
      }
    }
    return false;
  }

  public add(x: number, z: number): void {
    const idx = this.xs.length;
    this.xs.push(x);
    this.zs.push(z);
    const cx = Math.floor(x * this.invCell);
    const cz = Math.floor(z * this.invCell);
    const key = (cz + 512) * 1024 + (cx + 512);
    let list = this.cells.get(key);
    if (!list) {
      list = [];
      this.cells.set(key, list);
    }
    list.push(idx);
  }
}

export interface ParkFoliageOptions {
  preset: 'city' | 'school';
  seed: number;
  treeCount: number;
  shrubCount: number;
  minRoadClearance: number;
  maxRoadDistance: number;
  maxArenaRadius: number;
  evaluateGroundY: (
    x: number,
    z: number,
    closestSample: TrackSample,
    absLat: number,
    halfW: number,
  ) => number;
}

function createSharedFoliageMaterials(
  assets: AssetManager,
  quality: GraphicsQuality,
  sharedWind: WindUniformState,
  cs: CloudShadowUniformState,
) {
  // LOD 0 materials: full differentiated wind (trunk/main-branch/small-branch, broadleaf flutter, pine needles)
  const barkMat = assets.createPBRMaterial('bark012SharedMat', {
    quality,
    albedoTex: assets.bark012Albedo,
    bumpTex: assets.bark012Normal,
    roughnessTex: assets.bark012Roughness,
    ambientTex: assets.bark012Ao,
    ambientStrength: 0.92,
    bumpLevel: 1.25,
    color: new Color3(0.96, 0.92, 0.86),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.14,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.056, heightOrigin: 0.0, flutterFreq: 1.6, partMode: 'wood' },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  // Static Bark012 material for deadwood props (stumps, fallen logs, exposed roots) — zero sway
  const barkStaticMat = assets.createPBRMaterial('bark012StaticMat', {
    quality,
    albedoTex: assets.bark012Albedo,
    bumpTex: assets.bark012Normal,
    roughnessTex: assets.bark012Roughness,
    ambientTex: assets.bark012Ao,
    ambientStrength: 0.92,
    bumpLevel: 1.25,
    color: new Color3(0.92, 0.88, 0.80),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.12,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const pineNeedleMat = assets.createPBRMaterial('pineNeedles001PineMat', {
    quality,
    albedoTex: assets.pineNeedles001Albedo,
    opacityTex: assets.pineNeedles001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.pineNeedles001Normal,
    roughnessTex: assets.pineNeedles001Roughness,
    bumpLevel: 0.95,
    color: new Color3(1.0, 1.02, 0.96),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.10,
    environmentIntensity: 0.32,
    alphaCutout: true,
    alphaCutOff: 0.26,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.28, 0.52, 0.14),
    subSurfaceIntensity: 0.28,
    treeFoliageMode: 'pine',
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.15, heightOrigin: -0.6, flutterFreq: 3.1, partMode: 'pineNeedles' },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const spruceNeedleMat = assets.createPBRMaterial('pineNeedles001SpruceMat', {
    quality,
    albedoTex: assets.pineNeedles001Albedo,
    opacityTex: assets.pineNeedles001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.pineNeedles001Normal,
    roughnessTex: assets.pineNeedles001Roughness,
    bumpLevel: 0.95,
    color: new Color3(0.95, 1.0, 1.0),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.10,
    environmentIntensity: 0.32,
    alphaCutout: true,
    alphaCutOff: 0.26,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.22, 0.48, 0.24),
    subSurfaceIntensity: 0.26,
    treeFoliageMode: 'spruce',
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.16, heightOrigin: -0.6, flutterFreq: 3.3, partMode: 'pineNeedles' },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafMat = assets.createPBRMaterial('leafSet001BroadleafMat', {
    quality,
    albedoTex: assets.leafSet001Albedo,
    opacityTex: assets.leafSet001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.leafSet001Normal,
    roughnessTex: assets.leafSet001Roughness,
    bumpLevel: 0.95,
    color: new Color3(1.04, 1.10, 0.88),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.12,
    environmentIntensity: 0.42,
    alphaCutout: true,
    alphaCutOff: 0.36,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.45, 0.72, 0.22),
    subSurfaceIntensity: 0.42,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.20, heightOrigin: -0.8, flutterFreq: 4.5, partMode: 'broadleaf' },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafWarmMat = assets.createPBRMaterial('leafSet001BroadleafWarmMat', {
    quality,
    albedoTex: assets.leafSet001Albedo,
    opacityTex: assets.leafSet001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.leafSet001Normal,
    roughnessTex: assets.leafSet001Roughness,
    bumpLevel: 0.95,
    color: new Color3(1.18, 0.98, 0.64),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.12,
    environmentIntensity: 0.42,
    alphaCutout: true,
    alphaCutOff: 0.36,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.62, 0.64, 0.20),
    subSurfaceIntensity: 0.42,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.20, heightOrigin: -0.8, flutterFreq: 4.5, partMode: 'broadleaf' },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  // LOD 1 materials: simplified single-wave wind (reduced vertex ALU cost)
  const barkLod1Mat = assets.createPBRMaterial('bark012Lod1Mat', {
    quality,
    albedoTex: assets.bark012Albedo,
    bumpTex: assets.bark012Normal,
    roughnessTex: assets.bark012Roughness,
    ambientTex: assets.bark012Ao,
    ambientStrength: 0.92,
    bumpLevel: 0.9,
    color: new Color3(0.96, 0.92, 0.86),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.13,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.04, heightOrigin: 0.0, flutterFreq: 1.2, partMode: 'wood', simplified: true },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const pineNeedleLod1Mat = assets.createPBRMaterial('pineNeedles001PineLod1Mat', {
    quality,
    albedoTex: assets.pineNeedles001Albedo,
    opacityTex: assets.pineNeedles001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.pineNeedles001Normal,
    roughnessTex: assets.pineNeedles001Roughness,
    bumpLevel: 0.6,
    color: new Color3(1.0, 1.02, 0.96),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.10,
    environmentIntensity: 0.32,
    alphaCutout: true,
    alphaCutOff: 0.28,
    backFaceCulling: false,
    twoSidedLighting: true,
    treeFoliageMode: 'pine',
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.12, heightOrigin: -0.6, flutterFreq: 2.0, partMode: 'pineNeedles', simplified: true },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const spruceNeedleLod1Mat = assets.createPBRMaterial('pineNeedles001SpruceLod1Mat', {
    quality,
    albedoTex: assets.pineNeedles001Albedo,
    opacityTex: assets.pineNeedles001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.pineNeedles001Normal,
    roughnessTex: assets.pineNeedles001Roughness,
    bumpLevel: 0.6,
    color: new Color3(0.95, 1.0, 1.0),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.10,
    environmentIntensity: 0.32,
    alphaCutout: true,
    alphaCutOff: 0.28,
    backFaceCulling: false,
    twoSidedLighting: true,
    treeFoliageMode: 'spruce',
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.13, heightOrigin: -0.6, flutterFreq: 2.0, partMode: 'pineNeedles', simplified: true },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafLod1Mat = assets.createPBRMaterial('leafSet001BroadleafLod1Mat', {
    quality,
    albedoTex: assets.leafSet001Albedo,
    opacityTex: assets.leafSet001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.leafSet001Normal,
    roughnessTex: assets.leafSet001Roughness,
    bumpLevel: 0.6,
    color: new Color3(1.04, 1.10, 0.88),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.11,
    environmentIntensity: 0.42,
    alphaCutout: true,
    alphaCutOff: 0.36,
    backFaceCulling: false,
    twoSidedLighting: true,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.15, heightOrigin: -0.8, flutterFreq: 2.2, partMode: 'broadleaf', simplified: true },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafWarmLod1Mat = assets.createPBRMaterial('leafSet001BroadleafWarmLod1Mat', {
    quality,
    albedoTex: assets.leafSet001Albedo,
    opacityTex: assets.leafSet001Opacity,
    opacityFromRGB: true,
    bumpTex: assets.leafSet001Normal,
    roughnessTex: assets.leafSet001Roughness,
    bumpLevel: 0.6,
    color: new Color3(1.18, 0.98, 0.64),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.11,
    environmentIntensity: 0.42,
    alphaCutout: true,
    alphaCutOff: 0.36,
    backFaceCulling: false,
    twoSidedLighting: true,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.15, heightOrigin: -0.8, flutterFreq: 2.2, partMode: 'broadleaf', simplified: true },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  // LOD 2 materials: static distant forest silhouette (zero vertex wind shader overhead)
  const barkLod2Mat = assets.createPBRMaterial('bark012Lod2Mat', {
    quality: 'low',
    albedoTex: assets.bark012Albedo,
    color: new Color3(0.95, 0.90, 0.84),
    roughness: 0.95,
    metallic: 0.0,
    specularIntensity: 0.15,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const pineNeedleLod2Mat = assets.createPBRMaterial('pineNeedles001PineLod2Mat', {
    quality: 'low',
    albedoTex: assets.pineNeedles001Albedo,
    opacityTex: assets.pineNeedles001Opacity,
    opacityFromRGB: true,
    color: new Color3(0.98, 1.0, 0.94),
    roughness: 0.94,
    metallic: 0.0,
    specularIntensity: 0.08,
    environmentIntensity: 0.34,
    alphaCutout: true,
    alphaCutOff: 0.15,
    backFaceCulling: false,
    twoSidedLighting: true,
    treeFoliageMode: 'pine',
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const spruceNeedleLod2Mat = assets.createPBRMaterial('pineNeedles001SpruceLod2Mat', {
    quality: 'low',
    albedoTex: assets.pineNeedles001Albedo,
    opacityTex: assets.pineNeedles001Opacity,
    opacityFromRGB: true,
    color: new Color3(0.93, 0.98, 0.98),
    roughness: 0.94,
    metallic: 0.0,
    specularIntensity: 0.08,
    environmentIntensity: 0.34,
    alphaCutout: true,
    alphaCutOff: 0.15,
    backFaceCulling: false,
    twoSidedLighting: true,
    treeFoliageMode: 'spruce',
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafLod2Mat = assets.createPBRMaterial('leafSet001BroadleafLod2Mat', {
    quality: 'low',
    albedoTex: assets.leafSet001Albedo,
    opacityTex: assets.leafSet001Opacity,
    opacityFromRGB: true,
    color: new Color3(1.0, 1.06, 0.84),
    roughness: 0.92,
    metallic: 0.0,
    specularIntensity: 0.10,
    environmentIntensity: 0.40,
    alphaCutout: true,
    alphaCutOff: 0.19,
    backFaceCulling: false,
    twoSidedLighting: true,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafWarmLod2Mat = assets.createPBRMaterial('leafSet001BroadleafWarmLod2Mat', {
    quality: 'low',
    albedoTex: assets.leafSet001Albedo,
    opacityTex: assets.leafSet001Opacity,
    opacityFromRGB: true,
    color: new Color3(1.14, 0.94, 0.60),
    roughness: 0.92,
    metallic: 0.0,
    specularIntensity: 0.10,
    environmentIntensity: 0.40,
    alphaCutout: true,
    alphaCutOff: 0.19,
    backFaceCulling: false,
    twoSidedLighting: true,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const fernMat = assets.createPBRMaterial('fernCutoutMat', {
    quality,
    albedoTex: assets.fernFrondTex,
    color: new Color3(0.90, 0.96, 0.82),
    roughness: 0.88,
    metallic: 0.0,
    specularIntensity: 0.10,
    alphaCutout: true,
    backFaceCulling: false,
    twoSidedLighting: true,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.24, heightOrigin: 0.0, flutterFreq: 5.0, partMode: 'herb' },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  return {
    barkMat,
    barkStaticMat,
    pineNeedleMat,
    spruceNeedleMat,
    broadleafMat,
    broadleafWarmMat,
    barkLod1Mat,
    pineNeedleLod1Mat,
    spruceNeedleLod1Mat,
    broadleafLod1Mat,
    broadleafWarmLod1Mat,
    barkLod2Mat,
    pineNeedleLod2Mat,
    spruceNeedleLod2Mat,
    broadleafLod2Mat,
    broadleafWarmLod2Mat,
    fernMat,
  };
}

type SharedFoliageMats = ReturnType<typeof createSharedFoliageMaterials>;

interface TreeInstanceRecord {
  x: number;
  y: number;
  z: number;
  species: TreeSpeciesKind;
  variantBit: number; // 0/1 trunk/warm flag
  currentLod: TreeLodTier;
  // Precomputed flat 16-float matrices packed per LOD tier for zero-allocation update()
  lod0TrunkOffset: number;
  lod0BoughShadowOffset: number;
  lod0BoughShadowCount: number;
  lod0BoughMidOffset: number;
  lod0BoughMidCount: number;
  lod0BoughTopOffset: number;
  lod0BoughTopCount: number;
  lod0SubOffset: number;
  lod0SubCount: number;
  lod1TrunkOffset: number;
  lod1BoughLowOffset: number;
  lod1BoughMidOffset: number;
  lod1BoughTopOffset: number;
  lod1SubOffset: number;
  lod1SubCount: number;
  lod2RootOffset: number;
}

class TreeLodController {
  private readonly records: TreeInstanceRecord[] = [];
  private readonly thresholds: TreeLodThresholds;
  private readonly pools: DynamicThinInstancePool[] = [];
  private readonly vdCache = new WeakMap<Mesh, VertexData>();

  // Flat matrix slabs populated during scene build (never allocated at runtime)
  private readonly matData: number[] = [];
  private matSlab = new Float32Array(0);
  private readonly tmpScale = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpMat = new Matrix();

  private pineCount = 0;
  private spruceCount = 0;
  private oakCount = 0;
  private oakAltCount = 0;
  private oakWarmCount = 0;

  // LOD 0 pools
  private pineTrunk0: DynamicThinInstancePool | null = null;
  private pineBoughShadow0: DynamicThinInstancePool | null = null;
  private pineBoughMid0: DynamicThinInstancePool | null = null;
  private pineBoughTop0: DynamicThinInstancePool | null = null;
  private spruceTrunk0: DynamicThinInstancePool | null = null;
  private spruceBoughShadow0: DynamicThinInstancePool | null = null;
  private spruceBoughUpper0: DynamicThinInstancePool | null = null;
  private oakTrunkA0: DynamicThinInstancePool | null = null;
  private oakTrunkB0: DynamicThinInstancePool | null = null;
  private oakCrown0: DynamicThinInstancePool | null = null;
  private oakCrownWarm0: DynamicThinInstancePool | null = null;
  private oakSub0: DynamicThinInstancePool | null = null;

  // LOD 1 pools
  private pineTrunk1: DynamicThinInstancePool | null = null;
  private pineBoughLow1: DynamicThinInstancePool | null = null;
  private pineBoughMid1: DynamicThinInstancePool | null = null;
  private pineBoughTop1: DynamicThinInstancePool | null = null;
  private spruceTrunk1: DynamicThinInstancePool | null = null;
  private spruceBough1: DynamicThinInstancePool | null = null;
  private spruceBoughTop1: DynamicThinInstancePool | null = null;
  private oakTrunk1: DynamicThinInstancePool | null = null;
  private oakCrown1: DynamicThinInstancePool | null = null;
  private oakCrownWarm1: DynamicThinInstancePool | null = null;

  // LOD 2 pools
  private pineTrunk2: DynamicThinInstancePool | null = null;
  private pineCanopy2: DynamicThinInstancePool | null = null;
  private spruceTrunk2: DynamicThinInstancePool | null = null;
  private spruceCanopy2: DynamicThinInstancePool | null = null;
  private oakTrunk2: DynamicThinInstancePool | null = null;
  private oakCanopy2: DynamicThinInstancePool | null = null;
  private oakCanopyWarm2: DynamicThinInstancePool | null = null;

  public readonly lodCounts: [number, number, number] = [0, 0, 0];
  public activeTreeDrawBatches = 0;
  public treeShadowCasters = 0;
  private finalized = false;

  constructor(
    private readonly scene: Scene,
    private readonly root: TransformNode,
    private readonly assets: AssetManager,
    private readonly shadowGenerator: ShadowGenerator | null,
    private readonly quality: GraphicsQuality,
    private readonly isSoftwareGl: boolean,
    private readonly mats: SharedFoliageMats,
    private readonly namePrefix: string,
  ) {
    this.thresholds = getTreeLodThresholds(quality, isSoftwareGl);
  }

  private pushMatrix(
    sx: number,
    sy: number,
    sz: number,
    yaw: number,
    x: number,
    y: number,
    z: number,
  ): number {
    const offset = this.matData.length;
    this.tmpScale.set(sx, sy, sz);
    Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, this.tmpQuat);
    this.tmpPos.set(x, y, z);
    Matrix.ComposeToRef(this.tmpScale, this.tmpQuat, this.tmpPos, this.tmpMat);
    const m = this.tmpMat.m;
    for (let i = 0; i < 16; i++) {
      this.matData.push(m[i]);
    }
    return offset;
  }

  public addPine(
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    isParkPreset = false,
  ): void {
    this.pineCount++;
    const lod0TrunkOffset = this.pushMatrix(scaleXZ, scaleY, scaleXZ, rotY, x, y, z);

    const heights = isParkPreset
      ? [2.6, 3.6, 4.6, 5.6, 6.6, 7.6]
      : [2.45, 3.4, 4.3, 5.2, 6.1, 7.0, 7.9, 8.6];
    const scales = isParkPreset
      ? [1.05, 0.92, 0.88, 0.74, 0.68, 0.48]
      : [1.14, 1.04, 0.94, 0.96, 0.84, 0.72, 0.70, 0.46];

    const lowCount = isParkPreset ? 2 : 3;
    const midCount = isParkPreset ? 2 : 3;
    const topCount = 2;

    const lod0BoughShadowOffset = this.matData.length;
    for (let t = 0; t < lowCount; t++) {
      this.pushMatrix(
        scaleXZ * scales[t],
        scaleY * scales[t] * (isParkPreset ? 1.1 : 1.15),
        scaleXZ * scales[t],
        rotY + t * (isParkPreset ? 0.95 : 0.92),
        x,
        y + heights[t] * scaleY,
        z,
      );
    }

    const lod0BoughMidOffset = this.matData.length;
    for (let t = lowCount; t < lowCount + midCount; t++) {
      this.pushMatrix(
        scaleXZ * scales[t],
        scaleY * scales[t] * (isParkPreset ? 1.1 : 1.15),
        scaleXZ * scales[t],
        rotY + t * (isParkPreset ? 0.95 : 0.92),
        x,
        y + heights[t] * scaleY,
        z,
      );
    }

    const lod0BoughTopOffset = this.matData.length;
    for (let t = lowCount + midCount; t < heights.length; t++) {
      this.pushMatrix(
        scaleXZ * scales[t],
        scaleY * scales[t] * (isParkPreset ? 1.1 : 1.15),
        scaleXZ * scales[t],
        rotY + t * (isParkPreset ? 0.95 : 0.92),
        x,
        y + heights[t] * scaleY,
        z,
      );
    }

    // LOD 1: trunk + 3 tiered whorls preserving pine profile
    const lod1TrunkOffset = lod0TrunkOffset;
    const lod1BoughLowOffset = this.pushMatrix(
      scaleXZ * 1.14,
      scaleY * 1.25,
      scaleXZ * 1.14,
      rotY,
      x,
      y + 2.75 * scaleY,
      z,
    );
    const lod1BoughMidOffset = this.pushMatrix(
      scaleXZ * 0.96,
      scaleY * 1.15,
      scaleXZ * 0.96,
      rotY + 1.1,
      x,
      y + 5.15 * scaleY,
      z,
    );
    const lod1BoughTopOffset = this.pushMatrix(
      scaleXZ * 0.72,
      scaleY * 0.95,
      scaleXZ * 0.72,
      rotY + 2.2,
      x,
      y + 7.65 * scaleY,
      z,
    );

    const lod2RootOffset = lod0TrunkOffset;

    this.records.push({
      x,
      y,
      z,
      species: 'pine',
      variantBit: 0,
      currentLod: 0,
      lod0TrunkOffset,
      lod0BoughShadowOffset,
      lod0BoughShadowCount: lowCount,
      lod0BoughMidOffset,
      lod0BoughMidCount: midCount,
      lod0BoughTopOffset,
      lod0BoughTopCount: topCount,
      lod0SubOffset: 0,
      lod0SubCount: 0,
      lod1TrunkOffset,
      lod1BoughLowOffset,
      lod1BoughMidOffset,
      lod1BoughTopOffset,
      lod1SubOffset: 0,
      lod1SubCount: 0,
      lod2RootOffset,
    });
  }

  public addSpruce(
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
  ): void {
    this.spruceCount++;
    const lod0TrunkOffset = this.pushMatrix(scaleXZ, scaleY, scaleXZ, rotY, x, y, z);

    const lod0BoughShadowOffset = this.matData.length;
    for (let t = 0; t < 3; t++) {
      const sXZ = (1.16 - t * 0.125) * scaleXZ;
      const sY = (1.16 - t * 0.125) * scaleY;
      this.pushMatrix(sXZ, sY * 1.15, sXZ, rotY + t * 1.08, x, y + (1.35 + t * 0.88) * scaleY, z);
    }

    const lod0BoughMidOffset = this.matData.length;
    for (let t = 3; t < 6; t++) {
      const sXZ = (1.16 - t * 0.125) * scaleXZ;
      const sY = (1.16 - t * 0.125) * scaleY;
      this.pushMatrix(sXZ, sY * 1.15, sXZ, rotY + t * 1.08, x, y + (1.35 + t * 0.88) * scaleY, z);
    }

    const lod0BoughTopOffset = this.matData.length;
    for (let t = 6; t < 8; t++) {
      const sXZ = (1.16 - t * 0.125) * scaleXZ;
      const sY = (1.16 - t * 0.125) * scaleY;
      this.pushMatrix(sXZ, sY * 1.15, sXZ, rotY + t * 1.08, x, y + (1.35 + t * 0.88) * scaleY, z);
    }

    // LOD 1: trunk + 2 spruce whorls + 1 top whorl
    const lod1TrunkOffset = lod0TrunkOffset;
    const lod1BoughLowOffset = this.pushMatrix(
      scaleXZ * 1.16,
      scaleY * 1.32,
      scaleXZ * 1.16,
      rotY,
      x,
      y + 1.85 * scaleY,
      z,
    );
    const lod1BoughMidOffset = this.pushMatrix(
      scaleXZ * 0.84,
      scaleY * 1.05,
      scaleXZ * 0.84,
      rotY + 1.4,
      x,
      y + 4.35 * scaleY,
      z,
    );
    const lod1BoughTopOffset = this.pushMatrix(
      scaleXZ * 0.56,
      scaleY * 0.85,
      scaleXZ * 0.56,
      rotY + 2.6,
      x,
      y + 6.75 * scaleY,
      z,
    );

    this.records.push({
      x,
      y,
      z,
      species: 'spruce',
      variantBit: 0,
      currentLod: 0,
      lod0TrunkOffset,
      lod0BoughShadowOffset,
      lod0BoughShadowCount: 3,
      lod0BoughMidOffset,
      lod0BoughMidCount: 3,
      lod0BoughTopOffset,
      lod0BoughTopCount: 2,
      lod0SubOffset: 0,
      lod0SubCount: 0,
      lod1TrunkOffset,
      lod1BoughLowOffset,
      lod1BoughMidOffset,
      lod1BoughTopOffset,
      lod1SubOffset: 0,
      lod1SubCount: 0,
      lod2RootOffset: lod0TrunkOffset,
    });
  }

  public addBroadleaf(
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    altTrunk: boolean,
    warmCrown: boolean,
  ): void {
    this.oakCount++;
    if (altTrunk) this.oakAltCount++;
    if (warmCrown) this.oakWarmCount++;

    const lod0TrunkOffset = this.pushMatrix(scaleXZ, scaleY, scaleXZ, rotY, x, y, z);
    const lod0BoughShadowOffset = this.pushMatrix(
      scaleXZ * 1.08,
      scaleY * 0.96,
      scaleXZ * 1.08,
      rotY,
      x,
      y + 4.95 * scaleY,
      z,
    );
    const lod0SubOffset = this.matData.length;
    for (let c = 0; c < 3; c++) {
      const ang = rotY + c * 2.1 + 0.4;
      this.pushMatrix(
        scaleXZ * 0.72,
        scaleY * 0.68,
        scaleXZ * 0.72,
        ang,
        x + Math.cos(ang) * 1.45 * scaleXZ,
        y + (4.15 + (c % 2) * 0.55) * scaleY,
        z + Math.sin(ang) * 1.45 * scaleXZ,
      );
    }

    const lod1SubOffset = this.matData.length;
    for (let c = 0; c < 2; c++) {
      const ang = rotY + c * 3.14 + 0.4;
      this.pushMatrix(
        scaleXZ * 0.78,
        scaleY * 0.74,
        scaleXZ * 0.78,
        ang,
        x + Math.cos(ang) * 1.38 * scaleXZ,
        y + (4.25 + c * 0.35) * scaleY,
        z + Math.sin(ang) * 1.38 * scaleXZ,
      );
    }

    const variantBit = (altTrunk ? 1 : 0) | (warmCrown ? 2 : 0);
    this.records.push({
      x,
      y,
      z,
      species: 'broadleaf',
      variantBit,
      currentLod: 0,
      lod0TrunkOffset,
      lod0BoughShadowOffset,
      lod0BoughShadowCount: 1,
      lod0BoughMidOffset: 0,
      lod0BoughMidCount: 0,
      lod0BoughTopOffset: 0,
      lod0BoughTopCount: 0,
      lod0SubOffset,
      lod0SubCount: 3,
      lod1TrunkOffset: lod0TrunkOffset,
      lod1BoughLowOffset: lod0BoughShadowOffset,
      lod1BoughMidOffset: 0,
      lod1BoughTopOffset: 0,
      lod1SubOffset,
      lod1SubCount: 2,
      lod2RootOffset: lod0TrunkOffset,
    });
  }

  private createPool(
    geomId: Parameters<AssetManager['getGeometry']>[0],
    lodLevel: 0 | 1 | 2,
    seed: number,
    suffix: string,
    mat: PBRMaterial,
    maxCapacity: number,
    castShadow = false,
  ): DynamicThinInstancePool {
    const proto = this.assets.getGeometry(geomId, { quality: this.quality, seed, lodLevel });
    const pool = new DynamicThinInstancePool(
      this.scene,
      this.root,
      proto,
      this.vdCache,
      `${this.namePrefix}_${suffix}`,
      mat,
      maxCapacity,
      {
        castShadow,
        shadowGenerator: this.shadowGenerator,
        isSoftwareGl: this.isSoftwareGl,
      },
    );
    this.pools.push(pool);
    return pool;
  }

  public finalize(initialCameraPos: { x: number; y: number; z: number }, treeMeshesOut: AbstractMesh[]): void {
    if (this.finalized) return;
    this.finalized = true;
    this.matSlab = new Float32Array(this.matData);
    this.matData.length = 0;

    const th = this.thresholds;
    const sg = this.shadowGenerator;

    if (this.pineCount > 0) {
      this.pineTrunk0 = this.createPool('tree:pineTrunk', 0, 101, 'pineTrunk_l0', this.mats.barkMat, this.pineCount, th.castLod0TrunkShadows);
      this.pineBoughShadow0 = this.createPool('tree:pineBoughLow', 0, 303, 'pineBoughLow_l0', this.mats.pineNeedleMat, this.pineCount * 3, th.castLod0FoliageShadows);
      this.pineBoughMid0 = this.createPool('tree:pineBoughMid', 0, 404, 'pineBoughMid_l0', this.mats.pineNeedleMat, this.pineCount * 3, false);
      this.pineBoughTop0 = this.createPool('tree:pineBoughTop', 0, 505, 'pineBoughTop_l0', this.mats.pineNeedleMat, this.pineCount * 2, false);

      this.pineTrunk1 = this.createPool('tree:pineTrunk', 1, 101, 'pineTrunk_l1', this.mats.barkLod1Mat, this.pineCount, th.castLod1TrunkShadows);
      this.pineBoughLow1 = this.createPool('tree:pineBoughLow', 1, 303, 'pineBoughLow_l1', this.mats.pineNeedleLod1Mat, this.pineCount, false);
      this.pineBoughMid1 = this.createPool('tree:pineBoughMid', 1, 404, 'pineBoughMid_l1', this.mats.pineNeedleLod1Mat, this.pineCount, false);
      this.pineBoughTop1 = this.createPool('tree:pineBoughTop', 1, 505, 'pineBoughTop_l1', this.mats.pineNeedleLod1Mat, this.pineCount, false);

      this.pineTrunk2 = this.createPool('tree:pineTrunk', 2, 101, 'pineTrunk_l2', this.mats.barkLod2Mat, this.pineCount, false);
      this.pineCanopy2 = this.createPool('tree:pineLod2Canopy', 2, 303, 'pineCanopy_l2', this.mats.pineNeedleLod2Mat, this.pineCount, false);
    }

    if (this.spruceCount > 0) {
      this.spruceTrunk0 = this.createPool('tree:spruceTrunk', 0, 202, 'spruceTrunk_l0', this.mats.barkMat, this.spruceCount, th.castLod0TrunkShadows);
      this.spruceBoughShadow0 = this.createPool('tree:spruceBough', 0, 606, 'spruceBoughLow_l0', this.mats.spruceNeedleMat, this.spruceCount * 3, th.castLod0FoliageShadows);
      this.spruceBoughUpper0 = this.createPool('tree:spruceBough', 0, 606, 'spruceBoughMid_l0', this.mats.spruceNeedleMat, this.spruceCount * 3, false);
      if (!this.pineBoughTop0) {
        this.pineBoughTop0 = this.createPool('tree:pineBoughTop', 0, 505, 'spruceBoughTop_l0', this.mats.pineNeedleMat, this.spruceCount * 2, false);
      }

      this.spruceTrunk1 = this.createPool('tree:spruceTrunk', 1, 202, 'spruceTrunk_l1', this.mats.barkLod1Mat, this.spruceCount, th.castLod1TrunkShadows);
      this.spruceBough1 = this.createPool('tree:spruceBough', 1, 606, 'spruceBough_l1', this.mats.spruceNeedleLod1Mat, this.spruceCount * 2, false);
      this.spruceBoughTop1 = this.createPool('tree:pineBoughTop', 1, 505, 'spruceBoughTop_l1', this.mats.spruceNeedleLod1Mat, this.spruceCount, false);

      this.spruceTrunk2 = this.createPool('tree:spruceTrunk', 2, 202, 'spruceTrunk_l2', this.mats.barkLod2Mat, this.spruceCount, false);
      this.spruceCanopy2 = this.createPool('tree:spruceLod2Canopy', 2, 606, 'spruceCanopy_l2', this.mats.spruceNeedleLod2Mat, this.spruceCount, false);
    }

    if (this.oakCount > 0) {
      const oakA = Math.max(1, this.oakCount - this.oakAltCount);
      this.oakTrunkA0 = this.createPool('tree:broadleafTrunk', 0, 707, 'oakTrunkA_l0', this.mats.barkMat, oakA, th.castLod0TrunkShadows);
      if (this.oakAltCount > 0) {
        this.oakTrunkB0 = this.createPool('tree:broadleafTrunk', 0, 808, 'oakTrunkB_l0', this.mats.barkMat, this.oakAltCount, th.castLod0TrunkShadows);
      }
      const oakNorm = Math.max(1, this.oakCount - this.oakWarmCount);
      this.oakCrown0 = this.createPool('tree:broadleafCrown', 0, 909, 'oakCrown_l0', this.mats.broadleafMat, oakNorm, th.castLod0FoliageShadows);
      if (this.oakWarmCount > 0) {
        this.oakCrownWarm0 = this.createPool('tree:broadleafCrownWarm', 0, 919, 'oakCrownWarm_l0', this.mats.broadleafWarmMat, this.oakWarmCount, th.castLod0FoliageShadows);
      }
      this.oakSub0 = this.createPool('tree:broadleafCrown', 0, 909, 'oakSub_l0', this.mats.broadleafMat, this.oakCount * 3, false);

      this.oakTrunk1 = this.createPool('tree:broadleafTrunk', 1, 707, 'oakTrunk_l1', this.mats.barkLod1Mat, this.oakCount, th.castLod1TrunkShadows);
      this.oakCrown1 = this.createPool('tree:broadleafCrown', 1, 909, 'oakCrown_l1', this.mats.broadleafLod1Mat, this.oakCount * 3, false);
      if (this.oakWarmCount > 0) {
        this.oakCrownWarm1 = this.createPool('tree:broadleafCrownWarm', 1, 919, 'oakCrownWarm_l1', this.mats.broadleafWarmLod1Mat, this.oakWarmCount, false);
      }

      this.oakTrunk2 = this.createPool('tree:broadleafTrunk', 2, 707, 'oakTrunk_l2', this.mats.barkLod2Mat, this.oakCount, false);
      this.oakCanopy2 = this.createPool('tree:broadleafLod2Canopy', 2, 909, 'oakCanopy_l2', this.mats.broadleafLod2Mat, oakNorm, false);
      if (this.oakWarmCount > 0) {
        this.oakCanopyWarm2 = this.createPool('tree:broadleafLod2Canopy', 2, 919, 'oakCanopyWarm_l2', this.mats.broadleafWarmLod2Mat, this.oakWarmCount, false);
      }
    }

    for (let i = 0; i < this.pools.length; i++) {
      treeMeshesOut.push(this.pools[i].mesh);
    }

    void sg;
    this.update(initialCameraPos, true);
  }

  public update(cameraPos: { x: number; y: number; z: number }, force = false): boolean {
    if (!this.finalized || this.records.length === 0) return false;
    const cx = cameraPos.x;
    const cy = cameraPos.y;
    const cz = cameraPos.z;
    const th = this.thresholds;
    let changed = force;

    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      const dx = rec.x - cx;
      const dy = rec.y - cy;
      const dz = rec.z - cz;
      const distSq = dx * dx + dy * dy + dz * dz;
      const nextLod = selectTreeLodWithHysteresis(rec.currentLod, distSq, th);
      if (nextLod !== rec.currentLod) {
        rec.currentLod = nextLod;
        changed = true;
      }
    }

    if (!changed) return false;

    for (let i = 0; i < this.pools.length; i++) {
      this.pools[i].beginFrame();
    }

    let c0 = 0;
    let c1 = 0;
    let c2 = 0;
    const slab = this.matSlab;

    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      const lod = rec.currentLod;
      if (lod === 0) c0++;
      else if (lod === 1) c1++;
      else c2++;

      if (rec.species === 'pine') {
        if (lod === 0) {
          this.pineTrunk0!.pushMatrixSlice(slab, rec.lod0TrunkOffset);
          for (let k = 0; k < rec.lod0BoughShadowCount; k++) {
            this.pineBoughShadow0!.pushMatrixSlice(slab, rec.lod0BoughShadowOffset + k * 16);
          }
          for (let k = 0; k < rec.lod0BoughMidCount; k++) {
            this.pineBoughMid0!.pushMatrixSlice(slab, rec.lod0BoughMidOffset + k * 16);
          }
          for (let k = 0; k < rec.lod0BoughTopCount; k++) {
            this.pineBoughTop0!.pushMatrixSlice(slab, rec.lod0BoughTopOffset + k * 16);
          }
        } else if (lod === 1) {
          this.pineTrunk1!.pushMatrixSlice(slab, rec.lod1TrunkOffset);
          this.pineBoughLow1!.pushMatrixSlice(slab, rec.lod1BoughLowOffset);
          this.pineBoughMid1!.pushMatrixSlice(slab, rec.lod1BoughMidOffset);
          this.pineBoughTop1!.pushMatrixSlice(slab, rec.lod1BoughTopOffset);
        } else {
          this.pineTrunk2!.pushMatrixSlice(slab, rec.lod2RootOffset);
          this.pineCanopy2!.pushMatrixSlice(slab, rec.lod2RootOffset);
        }
      } else if (rec.species === 'spruce') {
        if (lod === 0) {
          this.spruceTrunk0!.pushMatrixSlice(slab, rec.lod0TrunkOffset);
          for (let k = 0; k < rec.lod0BoughShadowCount; k++) {
            this.spruceBoughShadow0!.pushMatrixSlice(slab, rec.lod0BoughShadowOffset + k * 16);
          }
          for (let k = 0; k < rec.lod0BoughMidCount; k++) {
            this.spruceBoughUpper0!.pushMatrixSlice(slab, rec.lod0BoughMidOffset + k * 16);
          }
          for (let k = 0; k < rec.lod0BoughTopCount; k++) {
            this.pineBoughTop0!.pushMatrixSlice(slab, rec.lod0BoughTopOffset + k * 16);
          }
        } else if (lod === 1) {
          this.spruceTrunk1!.pushMatrixSlice(slab, rec.lod1TrunkOffset);
          this.spruceBough1!.pushMatrixSlice(slab, rec.lod1BoughLowOffset);
          this.spruceBough1!.pushMatrixSlice(slab, rec.lod1BoughMidOffset);
          this.spruceBoughTop1!.pushMatrixSlice(slab, rec.lod1BoughTopOffset);
        } else {
          this.spruceTrunk2!.pushMatrixSlice(slab, rec.lod2RootOffset);
          this.spruceCanopy2!.pushMatrixSlice(slab, rec.lod2RootOffset);
        }
      } else {
        const isAlt = (rec.variantBit & 1) !== 0;
        const isWarm = (rec.variantBit & 2) !== 0;
        if (lod === 0) {
          if (isAlt && this.oakTrunkB0) {
            this.oakTrunkB0.pushMatrixSlice(slab, rec.lod0TrunkOffset);
          } else {
            this.oakTrunkA0!.pushMatrixSlice(slab, rec.lod0TrunkOffset);
          }
          if (isWarm && this.oakCrownWarm0) {
            this.oakCrownWarm0.pushMatrixSlice(slab, rec.lod0BoughShadowOffset);
          } else {
            this.oakCrown0!.pushMatrixSlice(slab, rec.lod0BoughShadowOffset);
          }
          for (let k = 0; k < rec.lod0SubCount; k++) {
            this.oakSub0!.pushMatrixSlice(slab, rec.lod0SubOffset + k * 16);
          }
        } else if (lod === 1) {
          this.oakTrunk1!.pushMatrixSlice(slab, rec.lod1TrunkOffset);
          if (isWarm && this.oakCrownWarm1) {
            this.oakCrownWarm1.pushMatrixSlice(slab, rec.lod1BoughLowOffset);
          } else {
            this.oakCrown1!.pushMatrixSlice(slab, rec.lod1BoughLowOffset);
          }
          for (let k = 0; k < rec.lod1SubCount; k++) {
            this.oakCrown1!.pushMatrixSlice(slab, rec.lod1SubOffset + k * 16);
          }
        } else {
          this.oakTrunk2!.pushMatrixSlice(slab, rec.lod2RootOffset);
          if (isWarm && this.oakCanopyWarm2) {
            this.oakCanopyWarm2.pushMatrixSlice(slab, rec.lod2RootOffset);
          } else {
            this.oakCanopy2!.pushMatrixSlice(slab, rec.lod2RootOffset);
          }
        }
      }
    }

    let activeBatches = 0;
    let activeShadows = 0;
    for (let i = 0; i < this.pools.length; i++) {
      const count = this.pools[i].commit();
      if (count > 0) {
        activeBatches++;
        if (this.pools[i].castsShadow) {
          activeShadows++;
        }
      }
    }

    this.lodCounts[0] = c0;
    this.lodCounts[1] = c1;
    this.lodCounts[2] = c2;
    this.activeTreeDrawBatches = activeBatches;
    this.treeShadowCasters = activeShadows;
    return true;
  }

  public getTreeCount(): number {
    return this.records.length;
  }

  public getStats(): TreeLodRuntimeStats {
    return {
      lod0: this.lodCounts[0],
      lod1: this.lodCounts[1],
      lod2: this.lodCounts[2],
      activeTreeDrawBatches: this.activeTreeDrawBatches,
      treeShadowCasters: this.treeShadowCasters,
    };
  }

  public dispose(): void {
    for (let i = 0; i < this.pools.length; i++) {
      this.pools[i].dispose();
    }
    this.pools.length = 0;
  }
}

export function buildParkTreesAndShrubs(
  track: GeneratedTrack,
  scene: Scene,
  assets: AssetManager,
  shadowGenerator: ShadowGenerator | null,
  quality: GraphicsQuality,
  isSoftwareGl: boolean,
  sharedWind: WindUniformState,
  cloudShadow: CloudShadowUniformState | undefined,
  opts: ParkFoliageOptions,
): VegetationResult {
  const tVegStart = performance.now();
  const root = new TransformNode(`${opts.preset}ParkFoliage`, scene);
  const ownedMeshes: Mesh[] = [];
  const treeMeshes: AbstractMesh[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(opts.seed);
  const cs = cloudShadow ?? assets.sharedCloudShadow;

  const mats = createSharedFoliageMaterials(assets, quality, sharedWind, cs);
  const treeLod = new TreeLodController(
    scene,
    root,
    assets,
    shadowGenerator,
    quality,
    isSoftwareGl,
    mats,
    `${opts.preset}_tree`,
  );

  const sampleScratch = createTrackSampleScratch();
  const closestScratch = createClosestSampleScratch();
  const tmpScale = new Vector3();
  const tmpPos = new Vector3();
  const tmpQuat = new Quaternion();

  const densityScale = isSoftwareGl ? 0.55 : quality === 'low' ? 0.65 : quality === 'ultra' ? 1.2 : 1.0;
  const targetTrees = Math.round(opts.treeCount * densityScale);
  const treeSpacing = new SpatialSpacingHash(8, 42);
  let treeIdx = 0;

  for (let attempt = 0; attempt < targetTrees * 8 && treeIdx < targetTrees; attempt++) {
    const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
    if (s.isBridge || s.isRamp) continue;
    const side = rand() < 0.5 ? -1 : 1;
    const lat = side * (s.width * 0.5 + opts.minRoadClearance + rand() * opts.maxRoadDistance);
    const x = s.position.x + s.flatRight.x * lat;
    const z = s.position.z + s.flatRight.z * lat;

    if (Math.hypot(x, z) > opts.maxArenaRadius) continue;

    const closest = track.findClosestSampleInto(x, z, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (closest.sample.isBridge || absLat < halfW + opts.minRoadClearance) continue;

    if (treeSpacing.isTooClose(x, z)) continue;

    const y = opts.evaluateGroundY(x, z, closest.sample, absLat, halfW);
    treeSpacing.add(x, z);

    const scale = 0.78 + rand() * 0.45;
    const rotY = rand() * Math.PI * 2;
    const useConifer = opts.preset === 'school' ? rand() < 0.35 : rand() < 0.25;

    if (useConifer) {
      treeLod.addPine(x, y, z, scale, scale, rotY, true);
    } else {
      treeLod.addBroadleaf(x, y, z, scale, scale, rotY, false, treeIdx % 4 === 0);
    }

    if (absLat < halfW + 14) {
      colliders.push({ x, y, z, radius: 0.54 * scale, height: 4.8, kind: 'tree' });
    }

    treeIdx++;
  }

  const startSample = track.sampleAtDistance(0);
  treeLod.finalize(startSample.position, treeMeshes);

  // Park / roadside shrubs
  const shrubMats: Matrix[] = [];
  const targetShrubs = Math.round(opts.shrubCount * densityScale);
  for (let i = 0; i < targetShrubs * 3 && shrubMats.length < targetShrubs; i++) {
    const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
    if (s.isBridge || s.isRamp) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + opts.minRoadClearance * 0.72 + rand() * 11.0);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    if (Math.hypot(sx, sz) > opts.maxArenaRadius) continue;

    const closest = track.findClosestSampleInto(sx, sz, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (closest.sample.isBridge || absLat < halfW + opts.minRoadClearance * 0.65) continue;

    const sy = opts.evaluateGroundY(sx, sz, closest.sample, absLat, halfW);
    const ss = 0.62 + rand() * 0.65;
    tmpScale.set(ss, ss * 0.85, ss);
    Quaternion.RotationYawPitchRollToRef(rand() * Math.PI * 2, 0, 0, tmpQuat);
    tmpPos.set(sx, sy - 0.02, sz);
    const m = new Matrix();
    Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, m);
    shrubMats.push(m);
  }

  if (shrubMats.length > 0) {
    const shrubProto = assets.getGeometry('veg:shrub', { quality, seed: 1010 });
    const mesh = assets.geometryLibrary.createInstanceMesh(
      shrubProto,
      `${opts.preset}_shrubs_batch`,
      mats.broadleafMat,
      root,
      shrubMats,
    );
    if (mesh) ownedMeshes.push(mesh);
  }

  return {
    root,
    colliders,
    swayingFoliage,
    treeMeshes,
    treeCount: treeLod.getTreeCount(),
    lodCounts: treeLod.lodCounts,
    activeShadowCasterCount: treeLod.treeShadowCasters,
    buildDurationMs: performance.now() - tVegStart,
    update: (cameraPos) => treeLod.update(cameraPos),
    getLodStats: () => treeLod.getStats(),
    dispose: () => {
      treeLod.dispose();
      ownedMeshes.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}

export function buildForestVegetation(
  track: GeneratedTrack,
  scene: Scene,
  assets: AssetManager,
  shadowGenerator: ShadowGenerator | null,
  quality: GraphicsQuality,
  isSoftwareGl: boolean,
  sharedWind: WindUniformState,
  cloudShadow?: CloudShadowUniformState,
): VegetationResult {
  const tVegStart = performance.now();
  const root = new TransformNode('forestVegetation', scene);
  const ownedMeshes: Mesh[] = [];
  const instances: InstancedMesh[] = [];
  const treeMeshes: AbstractMesh[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(7731);
  const cs = cloudShadow ?? assets.sharedCloudShadow;

  const isCascade = track.definition.environmentId === 'cascade';
  const sampleScratch = createTrackSampleScratch();
  const closestScratch = createClosestSampleScratch();
  const groundClosestScratch = createClosestSampleScratch();
  const hydroScratch = isCascade ? createCascadeHydrologyScratch() : null;
  const tmpScale = new Vector3();
  const tmpPos = new Vector3();
  const tmpQuat = new Quaternion();

  const composeMat = (
    sx: number,
    sy: number,
    sz: number,
    yaw: number,
    pitch: number,
    roll: number,
    x: number,
    y: number,
    z: number,
  ): Matrix => {
    tmpScale.set(sx, sy, sz);
    Quaternion.RotationYawPitchRollToRef(yaw, pitch, roll, tmpQuat);
    tmpPos.set(x, y, z);
    const out = new Matrix();
    Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, out);
    return out;
  };

  const densityScale = isSoftwareGl
    ? 0.68
    : quality === 'low'
      ? 0.62
      : quality === 'medium'
        ? 0.88
        : quality === 'ultra'
          ? 1.28
          : 1.0;

  const sampleForestGroundY = (
    x: number,
    z: number,
    precomputed?: ClosestTrackSampleResult,
    precomputedHydro?: CascadeHydrologySample,
  ): { y: number; closest: ClosestTrackSampleResult; absLat: number; halfW: number } => {
    const closest = precomputed ?? track.findClosestSampleInto(x, z, groundClosestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    const y = evaluateForestTerrainHeight(
      x,
      z,
      track,
      closest.sample,
      absLat,
      halfW,
      precomputedHydro,
    );
    return { y, closest, absLat, halfW };
  };

  // Shared PBR Cutout & Bark Materials cached via AssetManager & ProceduralMaterialLibrary
  const foliageMats = createSharedFoliageMaterials(assets, quality, sharedWind, cs);
  const { barkStaticMat, broadleafMat, fernMat } = foliageMats;

  const treeLod = new TreeLodController(
    scene,
    root,
    assets,
    shadowGenerator,
    quality,
    isSoftwareGl,
    foliageMats,
    isCascade ? 'cascade_tree' : 'forest_tree',
  );

  const rockMat = assets.getMaterialPreset('rock', {
    variant: 'forestBoulder',
    quality: 'low',
    tint: new Color3(0.92, 0.90, 0.87),
    roughness: 0.88,
    metallic: 0.03,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const rockMossMat = assets.getMaterialPreset('rock', {
    variant: 'forestMossBoulder',
    quality: 'low',
    tint: new Color3(0.76, 0.82, 0.72),
    roughness: 0.92,
    metallic: 0.02,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const flowerMat = assets.createPBRMaterial('wildflowerMat', {
    color: new Color3(0.88, 0.78, 0.36),
    roughness: 0.65,
    metallic: 0.0,
  });

  const fenceWoodMat = assets.getMaterialPreset('wood', {
    variant: 'fenceWood',
    quality,
    tint: new Color3(0.72, 0.66, 0.58),
    roughness: 0.86,
    metallic: 0.02,
    dirtMode: false,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  // --- Clone shared Geometry Prototypes locally for individual cliff crag instancing ---
  const bindLocalProto = (
    geomId: Parameters<AssetManager['getGeometry']>[0],
    seed: number,
    mat: PBRMaterial,
    localName: string,
  ): Mesh => {
    const sharedProto = assets.getGeometry(geomId, { quality, seed });
    const clone = sharedProto.clone(localName, root, true)!;
    clone.material = mat;
    clone.isVisible = false;
    ownedMeshes.push(clone);
    return clone;
  };

  // Shadow-casting cliff crag rock prototypes (wfCliff_* kept as individual instances) & batched main boulder buffers
  const graniteInstProto = bindLocalProto('rock:angularGranite', 17, rockMat, 'veg_graniteCastProto');
  const sedimentaryInstProto = bindLocalProto('rock:sedimentary', 48, rockMat, 'veg_sedimentaryCastProto');
  const boulderInstProto = bindLocalProto('rock:weatheredBoulder', 53, rockMat, 'veg_boulderCastProto');

  const addInst = (proto: Mesh, name: string, castShadow = false): InstancedMesh => {
    const inst = proto.createInstance(name);
    inst.parent = root;
    instances.push(inst);
    if (castShadow && shadowGenerator && !isSoftwareGl && quality !== 'low') {
      shadowGenerator.addShadowCaster(inst, false);
    }
    return inst;
  };

  // ThinInstance accumulation buffers for static scatter & shadow-casting main boulders (2-seed variants)
  const fernMatsA: Matrix[] = [];
  const fernMatsB: Matrix[] = [];
  const shrubMatsA: Matrix[] = [];
  const shrubMatsB: Matrix[] = [];
  const flowerMats: Matrix[] = [];
  const rootMatsA: Matrix[] = [];
  const rootMatsB: Matrix[] = [];
  const logMatsA: Matrix[] = [];
  const logMatsB: Matrix[] = [];
  const stumpMatsA: Matrix[] = [];
  const stumpMatsB: Matrix[] = [];
  const graniteCastMatsA: Matrix[] = [];
  const graniteCastMatsB: Matrix[] = [];
  const sedimentaryCastMatsA: Matrix[] = [];
  const sedimentaryCastMatsB: Matrix[] = [];
  const boulderCastMatsA: Matrix[] = [];
  const boulderCastMatsB: Matrix[] = [];
  const riverCastMatsA: Matrix[] = [];
  const riverCastMatsB: Matrix[] = [];
  const satGraniteMatsA: Matrix[] = [];
  const satGraniteMatsB: Matrix[] = [];
  const satRiverMatsA: Matrix[] = [];
  const satRiverMatsB: Matrix[] = [];
  const fencePostMats: Matrix[] = [];
  const fenceRailMats: Matrix[] = [];

  const spawnTallPine = (
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    _idx: number,
  ) => {
    treeLod.addPine(x, y, z, scaleXZ, scaleY, rotY, false);
  };

  const spawnSpruce = (
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    _idx: number,
  ) => {
    treeLod.addSpruce(x, y, z, scaleXZ, scaleY, rotY);
  };

  const spawnBroadleaf = (
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    idx: number,
  ) => {
    treeLod.addBroadleaf(x, y, z, scaleXZ, scaleY, rotY, idx % 2 !== 0, idx % 5 === 0);
  };

  const pickTreeScales = (): { sxz: number; sy: number } => {
    if (!isCascade) {
      const sc = 0.74 + rand() * 0.66;
      return { sxz: sc, sy: sc };
    }
    const r = rand();
    // Wide natural forest mix: saplings (0.42..0.68), mid trees (0.72..1.32), old-growth giants (1.42..2.18)
    const base =
      r < 0.22
        ? 0.42 + rand() * 0.26
        : r < 0.72
          ? 0.72 + rand() * 0.60
          : 1.42 + rand() * 0.76;
    return {
      sxz: base * (0.86 + rand() * 0.28),
      sy: base * (0.85 + rand() * 0.34),
    };
  };

  // --- 1. Organic Tree Groves ---
  const minSpacingSq = isCascade ? 22 : 30;
  const treeSpacing = new SpatialSpacingHash(8, minSpacingSq);
  const totalTrees = Math.round((isCascade ? 235 : 205) * densityScale);
  let treeIdx = 0;

  for (let attempt = 0; attempt < totalTrees * 7 && treeIdx < totalTrees; attempt++) {
    let x: number;
    let z: number;
    if (treeIdx < totalTrees * 0.68) {
      const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (s.width * 0.5 + 5.2 + rand() * 34);
      x = s.position.x + s.flatRight.x * lat;
      z = s.position.z + s.flatRight.z * lat;
    } else if (isCascade) {
      x = -165 + rand() * 345;
      z = -125 + rand() * 335;
    } else {
      x = -168 + rand() * 370;
      z = -148 + rand() * 385;
    }

    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(x, z, hydroScratch);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.22 || hydro.nearWaterfallAlcove) continue;
    } else if (z > 113 && z < 137 && x > 95 && x < 185) {
      continue;
    }

    const closest = track.findClosestSampleInto(x, z, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const minClearance = closest.sample.width * 0.5 + 4.8;
    if (absLat < minClearance) continue;

    if (treeSpacing.isTooClose(x, z)) continue;

    const { y } = sampleForestGroundY(x, z, closest, hydro);
    if (y < 0.55) continue;

    treeSpacing.add(x, z);
    const { sxz, sy } = pickTreeScales();
    const rotY = rand() * Math.PI * 2;
    const roll = rand();

    if (roll < 0.44) {
      spawnTallPine(x, y, z, sxz, sy, rotY, treeIdx);
    } else if (roll < 0.7) {
      spawnSpruce(x, y, z, sxz, sy, rotY, treeIdx);
    } else {
      spawnBroadleaf(x, y, z, sxz, sy, rotY, treeIdx);
    }

    if (absLat < closest.sample.width * 0.5 + 16) {
      colliders.push({ x, y, z, radius: 0.58 * sxz, height: 5.0 * sy, kind: 'tree' });
    }

    if (rand() < 0.72) {
      const fx = x + (rand() - 0.5) * 3.8;
      const fz = z + (rand() - 0.5) * 3.8;
      const fc = track.findClosestSampleInto(fx, fz, closestScratch);
      if (Math.abs(fc.lateralOffset) > fc.sample.width * 0.5 + 2.3) {
        const fHydro = hydroScratch ? sampleCascadeHydrologyInto(fx, fz, hydroScratch) : undefined;
        const { y: fy } = sampleForestGroundY(fx, fz, fc, fHydro);
        const fs = isCascade ? 0.48 + rand() * 1.45 : 0.8 + rand() * 0.75;
        const fsY = fs * (isCascade ? 0.78 + rand() * 0.52 : 1.0);
        const fm = composeMat(fs, fsY, fs, rand() * Math.PI * 2, 0, 0, fx, fy - 0.02, fz);
        if (treeIdx % 2 === 0) fernMatsA.push(fm);
        else fernMatsB.push(fm);
      }
    }

    if (rand() < 0.42) {
      const rAng = rand() * Math.PI * 2;
      const rootScale = isCascade ? Math.max(0.65, sxz * (0.85 + rand() * 0.45)) : 1.0;
      const rm = composeMat(
        rootScale,
        rootScale,
        rootScale,
        -rAng,
        0,
        1.32,
        x + Math.cos(rAng) * 0.35 * sxz,
        y + 0.06,
        z + Math.sin(rAng) * 0.35 * sxz,
      );
      if (treeIdx % 2 === 0) rootMatsA.push(rm);
      else rootMatsB.push(rm);
    }

    treeIdx++;
  }

  // --- 2. Dense 3D Understory Cover (Batched ThinInstances) ---
  const shrubCount = Math.round((isCascade ? 185 : 145) * densityScale);
  for (let i = 0; i < shrubCount; i++) {
    const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 2.3 + rand() * 11.5);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(sx, sz, hydroScratch);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.25) continue;
    }
    const { y: sy, absLat: sAbsLat, halfW: sHalfW } = sampleForestGroundY(sx, sz, undefined, hydro);
    if (sy < 0.45 || sAbsLat < sHalfW + 1.8) continue;

    const ss = isCascade ? 0.40 + rand() * 1.55 : 0.65 + rand() * 0.85;
    const ssY = ss * (isCascade ? 0.68 + rand() * 0.45 : 0.85);
    const ssZ = ss * (isCascade ? 0.84 + rand() * 0.34 : 1.0);
    const sm = composeMat(ss, ssY, ssZ, rand() * Math.PI * 2, 0, 0, sx, sy - 0.02, sz);
    if (i % 2 === 0) shrubMatsA.push(sm);
    else shrubMatsB.push(sm);
  }

  const fernCoverCount = Math.round((isCascade ? 280 : 220) * densityScale);
  for (let i = 0; i < fernCoverCount; i++) {
    const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 1.55 + rand() * 12.5);
    const gx = s.position.x + s.flatRight.x * lat;
    const gz = s.position.z + s.flatRight.z * lat;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(gx, gz, hydroScratch);
      if (hydro.distToStream < hydro.streamHalfWidth + 0.45 || hydro.inPool) continue;
    }
    const { y: gy, absLat: gAbsLat, halfW: gHalfW } = sampleForestGroundY(gx, gz, undefined, hydro);
    if (gy < 0.45 || gAbsLat < gHalfW + 1.35) continue;

    const gs = isCascade ? 0.45 + rand() * 1.72 : 0.78 + rand() * 0.85;
    const gsY = gs * (isCascade ? 0.82 + rand() * 0.46 : 1.0);
    const fm = composeMat(gs, gsY, gs, rand() * Math.PI * 2, 0, 0, gx, gy - 0.02, gz);
    if (i % 2 === 0) fernMatsA.push(fm);
    else fernMatsB.push(fm);

    if (rand() < 0.22) {
      flowerMats.push(
        Matrix.Translation(gx + (rand() - 0.5) * 0.45, gy + 0.22 * gsY, gz + (rand() - 0.5) * 0.45),
      );
    }
  }

  // Cascade Creek bank & waterfall mist lush sword-ferns (diverse sizes)
  if (isCascade) {
    for (const st of CASCADE_STREAMS) {
      const pts = st.points;
      for (let segIdx = 0; segIdx < pts.length - 1; segIdx++) {
        const a = pts[segIdx];
        const b = pts[segIdx + 1];
        const vx = b.x - a.x;
        const vz = b.z - a.z;
        const len = Math.hypot(vx, vz) || 1;
        const px = -vz / len;
        const pz = vx / len;
        for (let sub = 0; sub < 5; sub++) {
          const t = rand();
          const cx = a.x + vx * t;
          const cz = a.z + vz * t;
          const bankSide = rand() < 0.5 ? -1 : 1;
          const bankDist = st.halfWidth + 0.85 + rand() * 3.8;
          const fx = cx + px * bankSide * bankDist + (rand() - 0.5) * 1.2;
          const fz = cz + pz * bankSide * bankDist + (rand() - 0.5) * 1.2;
          const closest = track.findClosestSampleInto(fx, fz, closestScratch);
          const absLat = Math.abs(closest.lateralOffset);
          const halfW = closest.sample.width * 0.5;
          if (absLat <= halfW + 1.6) continue;
          const fHydro = hydroScratch ? sampleCascadeHydrologyInto(fx, fz, hydroScratch) : undefined;
          const fy = evaluateForestTerrainHeight(fx, fz, track, closest.sample, absLat, halfW, fHydro);
          if (fy < 0.36) continue;
          const fScale = 0.52 + rand() * 1.65;
          const fm = composeMat(
            fScale,
            fScale * (0.88 + rand() * 0.45),
            fScale,
            rand() * Math.PI * 2,
            0,
            0,
            fx,
            fy - 0.02,
            fz,
          );
          if ((segIdx + sub) % 2 === 0) fernMatsA.push(fm);
          else fernMatsB.push(fm);
        }
      }
    }
  }

  // --- 3. Geological Rocks, Boulders, Waterfall Cliff Crags & River Stones ---
  const rockCount = Math.round((isCascade ? 260 : 185) * densityScale);
  for (let i = 0; i < rockCount; i++) {
    const nearRocky = i < rockCount * 0.36;
    const nearCreek = i >= rockCount * 0.36 && i < rockCount * 0.62;
    let rx: number;
    let rz: number;
    let ry: number;
    let lat = 10;
    let halfW = 5;

    if (nearCreek) {
      if (isCascade) {
        const st = CASCADE_STREAMS[i % CASCADE_STREAMS.length];
        const segIdx = Math.floor(rand() * (st.points.length - 1));
        const a = st.points[segIdx];
        const b = st.points[segIdx + 1];
        const t = rand();
        const vx = b.x - a.x;
        const vz = b.z - a.z;
        const len = Math.hypot(vx, vz) || 1;
        const px = -vz / len;
        const pz = vx / len;
        const bankSide = rand() < 0.5 ? -1 : 1;
        const bankDist = st.halfWidth * (0.35 + rand() * 1.25);
        rx = a.x + vx * t + px * bankSide * bankDist;
        rz = a.z + vz * t + pz * bankSide * bankDist;
        const closest = track.findClosestSampleInto(rx, rz, closestScratch);
        halfW = closest.sample.width * 0.5;
        lat = closest.lateralOffset;
        if (Math.abs(lat) <= halfW + 1.8) continue;
        const rHydro = hydroScratch ? sampleCascadeHydrologyInto(rx, rz, hydroScratch) : undefined;
        ry = sampleForestGroundY(rx, rz, closest, rHydro).y;
      } else {
        rx = 100 + rand() * 78;
        const bankSide = rand() < 0.5 ? -1 : 1;
        rz = 125 + Math.sin((rx - 140) * 0.06) * 2.5 + bankSide * (4.8 + rand() * 5.2);
        ry = sampleForestGroundY(rx, rz).y;
      }
    } else {
      const dist = nearRocky
        ? (isCascade ? 190 + rand() * 125 : 452 + rand() * 118)
        : rand() * track.totalLength;
      const s = track.sampleAtDistanceInto(dist, sampleScratch);
      if (s.isBridge) continue;
      halfW = s.width * 0.5;
      const side = rand() > 0.5 ? 1 : -1;
      lat = side * (halfW + 1.7 + rand() * (nearRocky ? 9.5 : 14.5));
      rx = s.position.x + s.flatRight.x * lat;
      rz = s.position.z + s.flatRight.z * lat;
      const rHydro = hydroScratch ? sampleCascadeHydrologyInto(rx, rz, hydroScratch) : undefined;
      ry = sampleForestGroundY(rx, rz, undefined, rHydro).y;
    }

    const isSmallStone = nearCreek ? rand() < 0.65 : rand() < 0.45;
    const sizeTier = isCascade ? rand() : 0.5;
    const sx = isSmallStone
      ? 0.22 + rand() * (isCascade ? 0.85 : 0.44)
      : sizeTier > 0.84
        ? 1.9 + rand() * 1.45
        : 0.72 + rand() * 1.45;
    const sy = isSmallStone
      ? 0.14 + rand() * (isCascade ? 0.52 : 0.28)
      : sx * (0.54 + rand() * 0.42);
    const sz = isSmallStone
      ? 0.22 + rand() * (isCascade ? 0.85 : 0.44)
      : sx * (0.76 + rand() * 0.44);

    if (!isSmallStone && (nearRocky || (isCascade && sizeTier > 0.65))) {
      const m = composeMat(
        sx,
        sy,
        sz,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.26,
        (rand() - 0.5) * 0.26,
        rx,
        ry - sy * 0.18,
        rz,
      );
      const bucket = i % 4;
      const isAltSeed = ((i >> 2) & 1) === 1;
      if (bucket === 0) (isAltSeed ? graniteCastMatsB : graniteCastMatsA).push(m);
      else if (bucket === 1) (isAltSeed ? sedimentaryCastMatsB : sedimentaryCastMatsA).push(m);
      else if (bucket === 2) (isAltSeed ? boulderCastMatsB : boulderCastMatsA).push(m);
      else (isAltSeed ? riverCastMatsB : riverCastMatsA).push(m);
    } else {
      const m = composeMat(
        sx,
        sy,
        sz,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.26,
        (rand() - 0.5) * 0.26,
        rx,
        ry - sy * 0.18,
        rz,
      );
      const isAltSeed = ((i >> 1) & 1) === 1;
      if (nearCreek || i % 2 === 0) (isAltSeed ? satRiverMatsB : satRiverMatsA).push(m);
      else (isAltSeed ? satGraniteMatsB : satGraniteMatsA).push(m);
    }

    if (!isSmallStone && !nearCreek && Math.abs(lat) < halfW + 10) {
      colliders.push({
        x: rx,
        y: ry,
        z: rz,
        radius: Math.max(sx, sz) * 0.78,
        height: sy * 1.25,
        kind: 'rock',
      });
    }

    if (!isSmallStone && rand() < 0.72) {
      const satCount = 2 + (i % 2);
      for (let c = 0; c < satCount; c++) {
        const ang = rand() * Math.PI * 2;
        const dist = 0.85 + rand() * 1.35;
        const cx = rx + Math.cos(ang) * dist;
        const cz = rz + Math.sin(ang) * dist;
        const cHydro = hydroScratch ? sampleCascadeHydrologyInto(cx, cz, hydroScratch) : undefined;
        const cy = sampleForestGroundY(cx, cz, undefined, cHydro).y;
        const csScale = isCascade ? 0.22 + rand() * 0.72 : 0.26 + rand() * 0.42;
        const m = composeMat(
          csScale,
          csScale * 0.72,
          csScale * 0.92,
          rand() * Math.PI * 2,
          (rand() - 0.5) * 0.3,
          (rand() - 0.5) * 0.3,
          cx,
          cy - csScale * 0.14,
          cz,
        );
        if (c % 2 === 0) ((i + c) % 4 < 2 ? satRiverMatsA : satRiverMatsB).push(m);
        else ((i + c) % 4 < 2 ? satGraniteMatsA : satGraniteMatsB).push(m);
      }
    }
  }

  // Dedicated Sculpted Waterfall Cliff Alcove & Plunge Pool Rock Massif on Cascade Creek
  if (isCascade) {
    const wf = CASCADE_WATERFALL;
    const cliffProtos = [graniteInstProto, sedimentaryInstProto, boulderInstProto];
    // Left & right steep cliffside rock formations framing the 2-tier cascade
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      for (let tier = 0; tier < 10; tier++) {
        const ht = tier / 9;
        const bx = wf.crestX + side * (6.2 + rand() * 8.5);
        const bz = wf.crestZ - 10.0 + rand() * 20.0;
        const by = ht * 13.8 - 0.4;
        const sx = 2.4 + rand() * 3.1;
        const sy = 2.0 + rand() * 2.8;
        const sz = 2.3 + rand() * 2.9;
        const rInst = addInst(
          cliffProtos[(tier + sideIdx) % cliffProtos.length],
          `wfCliff_${sideIdx}_${tier}`,
          true,
        );
        rInst.position.set(bx, by, bz);
        rInst.scaling.set(sx, sy, sz);
        rInst.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
      }
    }
    // Mid-ledge rock shelf splitting upper & lower cascade tiers + upper headwall blocks
    for (let c = 0; c < 14; c++) {
      const isMidLedge = c < 7;
      const bx = wf.crestX + (rand() - 0.5) * (isMidLedge ? 14.0 : 22.0);
      const bz = isMidLedge ? 150.8 + rand() * 3.2 : wf.crestZ + 4.5 + rand() * 14.0;
      const by = isMidLedge ? wf.midLedgeY - 1.2 + rand() * 0.9 : wf.topY - 1.5 + rand() * 2.5;
      const sx = 2.1 + rand() * 2.9;
      const sy = 1.6 + rand() * 2.4;
      const sz = 2.0 + rand() * 2.6;
      satGraniteMatsB.push(
        composeMat(
          sx,
          sy,
          sz,
          rand() * Math.PI * 2,
          (rand() - 0.5) * 0.2,
          (rand() - 0.5) * 0.2,
          bx,
          by,
          bz,
        ),
      );
    }
    // Plunge pool rim boulders (varied sizes 0.65..3.1, avoiding southern outflow & track)
    for (let p = 0; p < 22; p++) {
      const ang = -0.35 * Math.PI + (p / 21) * Math.PI * 1.7;
      const rad = wf.poolRadius * (0.82 + rand() * 0.26);
      const bx = wf.poolX + Math.cos(ang) * rad * 1.06;
      const bz = wf.poolZ + Math.sin(ang) * rad * 0.94;
      if (bz < 137) continue;
      const closest = track.findClosestSampleInto(bx, bz, closestScratch);
      if (Math.abs(closest.lateralOffset) < closest.sample.width * 0.5 + 2.5) continue;
      const pHydro = hydroScratch ? sampleCascadeHydrologyInto(bx, bz, hydroScratch) : undefined;
      const by = sampleForestGroundY(bx, bz, closest, pHydro).y;
      const sx = 0.65 + rand() * 2.35;
      const sy = sx * (0.55 + rand() * 0.45);
      const sz = sx * (0.75 + rand() * 0.42);
      const rm = composeMat(
        sx,
        sy,
        sz,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.22,
        (rand() - 0.5) * 0.22,
        bx,
        by - sy * 0.22,
        bz,
      );
      if (p % 2 === 0) satRiverMatsA.push(rm);
      else satRiverMatsB.push(rm);
    }
  }

  // --- 4. Fallen Curved Barked Logs & Weathered Tree Stumps ---
  const logCount = isCascade ? 26 : 18;
  for (let i = 0; i < logCount; i++) {
    const s = track.sampleAtDistanceInto((i / logCount) * track.totalLength + 10, sampleScratch);
    if (s.isBridge || s.isRamp) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 4.4 + rand() * 4.5);
    const lx = s.position.x + s.flatRight.x * lat;
    const lz = s.position.z + s.flatRight.z * lat;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(lx, lz, hydroScratch);
      if (hydro.inStreamChannel) continue;
    }
    const ly = sampleForestGroundY(lx, lz, undefined, hydro).y;
    if (ly < 0.4) continue;

    const girth = isCascade ? 0.62 + rand() * 0.95 : 1.0;
    const lenScale = isCascade ? 0.58 + rand() * 1.25 : 1.0;
    const lm = composeMat(
      girth,
      lenScale,
      girth,
      Math.atan2(s.tangent.x, s.tangent.z) + (rand() - 0.5) * 0.55,
      0,
      Math.PI * 0.5,
      lx,
      ly + 0.08 * girth,
      lz,
    );
    if (i % 2 === 0) logMatsA.push(lm);
    else logMatsB.push(lm);
  }

  const targetStumps = Math.round((isCascade ? 24 : 18) * densityScale);
  let stumpsSpawned = 0;
  for (let attempt = 0; attempt < targetStumps * 4 && stumpsSpawned < targetStumps; attempt++) {
    const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
    if (s.isBridge || s.isRamp) continue;
    const side = rand() < 0.5 ? -1 : 1;
    const lat = side * (s.width * 0.5 + 3.0 + rand() * 14.5);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(sx, sz, hydroScratch);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.22 || hydro.nearWaterfallAlcove) continue;
    }
    const closest = track.findClosestSampleInto(sx, sz, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat < halfW + 2.6 || closest.sample.isBridge) continue;
    if (treeSpacing.isTooClose(sx, sz)) continue;

    const sy = sampleForestGroundY(sx, sz, closest, hydro).y;
    if (sy < 0.45) continue;

    treeSpacing.add(sx, sz);
    const stumpS = 0.78 + rand() * 0.72;
    const stumpY = stumpS * (0.85 + rand() * 0.45);
    const sm = composeMat(
      stumpS,
      stumpY,
      stumpS,
      rand() * Math.PI * 2,
      (rand() - 0.5) * 0.06,
      (rand() - 0.5) * 0.06,
      sx,
      sy - 0.02,
      sz,
    );
    if (stumpsSpawned % 2 === 0) stumpMatsA.push(sm);
    else stumpMatsB.push(sm);

    if (absLat < halfW + 14) {
      colliders.push({ x: sx, y: sy, z: sz, radius: 0.52 * stumpS, height: 0.9 * stumpY, kind: 'tree' });
    }
    stumpsSpawned++;
  }

  // --- Dedicated Hillside / Mountain Scatter Pass (y > 3.2 && absLat > halfW + 8) ---
  let mountainTreesSpawned = 0;
  for (let attempt = 0; attempt < 460 && mountainTreesSpawned < (isCascade ? 90 : 75); attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(rx, rz, hydroScratch);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.28 || hydro.nearWaterfallAlcove) continue;
    }
    const closest = track.findClosestSampleInto(rx, rz, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest, hydro);
    if (ry <= 3.2) continue;

    const { sxz, sy } = isCascade ? pickTreeScales() : { sxz: 0.65 + rand() * 0.55, sy: 0.65 + rand() * 0.55 };
    const rotY = rand() * Math.PI * 2;
    if (rand() < 0.6) {
      spawnTallPine(rx, ry, rz, sxz, sy, rotY, 3000 + mountainTreesSpawned);
    } else {
      spawnSpruce(rx, ry, rz, sxz, sy, rotY, 3000 + mountainTreesSpawned);
    }
    mountainTreesSpawned++;
  }

  let mountainShrubsSpawned = 0;
  for (let attempt = 0; attempt < 600 && mountainShrubsSpawned < 130; attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(rx, rz, hydroScratch);
      if (hydro.waterfallCliffWeight > 0.45) continue;
    }
    const closest = track.findClosestSampleInto(rx, rz, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest, hydro);
    if (ry <= 3.2) continue;

    const ss = isCascade ? 0.42 + rand() * 1.25 : 0.55 + rand() * 0.65;
    const sm = composeMat(
      ss,
      ss * (isCascade ? 0.65 + rand() * 0.4 : 0.82),
      ss,
      rand() * Math.PI * 2,
      0,
      0,
      rx,
      ry - 0.02,
      rz,
    );
    if (mountainShrubsSpawned % 2 === 0) shrubMatsA.push(sm);
    else shrubMatsB.push(sm);
    mountainShrubsSpawned++;
  }

  let mountainBouldersSpawned = 0;
  for (let attempt = 0; attempt < 500 && mountainBouldersSpawned < (isCascade ? 135 : 110); attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    const closest = track.findClosestSampleInto(rx, rz, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const mHydro = hydroScratch ? sampleCascadeHydrologyInto(rx, rz, hydroScratch) : undefined;
    const { y: ry } = sampleForestGroundY(rx, rz, closest, mHydro);
    if (ry <= 3.2) continue;

    const sx = isCascade ? 0.55 + rand() * 2.45 : 0.8 + rand() * 1.4;
    const sy = isCascade ? 0.42 + rand() * 1.85 : 0.5 + rand() * 0.9;
    const sz = isCascade ? 0.55 + rand() * 2.45 : 0.8 + rand() * 1.4;
    const bm = composeMat(
      sx,
      sy,
      sz,
      rand() * Math.PI * 2,
      (rand() - 0.5) * 0.3,
      (rand() - 0.5) * 0.3,
      rx,
      ry - sy * 0.45,
      rz,
    );
    if (mountainBouldersSpawned % 2 === 0) satGraniteMatsA.push(bm);
    else satGraniteMatsB.push(bm);
    mountainBouldersSpawned++;
  }

  // --- 5. Trackside Timber Corner Fencing (Batched ThinInstances + Preserved Colliders) ---
  const postData: Array<{ px: number; py: number; pz: number; yaw: number }> = [];
  for (let i = 0; i < track.samples.length; i += 4) {
    const s = track.samples[i];
    if (s.isBridge || s.isRamp) continue;
    if (Math.abs(s.curvature) < 0.018) continue;

    const outerSide = s.curvature > 0 ? -1 : 1;
    const lat = outerSide * (s.width * 0.5 + 1.9);
    const px = s.position.x + s.flatRight.x * lat;
    const pz = s.position.z + s.flatRight.z * lat;
    let hydro: CascadeHydrologySample | undefined;
    if (hydroScratch) {
      hydro = sampleCascadeHydrologyInto(px, pz, hydroScratch);
      if (hydro.inStreamChannel) continue;
    }
    const py = sampleForestGroundY(px, pz, undefined, hydro).y;
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);

    postData.push({ px, py, pz, yaw });
    fencePostMats.push(composeMat(1, 1, 1, yaw, 0, 0, px, py + 0.20, pz));
    colliders.push({ x: px, y: py - 0.12, z: pz, radius: 0.3, height: 1.35, kind: 'post' });
  }

  for (let k = 0; k < postData.length - 1; k++) {
    const pA = postData[k];
    const pB = postData[k + 1];
    const distSq = (pB.px - pA.px) ** 2 + (pB.pz - pA.pz) ** 2;
    if (distSq > 36.0) continue;

    const midX = (pA.px + pB.px) * 0.5;
    const midZ = (pA.pz + pB.pz) * 0.5;
    const midY = (pA.py + pB.py) * 0.5 + 0.48;

    const dx = pB.px - pA.px;
    const dy = pB.py - pA.py;
    const dz = pB.pz - pA.pz;
    const len = Math.hypot(dx, dy, dz) || 1;
    const pitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
    const yaw = Math.atan2(dx, dz);

    fenceRailMats.push(composeMat(1, 1, len / 3.0, yaw, pitch, 0, midX, midY, midZ));
  }

  // Upload ThinInstance batches through ProceduralGeometryLibrary
  const pushBatch = (
    geomId: Parameters<AssetManager['getGeometry']>[0],
    seed: number,
    name: string,
    mat: PBRMaterial,
    matrices: Matrix[],
    castShadow = false,
  ) => {
    if (matrices.length === 0) return;
    const proto = assets.getGeometry(geomId, { quality, seed });
    const mesh = assets.geometryLibrary.createInstanceMesh(proto, name, mat, root, matrices, {
      castShadow,
      shadowGenerator,
    });
    if (mesh) ownedMeshes.push(mesh);
  };

  const castRocks = !isSoftwareGl && quality !== 'low';
  pushBatch('rock:angularGranite', 17, 'veg_graniteCastA_batch', rockMat, graniteCastMatsA, castRocks);
  pushBatch('rock:angularGranite', 29, 'veg_graniteCastB_batch', rockMossMat, graniteCastMatsB, castRocks);
  pushBatch('rock:sedimentary', 48, 'veg_sedimentaryCastA_batch', rockMat, sedimentaryCastMatsA, castRocks);
  pushBatch('rock:sedimentary', 63, 'veg_sedimentaryCastB_batch', rockMossMat, sedimentaryCastMatsB, castRocks);
  pushBatch('rock:weatheredBoulder', 53, 'veg_boulderCastA_batch', rockMat, boulderCastMatsA, castRocks);
  pushBatch('rock:weatheredBoulder', 79, 'veg_boulderCastB_batch', rockMossMat, boulderCastMatsB, castRocks);
  pushBatch('rock:riverStone', 31, 'veg_riverCastA_batch', rockMat, riverCastMatsA, castRocks);
  pushBatch('rock:riverStone', 43, 'veg_riverCastB_batch', rockMossMat, riverCastMatsB, castRocks);
  pushBatch('veg:fern', 101, 'veg_fernsA_batch', fernMat, fernMatsA);
  pushBatch('veg:fern', 211, 'veg_fernsB_batch', fernMat, fernMatsB);
  pushBatch('veg:shrub', 1010, 'veg_shrubsA_batch', broadleafMat, shrubMatsA);
  pushBatch('veg:shrub', 2021, 'veg_shrubsB_batch', broadleafMat, shrubMatsB);
  pushBatch('veg:groundPlant', 41, 'veg_flowers_batch', flowerMat, flowerMats);
  pushBatch('detail:exposedRoot', 31, 'veg_rootsA_batch', barkStaticMat, rootMatsA);
  pushBatch('detail:exposedRoot', 59, 'veg_rootsB_batch', barkStaticMat, rootMatsB);
  pushBatch('detail:fallenLog', 19, 'veg_logsA_batch', barkStaticMat, logMatsA);
  pushBatch('detail:fallenLog', 37, 'veg_logsB_batch', barkStaticMat, logMatsB);
  pushBatch('detail:treeStump', 71, 'veg_stumpsA_batch', barkStaticMat, stumpMatsA);
  pushBatch('detail:treeStump', 89, 'veg_stumpsB_batch', barkStaticMat, stumpMatsB);
  pushBatch('rock:angularGranite', 17, 'veg_graniteA_batch', rockMat, satGraniteMatsA);
  pushBatch('rock:angularGranite', 29, 'veg_graniteB_batch', rockMossMat, satGraniteMatsB);
  pushBatch('rock:riverStone', 31, 'veg_riverStonesA_batch', rockMat, satRiverMatsA);
  pushBatch('rock:riverStone', 43, 'veg_riverStonesB_batch', rockMossMat, satRiverMatsB);
  pushBatch('infra:fencePost', 101, 'veg_fencePosts_batch', fenceWoodMat, fencePostMats);
  pushBatch('infra:fenceRail', 101, 'veg_fenceRails_batch', fenceWoodMat, fenceRailMats);

  // Finalize Tree LOD Controller around start camera focus
  const startSample = track.sampleAtDistance(0);
  treeLod.finalize(startSample.position, treeMeshes);

  return {
    root,
    colliders,
    swayingFoliage,
    treeMeshes,
    treeCount: treeLod.getTreeCount(),
    lodCounts: treeLod.lodCounts,
    activeShadowCasterCount: treeLod.treeShadowCasters,
    buildDurationMs: performance.now() - tVegStart,
    update: (cameraPos) => treeLod.update(cameraPos),
    getLodStats: () => treeLod.getStats(),
    dispose: () => {
      treeLod.dispose();
      instances.forEach((inst) => inst.dispose());
      ownedMeshes.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
