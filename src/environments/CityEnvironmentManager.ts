import {
  CascadedShadowGenerator,
  Color3,
  Color4,
  ColorCurves,
  DefaultRenderingPipeline,
  DirectionalLight,
  HemisphericLight,
  ImageProcessingConfiguration,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  SSAO2RenderingPipeline,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { DirtShaderPlugin } from '../tracks/DirtShaderPlugin';
import { buildTrackVisuals, BuiltTrackVisuals } from '../tracks/TrackMeshBuilder';
import { EnvironmentEffects } from './EnvironmentEffects';
import { CloudShadowPlugin, createDefaultCloudShadowState } from './CloudShadowPlugin';
import type { WindUniformState } from './VegetationWindPlugin';
import type { WindSample } from './WindSystem';
import type { PuddleSplashEvent } from './WaterSystem';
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
    const mats: PBRMaterial[] = [];
    const colliders: ObstacleCollider[] = [];

    // 1. Urban Golden Hour Sunlight
    const sunDirFromSky = new Vector3(-0.35, -0.82, -0.45).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('city', sunDirToSky);
    const baseSunIntensity = 3.1;

    const sunLight = new DirectionalLight('citySunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(80, 150, 80);
    sunLight.diffuse = new Color3(1.0, 0.92, 0.78);
    sunLight.specular = new Color3(1.0, 0.96, 0.9);
    sunLight.intensity = baseSunIntensity;

    // 2. Urban Sky & Ground Ambient Fill
    const hemiLight = new HemisphericLight('cityHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.58, 0.72, 0.88);
    hemiLight.groundColor = new Color3(0.22, 0.24, 0.26);
    hemiLight.intensity = 0.9;

    // 3. City Atmosphere / Distance Fog (linear fog preserves razor-sharp street detail)
    scene.clearColor = new Color4(0.68, 0.76, 0.84, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 110.0;
    scene.fogEnd = 320.0;
    scene.fogColor = new Color3(0.7, 0.78, 0.84);

    // 4. Shadows
    const useShadows = !isSoftwareGl && quality !== 'low';
    let shadowGenerator: ShadowGenerator | null = null;
    if (useShadows) {
      shadowGenerator = new ShadowGenerator(2048, sunLight);
      shadowGenerator.usePercentageCloserFiltering = true;
      shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
      shadowGenerator.bias = 0.0007;
      sunLight.shadowMaxZ = 240;
    }

    // 5. ACES Tone Mapping
    const imgCfg = scene.imageProcessingConfiguration;
    imgCfg.toneMappingEnabled = true;
    imgCfg.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    imgCfg.exposure = 1.12;
    imgCfg.contrast = 1.18;

    const curves = new ColorCurves();
    curves.highlightsHue = 32;
    curves.highlightsDensity = 14;
    curves.highlightsSaturation = 16;
    curves.shadowsHue = 215;
    curves.shadowsDensity = 14;
    imgCfg.colorCurves = curves;
    imgCfg.colorCurvesEnabled = true;

    // 6. Post-Processing Pipeline
    let pipeline: DefaultRenderingPipeline | null = null;
    if (!isSoftwareGl && quality !== 'low') {
      pipeline = new DefaultRenderingPipeline('cityPipeline', true, scene, scene.cameras);
      pipeline.samples = quality === 'ultra' ? 4 : 2;
      pipeline.fxaaEnabled = true;
      if (quality === 'ultra') {
        pipeline.bloomEnabled = true;
        pipeline.bloomThreshold = 0.86;
        pipeline.bloomWeight = 0.18;
      }
    }

    // 7. Urban Asphalt Ground Grid & Sidewalks
    const minX = -180;
    const maxX = 210;
    const minZ = -160;
    const maxZ = 240;
    const seg = 100;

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
        if (absLat > halfW + 1.2) {
          y += 0.12; // concrete sidewalk elevation
        }

        positions.push(x, y, z);
        uvs.push(vx * 32, vz * 32);

        // Urban concrete plaza vs asphalt street color
        let r = 0.62;
        let g = 0.65;
        let b = 0.68;
        if (absLat < halfW + 1.5) {
          r = 0.28;
          g = 0.3;
          b = 0.34;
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

    const groundMat = assets.createPBRMaterial('cityGroundMat', {
      albedoTex: assets.concreteAlbedo,
      bumpTex: assets.concreteNormal,
      metallicTex: assets.concreteOrm,
      color: Color3.White(),
      roughness: 1.0,
      metallic: 0.02,
    });
    new DirtShaderPlugin(groundMat, 'urbanGround');
    cityGround.material = groundMat;
    meshes.push(cityGround);
    mats.push(groundMat);

    // 8. Downtown Skyscrapers & Office Towers framing the perimeter
    const bldgMat = assets.createPBRMaterial('buildingMat', {
      color: new Color3(0.24, 0.28, 0.34),
      roughness: 0.45,
      metallic: 0.25,
    });
    const glassMat = assets.createPBRMaterial('buildingGlassMat', {
      color: new Color3(0.68, 0.82, 0.94),
      roughness: 0.12,
      metallic: 0.8,
      emissive: new Color3(0.08, 0.12, 0.18),
    });
    mats.push(bldgMat, glassMat);

    const bldgProto = MeshBuilder.CreateBox('protoBldg', { width: 14, height: 42, depth: 14 }, scene);
    bldgProto.material = bldgMat;
    bldgProto.isVisible = false;
    meshes.push(bldgProto);

    for (let b = 0; b < 28; b++) {
      const angle = (b / 28) * Math.PI * 2;
      const radius = 110 + (b % 3) * 22;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 28 + (b * 17) % 36;

      const inst = bldgProto.createInstance(`tower_${b}`);
      inst.parent = root;
      inst.position.set(bx, bH * 0.5, bz);
      inst.scaling.set(0.85 + (b % 4) * 0.2, bH / 42, 0.85 + ((b + 1) % 4) * 0.2);
      if (shadowGenerator && !isSoftwareGl) {
        shadowGenerator.addShadowCaster(inst, false);
      }
    }

    const sharedCloudShadow = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    new CloudShadowPlugin(groundMat, sharedCloudShadow, 1.0);
    new CloudShadowPlugin(bldgMat, sharedCloudShadow, 0.8);

    // 9. Track Visuals & Effects
    const trackVisuals: BuiltTrackVisuals = buildTrackVisuals(
      track,
      scene,
      assets,
      shadowGenerator,
      quality,
      sharedCloudShadow,
    );
    const sharedWind: WindUniformState = { timeSec: 0, windVec: new Vector3(0.3, 0.4, 0.2) };
    const effects = new EnvironmentEffects(
      track,
      scene,
      assets,
      sunDirToSky,
      trackVisuals.flagMeshes,
      quality,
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
        mats.forEach((m) => m.dispose());
        pipeline?.dispose();
        sunLight.dispose();
        hemiLight.dispose();
        root.dispose();
      },
    };

    return { env, shadowGenerator };
  }
}
