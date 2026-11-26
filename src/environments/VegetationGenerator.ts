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
  const barkMat = assets.createPBRMaterial('barkMat', {
    quality,
    albedoTex: assets.barkAlbedo,
    bumpTex: assets.barkNormal,
    color: new Color3(0.95, 0.92, 0.88),
    roughness: 0.92,
    metallic: 0.0,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.048, heightOrigin: 0.0, flutterFreq: 1.4 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const pineNeedleMat = assets.createPBRMaterial('pineNeedleCutoutMat', {
    quality,
    albedoTex: assets.pineBranchTex,
    color: new Color3(0.95, 1.0, 0.92),
    roughness: 0.82,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.16, heightOrigin: -0.6, flutterFreq: 3.4 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const spruceNeedleMat = assets.createPBRMaterial('spruceNeedleCutoutMat', {
    quality,
    albedoTex: assets.pineBranchTex,
    color: new Color3(0.84, 0.95, 0.92),
    roughness: 0.84,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.18, heightOrigin: -0.6, flutterFreq: 3.8 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafMat = assets.createPBRMaterial('broadleafCutoutMat', {
    quality,
    albedoTex: assets.leafClusterTex,
    color: new Color3(0.94, 1.0, 0.90),
    roughness: 0.78,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.2, heightOrigin: -0.8, flutterFreq: 4.5 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafWarmMat = assets.createPBRMaterial('broadleafWarmCutoutMat', {
    quality,
    albedoTex: assets.leafClusterTex,
    color: new Color3(1.06, 0.94, 0.76),
    roughness: 0.78,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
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

  const spawnTallPine = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(pineTrunkProto, `pineT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scale, scale, scale);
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
    const scales = [1.08, 0.96, 0.85, 0.92, 0.78, 0.65, 0.72, 0.45];
    for (let t = 0; t < heights.length; t++) {
      const b = addInst(protos[t], `pineB_${idx}_${t}`, t < 3);
      b.position.set(x, y + heights[t] * scale, z);
      b.scaling.set(scale * scales[t], scale * scales[t] * 1.15, scale * scales[t]);
      b.rotation.y = rotY + t * 0.92;
      treeMeshes.push(b);
    }
  };

  const spawnSpruce = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(spruceTrunkProto, `spruceT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;
    treeMeshes.push(trunk);

    for (let t = 0; t < 7; t++) {
      const b = addInst(t >= 5 ? pineBoughTop : spruceBough, `spruceB_${idx}_${t}`, t < 3);
      const s = (1.12 - t * 0.13) * scale;
      b.position.set(x, y + (1.55 + t * 0.95) * scale, z);
      b.scaling.set(s, s * 1.15, s);
      b.rotation.y = rotY + t * 1.08;
      treeMeshes.push(b);
    }
  };

  const spawnBroadleaf = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunkProto = idx % 2 === 0 ? oakTrunkProtoA : oakTrunkProtoB;
    const crownProto = idx % 5 === 0 ? oakCrownWarmProto : oakCrownProto;

    const trunk = addInst(trunkProto, `oakT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;
    treeMeshes.push(trunk);

    const mainCrown = addInst(crownProto, `oakC_${idx}`, true);
    mainCrown.position.set(x, y + 4.95 * scale, z);
    mainCrown.scaling.set(scale * 1.08, scale * 0.96, scale * 1.08);
    mainCrown.rotation.y = rotY;
    treeMeshes.push(mainCrown);

    for (let c = 0; c < 3; c++) {
      const sub = addInst(crownProto, `oakSub_${idx}_${c}`, false);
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
  };

  // --- 1. Organic Tree Groves ---
  const placedTreeCoords: Array<{ x: number; z: number }> = [];
  const totalTrees = Math.round(205 * densityScale);
  let treeIdx = 0;

  for (let attempt = 0; attempt < totalTrees * 6 && treeIdx < totalTrees; attempt++) {
    let x: number;
    let z: number;
    if (treeIdx < totalTrees * 0.68) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (s.width * 0.5 + 5.2 + rand() * 34);
      x = s.position.x + s.flatRight.x * lat;
      z = s.position.z + s.flatRight.z * lat;
    } else {
      x = -168 + rand() * 370;
      z = -148 + rand() * 385;
    }

    if (z > 113 && z < 137 && x > 95 && x < 185) continue;

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const minClearance = closest.sample.width * 0.5 + 4.8;
    if (absLat < minClearance) continue;

    let tooClose = false;
    for (let k = 0; k < placedTreeCoords.length; k++) {
      const dx = x - placedTreeCoords[k].x;
      const dz = z - placedTreeCoords[k].z;
      if (dx * dx + dz * dz < 30) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const { y } = sampleForestGroundY(x, z, closest);
    if (y < 0.55) continue;

    placedTreeCoords.push({ x, z });
    const scale = 0.74 + rand() * 0.66;
    const rotY = rand() * Math.PI * 2;
    const roll = rand();

    if (roll < 0.44) {
      spawnTallPine(x, y, z, scale, rotY, treeIdx);
    } else if (roll < 0.7) {
      spawnSpruce(x, y, z, scale, rotY, treeIdx);
    } else {
      spawnBroadleaf(x, y, z, scale, rotY, treeIdx);
    }

    if (absLat < closest.sample.width * 0.5 + 16) {
      colliders.push({ x, y, z, radius: 0.58 * scale, height: 5.0, kind: 'tree' });
    }

    if (rand() < 0.72) {
      const fx = x + (rand() - 0.5) * 3.8;
      const fz = z + (rand() - 0.5) * 3.8;
      const fc = track.findClosestSample(fx, fz);
      if (Math.abs(fc.lateralOffset) > fc.sample.width * 0.5 + 2.3) {
        const { y: fy } = sampleForestGroundY(fx, fz, fc);
        const fs = 0.8 + rand() * 0.75;
        fernMats.push(
          Matrix.Compose(
            new Vector3(fs, fs, fs),
            Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
            new Vector3(fx, fy - 0.02, fz),
          ),
        );
      }
    }

    if (rand() < 0.42) {
      const rAng = rand() * Math.PI * 2;
      rootMats.push(
        Matrix.Compose(
          Vector3.One(),
          Quaternion.RotationYawPitchRoll(-rAng, 0, 1.32),
          new Vector3(x + Math.cos(rAng) * 0.35, y + 0.06, z + Math.sin(rAng) * 0.35),
        ),
      );
    }

    treeIdx++;
  }

  // --- 2. Dense 3D Understory Cover (Batched ThinInstances) ---
  const shrubCount = Math.round(145 * densityScale);
  for (let i = 0; i < shrubCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 2.3 + rand() * 9.5);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    const { y: sy, absLat: sAbsLat, halfW: sHalfW } = sampleForestGroundY(sx, sz);
    if (sy < 0.45 || sAbsLat < sHalfW + 1.8) continue;

    const ss = 0.65 + rand() * 0.85;
    shrubMats.push(
      Matrix.Compose(
        new Vector3(ss, ss * 0.75, ss),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(sx, sy + 0.25 * ss, sz),
      ),
    );
  }

  const fernCoverCount = Math.round(220 * densityScale);
  for (let i = 0; i < fernCoverCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 1.55 + rand() * 11.5);
    const gx = s.position.x + s.flatRight.x * lat;
    const gz = s.position.z + s.flatRight.z * lat;
    const { y: gy, absLat: gAbsLat, halfW: gHalfW } = sampleForestGroundY(gx, gz);
    if (gy < 0.45 || gAbsLat < gHalfW + 1.35) continue;

    const gs = 0.78 + rand() * 0.85;
    fernMats.push(
      Matrix.Compose(
        new Vector3(gs, gs, gs),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(gx, gy - 0.02, gz),
      ),
    );

    if (rand() < 0.22) {
      flowerMats.push(
        Matrix.Translation(gx + (rand() - 0.5) * 0.45, gy + 0.22 * gs, gz + (rand() - 0.5) * 0.45),
      );
    }
  }

  // --- 3. Geological Rocks, Boulders, River Stones & Embedded Gravel Clusters ---
  const rockCount = Math.round(185 * densityScale);
  for (let i = 0; i < rockCount; i++) {
    const nearRocky = i < rockCount * 0.4;
    const nearCreek = i >= rockCount * 0.4 && i < rockCount * 0.56;
    let rx: number;
    let rz: number;
    let ry: number;
    let lat = 10;
    let halfW = 5;

    if (nearCreek) {
      rx = 100 + rand() * 78;
      const bankSide = rand() < 0.5 ? -1 : 1;
      rz = 125 + Math.sin((rx - 140) * 0.06) * 2.5 + bankSide * (4.8 + rand() * 5.2);
      ry = sampleForestGroundY(rx, rz).y;
    } else {
      const dist = nearRocky ? 452 + rand() * 118 : rand() * track.totalLength;
      const s = track.sampleAtDistance(dist);
      if (s.isBridge) continue;
      halfW = s.width * 0.5;
      const side = rand() > 0.5 ? 1 : -1;
      lat = side * (halfW + 1.5 + rand() * (nearRocky ? 7.5 : 13.5));
      rx = s.position.x + s.flatRight.x * lat;
      rz = s.position.z + s.flatRight.z * lat;
      ry = sampleForestGroundY(rx, rz).y;
    }

    const isSmallStone = nearCreek || rand() < 0.45;
    const sx = isSmallStone ? 0.24 + rand() * 0.44 : 0.85 + rand() * 1.55;
    const sy = isSmallStone ? 0.16 + rand() * 0.28 : 0.55 + rand() * 1.05;
    const sz = isSmallStone ? 0.24 + rand() * 0.44 : 0.8 + rand() * 1.45;

    if (!isSmallStone && nearRocky) {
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
        const dist = 0.85 + rand() * 1.25;
        const cx = rx + Math.cos(ang) * dist;
        const cz = rz + Math.sin(ang) * dist;
        const cy = sampleForestGroundY(cx, cz).y;
        const csScale = 0.26 + rand() * 0.42;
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

  // --- 4. Fallen Curved Barked Logs ---
  for (let i = 0; i < 18; i++) {
    const s = track.sampleAtDistance((i / 18) * track.totalLength + 10);
    if (s.isBridge || s.isRamp) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 4.4 + rand() * 3.8);
    const lx = s.position.x + s.flatRight.x * lat;
    const lz = s.position.z + s.flatRight.z * lat;
    const ly = sampleForestGroundY(lx, lz).y;
    if (ly < 0.4) continue;

    logMats.push(
      Matrix.Compose(
        Vector3.One(),
        Quaternion.RotationYawPitchRoll(
          Math.atan2(s.tangent.x, s.tangent.z) + (rand() - 0.5) * 0.55,
          0,
          Math.PI * 0.5,
        ),
        new Vector3(lx, ly + 0.08, lz),
      ),
    );
  }

  // --- Dedicated Hillside / Mountain Scatter Pass (y > 3.2 && absLat > halfW + 8) ---
  let mountainTreesSpawned = 0;
  for (let attempt = 0; attempt < 400 && mountainTreesSpawned < 75; attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    const closest = track.findClosestSample(rx, rz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest);
    if (ry <= 3.2) continue;

    const scale = 0.65 + rand() * 0.55;
    const rotY = rand() * Math.PI * 2;
    if (rand() < 0.6) {
      spawnTallPine(rx, ry, rz, scale, rotY, 3000 + mountainTreesSpawned);
    } else {
      spawnSpruce(rx, ry, rz, scale, rotY, 3000 + mountainTreesSpawned);
    }
    mountainTreesSpawned++;
  }

  let mountainShrubsSpawned = 0;
  for (let attempt = 0; attempt < 600 && mountainShrubsSpawned < 130; attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    const closest = track.findClosestSample(rx, rz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest);
    if (ry <= 3.2) continue;

    const ss = 0.55 + rand() * 0.65;
    shrubMats.push(
      Matrix.Compose(
        new Vector3(ss, ss * 0.75, ss),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(rx, ry + 0.22 * ss, rz),
      ),
    );
    mountainShrubsSpawned++;
  }

  let mountainBouldersSpawned = 0;
  for (let attempt = 0; attempt < 500 && mountainBouldersSpawned < 110; attempt++) {
    const rx = -160 + rand() * 340;
    const rz = -140 + rand() * 360;
    const closest = track.findClosestSample(rx, rz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW + 8.0 || closest.sample.isBridge) continue;

    const { y: ry } = sampleForestGroundY(rx, rz, closest);
    if (ry <= 3.2) continue;

    const sx = 0.8 + rand() * 1.4;
    const sy = 0.5 + rand() * 0.9;
    const sz = 0.8 + rand() * 1.4;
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
