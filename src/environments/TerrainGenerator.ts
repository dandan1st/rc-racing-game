import {
  Color3,
  Matrix,
  Mesh,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import {
  createClosestSampleScratch,
  GeneratedTrack,
} from '../tracks/TrackGenerator';
import { CloudShadowUniformState } from './CloudShadowPlugin';
import {
  CASCADE_WATER_LEVEL_Y,
  type CascadeHydrologySample,
  createCascadeHydrologyScratch,
  sampleCascadeHydrologyInto,
} from './CascadeHydrology';
import type { GraphicsQuality, TrackSample } from '../types/game';

export interface TerrainVisuals {
  root: TransformNode;
  terrainMesh: Mesh;
  dispose: () => void;
}

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function terrainFbm2(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2(x * freq, z * freq);
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

function terrainRidge2(x: number, z: number): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.0;
  for (let o = 0; o < 3; o++) {
    const n = 1.0 - Math.abs(valueNoise2(x * freq, z * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    freq *= 2.11;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Pure elevation helper computing organic FBM terrain & ridged distant foothills
 * while strictly preserving track surface elevation across the drivable corridor (absLat <= halfW + 2.4).
 */
export function evaluateForestTerrainHeight(
  x: number,
  z: number,
  track: GeneratedTrack,
  closestSample: TrackSample,
  absLat: number,
  halfW: number,
  precomputedHydro?: CascadeHydrologySample,
): number {
  let y = track.getSurroundingTerrainHeight(x, z, closestSample, absLat, halfW, precomputedHydro);

  if (absLat > halfW + 2.6) {
    const edgeFade = Math.min(1, (absLat - (halfW + 2.6)) / 4.5);
    const wx = x * 0.075 + terrainFbm2(x * 0.03, z * 0.03, 2) * 1.4;
    const wz = z * 0.075 + terrainFbm2(x * 0.03 + 9.2, z * 0.03 + 4.8, 2) * 1.4;
    const micro = (terrainFbm2(wx, wz, 3) - 0.5) * 1.05;
    y += micro * edgeFade;
  }

  const distFromCenter = Math.hypot(x - 20, z - 40);
  if (distFromCenter > 115 && absLat > halfW + 3.2) {
    const offTrackMask = Math.min(1.0, (absLat - (halfW + 3.2)) / 8.0);
    const ridgeFactor = Math.min(1.0, (distFromCenter - 115) / 88.0) * offTrackMask;
    const rw = terrainFbm2(x * 0.009, z * 0.009, 2) * 2.2;
    const mountainH = terrainRidge2(x * 0.015 + rw, z * 0.015 - rw) * 34.0 + 3.5;
    y += Math.max(0, mountainH * ridgeFactor);
  }

  return y;
}

/**
 * Pure elevation helper matching SchoolEnvironmentManager's courtyard & lawn profile.
 */
export function evaluateSchoolTerrainHeight(
  x: number,
  z: number,
  track: GeneratedTrack,
  closestSample: TrackSample,
  absLat: number,
  halfW: number,
): number {
  const roadY = closestSample.position.y;
  if (absLat < halfW + 3.5) {
    return roadY - 0.06;
  }
  const lawnNoise = valueNoise2(x * 0.045, z * 0.045);
  const t = Math.min(1, (absLat - (halfW + 3.5)) / 12.0);
  const smooth = t * t * (3 - 2 * t);
  const campusLawnY = 0.22 + (lawnNoise - 0.5) * 0.85;
  return roadY * (1 - smooth) + campusLawnY * smooth;
}

export function buildForestTerrain(
  track: GeneratedTrack,
  scene: Scene,
  assets: AssetManager,
  quality: GraphicsQuality,
  cloudShadow?: CloudShadowUniformState,
): TerrainVisuals {
  const root = new TransformNode('forestTerrainRoot', scene);
  const meshes: Mesh[] = [];
  const cs = cloudShadow ?? assets.sharedCloudShadow;

  const minX = -230;
  const maxX = 250;
  const minZ = -210;
  const maxZ = 290;
  const seg = quality === 'low' ? 120 : quality === 'medium' ? 155 : 190;

  const vertCount = (seg + 1) * (seg + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 4);
  const indices = new Uint32Array(seg * seg * 6);
  const dryRockMatrices: Matrix[] = [];
  const wetRockMatrices: Matrix[] = [];
  const rootMatrices: Matrix[] = [];

  const isCascade = track.definition.environmentId === 'cascade';
  const maxCobbles = isCascade ? 360 : 180;
  const closestScratch = createClosestSampleScratch();
  const hydroScratch = isCascade ? createCascadeHydrologyScratch() : null;
  const tmpScale = new Vector3();
  const tmpPos = new Vector3();
  const tmpQuat = new Quaternion();

  let pIdx = 0;
  let uvIdx = 0;
  let cIdx = 0;

  for (let iz = 0; iz <= seg; iz++) {
    const vz = iz / seg;
    const z = minZ + (maxZ - minZ) * vz;
    for (let ix = 0; ix <= seg; ix++) {
      const vx = ix / seg;
      const x = minX + (maxX - minX) * vx;

      const closest = track.findClosestSampleInto(x, z, closestScratch);
      const absLat = Math.abs(closest.lateralOffset);
      const halfW = closest.sample.width * 0.5;
      const hydro = hydroScratch ? sampleCascadeHydrologyInto(x, z, hydroScratch) : undefined;
      const y = evaluateForestTerrainHeight(x, z, track, closest.sample, absLat, halfW, hydro);

      positions[pIdx++] = x;
      positions[pIdx++] = y;
      positions[pIdx++] = z;
      uvs[uvIdx++] = vx;
      uvs[uvIdx++] = vz;

      const biomeN = terrainFbm2(x * 0.045, z * 0.045, 3);
      const subN = terrainFbm2(x * 0.14 + 5.1, z * 0.14 - 3.7, 2);

      let r = 0.96 + (biomeN - 0.5) * 0.14;
      let g = 1.0 + (biomeN - 0.5) * 0.10 - (subN - 0.5) * 0.06;
      let b = 0.92 + (biomeN - 0.5) * 0.10;

      const inCreekZone = hydro
        ? hydro.distToStream < hydro.streamHalfWidth + 4.2 || hydro.distToPool < 16.5
        : Math.hypot((x - 141) / 42, (z - 125) / 16) < 1.25;
      const wetCeilingY = hydro ? CASCADE_WATER_LEVEL_Y + 0.50 : 0.9;

      if (hydro && hydro.waterfallCliffWeight > 0.14 && y > 2.2) {
        const cliffT = Math.min(1, (hydro.waterfallCliffWeight - 0.14) / 0.52);
        const mossStreak = Math.max(0, subN - 0.52) * 0.72;
        r = r * (1 - cliffT * 0.62) + (0.56 - mossStreak * 0.14) * (cliffT * 0.62);
        g = g * (1 - cliffT * 0.62) + (0.58 + mossStreak * 0.14) * (cliffT * 0.62);
        b = b * (1 - cliffT * 0.62) + (0.56 - mossStreak * 0.18) * (cliffT * 0.62);
      } else if (inCreekZone && y < wetCeilingY) {
        const wetT = Math.max(0, Math.min(1, (wetCeilingY - y) / 0.48));
        r = 0.72 - wetT * 0.34;
        g = 0.72 - wetT * 0.36;
        b = 0.62 - wetT * 0.30;
      } else if (absLat < halfW + 3.6 && !closest.sample.isBridge) {
        const t = Math.max(0, (absLat - halfW) / 3.6);
        r = 0.88 + t * 0.08;
        g = 0.76 + t * 0.24;
        b = 0.58 + t * 0.34;
      } else if (y > 9.5) {
        const screeT = Math.min(1, (y - 9.5) / 14.0);
        r = r * (1 - screeT * 0.45) + 0.68 * screeT * 0.45;
        g = g * (1 - screeT * 0.45) + 0.66 * screeT * 0.45;
        b = b * (1 - screeT * 0.45) + 0.62 * screeT * 0.45;
      }
      colors[cIdx++] = r;
      colors[cIdx++] = g;
      colors[cIdx++] = b;
      colors[cIdx++] = 1.0;

      if (quality !== 'low' && absLat > halfW + 2.4 && Math.abs(x) < 195 && Math.abs(z) < 230) {
        const hVal = hash2(Math.round(x * 1.7), Math.round(z * 1.7));
        const cobbleChance = hydro?.inStreamChannel ? 0.64 : 0.72;
        if (
          inCreekZone &&
          y < wetCeilingY + 0.08 &&
          y > -0.6 &&
          hVal > cobbleChance &&
          dryRockMatrices.length + wetRockMatrices.length < maxCobbles
        ) {
          const rx = x + (hVal - 0.5) * 1.1;
          const ry = y - 0.04;
          const rz = z + ((hVal * 3.1) % 1 - 0.5) * 0.9;
          const sc = isCascade ? 0.26 + ((hVal * 4.3) % 1.05) : 0.45 + ((hVal * 3.7) % 0.65);
          const sxMul = isCascade ? 0.78 + ((hVal * 7.3) % 0.52) : 1.0;
          const syMul = isCascade ? 0.58 + ((hVal * 5.9) % 0.48) : 1.0;
          const szMul = isCascade ? 0.82 + ((hVal * 8.9) % 0.48) : 1.0;
          const yaw = hVal * Math.PI * 2;
          tmpScale.set(sc * sxMul, sc * syMul, sc * szMul);
          Quaternion.RotationYawPitchRollToRef(yaw, 0.08, 0.06, tmpQuat);
          tmpPos.set(rx, ry, rz);
          const mat = new Matrix();
          Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, mat);
          if (y < (hydro ? CASCADE_WATER_LEVEL_Y + 0.28 : 0.66)) wetRockMatrices.push(mat);
          else dryRockMatrices.push(mat);
        } else if (y >= 0.95 && hVal > 0.985 && rootMatrices.length < (isCascade ? 95 : 75)) {
          const len = isCascade ? 0.65 + ((hVal * 19) % 1.45) : 0.9 + ((hVal * 17) % 1.3);
          const thick = isCascade ? 0.72 + ((hVal * 13) % 0.75) : 1.0;
          const yaw = (hVal * 11) % (Math.PI * 2);
          tmpScale.set(thick, len, thick);
          Quaternion.RotationYawPitchRollToRef(yaw, 0, Math.PI * 0.47, tmpQuat);
          tmpPos.set(x, y - 0.03, z);
          const mat = new Matrix();
          Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, mat);
          rootMatrices.push(mat);
        }
      }
    }
  }

  const stride = seg + 1;
  let iIdx = 0;
  for (let iz = 0; iz < seg; iz++) {
    for (let ix = 0; ix < seg; ix++) {
      const i0 = iz * stride + ix;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      indices[iIdx++] = i0;
      indices[iIdx++] = i1;
      indices[iIdx++] = i2;
      indices[iIdx++] = i1;
      indices[iIdx++] = i3;
      indices[iIdx++] = i2;
    }
  }

  const normals = new Float32Array(vertCount * 3);
  VertexData.ComputeNormals(positions, indices, normals);

  const terrainMesh = new Mesh('forestTerrain', scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.applyToMesh(terrainMesh);
  terrainMesh.parent = root;
  terrainMesh.receiveShadows = true;

  // Grass005 2K PBR Ground Material with normal, roughness, AO, anti-tiling slope/creek blend & cloud shadow
  const terrainMat = assets.createPBRMaterial('forestGrass005TerrainMat', {
    variant: 'terrain',
    quality,
    color: Color3.White(),
    albedoTex: assets.grass005Albedo,
    bumpTex: assets.grass005Normal,
    roughnessTex: assets.grass005Roughness,
    ambientTex: assets.grass005Ao,
    ambientStrength: 0.85,
    roughness: 1.0,
    metallic: 0.0,
    bumpLevel: 1.15,
    dirtMode: 'forestFloor',
    cloudShadow: cs,
  });
  terrainMesh.material = terrainMat;
  meshes.push(terrainMesh);

  // Batched ThinInstance creek cobbles from ProceduralGeometryLibrary
  if (dryRockMatrices.length > 0) {
    const stoneMat = assets.getMaterialPreset('rock', {
      variant: 'creekDry',
      quality: 'low',
      tint: new Color3(0.8, 0.79, 0.75),
      roughness: 0.84,
      metallic: 0.02,
      cloudShadow: cs,
    });
    const dryProto = assets.getGeometry('rock:cobble', { seed: 11, quality });
    const dryBatch = assets.geometryLibrary.createInstanceMesh(
      dryProto,
      'creekStoneDry_batch',
      stoneMat,
      root,
      dryRockMatrices,
    );
    if (dryBatch) meshes.push(dryBatch);
  }

  if (wetRockMatrices.length > 0) {
    const wetStoneMat = assets.getMaterialPreset('mud', {
      variant: 'wetCreekStone',
      quality,
      tint: new Color3(0.58, 0.56, 0.52),
      roughness: 0.34,
      metallic: 0.04,
      dirtMode: false,
      cloudShadow: cs,
    });
    const wetProto = assets.getGeometry('rock:cobble', { seed: 28, quality });
    const wetBatch = assets.geometryLibrary.createInstanceMesh(
      wetProto,
      'creekStoneWet_batch',
      wetStoneMat,
      root,
      wetRockMatrices,
    );
    if (wetBatch) meshes.push(wetBatch);
  }

  if (rootMatrices.length > 0) {
    const rootMat = assets.createPBRMaterial('forestRootBark012Mat', {
      albedoTex: assets.bark012Albedo,
      bumpTex: assets.bark012Normal,
      roughnessTex: assets.bark012Roughness,
      ambientTex: assets.bark012Ao,
      ambientStrength: 0.85,
      bumpLevel: 1.0,
      color: new Color3(0.84, 0.80, 0.74),
      roughness: 1.0,
      metallic: 0.0,
      cloudShadow: cs,
    });
    const rootProto = assets.getGeometry('detail:exposedRoot', { seed: 31, quality });
    const rootBatch = assets.geometryLibrary.createInstanceMesh(
      rootProto,
      'exposedRoots_batch',
      rootMat,
      root,
      rootMatrices,
    );
    if (rootBatch) meshes.push(rootBatch);
  }

  return {
    root,
    terrainMesh,
    dispose: () => {
      // Only dispose per-terrain meshes; shared materials & geometry prototypes stay cached in AssetRegistry
      meshes.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
