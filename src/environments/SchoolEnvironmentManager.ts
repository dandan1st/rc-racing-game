import {
  Color3,
  Matrix,
  Mesh,
  Quaternion,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import {
  createClosestSampleScratch,
  GeneratedTrack,
} from '../tracks/TrackGenerator';
import { buildTrackVisuals, BuiltTrackVisuals } from '../tracks/TrackMeshBuilder';
import { EnvironmentEffects } from './EnvironmentEffects';
import type { ActiveEnvironment, EnvironmentBuildProfile } from './EnvironmentManager';
import { createSharedEnvironmentRig } from './SharedEnvironmentRig';
import { evaluateSchoolTerrainHeight } from './TerrainGenerator';
import { buildParkTreesAndShrubs } from './VegetationGenerator';
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

function hash2School(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function fbmSchool(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2School(ix, iz);
  const b = hash2School(ix + 1, iz);
  const c = hash2School(ix, iz + 1);
  const d = hash2School(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export class SchoolEnvironmentManager {
  public buildEnvironment(
    track: GeneratedTrack,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    quality: GraphicsQuality,
  ): { env: ActiveEnvironment; shadowGenerator: ShadowGenerator | null } {
    const tInitStart = performance.now();
    const root = new TransformNode('schoolEnvironmentRoot', scene);
    const meshes: Mesh[] = [];
    const colliders: ObstacleCollider[] = [];

    const sunDirFromSky = new Vector3(-0.4, -0.76, -0.5).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('school', sunDirToSky);

    const rig = createSharedEnvironmentRig(scene, {
      preset: 'school',
      sunDirFromSky,
      quality,
      isSoftwareGl,
    });
    const shadowGenerator = rig.shadowGenerator;
    const tTerrainStart = performance.now();

    const minX = -180;
    const maxX = 200;
    const minZ = -160;
    const maxZ = 230;
    const seg = 96;

    const vertCount = (seg + 1) * (seg + 1);
    const positions = new Float32Array(vertCount * 3);
    const indices = new Uint32Array(seg * seg * 6);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 4);
    const closestScratch = createClosestSampleScratch();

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
        const lawnNoise = fbmSchool(x * 0.045, z * 0.045);

        const y = evaluateSchoolTerrainHeight(x, z, track, closest.sample, absLat, halfW);
        let r = 0.62 + (lawnNoise - 0.5) * 0.12;
        let g = 0.84 + (lawnNoise - 0.5) * 0.12;
        let b = 0.54 + (lawnNoise - 0.5) * 0.08;
        if (absLat < halfW + 3.5) {
          r = 0.76;
          g = 0.78;
          b = 0.80;
        }

        positions[pIdx++] = x;
        positions[pIdx++] = y;
        positions[pIdx++] = z;
        uvs[uvIdx++] = vx * 44;
        uvs[uvIdx++] = vz * 44;
        colors[cIdx++] = r;
        colors[cIdx++] = g;
        colors[cIdx++] = b;
        colors[cIdx++] = 1.0;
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

    const schoolGround = new Mesh('schoolGround', scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.colors = colors;
    vd.applyToMesh(schoolGround);
    schoolGround.parent = root;
    schoolGround.receiveShadows = true;

    const renderQuality: GraphicsQuality = isSoftwareGl ? 'low' : quality;
    const sharedCloudShadow = assets.sharedCloudShadow;
    sharedCloudShadow.lowQuality = isSoftwareGl || renderQuality === 'low';
    const sharedWind = assets.sharedWind;

    // Shared Materials & Textures from AssetManager libraries
    const groundMat = assets.getMaterialPreset('forestFloor', {
      variant: 'schoolGround',
      quality: renderQuality,
      uScale: 64,
      vScale: 64,
      roughness: 0.90,
      metallic: 0.0,
      dirtMode: 'forestFloor',
      cloudShadow: sharedCloudShadow,
    });
    schoolGround.material = groundMat;
    meshes.push(schoolGround);

    const brickTex = assets.textureLibrary.getFacadeTexture('brick');
    const brickMat = assets.createPBRMaterial('brickMat', {
      quality: renderQuality,
      albedoTex: brickTex,
      color: Color3.White(),
      roughness: 0.72,
      metallic: 0.06,
      cloudShadow: sharedCloudShadow,
      cloudShadowIntensity: 0.8,
    });
    const roofMat = assets.createPBRMaterial('roofMat', {
      quality: renderQuality,
      color: new Color3(0.22, 0.25, 0.30),
      roughness: 0.62,
      metallic: 0.14,
      cloudShadow: sharedCloudShadow,
      cloudShadowIntensity: 0.8,
    });
    const stoneTrimMat = assets.getMaterialPreset('concrete', {
      variant: 'schoolStoneTrim',
      quality: renderQuality,
      tint: new Color3(0.78, 0.75, 0.70),
      roughness: 0.76,
      metallic: 0.02,
      dirtMode: false,
    });

    // Campus Hall Buildings, Stone Cornices, & Hipped Roofs Batched as ThinInstances
    const hallMats: Matrix[] = [];
    const corniceMats: Matrix[] = [];
    const roofMats: Matrix[] = [];
    const tmpScale = new Vector3();
    const tmpPos = new Vector3();
    const tmpQuat = new Quaternion();
    for (let b = 0; b < 24; b++) {
      const angle = (b / 24) * Math.PI * 2;
      const radius = 104 + (b % 3) * 18;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 18 + ((b * 13) % 18);
      const sx = 0.9 + (b % 3) * 0.18;
      const sz = 0.9 + ((b + 1) % 3) * 0.18;
      Quaternion.RotationYawPitchRollToRef(-angle, 0, 0, tmpQuat);

      const hm = new Matrix();
      tmpScale.set(sx, bH / 24, sz);
      tmpPos.set(bx, bH * 0.5, bz);
      Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, hm);
      hallMats.push(hm);

      const cm = new Matrix();
      tmpScale.set(sx, 1, sz);
      tmpPos.set(bx, bH + 0.35, bz);
      Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, cm);
      corniceMats.push(cm);

      const rm = new Matrix();
      tmpPos.set(bx, bH + 0.78, bz);
      Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, rm);
      roofMats.push(rm);
    }

    const addBatch = (
      geomId: Parameters<AssetManager['getGeometry']>[0],
      name: string,
      mat: typeof brickMat,
      matrices: Matrix[],
      castShadow = false,
    ) => {
      const proto = assets.getGeometry(geomId, { quality: renderQuality });
      const batch = assets.geometryLibrary.createInstanceMesh(proto, name, mat, root, matrices, {
        castShadow,
        shadowGenerator,
      });
      if (batch) meshes.push(batch);
    };

    addBatch('struct:campusHall', 'campusHalls_batch', brickMat, hallMats, true);
    addBatch('struct:campusCornice', 'campusCornices_batch', stoneTrimMat, corniceMats, false);
    addBatch('struct:campusHippedRoof', 'campusRoofs_batch', roofMat, roofMats, true);
    const terrainMs = performance.now() - tTerrainStart;

    const tVegStart = performance.now();
    const parkFoliage = buildParkTreesAndShrubs(
      track,
      scene,
      assets,
      shadowGenerator,
      renderQuality,
      isSoftwareGl,
      sharedWind,
      sharedCloudShadow,
      {
        preset: 'school',
        seed: 8821,
        treeCount: 38,
        shrubCount: 48,
        minRoadClearance: 5.5,
        maxRoadDistance: 24,
        maxArenaRadius: 94,
        evaluateGroundY: (x, z, closestSample, absLat, halfW) =>
          evaluateSchoolTerrainHeight(x, z, track, closestSample, absLat, halfW),
      },
    );
    const vegetationGenerationMs = parkFoliage.buildDurationMs ?? (performance.now() - tVegStart);
    colliders.push(...parkFoliage.colliders);

    const tTrackMeshStart = performance.now();
    const trackVisuals: BuiltTrackVisuals = buildTrackVisuals(
      track,
      scene,
      assets,
      shadowGenerator,
      renderQuality,
      sharedCloudShadow,
    );
    const trackMeshMs = performance.now() - tTrackMeshStart;

    const effects = new EnvironmentEffects(
      track,
      scene,
      assets,
      sunDirToSky,
      trackVisuals.flagMeshes,
      renderQuality,
      isSoftwareGl,
      sharedWind,
      'school',
      sharedCloudShadow,
    );

    const profile: EnvironmentBuildProfile = {
      environmentId: 'school',
      quality: renderQuality,
      trackGenerationMs: track.generationStats.trackMs,
      trackSpatialIndexMs: track.generationStats.spatialIndexMs,
      terrainMs,
      trackMeshMs,
      vegetationGenerationMs,
      grassPlacementMs: effects.grass.placementDurationMs,
      grassMeshBuildMs: effects.grass.meshBuildDurationMs,
      waterMs: effects.water.buildDurationMs,
      effectsMs: effects.buildDurationMs,
      totalEnvironmentInitMs: performance.now() - tInitStart,
      treeCount: parkFoliage.treeCount,
      treeLodStats: parkFoliage.getLodStats(),
    };

    const env: ActiveEnvironment = {
      colliders,
      startLights: trackVisuals.startLights,
      effects,
      profile,
      update: (dt, elapsedSec, focusPos, cameraPos, vehicles) => {
        if (parkFoliage.update(cameraPos)) {
          profile.treeLodStats = parkFoliage.getLodStats();
        }
        const res = effects.update(dt, elapsedSec, focusPos, cameraPos, vehicles);
        rig.update(focusPos, res.cloudShadow);
        return { wind: res.wind, splashes: res.splashes };
      },
      setGarageDepthOfField: rig.setGarageDepthOfField,
      registerWaterReflectors: (reflectorMeshes) => effects.registerWaterReflectors(reflectorMeshes),
      unregisterWaterReflectors: (reflectorMeshes) => effects.unregisterWaterReflectors(reflectorMeshes),
      dispose: () => {
        effects.dispose();
        parkFoliage.dispose();
        trackVisuals.dispose();
        meshes.forEach((m) => m.dispose());
        rig.dispose();
        root.dispose();
      },
    };

    return { env, shadowGenerator };
  }
}
