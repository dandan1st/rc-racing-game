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

function createBrickFacadeTexture(scene: Scene, name: string): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture(name, size, scene, true);
  const ctx = tex.getContext();

  // Warm clay red brick base
  ctx.fillStyle = '#7e3f32';
  ctx.fillRect(0, 0, size, size);

  // Subtle brick courses
  for (let y = 0; y < size; y += 8) {
    ctx.fillStyle = y % 16 === 0 ? 'rgba(62, 26, 18, 0.28)' : 'rgba(210, 175, 145, 0.14)';
    ctx.fillRect(0, y, size, 1.5);
  }

  // Limestone horizontal cornices & lintel trim
  ctx.fillStyle = '#cfc5b4';
  ctx.fillRect(0, 0, size, 12);
  ctx.fillRect(0, size * 0.5, size, 8);

  // Classic academic mullioned windows (4 cols x 4 rows)
  const cols = 4;
  const rows = 4;
  const cellW = size / cols;
  const cellH = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 14;
      const wy = r * cellH + 16;
      const ww = cellW - 28;
      const wh = cellH - 26;

      // Stone window trim frame
      ctx.fillStyle = '#d8d0c1';
      ctx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);

      // Glass interior
      const lit = ((r * 5 + c * 3) % 4) === 0;
      ctx.fillStyle = lit ? '#ccb488' : '#3a4a58';
      ctx.fillRect(wx, wy, ww, wh);

      // Mullion crossbars
      ctx.fillStyle = '#dfd8ca';
      ctx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      ctx.fillRect(wx, wy + wh * 0.5 - 1, ww, 2);
    }
  }

  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 2;
  tex.vScale = 2;
  return tex;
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
    const mats: PBRMaterial[] = [];
    const textures: DynamicTexture[] = [];
    const colliders: ObstacleCollider[] = [];

    // 1. Warm Academic Morning Sunlight
    const sunDirFromSky = new Vector3(-0.4, -0.76, -0.5).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('school', sunDirToSky);
    const baseSunIntensity = 2.5;

    const sunLight = new DirectionalLight('schoolSunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(85, 140, 90);
    sunLight.diffuse = new Color3(1.0, 0.95, 0.85);
    sunLight.specular = new Color3(1.0, 0.97, 0.91);
    sunLight.intensity = baseSunIntensity;

    // 2. Campus Sky & Ground Ambient Fill
    const hemiLight = new HemisphericLight('schoolHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.62, 0.76, 0.90);
    hemiLight.groundColor = new Color3(0.22, 0.28, 0.19);
    hemiLight.intensity = 0.66;

    // 3. Clear Academic Atmospheric Haze
    scene.clearColor = new Color4(0.70, 0.80, 0.88, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 125.0;
    scene.fogEnd = 370.0;
    scene.fogColor = new Color3(0.71, 0.80, 0.87);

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
    imgCfg.contrast = 1.1;

    const curves = new ColorCurves();
    curves.highlightsHue = 35;
    curves.highlightsDensity = 10;
    curves.highlightsSaturation = 14;
    curves.shadowsHue = 210;
    curves.shadowsDensity = 10;
    imgCfg.colorCurves = curves;
    imgCfg.colorCurvesEnabled = true;

    // 6. Post-Processing Pipeline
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

    // 7. Campus Quad Concrete & FBM Manicured Lawn Ground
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
          b = 0.62; // concrete courtyard plaza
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

    const groundMat = assets.createPBRMaterial('schoolGroundMat', {
      albedoTex: assets.terrainAlbedo,
      bumpTex: assets.terrainNormal,
      color: Color3.White(),
      roughness: 0.92,
      metallic: 0.01,
    });
    new DirtShaderPlugin(groundMat, 'urbanGround');
    schoolGround.material = groundMat;
    meshes.push(schoolGround);
    mats.push(groundMat);

    // 8. Red Brick Academic Buildings with Mullioned Window Facades & Fitted Hipped Slate Roofs
    const brickTex = createBrickFacadeTexture(scene, 'schoolBrickTex');
    textures.push(brickTex);

    const brickMat = assets.createPBRMaterial('brickMat', {
      albedoTex: brickTex,
      color: Color3.White(),
      roughness: 0.72,
      metallic: 0.06,
    });
    const roofMat = assets.createPBRMaterial('roofMat', {
      color: new Color3(0.22, 0.25, 0.30),
      roughness: 0.62,
      metallic: 0.14,
    });
    const stoneTrimMat = assets.createPBRMaterial('schoolStoneTrimMat', {
      color: new Color3(0.78, 0.75, 0.70),
      roughness: 0.76,
      metallic: 0.02,
    });
    mats.push(brickMat, roofMat, stoneTrimMat);

    const bldgProto = MeshBuilder.CreateBox('protoSchoolBldg', { width: 18, height: 24, depth: 15 }, scene);
    bldgProto.material = brickMat;
    bldgProto.isVisible = false;
    meshes.push(bldgProto);

    // Fitted rectangular hipped roof frustum matching 18.6 x 15.6 eaves with zero overhanging corners
    const createHippedRoofMesh = (): Mesh => {
      const ew = 9.3;
      const ed = 7.8;
      const rw = 4.2;
      const rh = 4.8;
      const rPos = [
        -ew, 0, -ed,   ew, 0, -ed,   ew, 0, ed,   -ew, 0, ed, // base 0,1,2,3
        -rw, rh, 0,    rw, rh, 0,                              // ridge 4,5
      ];
      const rIdx = [
        0, 1, 5,   0, 5, 4, // back slope
        2, 3, 4,   2, 4, 5, // front slope
        3, 0, 4,            // left hip
        1, 2, 5,            // right hip
      ];
      const rNorm: number[] = [];
      VertexData.ComputeNormals(rPos, rIdx, rNorm);
      const rm = new Mesh('protoSchoolRoof', scene);
      const rvd = new VertexData();
      rvd.positions = rPos;
      rvd.indices = rIdx;
      rvd.normals = rNorm;
      rvd.applyToMesh(rm);
      return rm;
    };

    const roofProto = createHippedRoofMesh();
    roofProto.material = roofMat;
    roofProto.isVisible = false;
    meshes.push(roofProto);

    const corniceProto = MeshBuilder.CreateBox('protoSchoolCornice', { width: 18.8, height: 0.9, depth: 15.8 }, scene);
    corniceProto.material = stoneTrimMat;
    corniceProto.isVisible = false;
    meshes.push(corniceProto);

    for (let b = 0; b < 24; b++) {
      const angle = (b / 24) * Math.PI * 2;
      const radius = 104 + (b % 3) * 18;
      const bx = Math.cos(angle) * radius;
      const bz = Math.sin(angle) * radius;
      const bH = 18 + ((b * 13) % 18);
      const sx = 0.9 + (b % 3) * 0.18;
      const sz = 0.9 + ((b + 1) % 3) * 0.18;

      const inst = bldgProto.createInstance(`academic_bldg_${b}`);
      inst.parent = root;
      inst.position.set(bx, bH * 0.5, bz);
      inst.rotation.y = -angle;
      inst.scaling.set(sx, bH / 24, sz);

      const cornice = corniceProto.createInstance(`academic_cornice_${b}`);
      cornice.parent = root;
      cornice.position.set(bx, bH + 0.35, bz);
      cornice.rotation.y = -angle;
      cornice.scaling.set(sx, 1, sz);

      const roof = roofProto.createInstance(`academic_roof_${b}`);
      roof.parent = root;
      roof.position.set(bx, bH + 0.78, bz);
      roof.rotation.y = -angle;
      roof.scaling.set(sx, 1, sz);

      if (shadowGenerator && !isSoftwareGl) {
        shadowGenerator.addShadowCaster(inst, false);
        shadowGenerator.addShadowCaster(roof, false);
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
