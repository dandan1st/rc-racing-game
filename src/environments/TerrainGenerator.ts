import {
  Color3,
  Mesh,
  PBRMaterial,
  Scene,
  TransformNode,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { DirtShaderPlugin } from '../tracks/DirtShaderPlugin';
import type { GraphicsQuality } from '../types/game';

export interface TerrainVisuals {
  root: TransformNode;
  dispose: () => void;
}

export function buildForestTerrain(
  track: GeneratedTrack,
  scene: Scene,
  assets: AssetManager,
  quality: GraphicsQuality,
): TerrainVisuals {
  const root = new TransformNode('forestTerrainRoot', scene);
  const meshes: Mesh[] = [];
  const mats: PBRMaterial[] = [];

  const minX = -230;
  const maxX = 250;
  const minZ = -210;
  const maxZ = 290;
  const seg = quality === 'low' ? 120 : quality === 'medium' ? 150 : 180;

  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  for (let iz = 0; iz <= seg; iz++) {
    const vz = iz / seg;
    const z = minZ + (maxZ - minZ) * vz;
    for (let ix = 0; ix <= seg; ix++) {
      const vx = ix / seg;
      const x = minX + (maxX - minX) * vx;

      const closest = track.findClosestSample(x, z);
      const absLat = Math.abs(closest.lateralOffset);
      const halfW = closest.sample.width * 0.5;
      let y = track.getSurroundingTerrainHeight(x, z, closest.sample, absLat, halfW);

      // Natural forest-floor micro-undulation outside road shoulder
      if (absLat > halfW + 2.8) {
        const edgeFade = Math.min(1, (absLat - (halfW + 2.8)) / 4.0);
        const microBump =
          (Math.sin(x * 0.34 + z * 0.21) * 0.22 + Math.cos(x * 0.62 - z * 0.47) * 0.12) *
          edgeFade;
        y += microBump;
      }

      // Distant rolling mountain ridges framing the valley horizon
      const distFromCenter = Math.hypot(x - 20, z - 40);
      if (distFromCenter > 115) {
        const ridgeFactor = Math.min(1.0, (distFromCenter - 115) / 85.0);
        const mountainWave =
          Math.sin(x * 0.026 + 1.4) * 16.0 +
          Math.cos(z * 0.022 - 0.9) * 14.0 +
          Math.sin(x * 0.065 + z * 0.055) * 5.0 +
          8.0;
        y += Math.max(0, mountainWave * ridgeFactor);
      }

      positions.push(x, y, z);
      uvs.push(vx, vz);

      // Natural biome vertex shading: darkened wet creek bed, soil transition near track, mossy forest
      let r = 0.82;
      let g = 0.88;
      let b = 0.78;

      if (y < 0.68) {
        // Damp dark river stones & creek bank mud
        r = 0.46;
        g = 0.42;
        b = 0.35;
      } else if (absLat < halfW + 3.6 && !closest.sample.isBridge) {
        const t = Math.max(0, (absLat - halfW) / 3.6);
        r = 0.74 + t * 0.08;
        g = 0.64 + t * 0.24;
        b = 0.48 + t * 0.3;
      } else {
        const patch = Math.sin(x * 0.085) * Math.cos(z * 0.085);
        const subPatch = Math.cos(x * 0.21 + z * 0.17);
        r = 0.74 + patch * 0.09 + subPatch * 0.05;
        g = 0.88 + patch * 0.08 - subPatch * 0.04;
        b = 0.68 + patch * 0.06;
      }
      colors.push(r, g, b, 1.0);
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
  terrainMesh.material = terrainMat;
  meshes.push(terrainMesh);
  mats.push(terrainMat);

  return {
    root,
    dispose: () => {
      meshes.forEach((m) => m.dispose());
      mats.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
