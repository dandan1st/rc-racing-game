import {
  Color3,
  InstancedMesh,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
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

/**
 * Pure elevation helper computing terrain height while strictly preserving track surface elevation
 * across the entire drivable corridor (absLat <= halfW + 2.4).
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

  // Natural forest-floor micro-undulation & creek bank erosion strictly outside road shoulder
  if (absLat > halfW + 2.6) {
    const edgeFade = Math.min(1, (absLat - (halfW + 2.6)) / 4.2);
    const microBump =
      (Math.sin(x * 0.34 + z * 0.21) * 0.22 +
        Math.cos(x * 0.62 - z * 0.47) * 0.12 +
        Math.sin(x * 1.15 - z * 0.92) * 0.055) *
      edgeFade;
    y += microBump;
  }

  // Distant rolling mountain ridges framing the valley horizon (strictly outside road corridor)
  const distFromCenter = Math.hypot(x - 20, z - 40);
  if (distFromCenter > 115 && absLat > halfW + 3.2) {
    const offTrackMask = Math.min(1.0, (absLat - (halfW + 3.2)) / 8.0);
    const ridgeFactor = Math.min(1.0, (distFromCenter - 115) / 85.0) * offTrackMask;
    const mountainWave =
      Math.sin(x * 0.026 + 1.4) * 16.0 +
      Math.cos(z * 0.022 - 0.9) * 14.0 +
      Math.sin(x * 0.065 + z * 0.055) * 5.0 +
      8.0;
    y += Math.max(0, mountainWave * ridgeFactor);
  }

  return y;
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

      // Natural biome vertex shading: glistening wet creek mud, soil transition near track, mossy forest
      let r = 0.82;
      let g = 0.88;
      let b = 0.78;

      if (y < 0.82) {
        // Gradual wet creek-bank mud & dark silt stones
        const wetT = Math.max(0, Math.min(1, (0.82 - y) / 0.38));
        r = 0.72 - wetT * 0.34;
        g = 0.76 - wetT * 0.4;
        b = 0.65 - wetT * 0.36;
      } else if (absLat < halfW + 3.8 && !closest.sample.isBridge) {
        const t = Math.max(0, (absLat - halfW) / 3.8);
        r = 0.76 + t * 0.07;
        g = 0.66 + t * 0.22;
        b = 0.5 + t * 0.28;
      } else {
        const patch = Math.sin(x * 0.085) * Math.cos(z * 0.085);
        const subPatch = Math.cos(x * 0.21 + z * 0.17);
        r = 0.74 + patch * 0.09 + subPatch * 0.05;
        g = 0.88 + patch * 0.08 - subPatch * 0.04;
        b = 0.68 + patch * 0.06;
      }
      colors.push(r, g, b, 1.0);

      // Harvest non-colliding off-road geometric surface irregularities (creek pebbles & exposed roots)
      if (quality !== 'low' && absLat > halfW + 2.4 && Math.abs(x) < 195 && Math.abs(z) < 230) {
        const hVal = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        if (y < 0.92 && y > 0.28 && hVal > 0.82 && rockCandidates.length < 180) {
          rockCandidates.push({
            x: x + (hVal - 0.5) * 1.1,
            y: y - 0.04,
            z: z + (Math.cos(x * 3.1) * 0.6),
            scale: 0.24 + (hVal * 3.7 % 0.42),
            yaw: hVal * Math.PI * 2,
            isWet: y < 0.65,
          });
        } else if (y >= 0.92 && hVal > 0.986 && rootCandidates.length < 75) {
          rootCandidates.push({
            x,
            y: y - 0.03,
            z,
            len: 0.9 + (hVal * 17 % 1.3),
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

  // Subtle geometric off-road creek cobbles & woodland surface stones (non-colliding micro-relief)
  if (rockCandidates.length > 0) {
    const stoneMat = assets.createPBRMaterial('creekStoneMat', {
      albedoTex: assets.rockAlbedo,
      bumpTex: assets.rockNormal,
      color: new Color3(0.84, 0.84, 0.8),
      roughness: 0.82,
      metallic: 0.02,
    });
    const wetStoneMat = assets.createPBRMaterial('wetCreekStoneMat', {
      albedoTex: assets.mudAlbedo,
      bumpTex: assets.mudNormal,
      metallicTex: assets.mudOrm,
      color: new Color3(0.65, 0.64, 0.6),
      roughness: 0.35,
      metallic: 0.04,
    });
    if (cloudShadow) {
      new CloudShadowPlugin(stoneMat, cloudShadow, 1.0);
      new CloudShadowPlugin(wetStoneMat, cloudShadow, 1.0);
    }
    mats.push(stoneMat, wetStoneMat);

    const dryProto = MeshBuilder.CreatePolyhedron('protoCreekStoneDry', { type: 1, size: 0.42 }, scene);
    dryProto.scaling.set(1.25, 0.46, 0.95);
    dryProto.material = stoneMat;
    dryProto.isVisible = false;
    dryProto.isPickable = false;
    dryProto.receiveShadows = true;
    meshes.push(dryProto);

    const wetProto = MeshBuilder.CreatePolyhedron('protoCreekStoneWet', { type: 2, size: 0.4 }, scene);
    wetProto.scaling.set(1.3, 0.4, 1.05);
    wetProto.material = wetStoneMat;
    wetProto.isVisible = false;
    wetProto.isPickable = false;
    wetProto.receiveShadows = true;
    meshes.push(wetProto);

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

  // Exposed forest-floor roots partially embedded outside driving lines
  if (rootCandidates.length > 0) {
    const rootMat = assets.createPBRMaterial('forestRootMat', {
      albedoTex: assets.barkAlbedo,
      bumpTex: assets.barkNormal,
      color: new Color3(0.76, 0.68, 0.58),
      roughness: 0.9,
      metallic: 0.0,
    });
    if (cloudShadow) {
      new CloudShadowPlugin(rootMat, cloudShadow, 1.0);
    }
    mats.push(rootMat);

    const rootProto = MeshBuilder.CreateCylinder(
      'protoExposedRoot',
      { diameterTop: 0.08, diameterBottom: 0.18, height: 1.0, tessellation: 7 },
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
