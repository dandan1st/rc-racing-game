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
import { buildParkTreesAndShrubs } from './VegetationGenerator';
import type { GraphicsQuality, ObstacleCollider, TrackSample } from '../types/game';

function evaluateCityGroundHeight(
  closestSample: TrackSample,
  absLat: number,
  halfW: number,
): number {
  const roadY = closestSample.position.y;
  const flatCityY = 0.14;
  if (absLat <= halfW + 1.2) {
    return roadY - 0.12;
  }
  const t = Math.min(1, (absLat - (halfW + 1.2)) / 12.0);
  const smooth = t * t * (3 - 2 * t);
  return (roadY + 0.14) * (1 - smooth) + flatCityY * smooth;
}

export class CityEnvironmentManager {
  public buildEnvironment(
    track: GeneratedTrack,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    quality: GraphicsQuality,
  ): { env: ActiveEnvironment; shadowGenerator: ShadowGenerator | null } {
    const tInitStart = performance.now();
    const root = new TransformNode('cityEnvironmentRoot', scene);
    const meshes: Mesh[] = [];
    const colliders: ObstacleCollider[] = [];

    const sunDirFromSky = new Vector3(-0.35, -0.82, -0.45).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('city', sunDirToSky);

    const rig = createSharedEnvironmentRig(scene, {
      preset: 'city',
      sunDirFromSky,
      quality,
      isSoftwareGl,
    });
    const shadowGenerator = rig.shadowGenerator;
    const tTerrainStart = performance.now();

    const minX = -190;
    const maxX = 220;
    const minZ = -170;
    const maxZ = 250;
    const seg = 108;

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
        const y = evaluateCityGroundHeight(closest.sample, absLat, halfW);

        positions[pIdx++] = x;
        positions[pIdx++] = y;
        positions[pIdx++] = z;
        uvs[uvIdx++] = vx * 54;
        uvs[uvIdx++] = vz * 54;

        let r = 0.52;
        let g = 0.54;
        let b = 0.56;
        if (absLat < halfW + 1.55) {
          r = 0.24;
          g = 0.26;
          b = 0.29;
        }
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

    const cityGround = new Mesh('cityGround', scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.colors = colors;
    vd.applyToMesh(cityGround);
    cityGround.parent = root;
    cityGround.receiveShadows = true;

    const renderQuality: GraphicsQuality = isSoftwareGl ? 'low' : quality;
    const sharedCloudShadow = assets.sharedCloudShadow;
    sharedCloudShadow.lowQuality = isSoftwareGl || renderQuality === 'low';
    const sharedWind = assets.sharedWind;

    // Shared Materials & Textures from AssetManager libraries
    const groundMat = assets.getMaterialPreset('asphalt', {
      variant: 'cityGround',
      quality: renderQuality,
      metallic: 0.02,
      dirtMode: 'urbanGround',
      cloudShadow: sharedCloudShadow,
    });
    cityGround.material = groundMat;
    meshes.push(cityGround);

    const facadeTex = assets.textureLibrary.getFacadeTexture('city');
    const bldgMat = assets.createPBRMaterial('buildingMat', {
      quality: renderQuality,
      albedoTex: facadeTex,
      color: new Color3(0.92, 0.94, 0.98),
      roughness: 0.36,
      metallic: 0.38,
      cloudShadow: sharedCloudShadow,
      cloudShadowIntensity: 0.8,
    });
    const podiumMat = assets.getMaterialPreset('concrete', {
      variant: 'buildingPodium',
      quality: renderQuality,
      tint: new Color3(0.54, 0.56, 0.60),
      roughness: 0.78,
      metallic: 0.05,
      dirtMode: false,
      cloudShadow: sharedCloudShadow,
      cloudShadowIntensity: 0.8,
    });
    const lampMetalMat = assets.getMaterialPreset('metal', {
      variant: 'cityLamp',
      quality: renderQuality,
      tint: new Color3(0.18, 0.2, 0.23),
      roughness: 0.38,
      metallic: 0.8,
    });
    const lampGlowMat = assets.createPBRMaterial('cityLampGlowMat', {
      color: new Color3(1.0, 0.95, 0.82),
      emissive: new Color3(0.95, 0.85, 0.62),
      roughness: 0.2,
      metallic: 0.0,
    });

    // Skyline Buildings on orthogonal city block grid & Streetlamps batched via ThinInstances
    const towerMats: Matrix[] = [];
    const podiumMats: Matrix[] = [];
    const crownMats: Matrix[] = [];
    const gridMinX = Math.floor((track.bounds.minX - 96) / 34) * 34;
    const gridMaxX = Math.ceil((track.bounds.maxX + 96) / 34) * 34;
    const gridMinZ = Math.floor((track.bounds.minZ - 96) / 34) * 34;
    const gridMaxZ = Math.ceil((track.bounds.maxZ + 96) / 34) * 34;

    const tmpScale = new Vector3();
    const tmpPos = new Vector3();
    const tmpQuat = new Quaternion();

    let bIdx = 0;
    for (let gx = gridMinX; gx <= gridMaxX; gx += 34) {
      for (let gz = gridMinZ; gz <= gridMaxZ; gz += 34) {
        // Leave clear central street avenues every 3rd grid line and keep outer city perimeter dense
        const onPerimeter =
          gx < track.bounds.minX - 18 ||
          gx > track.bounds.maxX + 18 ||
          gz < track.bounds.minZ - 18 ||
          gz > track.bounds.maxZ + 18;
        const closest = track.findClosestSampleInto(gx, gz, closestScratch);
        const absLat = Math.abs(closest.lateralOffset);
        const halfW = closest.sample.width * 0.5;
        if (absLat < halfW + 19.0) continue;
        if (!onPerimeter && absLat < halfW + 26.0) continue;

        const hash = Math.abs(Math.sin(gx * 12.9898 + gz * 78.233) * 43758.5453) % 1;
        if (!onPerimeter && hash < 0.45) continue;

        const bx = gx + (hash - 0.5) * 4.0;
        const bz = gz + (((hash * 7.3) % 1) - 0.5) * 4.0;
        const bH = onPerimeter ? 30 + ((bIdx * 17) % 44) : 18 + ((bIdx * 13) % 24);
        const sx = 0.9 + (bIdx % 3) * 0.24;
        const sz = 0.9 + ((bIdx + 1) % 3) * 0.24;
        const rotY = (bIdx % 2) * (Math.PI * 0.5);
        Quaternion.RotationYawPitchRollToRef(rotY, 0, 0, tmpQuat);

        const pm = new Matrix();
        tmpScale.set(sx, 1, sz);
        tmpPos.set(bx, 2.75, bz);
        Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, pm);
        podiumMats.push(pm);

        const tm = new Matrix();
        tmpScale.set(sx, bH / 42, sz);
        tmpPos.set(bx, bH * 0.5, bz);
        Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, tm);
        towerMats.push(tm);

        const cm = new Matrix();
        tmpScale.set(sx * 0.88, 0.7 + (bIdx % 2) * 0.5, sz * 0.88);
        tmpPos.set(bx, bH + 3.0, bz);
        Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, cm);
        crownMats.push(cm);
        bIdx++;
      }
    }

    const poleMats: Matrix[] = [];
    const bulbMats: Matrix[] = [];
    tmpScale.set(1, 1, 1);
    for (let i = 10; i < track.samples.length; i += 24) {
      const s = track.samples[i];
      if (s.isBridge || s.isRamp) continue;
      const side = i % 48 === 10 ? 1 : -1;
      const lat = side * (s.width * 0.5 + 3.4);
      const lx = s.position.x + s.flatRight.x * lat;
      const lz = s.position.z + s.flatRight.z * lat;
      const tLat = Math.min(1, (Math.abs(lat) - (s.width * 0.5 + 1.2)) / 12.0);
      const smoothLat = tLat * tLat * (3 - 2 * tLat);
      const ly = (s.position.y + 0.14) * (1 - smoothLat) + 0.14 * smoothLat;
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);

      poleMats.push(Matrix.Translation(lx, ly + 2.6, lz));
      const bm = new Matrix();
      Quaternion.RotationYawPitchRollToRef(yaw + Math.PI * 0.5, 0, 0, tmpQuat);
      tmpPos.set(lx - s.flatRight.x * side * 0.38, ly + 5.15, lz - s.flatRight.z * side * 0.38);
      Matrix.ComposeToRef(tmpScale, tmpQuat, tmpPos, bm);
      bulbMats.push(bm);
    }

    const addBatch = (
      geomId: Parameters<AssetManager['getGeometry']>[0],
      name: string,
      mat: typeof bldgMat,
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

    addBatch('struct:cityPodium', 'cityPodiums_batch', podiumMat, podiumMats, true);
    addBatch('struct:cityTower', 'cityTowers_batch', bldgMat, towerMats, true);
    addBatch('struct:cityCrown', 'cityCrowns_batch', podiumMat, crownMats, false);
    addBatch('struct:cityLampPole', 'cityLampPoles_batch', lampMetalMat, poleMats, false);
    addBatch('struct:cityLampBulb', 'cityLampBulbs_batch', lampGlowMat, bulbMats, false);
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
        preset: 'city',
        seed: 6613,
        treeCount: 28,
        shrubCount: 36,
        minRoadClearance: 6.2,
        maxRoadDistance: 22,
        maxArenaRadius: 94,
        evaluateGroundY: (_x, _z, closestSample, absLat, halfW) =>
          evaluateCityGroundHeight(closestSample, absLat, halfW),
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
      'city',
      sharedCloudShadow,
    );

    const profile: EnvironmentBuildProfile = {
      environmentId: 'city',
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
