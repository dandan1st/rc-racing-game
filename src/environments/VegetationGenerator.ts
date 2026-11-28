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
} from '@babylonjs/core';
import { createSeededRandom } from '../assets/geometry/NatureGeometryBuilders';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { WindUniformState } from './VegetationWindPlugin';
import { CloudShadowUniformState } from './CloudShadowPlugin';
import { evaluateForestTerrainHeight } from './TerrainGenerator';
import { CASCADE_STREAMS, CASCADE_WATERFALL, sampleCascadeHydrology } from './CascadeHydrology';
import type { GraphicsQuality, ObstacleCollider, TrackSample } from '../types/game';

export interface VegetationResult {
  root: TransformNode;
  colliders: ObstacleCollider[];
  swayingFoliage: TransformNode[];
  treeMeshes: AbstractMesh[];
  dispose: () => void;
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
  const barkMat = assets.createPBRMaterial('bark012SharedMat', {
    quality,
    albedoTex: assets.bark012Albedo,
    bumpTex: assets.bark012Normal,
    roughnessTex: assets.bark012Roughness,
    ambientTex: assets.bark012Ao,
    ambientStrength: 0.85,
    bumpLevel: 1.15,
    color: new Color3(1.0, 0.96, 0.90),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.25,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.048, heightOrigin: 0.0, flutterFreq: 1.4 },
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
    bumpLevel: 0.85,
    color: new Color3(1.0, 1.02, 0.96),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.14,
    environmentIntensity: 0.34,
    alphaCutout: true,
    alphaCutOff: 0.26,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.28, 0.52, 0.14),
    subSurfaceIntensity: 0.24,
    treeFoliageMode: 'pine',
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.16, heightOrigin: -0.6, flutterFreq: 3.4 },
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
    bumpLevel: 0.85,
    color: new Color3(0.95, 1.0, 1.0),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.14,
    environmentIntensity: 0.34,
    alphaCutout: true,
    alphaCutOff: 0.26,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.22, 0.48, 0.24),
    subSurfaceIntensity: 0.22,
    treeFoliageMode: 'spruce',
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.18, heightOrigin: -0.6, flutterFreq: 3.8 },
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
    bumpLevel: 0.90,
    color: new Color3(1.12, 1.18, 0.96),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.24,
    environmentIntensity: 0.48,
    alphaCutout: true,
    alphaCutOff: 0.34,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.45, 0.72, 0.22),
    subSurfaceIntensity: 0.38,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.2, heightOrigin: -0.8, flutterFreq: 4.5 },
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
    bumpLevel: 0.90,
    color: new Color3(1.26, 1.06, 0.72),
    roughness: 1.0,
    metallic: 0.0,
    specularIntensity: 0.24,
    environmentIntensity: 0.48,
    alphaCutout: true,
    alphaCutOff: 0.34,
    backFaceCulling: false,
    twoSidedLighting: true,
    subSurfaceTint: new Color3(0.62, 0.64, 0.20),
    subSurfaceIntensity: 0.38,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.2, heightOrigin: -0.8, flutterFreq: 4.5 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const fernMat = assets.createPBRMaterial('fernCutoutMat', {
    quality,
    albedoTex: assets.fernFrondTex,
    color: new Color3(0.92, 0.98, 0.86),
    roughness: 0.82,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.24, heightOrigin: 0.0, flutterFreq: 5.0 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  return {
    barkMat,
    pineNeedleMat,
    spruceNeedleMat,
    broadleafMat,
    broadleafWarmMat,
    fernMat,
  };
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
  const root = new TransformNode(`${opts.preset}ParkFoliage`, scene);
  const ownedMeshes: Mesh[] = [];
  const instances: InstancedMesh[] = [];
  const treeMeshes: AbstractMesh[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(opts.seed);
  const cs = cloudShadow ?? assets.sharedCloudShadow;

  const mats = createSharedFoliageMaterials(assets, quality, sharedWind, cs);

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

  const pineTrunkProto = bindLocalProto('tree:pineTrunk', 101, mats.barkMat, `${opts.preset}_pineTrunk`);
  const pineBoughLow = bindLocalProto('tree:pineBoughLow', 303, mats.pineNeedleMat, `${opts.preset}_pineBLow`);
  const pineBoughMid = bindLocalProto('tree:pineBoughMid', 404, mats.pineNeedleMat, `${opts.preset}_pineBMid`);
  const pineBoughTop = bindLocalProto('tree:pineBoughTop', 505, mats.pineNeedleMat, `${opts.preset}_pineBTop`);
  const oakTrunkProto = bindLocalProto('tree:broadleafTrunk', 707, mats.barkMat, `${opts.preset}_oakTrunk`);
  const oakCrownProto = bindLocalProto('tree:broadleafCrown', 909, mats.broadleafMat, `${opts.preset}_oakCrown`);
  const oakCrownWarmProto = bindLocalProto('tree:broadleafCrownWarm', 919, mats.broadleafWarmMat, `${opts.preset}_oakCrownWarm`);

  const addInst = (proto: Mesh, name: string, castShadow = false): InstancedMesh => {
    const inst = proto.createInstance(name);
    inst.parent = root;
    instances.push(inst);
    if (castShadow && shadowGenerator && !isSoftwareGl && quality !== 'low') {
      shadowGenerator.addShadowCaster(inst, false);
    }
    return inst;
  };

  const densityScale = isSoftwareGl ? 0.55 : quality === 'low' ? 0.65 : quality === 'ultra' ? 1.2 : 1.0;
  const targetTrees = Math.round(opts.treeCount * densityScale);
  const placed: Array<{ x: number; z: number }> = [];
  let treeIdx = 0;

  for (let attempt = 0; attempt < targetTrees * 8 && treeIdx < targetTrees; attempt++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge || s.isRamp) continue;
    const side = rand() < 0.5 ? -1 : 1;
    const lat = side * (s.width * 0.5 + opts.minRoadClearance + rand() * opts.maxRoadDistance);
    const x = s.position.x + s.flatRight.x * lat;
    const z = s.position.z + s.flatRight.z * lat;

    if (Math.hypot(x, z) > opts.maxArenaRadius) continue;

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (closest.sample.isBridge || absLat < halfW + opts.minRoadClearance) continue;

    let tooClose = false;
    for (let k = 0; k < placed.length; k++) {
      const dx = x - placed[k].x;
      const dz = z - placed[k].z;
      if (dx * dx + dz * dz < 42) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const y = opts.evaluateGroundY(x, z, closest.sample, absLat, halfW);
    placed.push({ x, z });

    const scale = 0.78 + rand() * 0.45;
    const rotY = rand() * Math.PI * 2;
    const useConifer = opts.preset === 'school' ? rand() < 0.35 : rand() < 0.25;

    if (useConifer) {
      const trunk = addInst(pineTrunkProto, `${opts.preset}_pineT_${treeIdx}`, true);
      trunk.position.set(x, y, z);
      trunk.scaling.set(scale, scale, scale);
      trunk.rotation.y = rotY;
      treeMeshes.push(trunk);
      const heights = [2.6, 3.6, 4.6, 5.6, 6.6, 7.6];
      const protos = [pineBoughLow, pineBoughLow, pineBoughMid, pineBoughMid, pineBoughTop, pineBoughTop];
      const scales = [1.05, 0.92, 0.88, 0.74, 0.68, 0.48];
      for (let t = 0; t < heights.length; t++) {
        const b = addInst(protos[t], `${opts.preset}_pineB_${treeIdx}_${t}`, t < 3);
        b.position.set(x, y + heights[t] * scale, z);
        b.scaling.set(scale * scales[t], scale * scales[t] * 1.1, scale * scales[t]);
        b.rotation.y = rotY + t * 0.95;
        treeMeshes.push(b);
      }
    } else {
      const crownProto = treeIdx % 4 === 0 ? oakCrownWarmProto : oakCrownProto;
      const trunk = addInst(oakTrunkProto, `${opts.preset}_oakT_${treeIdx}`, true);
      trunk.position.set(x, y, z);
      trunk.scaling.set(scale, scale, scale);
      trunk.rotation.y = rotY;
      treeMeshes.push(trunk);

      const mainCrown = addInst(crownProto, `${opts.preset}_oakC_${treeIdx}`, true);
      mainCrown.position.set(x, y + 4.95 * scale, z);
      mainCrown.scaling.set(scale * 1.08, scale * 0.96, scale * 1.08);
      mainCrown.rotation.y = rotY;
      treeMeshes.push(mainCrown);

      for (let c = 0; c < 3; c++) {
        const sub = addInst(crownProto, `${opts.preset}_oakSub_${treeIdx}_${c}`, false);
        const ang = rotY + c * 2.1 + 0.4;
        sub.position.set(
          x + Math.cos(ang) * 1.45 * scale,
          y + (4.15 + (c % 2) * 0.55) * scale,
          z + Math.sin(ang) * 1.45 * scale,
        );
        sub.scaling.set(scale * 0.72, scale * 0.68, scale * 0.72);
        sub.rotation.y = ang;
        treeMeshes.push(sub);
      }
    }

    if (absLat < halfW + 14) {
      colliders.push({ x, y, z, radius: 0.54 * scale, height: 4.8, kind: 'tree' });
    }

    treeIdx++;
  }

  // Park / roadside shrubs
  const shrubMats: Matrix[] = [];
  const targetShrubs = Math.round(opts.shrubCount * densityScale);
  for (let i = 0; i < targetShrubs * 3 && shrubMats.length < targetShrubs; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge || s.isRamp) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + opts.minRoadClearance * 0.72 + rand() * 11.0);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    if (Math.hypot(sx, sz) > opts.maxArenaRadius) continue;

    const closest = track.findClosestSample(sx, sz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (closest.sample.isBridge || absLat < halfW + opts.minRoadClearance * 0.65) continue;

    const sy = opts.evaluateGroundY(sx, sz, closest.sample, absLat, halfW);
    const ss = 0.62 + rand() * 0.65;
    shrubMats.push(
      Matrix.Compose(
        new Vector3(ss, ss * 0.8, ss),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(sx, sy + 0.22 * ss, sz),
      ),
    );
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
    dispose: () => {
      instances.forEach((inst) => inst.dispose());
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
  const root = new TransformNode('forestVegetation', scene);
  const ownedMeshes: Mesh[] = [];
  const instances: InstancedMesh[] = [];
  const treeMeshes: AbstractMesh[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(7731);
  const cs = cloudShadow ?? assets.sharedCloudShadow;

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
    precomputed?: ReturnType<GeneratedTrack['findClosestSample']>,
  ): { y: number; closest: ReturnType<GeneratedTrack['findClosestSample']>; absLat: number; halfW: number } => {
    const closest = precomputed ?? track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    const y = evaluateForestTerrainHeight(x, z, track, closest.sample, absLat, halfW);
    return { y, closest, absLat, halfW };
  };

  // Shared PBR Cutout & Bark Materials cached via AssetManager & ProceduralMaterialLibrary
  const {
    barkMat,
    pineNeedleMat,
    spruceNeedleMat,
    broadleafMat,
    broadleafWarmMat,
    fernMat,
  } = createSharedFoliageMaterials(assets, quality, sharedWind, cs);

  const rockMat = assets.getMaterialPreset('rock', {
    variant: 'forestBoulder',
    quality: 'low',
    tint: new Color3(0.92, 0.9, 0.87),
    roughness: 0.88,
    metallic: 0.03,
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

  // --- Clone shared Geometry Prototypes locally for per-material instancing ---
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

  // Tree prototypes (instanced individually for per-tree shadow casting & hierarchical foliage)
  const pineTrunkProto = bindLocalProto('tree:pineTrunk', 101, barkMat, 'veg_pineTrunkProto');
  const spruceTrunkProto = bindLocalProto('tree:spruceTrunk', 202, barkMat, 'veg_spruceTrunkProto');
  const pineBoughLower = bindLocalProto('tree:pineBoughLow', 303, pineNeedleMat, 'veg_pineBLowProto');
  const pineBoughMid = bindLocalProto('tree:pineBoughMid', 404, pineNeedleMat, 'veg_pineBMidProto');
  const pineBoughTop = bindLocalProto('tree:pineBoughTop', 505, pineNeedleMat, 'veg_pineBTopProto');
  const spruceBough = bindLocalProto('tree:spruceBough', 606, spruceNeedleMat, 'veg_spruceBProto');
  const oakTrunkProtoA = bindLocalProto('tree:broadleafTrunk', 707, barkMat, 'veg_oakTrunkAProto');
  const oakTrunkProtoB = bindLocalProto('tree:broadleafTrunk', 808, barkMat, 'veg_oakTrunkBProto');
  const oakCrownProto = bindLocalProto('tree:broadleafCrown', 909, broadleafMat, 'veg_oakCrownProto');
  const oakCrownWarmProto = bindLocalProto('tree:broadleafCrownWarm', 919, broadleafWarmMat, 'veg_oakCrownWarmProto');

  // Shadow-casting main boulders prototype
  const graniteInstProto = bindLocalProto('rock:angularGranite', 17, rockMat, 'veg_graniteCastProto');
  const sedimentaryInstProto = bindLocalProto('rock:sedimentary', 48, rockMat, 'veg_sedimentaryCastProto');
  const boulderInstProto = bindLocalProto('rock:weatheredBoulder', 53, rockMat, 'veg_boulderCastProto');
  const riverInstProto = bindLocalProto('rock:riverStone', 31, rockMat, 'veg_riverCastProto');

  const addInst = (proto: Mesh, name: string, castShadow = false): InstancedMesh => {
    const inst = proto.createInstance(name);
    inst.parent = root;
    instances.push(inst);
    if (castShadow && shadowGenerator && !isSoftwareGl && quality !== 'low') {
      shadowGenerator.addShadowCaster(inst, false);
    }
    return inst;
  };

  // ThinInstance accumulation buffers for static scatter
  const fernMats: Matrix[] = [];
  const shrubMats: Matrix[] = [];
  const flowerMats: Matrix[] = [];
  const rootMats: Matrix[] = [];
  const logMats: Matrix[] = [];
  const satGraniteMats: Matrix[] = [];
  const satRiverMats: Matrix[] = [];
  const fencePostMats: Matrix[] = [];
  const fenceRailMats: Matrix[] = [];

  const spawnTallPine = (
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    idx: number,
  ) => {
    const trunk = addInst(pineTrunkProto, `pineT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scaleXZ, scaleY, scaleXZ);
    trunk.rotation.y = rotY;
    treeMeshes.push(trunk);

    const heights = [2.45, 3.4, 4.3, 5.2, 6.1, 7.0, 7.9, 8.6];
    const protos = [
      pineBoughLower,
      pineBoughLower,
      pineBoughLower,
      pineBoughMid,
      pineBoughMid,
      pineBoughMid,
      pineBoughTop,
      pineBoughTop,
    ];
    const scales = [1.14, 1.04, 0.94, 0.96, 0.84, 0.72, 0.70, 0.46];
    for (let t = 0; t < heights.length; t++) {
      const b = addInst(protos[t], `pineB_${idx}_${t}`, t < 3);
      b.position.set(x, y + heights[t] * scaleY, z);
      b.scaling.set(scaleXZ * scales[t], scaleY * scales[t] * 1.15, scaleXZ * scales[t]);
      b.rotation.y = rotY + t * 0.92;
      treeMeshes.push(b);
    }
  };

  const spawnSpruce = (
    x: number,
    y: number,
    z: number,
    scaleXZ: number,
    scaleY: number,
    rotY: number,
    idx: number,
  ) => {
    const trunk = addInst(spruceTrunkProto, `spruceT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scaleXZ, scaleY, scaleXZ);
    trunk.rotation.y = rotY;
    treeMeshes.push(trunk);

    for (let t = 0; t < 8; t++) {
      const b = addInst(t >= 6 ? pineBoughTop : spruceBough, `spruceB_${idx}_${t}`, t < 3);
      const sXZ = (1.16 - t * 0.125) * scaleXZ;
      const sY = (1.16 - t * 0.125) * scaleY;
      b.position.set(x, y + (1.35 + t * 0.88) * scaleY, z);
      b.scaling.set(sXZ, sY * 1.15, sXZ);
      b.rotation.y = rotY + t * 1.08;
      treeMeshes.push(b);
    }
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
    const trunkProto = idx % 2 === 0 ? oakTrunkProtoA : oakTrunkProtoB;
    const crownProto = idx % 5 === 0 ? oakCrownWarmProto : oakCrownProto;

    const trunk = addInst(trunkProto, `oakT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scaleXZ, scaleY, scaleXZ);
    trunk.rotation.y = rotY;
    treeMeshes.push(trunk);

    const mainCrown = addInst(crownProto, `oakC_${idx}`, true);
    mainCrown.position.set(x, y + 4.95 * scaleY, z);
    mainCrown.scaling.set(scaleXZ * 1.08, scaleY * 0.96, scaleXZ * 1.08);
    mainCrown.rotation.y = rotY;
    treeMeshes.push(mainCrown);

    for (let c = 0; c < 3; c++) {
      const sub = addInst(crownProto, `oakSub_${idx}_${c}`, false);
      const ang = rotY + c * 2.1 + 0.4;
      sub.position.set(
        x + Math.cos(ang) * 1.45 * scaleXZ,
        y + (4.15 + (c % 2) * 0.55) * scaleY,
        z + Math.sin(ang) * 1.45 * scaleXZ,
      );
      sub.scaling.set(scaleXZ * 0.72, scaleY * 0.68, scaleXZ * 0.72);
      sub.rotation.y = ang;
      treeMeshes.push(sub);
    }
  };

  const isCascade = track.definition.environmentId === 'cascade';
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
  const placedTreeCoords: Array<{ x: number; z: number }> = [];
  const totalTrees = Math.round((isCascade ? 235 : 205) * densityScale);
  let treeIdx = 0;

  for (let attempt = 0; attempt < totalTrees * 7 && treeIdx < totalTrees; attempt++) {
    let x: number;
    let z: number;
    if (treeIdx < totalTrees * 0.68) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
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

    if (isCascade) {
      const hydro = sampleCascadeHydrology(x, z);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.22 || hydro.nearWaterfallAlcove) continue;
    } else if (z > 113 && z < 137 && x > 95 && x < 185) {
      continue;
    }

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const minClearance = closest.sample.width * 0.5 + 4.8;
    if (absLat < minClearance) continue;

    const minSpacingSq = isCascade ? 22 : 30;
    let tooClose = false;
    for (let k = 0; k < placedTreeCoords.length; k++) {
      const dx = x - placedTreeCoords[k].x;
      const dz = z - placedTreeCoords[k].z;
      if (dx * dx + dz * dz < minSpacingSq) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const { y } = sampleForestGroundY(x, z, closest);
    if (y < 0.55) continue;

    placedTreeCoords.push({ x, z });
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
      const fc = track.findClosestSample(fx, fz);
      if (Math.abs(fc.lateralOffset) > fc.sample.width * 0.5 + 2.3) {
        const { y: fy } = sampleForestGroundY(fx, fz, fc);
        const fs = isCascade ? 0.48 + rand() * 1.45 : 0.8 + rand() * 0.75;
        const fsY = fs * (isCascade ? 0.78 + rand() * 0.52 : 1.0);
        fernMats.push(
          Matrix.Compose(
            new Vector3(fs, fsY, fs),
            Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
            new Vector3(fx, fy - 0.02, fz),
          ),
        );
      }
    }

    if (rand() < 0.42) {
      const rAng = rand() * Math.PI * 2;
      const rootScale = isCascade ? Math.max(0.65, sxz * (0.85 + rand() * 0.45)) : 1.0;
      rootMats.push(
        Matrix.Compose(
          new Vector3(rootScale, rootScale, rootScale),
          Quaternion.RotationYawPitchRoll(-rAng, 0, 1.32),
          new Vector3(x + Math.cos(rAng) * 0.35 * sxz, y + 0.06, z + Math.sin(rAng) * 0.35 * sxz),
        ),
      );
    }

    treeIdx++;
  }

  // --- 2. Dense 3D Understory Cover (Batched ThinInstances) ---
  const shrubCount = Math.round((isCascade ? 185 : 145) * densityScale);
  for (let i = 0; i < shrubCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 2.3 + rand() * 11.5);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    if (isCascade) {
      const hydro = sampleCascadeHydrology(sx, sz);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.25) continue;
    }
    const { y: sy, absLat: sAbsLat, halfW: sHalfW } = sampleForestGroundY(sx, sz);
    if (sy < 0.45 || sAbsLat < sHalfW + 1.8) continue;

    const ss = isCascade ? 0.40 + rand() * 1.55 : 0.65 + rand() * 0.85;
    const ssY = ss * (isCascade ? 0.68 + rand() * 0.45 : 0.75);
    const ssZ = ss * (isCascade ? 0.84 + rand() * 0.34 : 1.0);
    shrubMats.push(
      Matrix.Compose(
        new Vector3(ss, ssY, ssZ),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(sx, sy + 0.25 * ssY, sz),
      ),
    );
  }

  const fernCoverCount = Math.round((isCascade ? 280 : 220) * densityScale);
  for (let i = 0; i < fernCoverCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 1.55 + rand() * 12.5);
    const gx = s.position.x + s.flatRight.x * lat;
    const gz = s.position.z + s.flatRight.z * lat;
    if (isCascade) {
      const hydro = sampleCascadeHydrology(gx, gz);
      if (hydro.distToStream < hydro.streamHalfWidth + 0.45 || hydro.inPool) continue;
    }
    const { y: gy, absLat: gAbsLat, halfW: gHalfW } = sampleForestGroundY(gx, gz);
    if (gy < 0.45 || gAbsLat < gHalfW + 1.35) continue;

    const gs = isCascade ? 0.45 + rand() * 1.72 : 0.78 + rand() * 0.85;
    const gsY = gs * (isCascade ? 0.82 + rand() * 0.46 : 1.0);
    fernMats.push(
      Matrix.Compose(
        new Vector3(gs, gsY, gs),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(gx, gy - 0.02, gz),
      ),
    );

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
        for (let sub = 0; sub < 5; sub++) {
          const t = rand();
          const cx = a.x + (b.x - a.x) * t;
          const cz = a.z + (b.z - a.z) * t;
          const vx = b.x - a.x;
          const vz = b.z - a.z;
          const len = Math.hypot(vx, vz) || 1;
          const px = -vz / len;
          const pz = vx / len;
          const bankSide = rand() < 0.5 ? -1 : 1;
          const bankDist = st.halfWidth + 0.85 + rand() * 3.8;
          const fx = cx + px * bankSide * bankDist + (rand() - 0.5) * 1.2;
          const fz = cz + pz * bankSide * bankDist + (rand() - 0.5) * 1.2;
          const closest = track.findClosestSample(fx, fz);
          const absLat = Math.abs(closest.lateralOffset);
          const halfW = closest.sample.width * 0.5;
          if (absLat <= halfW + 1.6) continue;
          const fy = evaluateForestTerrainHeight(fx, fz, track, closest.sample, absLat, halfW);
          if (fy < 0.36) continue;
          const fScale = 0.52 + rand() * 1.65;
          fernMats.push(
            Matrix.Compose(
              new Vector3(fScale, fScale * (0.88 + rand() * 0.45), fScale),
              Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
              new Vector3(fx, fy - 0.02, fz),
            ),
          );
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
        const closest = track.findClosestSample(rx, rz);
        halfW = closest.sample.width * 0.5;
        lat = closest.lateralOffset;
        if (Math.abs(lat) <= halfW + 1.8) continue;
        ry = sampleForestGroundY(rx, rz, closest).y;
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
      const s = track.sampleAtDistance(dist);
      if (s.isBridge) continue;
      halfW = s.width * 0.5;
      const side = rand() > 0.5 ? 1 : -1;
      lat = side * (halfW + 1.7 + rand() * (nearRocky ? 9.5 : 14.5));
      rx = s.position.x + s.flatRight.x * lat;
      rz = s.position.z + s.flatRight.z * lat;
      ry = sampleForestGroundY(rx, rz).y;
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
      const proto =
        i % 4 === 0
          ? graniteInstProto
          : i % 4 === 1
            ? sedimentaryInstProto
            : i % 4 === 2
              ? boulderInstProto
              : riverInstProto;
      const rInst = addInst(proto, `rock_${i}`, true);
      rInst.position.set(rx, ry - sy * 0.18, rz);
      rInst.scaling.set(sx, sy, sz);
      rInst.rotation.set((rand() - 0.5) * 0.26, rand() * Math.PI * 2, (rand() - 0.5) * 0.26);
    } else {
      const m = Matrix.Compose(
        new Vector3(sx, sy, sz),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.26, (rand() - 0.5) * 0.26),
        new Vector3(rx, ry - sy * 0.18, rz),
      );
      if (nearCreek || i % 2 === 0) satRiverMats.push(m);
      else satGraniteMats.push(m);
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
        const cy = sampleForestGroundY(cx, cz).y;
        const csScale = isCascade ? 0.22 + rand() * 0.72 : 0.26 + rand() * 0.42;
        const m = Matrix.Compose(
          new Vector3(csScale, csScale * 0.72, csScale * 0.92),
          Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3),
          new Vector3(cx, cy - csScale * 0.14, cz),
        );
        if (c % 2 === 0) satRiverMats.push(m);
        else satGraniteMats.push(m);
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
      satGraniteMats.push(
        Matrix.Compose(
          new Vector3(sx, sy, sz),
          Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.2, (rand() - 0.5) * 0.2),
          new Vector3(bx, by, bz),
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
      const closest = track.findClosestSample(bx, bz);
      if (Math.abs(closest.lateralOffset) < closest.sample.width * 0.5 + 2.5) continue;
      const by = sampleForestGroundY(bx, bz, closest).y;
      const sx = 0.65 + rand() * 2.35;
      const sy = sx * (0.55 + rand() * 0.45);
      const sz = sx * (0.75 + rand() * 0.42);
      satRiverMats.push(
        Matrix.Compose(
          new Vector3(sx, sy, sz),
          Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.22, (rand() - 0.5) * 0.22),
          new Vector3(bx, by - sy * 0.22, bz),
        ),
      );
    }
  }

  // --- 4. Fallen Curved Barked Logs ---
  const logCount = isCascade ? 26 : 18;
  for (let i = 0; i < logCount; i++) {
    const s = track.sampleAtDistance((i / logCount) * track.totalLength + 10);
    if (s.isBridge || s.isRamp) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 4.4 + rand() * 4.5);
    const lx = s.position.x + s.flatRight.x * lat;
    const lz = s.position.z + s.flatRight.z * lat;
    if (isCascade && sampleCascadeHydrology(lx, lz).inStreamChannel) continue;
    const ly = sampleForestGroundY(lx, lz).y;
    if (ly < 0.4) continue;

    const girth = isCascade ? 0.62 + rand() * 0.95 : 1.0;
    const lenScale = isCascade ? 0.58 + rand() * 1.25 : 1.0;
    logMats.push(
      Matrix.Compose(
        new Vector3(girth, lenScale, girth),
        Quaternion.RotationYawPitchRoll(
          Math.atan2(s.tangent.x, s.tangent.z) + (rand() - 0.5) * 0.55,
          0,
          Math.PI * 0.5,
        ),
        new Vector3(lx, ly + 0.08 * girth, lz),
      ),
    );
  }

  // --- Dedicated Hillside / Mountain Scatter Pass (y > 3.2 && absLat > halfW + 8) ---
  let mountainTreesSpawned = 0;
  for (let attempt = 0; attempt < 460 && mountainTreesSpawned < (isCascade ? 90 : 75); attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    if (isCascade) {
      const hydro = sampleCascadeHydrology(rx, rz);
      if (hydro.inStreamChannel || hydro.waterfallCliffWeight > 0.28 || hydro.nearWaterfallAlcove) continue;
    }
    const closest = track.findClosestSample(rx, rz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest);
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
    if (isCascade && sampleCascadeHydrology(rx, rz).waterfallCliffWeight > 0.45) continue;
    const closest = track.findClosestSample(rx, rz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest);
    if (ry <= 3.2) continue;

    const ss = isCascade ? 0.42 + rand() * 1.25 : 0.55 + rand() * 0.65;
    shrubMats.push(
      Matrix.Compose(
        new Vector3(ss, ss * (isCascade ? 0.65 + rand() * 0.4 : 0.75), ss),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(rx, ry + 0.22 * ss, rz),
      ),
    );
    mountainShrubsSpawned++;
  }

  let mountainBouldersSpawned = 0;
  for (let attempt = 0; attempt < 500 && mountainBouldersSpawned < (isCascade ? 135 : 110); attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    const closest = track.findClosestSample(rx, rz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest);
    if (ry <= 3.2) continue;

    const sx = isCascade ? 0.55 + rand() * 2.45 : 0.8 + rand() * 1.4;
    const sy = isCascade ? 0.42 + rand() * 1.85 : 0.5 + rand() * 0.9;
    const sz = isCascade ? 0.55 + rand() * 2.45 : 0.8 + rand() * 1.4;
    satGraniteMats.push(
      Matrix.Compose(
        new Vector3(sx, sy, sz),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3),
        new Vector3(rx, ry - sy * 0.45, rz),
      ),
    );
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
    if (isCascade && sampleCascadeHydrology(px, pz).inStreamChannel) continue;
    const py = sampleForestGroundY(px, pz).y;
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);

    postData.push({ px, py, pz, yaw });
    const qYaw = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
    fencePostMats.push(Matrix.Compose(Vector3.One(), qYaw, new Vector3(px, py + 0.20, pz)));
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
    const railQ = Quaternion.RotationYawPitchRoll(yaw, pitch, 0);
    const railScale = new Vector3(1, 1, len / 3.0);

    fenceRailMats.push(Matrix.Compose(railScale, railQ, new Vector3(midX, midY, midZ)));
  }

  // Upload ThinInstance batches through ProceduralGeometryLibrary
  const pushBatch = (
    geomId: Parameters<AssetManager['getGeometry']>[0],
    seed: number,
    name: string,
    mat: PBRMaterial,
    matrices: Matrix[],
  ) => {
    if (matrices.length === 0) return;
    const proto = assets.getGeometry(geomId, { quality, seed });
    const mesh = assets.geometryLibrary.createInstanceMesh(proto, name, mat, root, matrices);
    if (mesh) ownedMeshes.push(mesh);
  };

  pushBatch('veg:fern', 101, 'veg_ferns_batch', fernMat, fernMats);
  pushBatch('veg:shrub', 1010, 'veg_shrubs_batch', broadleafMat, shrubMats);
  pushBatch('veg:groundPlant', 41, 'veg_flowers_batch', flowerMat, flowerMats);
  pushBatch('detail:exposedRoot', 31, 'veg_roots_batch', barkMat, rootMats);
  pushBatch('detail:fallenLog', 19, 'veg_logs_batch', barkMat, logMats);
  pushBatch('rock:angularGranite', 17, 'veg_granite_batch', rockMat, satGraniteMats);
  pushBatch('rock:riverStone', 31, 'veg_riverStones_batch', rockMat, satRiverMats);
  pushBatch('infra:fencePost', 101, 'veg_fencePosts_batch', fenceWoodMat, fencePostMats);
  pushBatch('infra:fenceRail', 101, 'veg_fenceRails_batch', fenceWoodMat, fenceRailMats);

  return {
    root,
    colliders,
    swayingFoliage,
    treeMeshes,
    dispose: () => {
      instances.forEach((inst) => inst.dispose());
      ownedMeshes.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
