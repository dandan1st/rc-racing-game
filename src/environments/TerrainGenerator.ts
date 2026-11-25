import {
  Color3,
  InstancedMesh,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { DirtShaderPlugin } from '../tracks/DirtShaderPlugin';
import { CloudShadowPlugin, CloudShadowUniformState } from './CloudShadowPlugin';
import type { GraphicsQuality, TrackSample } from '../types/game';

export interface TerrainVisuals {
  root: TransformNode;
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
): number {
  let y = track.getSurroundingTerrainHeight(x, z, closestSample, absLat, halfW);

  // Non-repeating domain-warped FBM forest-floor micro-undulation strictly outside road shoulder
  if (absLat > halfW + 2.6) {
    const edgeFade = Math.min(1, (absLat - (halfW + 2.6)) / 4.5);
    const wx = x * 0.075 + terrainFbm2(x * 0.03, z * 0.03, 2) * 1.4;
    const wz = z * 0.075 + terrainFbm2(x * 0.03 + 9.2, z * 0.03 + 4.8, 2) * 1.4;
    const micro = (terrainFbm2(wx, wz, 3) - 0.5) * 1.05;
    y += micro * edgeFade;
  }

  // Natural ridged valley mountains framing the perimeter horizon (strictly outside road corridor)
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

function createCobblePrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.36, subdivisions: 2 }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const n = (terrainFbm2(x * 2.5 + seed, z * 2.5 - y * 1.8, 2) - 0.5) * 0.35;
    pos[i] = x * (1.2 + n);
    pos[i + 1] = y * (y < 0 ? 0.42 : 0.65);
    pos[i + 2] = z * (0.95 - n * 0.5);
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.createNormals(false);
  mesh.material = mat;
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  return mesh;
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
  const instances: InstancedMesh[] = [];
  const mats: PBRMaterial[] = [];

  const minX = -230;
  const maxX = 250;
  const minZ = -210;
  const maxZ = 290;
  const seg = quality === 'low' ? 120 : quality === 'medium' ? 155 : 190;

  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const rockCandidates: { x: number; y: number; z: number; scale: number; yaw: number; isWet: boolean }[] = [];
  const rootCandidates: { x: number; y: number; z: number; len: number; yaw: number }[] = [];

  for (let iz = 0; iz <= seg; iz++) {
    const vz = iz / seg;
    const z = minZ + (maxZ - minZ) * vz;
    for (let ix = 0; ix <= seg; ix++) {
      const vx = ix / seg;
      const x = minX + (maxX - minX) * vx;

      const closest = track.findClosestSample(x, z);
      const absLat = Math.abs(closest.lateralOffset);
      const halfW = closest.sample.width * 0.5;
      const y = evaluateForestTerrainHeight(x, z, track, closest.sample, absLat, halfW);

      positions.push(x, y, z);
      uvs.push(vx, vz);

      // Cohesive natural woodland vertex shading via non-repeating FBM
      const biomeN = terrainFbm2(x * 0.045, z * 0.045, 3);
      const subN = terrainFbm2(x * 0.14 + 5.1, z * 0.14 - 3.7, 2);

      let r = 0.72 + (biomeN - 0.5) * 0.14;
      let g = 0.8 + (biomeN - 0.5) * 0.12 - (subN - 0.5) * 0.06;
      let b = 0.64 + (biomeN - 0.5) * 0.08;

      const inCreekZone = Math.hypot((x - 141) / 42, (z - 125) / 16) < 1.25;
      if (inCreekZone && y < 0.9) {
        // Dark glistening creek-bank mud & wet silt
        const wetT = Math.max(0, Math.min(1, (0.9 - y) / 0.45));
        r = 0.62 - wetT * 0.3;
        g = 0.66 - wetT * 0.34;
        b = 0.54 - wetT * 0.28;
      } else if (absLat < halfW + 3.6 && !closest.sample.isBridge) {
        // Smooth earth-to-moss verge blend matching compacted track dirt
        const t = Math.max(0, (absLat - halfW) / 3.6);
        r = 0.66 + t * 0.06;
        g = 0.58 + t * 0.2;
        b = 0.44 + t * 0.2;
      } else if (y > 9.5) {
        // Exposed grey-brown alpine rock scree on higher ridges
        const screeT = Math.min(1, (y - 9.5) / 14.0);
        r = r * (1 - screeT * 0.45) + 0.52 * screeT * 0.45;
        g = g * (1 - screeT * 0.45) + 0.50 * screeT * 0.45;
        b = b * (1 - screeT * 0.45) + 0.47 * screeT * 0.45;
      }
      colors.push(r, g, b, 1.0);

      if (quality !== 'low' && absLat > halfW + 2.4 && Math.abs(x) < 195 && Math.abs(z) < 230) {
        const hVal = hash2(Math.round(x * 1.7), Math.round(z * 1.7));
        if (inCreekZone && y < 0.94 && y > 0.26 && hVal > 0.72 && rockCandidates.length < 180) {
          rockCandidates.push({
            x: x + (hVal - 0.5) * 1.1,
            y: y - 0.04,
            z: z + ((hVal * 3.1) % 1 - 0.5) * 0.9,
            scale: 0.45 + ((hVal * 3.7) % 0.65),
            yaw: hVal * Math.PI * 2,
            isWet: y < 0.66,
          });
        } else if (y >= 0.95 && hVal > 0.985 && rootCandidates.length < 75) {
          rootCandidates.push({
            x,
            y: y - 0.03,
            z,
            len: 0.9 + ((hVal * 17) % 1.3),
            yaw: (hVal * 11) % (Math.PI * 2),
          });
        }
      }
    }
  }

  const stride = seg + 1;
  for (let iz = 0; iz < seg; iz++) {
    for (let ix = 0; ix < seg; ix++) {
      const i0 = iz * stride + ix;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }
  }

  const normals: number[] = [];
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

  const terrainMat = assets.createPBRMaterial('forestTerrainMat', {
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    metallicTex: assets.terrainOrm,
    color: Color3.White(),
    roughness: 1.0,
    metallic: 0.0,
  });
  new DirtShaderPlugin(terrainMat, 'forestFloor');
  if (cloudShadow) {
    new CloudShadowPlugin(terrainMat, cloudShadow, 1.0);
  }
  terrainMesh.material = terrainMat;
  meshes.push(terrainMesh);
  mats.push(terrainMat);

  if (rockCandidates.length > 0) {
    const stoneMat = assets.createPBRMaterial('creekStoneMat', {
      albedoTex: assets.rockAlbedo,
      bumpTex: assets.rockNormal,
      color: new Color3(0.8, 0.79, 0.75),
      roughness: 0.84,
      metallic: 0.02,
    });
    const wetStoneMat = assets.createPBRMaterial('wetCreekStoneMat', {
      albedoTex: assets.mudAlbedo,
      bumpTex: assets.mudNormal,
      metallicTex: assets.mudOrm,
      color: new Color3(0.58, 0.56, 0.52),
      roughness: 0.34,
      metallic: 0.04,
    });
    if (cloudShadow) {
      new CloudShadowPlugin(stoneMat, cloudShadow, 1.0);
      new CloudShadowPlugin(wetStoneMat, cloudShadow, 1.0);
    }
    mats.push(stoneMat, wetStoneMat);

    const dryProto = createCobblePrototype('protoCreekStoneDry', scene, stoneMat, 11.3);
    const wetProto = createCobblePrototype('protoCreekStoneWet', scene, wetStoneMat, 27.9);
    meshes.push(dryProto, wetProto);

    rockCandidates.forEach((rc, i) => {
      const proto = rc.isWet ? wetProto : dryProto;
      const inst = proto.createInstance(`creekStone_${i}`);
      inst.parent = root;
      inst.position.set(rc.x, rc.y, rc.z);
      inst.rotation.set(0.08, rc.yaw, 0.06);
      inst.scaling.scaleInPlace(rc.scale);
      inst.isPickable = false;
      instances.push(inst);
    });
  }

  if (rootCandidates.length > 0) {
    const rootMat = assets.createPBRMaterial('forestRootMat', {
      albedoTex: assets.barkAlbedo,
      bumpTex: assets.barkNormal,
      color: new Color3(0.72, 0.64, 0.54),
      roughness: 0.9,
      metallic: 0.0,
    });
    if (cloudShadow) {
      new CloudShadowPlugin(rootMat, cloudShadow, 1.0);
    }
    mats.push(rootMat);

    const rootProto = MeshBuilder.CreateCylinder(
      'protoExposedRoot',
      { diameterTop: 0.07, diameterBottom: 0.17, height: 1.0, tessellation: 8 },
      scene,
    );
    rootProto.rotation.z = Math.PI * 0.47;
    rootProto.material = rootMat;
    rootProto.isVisible = false;
    rootProto.isPickable = false;
    meshes.push(rootProto);

    rootCandidates.forEach((rc, i) => {
      const inst = rootProto.createInstance(`exposedRoot_${i}`);
      inst.parent = root;
      inst.position.set(rc.x, rc.y, rc.z);
      inst.rotation.y = rc.yaw;
      inst.scaling.set(1, rc.len, 1);
      inst.isPickable = false;
      instances.push(inst);
    });
  }

  return {
    root,
    dispose: () => {
      instances.forEach((i) => i.dispose());
      meshes.forEach((m) => m.dispose());
      mats.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
