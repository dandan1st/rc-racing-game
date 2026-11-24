import {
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
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

export class SchoolEnvironmentManager {
  public buildEnvironment(
    track: GeneratedTrack,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    quality: GraphicsQuality,
  ): { env: any; shadowGenerator: ShadowGenerator | null } {
    const root = new TransformNode('schoolEnvironmentRoot', scene);
    const meshes: Mesh[] = [];
    const mats: PBRMaterial[] = [];
    const colliders: ObstacleCollider[] = [];

    // 1. Warm Academic Morning Sunlight
    const sunDirFromSky = new Vector3(-0.4, -0.76, -0.5).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('school', sunDirToSky);
    const baseSunIntensity = 3.0;

    const sunLight = new DirectionalLight('schoolSunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(85, 140, 90);
    sunLight.diffuse = new Color3(1.0, 0.95, 0.84);
    sunLight.specular = new Color3(1.0, 0.98, 0.92);
    sunLight.intensity = baseSunIntensity;

    // 2. Campus Sky & Ground Ambient Fill
    const hemiLight = new HemisphericLight('schoolHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.65, 0.78, 0.92);
    hemiLight.groundColor = new Color3(0.24, 0.32, 0.22);
    hemiLight.intensity = 0.88;

    // 3. Clear Academic Atmospheric Haze (linear fog preserves razor-sharp campus courtyard detail)
    scene.clearColor = new Color4(0.72, 0.82, 0.89, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 110.0;
    scene.fogEnd = 340.0;
    scene.fogColor = new Color3(0.74, 0.82, 0.88);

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
    imgCfg.exposure = 1.1;
    imgCfg.contrast = 1.16;

    const curves = new ColorCurves();
    curves.highlightsHue = 35;
    curves.highlightsDensity = 15;
    curves.highlightsSaturation = 17;
    curves.shadowsHue = 210;
    curves.shadowsDensity = 12;
    imgCfg.colorCurves = curves;
    imgCfg.colorCurvesEnabled = true;

    // 6. Post-Processing Pipeline
    let pipeline: DefaultRenderingPipeline | null = null;
    if (!isSoftwareGl && quality !== 'low') {
      pipeline = new DefaultRenderingPipeline('schoolPipeline', true, scene, scene.cameras);
      pipeline.samples = quality === 'ultra' ? 4 : 2;
      pipeline.fxaaEnabled = true;
      if (quality === 'ultra') {
        pipeline.bloomEnabled = true;
        pipeline.bloomThreshold = 0.88;
        pipeline.bloomWeight = 0.16;
      }
    }

    // 7. Campus Quad Concrete & Grass Ground
    const minX = -170;
    const maxX = 190;
    const minZ = -150;
    const maxZ = 220;
    const seg = 90;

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

        // Lawns surrounding quad
        let r = 0.28;
        let g = 0.48;
        let b = 0.24;
        if (absLat < halfW + 3.5) {
          r = 0.65;
          g = 0.68;
          b = 0.72; // concrete courtyard plaza
        } else {
          y += Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.4;
        }

        positions.push(x, y, z);
        uvs.push(vx * 28, vz * 28);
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

    const groundMat = assets.createPBRMaterial('schoolGroundMat', {
      albedoTex: assets.rockAlbedo,
      bumpTex: assets.rockNormal,
      color: Color3.White(),
      roughness: 0.88,
      metallic: 0.02,
    });
    new DirtShaderPlugin(groundMat, 'urbanGround');
    schoolGround.material = groundMat;
    meshes.push(schoolGround);
    mats.push(groundMat);

    // 8. Red Brick Academic Buildings & Clocktower framing the Quad
    const brickMat = assets.createPBRMaterial('brickMat', {
      color: new Color3(0.58, 0.28, 0.22),
      roughness: 0.7,
      metallic: 0.1,
    });
    const roofMat = assets.createPBRMaterial('roofMat', {
      color: new Color3(0.22, 0.24, 0.28),
      roughness: 0.6,
      metallic: 0.2,
    });
    mats.push(brickMat, roofMat);

    const bldgProto = MeshBuilder.CreateBox('protoSchoolBldg', { width: 18, height: 32, depth: 16 }, scene);
    bldgProto.material = brickMat;
    bldgProto.isVisible = false;
    meshes.push(bldgProto);

    for (let b = 0; b < 24; b++) {
      const angle = (b / 24) * Math.PI * 2;
      const radius = 100 + (b % 3) * 18;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 24 + (b * 13) % 28;

      const inst = bldgProto.createInstance(`academic_bldg_${b}`);
      inst.parent = root;
      inst.position.set(bx, bH * 0.5, bz);
      inst.scaling.set(0.9 + (b % 3) * 0.15, bH / 32, 0.9 + ((b + 1) % 3) * 0.15);
      if (shadowGenerator && !isSoftwareGl) {
        shadowGenerator.addShadowCaster(inst, false);
      }
    }

    const sharedCloudShadow = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    new CloudShadowPlugin(groundMat, sharedCloudShadow, 1.0);
    new CloudShadowPlugin(brickMat, sharedCloudShadow, 0.8);
    new CloudShadowPlugin(roofMat, sharedCloudShadow, 0.8);

    // 9. Track Visuals & Effects
    const trackVisuals: BuiltTrackVisuals = buildTrackVisuals(
      track,
      scene,
      assets,
      shadowGenerator,
      quality,
      sharedCloudShadow,
    );
    const sharedWind: WindUniformState = { timeSec: 0, windVec: new Vector3(0.35, 0.45, 0.25) };
    const effects = new EnvironmentEffects(
      track,
      scene,
      assets,
      sunDirToSky,
      trackVisuals.flagMeshes,
      quality,
      isSoftwareGl,
      sharedWind,
      'school',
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
          sunLight.position.set(focusPos.x + 42, focusPos.y + 82, focusPos.z + 45);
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
