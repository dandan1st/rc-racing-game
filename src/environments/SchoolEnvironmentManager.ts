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
  ): { env: any; shadowGenerator: ShadowGenerator | null } {
    const root = new TransformNode('schoolEnvironmentRoot', scene);
    const meshes: Mesh[] = [];
    const colliders: ObstacleCollider[] = [];

    const sunDirFromSky = new Vector3(-0.4, -0.76, -0.5).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('school', sunDirToSky);
    const baseSunIntensity = 2.5;

    const sunLight = new DirectionalLight('schoolSunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(85, 140, 90);
    sunLight.diffuse = new Color3(1.0, 0.95, 0.85);
    sunLight.specular = new Color3(1.0, 0.97, 0.91);
    sunLight.intensity = baseSunIntensity;

    const hemiLight = new HemisphericLight('schoolHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.62, 0.76, 0.90);
    hemiLight.groundColor = new Color3(0.22, 0.28, 0.19);
    hemiLight.intensity = 0.66;

    scene.clearColor = new Color4(0.70, 0.80, 0.88, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 125.0;
    scene.fogEnd = 370.0;
    scene.fogColor = new Color3(0.71, 0.80, 0.87);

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
    imgCfg.contrast = 1.1;

    const curves = new ColorCurves();
    curves.highlightsHue = 35;
    curves.highlightsDensity = 10;
    curves.highlightsSaturation = 14;
    curves.shadowsHue = 210;
    curves.shadowsDensity = 10;
    imgCfg.colorCurves = curves;
    imgCfg.colorCurvesEnabled = true;

    let pipeline: DefaultRenderingPipeline | null = null;
    if (!isSoftwareGl && quality !== 'low') {
      pipeline = new DefaultRenderingPipeline('schoolPipeline', true, scene, scene.cameras);
      pipeline.samples = quality === 'ultra' ? 4 : 2;
      pipeline.fxaaEnabled = true;
      if (quality === 'high' || quality === 'ultra') {
        pipeline.bloomEnabled = true;
        pipeline.bloomThreshold = 0.94;
        pipeline.bloomWeight = 0.08;
        pipeline.sharpenEnabled = true;
        pipeline.sharpen.edgeAmount = 0.24;
      }
    }

    const minX = -180;
    const maxX = 200;
    const minZ = -160;
    const maxZ = 230;
    const seg = 96;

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
        const lawnNoise = fbmSchool(x * 0.045, z * 0.045);

        let y = roadY - 0.12;
        let r = 0.26 + (lawnNoise - 0.5) * 0.06;
        let g = 0.42 + (lawnNoise - 0.5) * 0.08;
        let b = 0.20 + (lawnNoise - 0.5) * 0.04;
        if (absLat < halfW + 3.5) {
          y = roadY - 0.06;
          r = 0.58;
          g = 0.60;
          b = 0.62;
        } else {
          const t = Math.min(1, (absLat - (halfW + 3.5)) / 12.0);
          const smooth = t * t * (3 - 2 * t);
          const campusLawnY = 0.22 + (lawnNoise - 0.5) * 0.85;
          y = roadY * (1 - smooth) + campusLawnY * smooth;
        }

        positions.push(x, y, z);
        uvs.push(vx * 44, vz * 44);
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
      roughness: 0.92,
      metallic: 0.01,
      dirtMode: 'urbanGround',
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
    for (let b = 0; b < 24; b++) {
      const angle = (b / 24) * Math.PI * 2;
      const radius = 104 + (b % 3) * 18;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 18 + ((b * 13) % 18);
      const sx = 0.9 + (b % 3) * 0.18;
      const sz = 0.9 + ((b + 1) % 3) * 0.18;
      const qYaw = Quaternion.RotationYawPitchRoll(-angle, 0, 0);

      hallMats.push(Matrix.Compose(new Vector3(sx, bH / 24, sz), qYaw, new Vector3(bx, bH * 0.5, bz)));
      corniceMats.push(Matrix.Compose(new Vector3(sx, 1, sz), qYaw, new Vector3(bx, bH + 0.35, bz)));
      roofMats.push(Matrix.Compose(new Vector3(sx, 1, sz), qYaw, new Vector3(bx, bH + 0.78, bz)));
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
