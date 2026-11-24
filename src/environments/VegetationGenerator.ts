import {
  Color3,
  InstancedMesh,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { VegetationWindPlugin, WindUniformState } from './VegetationWindPlugin';
import { CloudShadowPlugin, CloudShadowUniformState } from './CloudShadowPlugin';
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

export interface VegetationResult {
  root: TransformNode;
  colliders: ObstacleCollider[];
  swayingFoliage: TransformNode[];
  dispose: () => void;
}

function createSeededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Angular Granite Boulder: sharp cleavage planes, faceted noise displacement.
 */
function createAngularGranitePrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { size: 1.0 }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      const n = Math.sin(x * 4.2 + seed) * Math.cos(z * 3.8 - seed) * Math.sin(y * 5.1);
      const fracture = Math.abs(Math.sin(x * 8.5 + y * 7.2)) * 0.18;
      pos[i] = x * (0.92 + n * 0.22 - fracture);
      pos[i + 1] = y * (0.88 + n * 0.15);
      pos[i + 2] = z * (0.94 + n * 0.2 - fracture);
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.createNormals(false);
  }
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Rounded River Stone: smooth worn ellipsoid with flattened bottom.
 */
function createRiverStonePrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateSphere(name, { diameter: 1.0, segments: 4 }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      const smooth = Math.sin(x * 2.1 + seed) * Math.cos(z * 2.1) * 0.08;
      pos[i] = x * (1.15 + smooth);
      pos[i + 1] = (y < 0 ? y * 0.55 : y * 0.85) * (0.9 + smooth);
      pos[i + 2] = z * (0.95 + smooth);
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.createNormals(false);
  }
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Fractured Sedimentary Rock: stratified bedding layers with horizontal clefts.
 */
function createFracturedSedimentaryPrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateCylinder(name, { diameterTop: 0.9, diameterBottom: 1.1, height: 1.0, tessellation: 8 }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      const strata = Math.sin((y + 0.5) * 14.0 + seed) * 0.12;
      const cleft = Math.cos(x * 6.0 + z * 6.0) * 0.08;
      pos[i] = x * (1.0 + strata + cleft);
      pos[i + 1] = y * (1.0 + strata * 0.5);
      pos[i + 2] = z * (1.0 + strata + cleft);
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.createNormals(false);
  }
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Weathered Boulder with mossy patches & craggy multi-octave surface.
 */
function createWeatheredBoulderPrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions: 3 }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      const n1 = Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 - seed * 0.5) * Math.sin(z * 3.4);
      const n2 = Math.cos(x * 6.5 - z * 5.2 + seed) * 0.14;
      const strata = Math.sin(y * 7.2 + x * 1.4) * 0.08;
      const scale = 0.9 + n1 * 0.28 + n2 + strata;
      pos[i] = x * scale;
      pos[i + 1] = y * scale * (y < 0 ? 0.55 : 0.95);
      pos[i + 2] = z * scale;
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.createNormals(false);
  }
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Builds a multi-bough radial branch whorl mesh from angled, drooping alpha-cutout planes
 * so pine & spruce trees have realistic layered feathery branches rather than flat cones.
 */
