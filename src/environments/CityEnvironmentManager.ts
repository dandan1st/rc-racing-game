import {
  Color3,
  Color4,
  ColorCurves,
  DefaultRenderingPipeline,
  DirectionalLight,
  HemisphericLight,
  ImageProcessingConfiguration,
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
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { buildTrackVisuals, BuiltTrackVisuals } from '../tracks/TrackMeshBuilder';
import { EnvironmentEffects } from './EnvironmentEffects';
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

export class CityEnvironmentManager {
  public buildEnvironment(
    track: GeneratedTrack,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    quality: GraphicsQuality,
  ): { env: any; shadowGenerator: ShadowGenerator | null } {
    const root = new TransformNode('cityEnvironmentRoot', scene);
    const meshes: Mesh[] = [];
    const colliders: ObstacleCollider[] = [];

    const sunDirFromSky = new Vector3(-0.35, -0.82, -0.45).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('city', sunDirToSky);
    const baseSunIntensity = 2.55;

    const sunLight = new DirectionalLight('citySunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(80, 150, 80);
    sunLight.diffuse = new Color3(1.0, 0.93, 0.82);
    sunLight.specular = new Color3(1.0, 0.96, 0.9);
    sunLight.intensity = baseSunIntensity;

    const hemiLight = new HemisphericLight('cityHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.58, 0.72, 0.88);
    hemiLight.groundColor = new Color3(0.20, 0.22, 0.24);
    hemiLight.intensity = 0.68;

    scene.clearColor = new Color4(0.68, 0.76, 0.84, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 125.0;
    scene.fogEnd = 360.0;
    scene.fogColor = new Color3(0.68, 0.77, 0.84);

    const useShadows = !isSoftwareGl && quality !== 'low';
    let shadowGenerator: ShadowGenerator | null = null;
    if (useShadows) {
      const res = quality === 'ultra' || quality === 'high' ? 4096 : 2048;
      shadowGenerator = new ShadowGenerator(res, sunLight);
      shadowGenerator.usePercentageCloserFiltering = true;
      shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_HIGH;
      shadowGenerator.bias = 0.0006;
      sunLight.shadowMaxZ = 260;
    }

    const imgCfg = scene.imageProcessingConfiguration;
    imgCfg.toneMappingEnabled = true;
    imgCfg.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    imgCfg.exposure = 1.02;
    imgCfg.contrast = 1.12;

    const curves = new ColorCurves();
    curves.highlightsHue = 32;
    curves.highlightsDensity = 10;
    curves.highlightsSaturation = 14;
    curves.shadowsHue = 215;
    curves.shadowsDensity = 12;
    imgCfg.colorCurves = curves;
    imgCfg.colorCurvesEnabled = true;

    let pipeline: DefaultRenderingPipeline | null = null;
    if (!isSoftwareGl && quality !== 'low') {
      pipeline = new DefaultRenderingPipeline('cityPipeline', true, scene, scene.cameras);
      pipeline.samples = quality === 'ultra' ? 4 : 2;
      pipeline.fxaaEnabled = true;
      if (quality === 'high' || quality === 'ultra') {
        pipeline.bloomEnabled = true;
        pipeline.bloomThreshold = 0.94;
        pipeline.bloomWeight = 0.08;
        pipeline.sharpenEnabled = true;
        pipeline.sharpen.edgeAmount = 0.25;
      }
    }

    const minX = -190;
    const maxX = 220;
    const minZ = -170;
    const maxZ = 250;
    const seg = 108;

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
        const roadY = closest.sample.position.y;
        const flatCityY = 0.14;
        let y = roadY - 0.12;
        if (absLat > halfW + 1.2) {
          const t = Math.min(1, (absLat - (halfW + 1.2)) / 12.0);
          const smooth = t * t * (3 - 2 * t);
          y = (roadY + 0.14) * (1 - smooth) + flatCityY * smooth;
        }

        positions.push(x, y, z);
        uvs.push(vx * 54, vz * 54);

        let r = 0.52;
        let g = 0.54;
        let b = 0.56;
        if (absLat < halfW + 1.55) {
          r = 0.24;
          g = 0.26;
          b = 0.29;
        } else if (absLat > halfW + 14.0) {
          const blk = (Math.floor(x / 20) + Math.floor(z / 20)) % 2 === 0 ? 0.95 : 1.03;
          r *= blk;
          g *= blk;
          b *= blk;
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

    // Skyline Buildings & Streetlamps batched via ThinInstances from ProceduralGeometryLibrary
    const towerMats: Matrix[] = [];
    const podiumMats: Matrix[] = [];
    const crownMats: Matrix[] = [];
    for (let b = 0; b < 32; b++) {
      const angle = (b / 32) * Math.PI * 2;
      const radius = 108 + (b % 3) * 24;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 26 + ((b * 17) % 40);
      const sx = 0.85 + (b % 4) * 0.22;
      const sz = 0.85 + ((b + 1) % 4) * 0.22;

      podiumMats.push(Matrix.Compose(new Vector3(sx, 1, sz), Quaternion.Identity(), new Vector3(bx, 2.75, bz)));
      towerMats.push(Matrix.Compose(new Vector3(sx, bH / 42, sz), Quaternion.Identity(), new Vector3(bx, bH * 0.5, bz)));
      crownMats.push(
        Matrix.Compose(
          new Vector3(sx * 0.9, 0.7 + (b % 2) * 0.5, sz * 0.9),
          Quaternion.Identity(),
          new Vector3(bx, bH + 3.0, bz),
        ),
      );
    }

    const poleMats: Matrix[] = [];
    const bulbMats: Matrix[] = [];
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
      bulbMats.push(
        Matrix.Compose(
          Vector3.One(),
          Quaternion.RotationYawPitchRoll(yaw + Math.PI * 0.5, 0, 0),
          new Vector3(lx - s.flatRight.x * side * 0.38, ly + 5.15, lz - s.flatRight.z * side * 0.38),
        ),
      );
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

    const trackVisuals: BuiltTrackVisuals = buildTrackVisuals(
      track,
      scene,
      assets,
      shadowGenerator,
      renderQuality,
      sharedCloudShadow,
    );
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

    const env = {
      colliders,
      startLights: trackVisuals.startLights,
      effects,
      update: (dt: number, elapsedSec: number, focusPos: Vector3, cameraPos: Vector3, vehicles: any) => {
        const res = effects.update(dt, elapsedSec, focusPos, cameraPos, vehicles);
        sunLight.intensity = baseSunIntensity * (0.94 + 0.06 * res.cloudShadow);
        if (useShadows) {
          sunLight.position.set(focusPos.x + 42, focusPos.y + 84, focusPos.z + 44);
        }
        return { wind: res.wind, splashes: res.splashes };
      },
      dispose: () => {
        effects.dispose();
        trackVisuals.dispose();
        meshes.forEach((m) => m.dispose());
        pipeline?.dispose();
        shadowGenerator?.dispose();
        sunLight.dispose();
        hemiLight.dispose();
        root.dispose();
      },
    };

    return { env, shadowGenerator };
  }
}
