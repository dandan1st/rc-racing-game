import {
  Color3,
  Color4,
  ColorCurves,
  DefaultRenderingPipeline,
  DirectionalLight,
  DynamicTexture,
  HemisphericLight,
  ImageProcessingConfiguration,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  Texture,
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

function createCityFacadeTexture(scene: Scene, name: string): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture(name, size, scene, true);
  const ctx = tex.getContext();

  // Architectural concrete/aluminum curtain wall base
  ctx.fillStyle = '#333b46';
  ctx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 12;
  const cellW = size / cols;
  const cellH = size / rows;

  for (let r = 0; r < rows; r++) {
    // Horizontal concrete spandrel band
    ctx.fillStyle = r % 3 === 0 ? '#454e59' : '#3a424d';
    ctx.fillRect(0, r * cellH, size, 4);

    for (let c = 0; c < cols; c++) {
      const x = c * cellW + 4;
      const y = r * cellH + 5;
      const w = cellW - 8;
      const h = cellH - 8;
      const hash = Math.abs(Math.sin((r * 31 + c * 17) * 12.9898) * 43758.5453) % 1;

      if (hash > 0.82) {
        // Warm interior office glow
        ctx.fillStyle = '#d4b882';
      } else if (hash > 0.65) {
        // Cool sky reflection tint
        ctx.fillStyle = '#6f8ea8';
      } else {
        // Deep tinted glass bay
        ctx.fillStyle = '#486075';
      }
      ctx.fillRect(x, y, w, h);

      // Mullion highlight
      ctx.fillStyle = 'rgba(205, 224, 240, 0.22)';
      ctx.fillRect(x, y, w, 2);
    }
  }

  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 2;
  tex.vScale = 4;
  return tex;
}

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
    const textures: DynamicTexture[] = [];
    const colliders: ObstacleCollider[] = [];

    // 1. Urban Golden Hour Sunlight
    const sunDirFromSky = new Vector3(-0.35, -0.82, -0.45).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('city', sunDirToSky);
    const baseSunIntensity = 2.55;

    const sunLight = new DirectionalLight('citySunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(80, 150, 80);
    sunLight.diffuse = new Color3(1.0, 0.93, 0.82);
    sunLight.specular = new Color3(1.0, 0.96, 0.9);
    sunLight.intensity = baseSunIntensity;

    // 2. Urban Sky & Ground Ambient Fill
    const hemiLight = new HemisphericLight('cityHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.58, 0.72, 0.88);
    hemiLight.groundColor = new Color3(0.20, 0.22, 0.24);
    hemiLight.intensity = 0.68;

    // 3. City Atmosphere / Distance Fog
    scene.clearColor = new Color4(0.68, 0.76, 0.84, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 125.0;
    scene.fogEnd = 360.0;
    scene.fogColor = new Color3(0.68, 0.77, 0.84);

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

    // 5. Balanced ACES Tone Mapping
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

    // 6. Post-Processing Pipeline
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

    // 7. Urban Asphalt Ground Grid, Curbed Plazas & Sidewalks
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

        // Clean urban plaza sidewalks & city street verges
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

    const groundMat = assets.createPBRMaterial('cityGroundMat', {
      albedoTex: assets.asphaltAlbedo,
      bumpTex: assets.asphaltNormal,
      metallicTex: assets.asphaltOrm,
      color: Color3.White(),
      roughness: 1.0,
      metallic: 0.02,
    });
    new DirtShaderPlugin(groundMat, 'urbanGround');
    cityGround.material = groundMat;
    meshes.push(cityGround);
    mats.push(groundMat);

    // 8. Architectural Downtown Skyscrapers (Curtain-Wall Facade Texture + Stepped Podiums + Rooftop Penthouses)
    const facadeTex = createCityFacadeTexture(scene, 'cityFacadeTex');
    textures.push(facadeTex);

    const bldgMat = assets.createPBRMaterial('buildingMat', {
      albedoTex: facadeTex,
      color: new Color3(0.92, 0.94, 0.98),
      roughness: 0.36,
      metallic: 0.38,
    });
    const podiumMat = assets.createPBRMaterial('buildingPodiumMat', {
      albedoTex: assets.asphaltAlbedo,
      bumpTex: assets.asphaltNormal,
      color: new Color3(0.54, 0.56, 0.60),
      roughness: 0.78,
      metallic: 0.05,
    });
    const lampMetalMat = assets.createPBRMaterial('cityLampMat', {
      color: new Color3(0.18, 0.2, 0.23),
      roughness: 0.38,
      metallic: 0.8,
    });
    const lampGlowMat = assets.createPBRMaterial('cityLampGlowMat', {
      color: new Color3(1.0, 0.95, 0.82),
      emissive: new Color3(0.95, 0.85, 0.62),
      roughness: 0.2,
      metallic: 0.0,
    });
    mats.push(bldgMat, podiumMat, lampMetalMat, lampGlowMat);

    const bldgProto = MeshBuilder.CreateBox('protoBldg', { width: 14, height: 42, depth: 14 }, scene);
    bldgProto.material = bldgMat;
    bldgProto.isVisible = false;
    meshes.push(bldgProto);

    const crownProto = MeshBuilder.CreateBox('protoBldgCrown', { width: 9, height: 7, depth: 9 }, scene);
    crownProto.material = podiumMat;
    crownProto.isVisible = false;
    meshes.push(crownProto);

    const podiumProto = MeshBuilder.CreateBox('protoBldgPodium', { width: 17.5, height: 5.5, depth: 17.5 }, scene);
    podiumProto.material = podiumMat;
    podiumProto.isVisible = false;
    meshes.push(podiumProto);

    for (let b = 0; b < 32; b++) {
      const angle = (b / 32) * Math.PI * 2;
      const radius = 108 + (b % 3) * 24;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 26 + ((b * 17) % 40);
      const sx = 0.85 + (b % 4) * 0.22;
      const sz = 0.85 + ((b + 1) % 4) * 0.22;

      const pod = podiumProto.createInstance(`podium_${b}`);
      pod.parent = root;
      pod.position.set(bx, 2.75, bz);
      pod.scaling.set(sx, 1, sz);

      const inst = bldgProto.createInstance(`tower_${b}`);
      inst.parent = root;
      inst.position.set(bx, bH * 0.5, bz);
      inst.scaling.set(sx, bH / 42, sz);

      const crown = crownProto.createInstance(`crown_${b}`);
      crown.parent = root;
      crown.position.set(bx, bH + 3.0, bz);
      crown.scaling.set(sx * 0.9, 0.7 + (b % 2) * 0.5, sz * 0.9);

      if (shadowGenerator && !isSoftwareGl) {
        shadowGenerator.addShadowCaster(inst, false);
        shadowGenerator.addShadowCaster(pod, false);
      }
    }

    // Boulevard Streetlamps cleanly outside drivable corridor
    const poleProto = MeshBuilder.CreateCylinder('cityPoleProto', { diameter: 0.16, height: 5.2, tessellation: 8 }, scene);
    poleProto.material = lampMetalMat;
    poleProto.isVisible = false;
    const bulbProto = MeshBuilder.CreateBox('cityBulbProto', { width: 0.8, height: 0.16, depth: 0.34 }, scene);
    bulbProto.material = lampGlowMat;
    bulbProto.isVisible = false;
    meshes.push(poleProto, bulbProto);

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

      const pInst = poleProto.createInstance(`cPole_${i}`);
      pInst.parent = root;
      pInst.position.set(lx, ly + 2.6, lz);
      pInst.isPickable = false;

      const bInst = bulbProto.createInstance(`cBulb_${i}`);
      bInst.parent = root;
      bInst.position.set(lx - s.flatRight.x * side * 0.38, ly + 5.15, lz - s.flatRight.z * side * 0.38);
      bInst.rotation.y = yaw + Math.PI * 0.5;
      bInst.isPickable = false;
    }

    const sharedCloudShadow = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    new CloudShadowPlugin(groundMat, sharedCloudShadow, 1.0);
    new CloudShadowPlugin(bldgMat, sharedCloudShadow, 0.8);
    new CloudShadowPlugin(podiumMat, sharedCloudShadow, 0.8);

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
        textures.forEach((t) => t.dispose());
        pipeline?.dispose();
        sunLight.dispose();
        hemiLight.dispose();
        root.dispose();
      },
    };

    return { env, shadowGenerator };
  }
}