function createConiferBoughPrototype(
  name: string,
  radius: number,
  droop: number,
  branches: number,
  scene: Scene,
  mat: PBRMaterial,
): Mesh {
  const parts: Mesh[] = [];
  for (let b = 0; b < branches; b++) {
    const angle = (b / branches) * Math.PI * 2;
    const plane = MeshBuilder.CreatePlane(
      `${name}_p_${b}`,
      { width: radius * 0.92, height: radius * 1.12, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    );
    plane.position.set(
      Math.sin(angle) * radius * 0.44,
      -droop * 0.5,
      Math.cos(angle) * radius * 0.44,
    );
    plane.rotation.y = angle;
    plane.rotation.x = Math.PI * 0.5 - droop;
    parts.push(plane);
  }
  // Crossed upward crown sprig
  for (let c = 0; c < 2; c++) {
    const cap = MeshBuilder.CreatePlane(
      `${name}_c_${c}`,
      { width: radius * 1.15, height: radius * 0.95, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    );
    cap.rotation.y = (c * Math.PI) / 2;
    cap.position.y = 0.25;
    parts.push(cap);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

/**
 * Builds an organic broadleaf foliage crown made of 6 crossed alpha-cutout leaf cluster cards.
 */
function createBroadleafCrownPrototype(name: string, radius: number, scene: Scene, mat: PBRMaterial): Mesh {
  const parts: Mesh[] = [];
  const offsets: Array<[number, number, number, number, number]> = [
    [0, 0, 0, 0, 0],
    [0, 0, 0, Math.PI * 0.5, 0.15],
    [0, 0.35, 0, 0.7, Math.PI * 0.4],
    [radius * 0.32, -0.15, radius * 0.2, 1.1, 0.25],
    [-radius * 0.3, -0.1, -radius * 0.22, -0.9, -0.25],
    [0, -0.2, radius * 0.28, 0.2, 0.35],
  ];
  offsets.forEach(([ox, oy, oz, ry, rx], idx) => {
    const card = MeshBuilder.CreatePlane(
      `${name}_card_${idx}`,
      { width: radius * 1.55, height: radius * 1.45, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    );
    card.position.set(ox, oy, oz);
    card.rotation.set(rx, ry, 0);
    parts.push(card);
  });
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

/**
 * Builds a 6-frond radiating forest fern rosette.
 */
function createFernPrototype(name: string, scene: Scene, mat: PBRMaterial): Mesh {
  const parts: Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const frond = MeshBuilder.CreatePlane(
      `${name}_f_${i}`,
      { width: 0.72, height: 1.15, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    );
    frond.position.set(Math.sin(ang) * 0.42, 0.3, Math.cos(ang) * 0.42);
    frond.rotation.y = ang;
    frond.rotation.x = 0.92;
    parts.push(frond);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

/**
 * Builds a 3-plane crossed grass tuft fan.
 */
function createGrassTuftPrototype(name: string, scene: Scene, mat: PBRMaterial): Mesh {
  const parts: Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const blade = MeshBuilder.CreatePlane(
      `${name}_g_${i}`,
      { width: 0.85, height: 0.65, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    );
    blade.rotation.y = (i * Math.PI) / 3;
    blade.position.y = 0.28;
    parts.push(blade);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.isVisible = false;
  return merged;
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
  const baseMeshes: Mesh[] = [];
  const instances: InstancedMesh[] = [];
  const mats: PBRMaterial[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(7731);

  const densityScale = isSoftwareGl
    ? 0.52
    : quality === 'low'
      ? 0.58
      : quality === 'medium'
        ? 0.85
        : quality === 'ultra'
          ? 1.28
          : 1.0;
  const boughPlanes = isSoftwareGl ? 4 : 6;

  // PBR Materials with GPU Wind Sway & Leaf Flutter
  const barkMat = assets.createPBRMaterial('barkMat', {
    albedoTex: assets.barkAlbedo,
    bumpTex: assets.barkNormal,
    color: Color3.White(),
    roughness: 0.92,
    metallic: 0.0,
  });
  new VegetationWindPlugin(barkMat, sharedWind, {
    swayAmplitude: 0.055,
    heightOrigin: -4.2,
    flutterFreq: 1.4,
  });

  const foliageBounce = new Color3(0.09, 0.14, 0.07);

  const pineNeedleMat = assets.createPBRMaterial('pineNeedleCutoutMat', {
    albedoTex: assets.pineBranchTex,
    color: new Color3(0.95, 0.98, 0.92),
    emissive: foliageBounce,
    roughness: 0.78,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
  });
  new VegetationWindPlugin(pineNeedleMat, sharedWind, {
    swayAmplitude: 0.24,
    heightOrigin: -0.6,
    flutterFreq: 3.8,
  });

  const spruceNeedleMat = assets.createPBRMaterial('spruceNeedleCutoutMat', {
    albedoTex: assets.pineBranchTex,
    color: new Color3(0.82, 0.92, 0.86),
    emissive: foliageBounce,
    roughness: 0.8,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
  });
  new VegetationWindPlugin(spruceNeedleMat, sharedWind, {
    swayAmplitude: 0.26,
    heightOrigin: -0.6,
    flutterFreq: 4.1,
  });

  const broadleafMat = assets.createPBRMaterial('broadleafCutoutMat', {
    albedoTex: assets.leafClusterTex,
    color: Color3.White(),
    emissive: foliageBounce,
    roughness: 0.72,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
  });
  new VegetationWindPlugin(broadleafMat, sharedWind, {
    swayAmplitude: 0.28,
    heightOrigin: -0.9,
    flutterFreq: 4.8,
  });

  const fernMat = assets.createPBRMaterial('fernCutoutMat', {
    albedoTex: assets.fernFrondTex,
    color: Color3.White(),
    emissive: new Color3(0.06, 0.1, 0.04),
    roughness: 0.7,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
  });
  new VegetationWindPlugin(fernMat, sharedWind, {
    swayAmplitude: 0.34,
    heightOrigin: 0.0,
    flutterFreq: 5.2,
  });

  const grassMat = assets.createPBRMaterial('grassCutoutMat', {
    albedoTex: assets.grassTuftTex,
    color: Color3.White(),
    emissive: new Color3(0.06, 0.09, 0.04),
    roughness: 0.76,
    metallic: 0.0,
    alphaCutout: true,
    backFaceCulling: false,
  });
  new VegetationWindPlugin(grassMat, sharedWind, {
    swayAmplitude: 0.36,
    heightOrigin: 0.0,
    flutterFreq: 5.4,
  });

  const rockMat = assets.createPBRMaterial('rockPBRMat', {
    albedoTex: assets.rockAlbedo,
    bumpTex: assets.rockNormal,
    color: Color3.White(),
    roughness: 0.86,
    metallic: 0.04,
  });

  const flowerMat = assets.createPBRMaterial('wildflowerMat', {
    color: new Color3(0.96, 0.84, 0.28),
    roughness: 0.6,
    metallic: 0.0,
  });

  const fenceWoodMat = assets.createPBRMaterial('fenceWoodPBRMat', {
    albedoTex: assets.woodAlbedo,
    bumpTex: assets.woodNormal,
    color: new Color3(0.75, 0.68, 0.6),
    roughness: 0.86,
    metallic: 0.02,
  });

  mats.push(
    barkMat,
    pineNeedleMat,
    spruceNeedleMat,
    broadleafMat,
    fernMat,
    grassMat,
    rockMat,
    flowerMat,
    fenceWoodMat,
  );

  if (cloudShadow) {
    for (const mat of [barkMat, pineNeedleMat, spruceNeedleMat, broadleafMat, fernMat, grassMat, rockMat, fenceWoodMat]) {
      new CloudShadowPlugin(mat, cloudShadow, 0.85);
    }
  }

  // --- Master Geometry Prototypes ---
  const pineTrunkProto = MeshBuilder.CreateCylinder(
    'proto_pineTrunk',
    { diameterTop: 0.24, diameterBottom: 0.82, height: 8.6, tessellation: 10 },
    scene,
  );
  pineTrunkProto.material = barkMat;
  pineTrunkProto.isVisible = false;
  baseMeshes.push(pineTrunkProto);

  const pineBoughLower = createConiferBoughPrototype('proto_pineBLow', 3.4, 0.36, boughPlanes, scene, pineNeedleMat);
  const pineBoughMid = createConiferBoughPrototype('proto_pineBMid', 2.6, 0.32, Math.max(3, boughPlanes - 1), scene, pineNeedleMat);
  const pineBoughTop = createConiferBoughPrototype('proto_pineBTop', 1.7, 0.25, Math.max(2, boughPlanes - 2), scene, pineNeedleMat);
  const spruceBough = createConiferBoughPrototype('proto_spruceB', 2.9, 0.45, boughPlanes, scene, spruceNeedleMat);
  baseMeshes.push(pineBoughLower, pineBoughMid, pineBoughTop, spruceBough);

  const oakTrunkProto = MeshBuilder.CreateCylinder(
    'proto_oakTrunk',
    { diameterTop: 0.38, diameterBottom: 0.92, height: 4.5, tessellation: 10 },
    scene,
  );
  oakTrunkProto.material = barkMat;
  oakTrunkProto.isVisible = false;
  const oakCrownProto = createBroadleafCrownPrototype('proto_oakCrown', 2.4, scene, broadleafMat);
  const shrubProto = createBroadleafCrownPrototype('proto_shrub', 0.95, scene, broadleafMat);
  baseMeshes.push(oakTrunkProto, oakCrownProto, shrubProto);

  const fernProto = createFernPrototype('proto_fern', scene, fernMat);
  const grassProto = createGrassTuftPrototype('proto_grass', scene, grassMat);
  const flowerProto = MeshBuilder.CreateSphere('proto_flower', { diameter: 0.16, segments: 6 }, scene);
  flowerProto.material = flowerMat;
  flowerProto.isVisible = false;
  baseMeshes.push(fernProto, grassProto, flowerProto);

  const graniteProto = createAngularGranitePrototype('proto_granite', scene, rockMat, 1.7);
  const riverStoneProto = createRiverStonePrototype('proto_riverStone', scene, rockMat, 3.1);
  const sedimentaryProto = createFracturedSedimentaryPrototype('proto_sedimentary', scene, rockMat, 4.8);
  const boulderProto = createWeatheredBoulderPrototype('proto_boulder', scene, rockMat, 5.3);
  baseMeshes.push(graniteProto, riverStoneProto, sedimentaryProto, boulderProto);

  const logProto = MeshBuilder.CreateCylinder(
    'proto_log',
    { diameterTop: 0.56, diameterBottom: 0.72, height: 5.2, tessellation: 10 },
    scene,
  );
  logProto.material = barkMat;
  logProto.isVisible = false;

  const rootProto = MeshBuilder.CreateCylinder(
    'proto_root',
    { diameterTop: 0.14, diameterBottom: 0.36, height: 2.2, tessellation: 8 },
    scene,
  );
  rootProto.material = barkMat;
  rootProto.isVisible = false;

  const postProto = MeshBuilder.CreateBox(
    'proto_fencePost',
    { width: 0.22, height: 1.05, depth: 0.22 },
    scene,
  );
  postProto.material = fenceWoodMat;
  postProto.isVisible = false;

  const railProto = MeshBuilder.CreateBox(
    'proto_fenceRail',
    { width: 0.11, height: 0.15, depth: 3.85 },
    scene,
  );
  railProto.material = fenceWoodMat;
  railProto.isVisible = false;

  baseMeshes.push(logProto, rootProto, postProto, railProto);

  const addInst = (proto: Mesh, name: string, castShadow = false): InstancedMesh => {
    const inst = proto.createInstance(name);
    inst.parent = root;
    instances.push(inst);
    if (castShadow && shadowGenerator && !isSoftwareGl && quality !== 'low') {
      shadowGenerator.addShadowCaster(inst, false);
    }
    return inst;
  };

  const spawnTallPine = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(pineTrunkProto, `pineT_${idx}`, true);
    trunk.position.set(x, y + 4.1 * scale, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;

    const heights = [3.6, 5.1, 6.5, 7.8, 9.0];
    const protos = [pineBoughLower, pineBoughLower, pineBoughMid, pineBoughMid, pineBoughTop];
    const scales = [1.05, 0.92, 0.96, 0.8, 0.72];
    for (let t = 0; t < heights.length; t++) {
      const b = addInst(protos[t], `pineB_${idx}_${t}`, t < 2);
      b.position.set(x, y + heights[t] * scale, z);
      b.scaling.set(scale * scales[t], scale * scales[t], scale * scales[t]);
      b.rotation.y = rotY + t * 0.9;
    }
  };

  const spawnSpruce = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(pineTrunkProto, `spruceT_${idx}`, true);
    trunk.position.set(x, y + 3.4 * scale, z);
    trunk.scaling.set(scale * 0.85, scale * 0.82, scale * 0.85);
    trunk.rotation.y = rotY;

    for (let t = 0; t < 5; t++) {
      const b = addInst(spruceBough, `spruceB_${idx}_${t}`, t < 2);
      const s = (1.05 - t * 0.18) * scale;
      b.position.set(x, y + (2.1 + t * 1.4) * scale, z);
      b.scaling.set(s, s, s);
      b.rotation.y = rotY + t * 1.1;
    }
  };

  const spawnBroadleaf = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(oakTrunkProto, `oakT_${idx}`, true);
    trunk.position.set(x, y + 2.0 * scale, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;

    const mainCrown = addInst(oakCrownProto, `oakC_${idx}`, true);
    mainCrown.position.set(x, y + 4.9 * scale, z);
    mainCrown.scaling.set(scale * 1.15, scale * 1.0, scale * 1.15);
    mainCrown.rotation.y = rotY;

    for (let c = 0; c < 2; c++) {
      const sub = addInst(oakCrownProto, `oakSub_${idx}_${c}`, false);
      const ang = rotY + c * 2.4 + 0.6;
      sub.position.set(
        x + Math.cos(ang) * 1.35 * scale,
        y + (4.0 + c * 0.5) * scale,
        z + Math.sin(ang) * 1.35 * scale,
      );
      sub.scaling.set(scale * 0.78, scale * 0.72, scale * 0.78);
      sub.rotation.y = ang;
    }
  };

  // --- 1. Organic Tree Groves (Pine, Spruce, Broadleaf, Saplings) ---
  const placedTreeCoords: Array<{ x: number; z: number }> = [];
  const totalTrees = Math.round(205 * densityScale);
  let treeIdx = 0;

  for (let attempt = 0; attempt < totalTrees * 6 && treeIdx < totalTrees; attempt++) {
    let x: number;
    let z: number;
    if (treeIdx < totalTrees * 0.68) {
      // Focus two-thirds of trees along the scenic track corridor
      const s = track.sampleAtDistance(rand() * track.totalLength);
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (s.width * 0.5 + 5.2 + rand() * 34);
      x = s.position.x + s.flatRight.x * lat;
      z = s.position.z + s.flatRight.z * lat;
    } else {
      x = -168 + rand() * 370;
      z = -148 + rand() * 385;
    }

    // Keep out of stream channel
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

    const y = track.getSurroundingTerrainHeight(x, z, closest.sample, absLat, closest.sample.width * 0.5);
    if (y < 0.55) continue;

    placedTreeCoords.push({ x, z });
    const scale = 0.78 + rand() * 0.62;
    const rotY = rand() * Math.PI * 2;
    const roll = rand();

    if (roll < 0.45) {
      spawnTallPine(x, y, z, scale, rotY, treeIdx);
    } else if (roll < 0.72) {
      spawnSpruce(x, y, z, scale, rotY, treeIdx);
    } else {
      spawnBroadleaf(x, y, z, scale, rotY, treeIdx);
    }

    if (absLat < closest.sample.width * 0.5 + 16) {
      colliders.push({ x, y, z, radius: 0.58 * scale, height: 5.0, kind: 'tree' });
    }

    // Organic understory cluster around tree base (shrubs, ferns, exposed roots)
    if (rand() < 0.7) {
      const fx = x + (rand() - 0.5) * 3.8;
      const fz = z + (rand() - 0.5) * 3.8;
      const fc = track.findClosestSample(fx, fz);
      if (Math.abs(fc.lateralOffset) > fc.sample.width * 0.5 + 2.3) {
        const fy = track.getSurroundingTerrainHeight(fx, fz);
        const fern = addInst(fernProto, `fern_t_${treeIdx}`, false);
        const fs = 0.75 + rand() * 0.75;
        fern.position.set(fx, fy + 0.04, fz);
        fern.scaling.set(fs, fs, fs);
        fern.rotation.y = rand() * Math.PI * 2;
      }
    }

    if (rand() < 0.35) {
      const rAng = rand() * Math.PI * 2;
      const exposedRoot = addInst(rootProto, `root_${treeIdx}`, false);
      exposedRoot.position.set(x + Math.cos(rAng) * 0.65, y + 0.12, z + Math.sin(rAng) * 0.65);
      exposedRoot.rotation.y = -rAng;
      exposedRoot.rotation.z = 1.25;
    }

    treeIdx++;
  }

  // --- 2. Dense Understory Cover: Shrubs, Ferns & Wildflowers (3D grass handled by GrassSystem) ---
  const shrubCount = Math.round(145 * densityScale);
  for (let i = 0; i < shrubCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 2.3 + rand() * 9.5);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    const sy = track.getSurroundingTerrainHeight(sx, sz);
    if (sy < 0.45) continue;

    const sh = addInst(shrubProto, `shrub_${i}`, false);
    const ss = 0.7 + rand() * 0.9;
    sh.position.set(sx, sy + 0.42 * ss, sz);
    sh.scaling.set(ss, ss * 0.85, ss);
    sh.rotation.y = rand() * Math.PI * 2;
  }

  const fernCoverCount = Math.round(210 * densityScale);
  for (let i = 0; i < fernCoverCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 1.55 + rand() * 11.5);
    const gx = s.position.x + s.flatRight.x * lat;
    const gz = s.position.z + s.flatRight.z * lat;
    const gy = track.getSurroundingTerrainHeight(gx, gz);
    if (gy < 0.45) continue;

    const inst = addInst(fernProto, `fernCover_${i}`, false);
    const gs = 0.75 + rand() * 0.85;
    inst.position.set(gx, gy + 0.02, gz);
    inst.scaling.set(gs, gs, gs);
    inst.rotation.y = rand() * Math.PI * 2;

    if (rand() < 0.24) {
      const fl = addInst(flowerProto, `flower_${i}`, false);
      fl.position.set(gx + (rand() - 0.5) * 0.45, gy + 0.34 * gs, gz + (rand() - 0.5) * 0.45);
    }
  }

  // --- 3. Professional Geological Rocks, Boulders, River Stones & Natural Clusters ---
  const rockCount = Math.round(180 * densityScale);
  for (let i = 0; i < rockCount; i++) {
    const nearRocky = i < rockCount * 0.4;
    const nearCreek = i >= rockCount * 0.4 && i < rockCount * 0.54;
    let rx: number;
    let rz: number;
    let ry: number;
    let lat = 10;
    let halfW = 5;

    if (nearCreek) {
      rx = 102 + rand() * 76;
      const bankSide = rand() < 0.5 ? -1 : 1;
      rz = 125 + Math.sin((rx - 140) * 0.06) * 2.5 + bankSide * (5.5 + rand() * 4.5);
      ry = track.getSurroundingTerrainHeight(rx, rz);
    } else {
      const dist = nearRocky ? 452 + rand() * 118 : rand() * track.totalLength;
      const s = track.sampleAtDistance(dist);
      if (s.isBridge) continue;
      halfW = s.width * 0.5;
      const side = rand() > 0.5 ? 1 : -1;
      lat = side * (halfW + 1.45 + rand() * (nearRocky ? 7.5 : 13.5));
      rx = s.position.x + s.flatRight.x * lat;
      rz = s.position.z + s.flatRight.z * lat;
      ry = track.getSurroundingTerrainHeight(rx, rz, s, Math.abs(lat), halfW);
    }

    const isSmallStone = nearCreek || rand() < 0.45;
    const proto = nearCreek
      ? riverStoneProto
      : i % 4 === 0
        ? graniteProto
        : i % 4 === 1
          ? sedimentaryProto
          : i % 4 === 2
            ? boulderProto
            : riverStoneProto;

    const sx = isSmallStone ? 0.22 + rand() * 0.42 : 0.85 + rand() * 1.55;
    const sy = isSmallStone ? 0.16 + rand() * 0.28 : 0.55 + rand() * 1.1;
    const sz = isSmallStone ? 0.22 + rand() * 0.42 : 0.8 + rand() * 1.45;

    // Firm ground embedding so objects appear embedded in environment instead of floating
    const rInst = addInst(proto, `rock_${i}`, !isSmallStone && nearRocky);
    rInst.position.set(rx, ry - sy * 0.12, rz);
    rInst.scaling.set(sx, sy, sz);
    rInst.rotation.set(rand() * 0.35, rand() * Math.PI * 2, rand() * 0.35);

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

    // Natural clustering: spawn 2 satellite river stones / pebbles beside major boulders
    if (!isSmallStone && rand() < 0.65) {
      for (let c = 0; c < 2; c++) {
        const ang = rand() * Math.PI * 2;
        const dist = 0.9 + rand() * 1.2;
        const cx = rx + Math.cos(ang) * dist;
        const cz = rz + Math.sin(ang) * dist;
        const cy = track.getSurroundingTerrainHeight(cx, cz);
        const cs = 0.25 + rand() * 0.4;
        const sat = addInst(riverStoneProto, `satRock_${i}_${c}`, false);
        sat.position.set(cx, cy - cs * 0.1, cz);
        sat.scaling.set(cs, cs * 0.75, cs);
        sat.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      }
    }
  }

  // --- 4. Fallen Barked Logs ---
  for (let i = 0; i < 18; i++) {
    const s = track.sampleAtDistance((i / 18) * track.totalLength + 10);
    if (s.isBridge || s.isRamp) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 4.4 + rand() * 3.8);
    const lx = s.position.x + s.flatRight.x * lat;
    const lz = s.position.z + s.flatRight.z * lat;
    const ly = track.getSurroundingTerrainHeight(lx, lz);
    if (ly < 0.4) continue;

    const log = addInst(logProto, `log_${i}`, false);
    log.position.set(lx, ly + 0.12, lz);
    log.rotation.z = Math.PI * 0.5;
    log.rotation.y = Math.atan2(s.tangent.x, s.tangent.z) + (rand() - 0.5) * 0.55;
  }

  // --- 5. Trackside Timber Corner Fencing ---
  for (let i = 0; i < track.samples.length; i += 4) {
    const s = track.samples[i];
    if (s.isBridge || s.isRamp) continue;
    if (Math.abs(s.curvature) < 0.018) continue;

    const outerSide = s.curvature > 0 ? -1 : 1;
    const lat = outerSide * (s.width * 0.5 + 1.9);
    const px = s.position.x + s.flatRight.x * lat;
    const pz = s.position.z + s.flatRight.z * lat;
    const py = track.getSurroundingTerrainHeight(px, pz, s, Math.abs(lat), s.width * 0.5);

    const post = addInst(postProto, `fPost_${i}`, false);
    post.position.set(px, py + 0.45, pz);
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    post.rotation.y = yaw;

    const rail = addInst(railProto, `fRail_${i}`, false);
    rail.position.set(px, py + 0.72, pz);
    rail.rotation.y = yaw;

    colliders.push({ x: px, y: py, z: pz, radius: 0.3, height: 1.1, kind: 'post' });
  }

  return {
    root,
    colliders,
    swayingFoliage,
    dispose: () => {
      instances.forEach((inst) => inst.dispose());
      baseMeshes.forEach((m) => m.dispose());
      mats.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
