import {
  Color3,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  Vector4,
  VertexData,
} from '@babylonjs/core';
import { PBRCustomMaterial } from '@babylonjs/materials';
import { createNoise2D } from 'simplex-noise';
import {
  createFoliage001TuftGeometry,
  createGrassClusterGeometry,
} from '../assets/geometry/NatureGeometryBuilders';
import type { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { GraphicsQuality, TrackSample } from '../types/game';
import type { WindSample } from './WindSystem';
import type { SkyAtmospherePreset } from './ProceduralSky';
import {
  CLOUD_SHADOW_GLSL,
  CloudShadowUniformState,
  createDefaultCloudShadowState,
} from './CloudShadowPlugin';
import { evaluateForestTerrainHeight, evaluateSchoolTerrainHeight } from './TerrainGenerator';
import { CASCADE_WATER_LEVEL_Y, CASCADE_WATERFALL, sampleCascadeHydrology } from './CascadeHydrology';

export interface GrassPlacement {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  rotY: number;
  scaleXZ: number;
  scaleY: number;
  rTint: number;
  gTint: number;
  bTint: number;
  phase: number;
  variety: 0 | 1 | 2;
}

export interface GrassPlacementOptions {
  targetCount: number;
  seed?: number;
  preset?: SkyAtmospherePreset;
}

function createGrassRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function sampleTerrainHeightForPreset(
  preset: SkyAtmospherePreset,
  x: number,
  z: number,
  track: GeneratedTrack,
  closestSample: TrackSample,
  absLat: number,
  halfW: number,
): number {
  if (preset === 'school') {
    return evaluateSchoolTerrainHeight(x, z, track, closestSample, absLat, halfW);
  }
  return evaluateForestTerrainHeight(x, z, track, closestSample, absLat, halfW);
}

/**
 * Pure deterministic 3D grass placement generator.
 * Uses evaluateForestTerrainHeight / evaluateSchoolTerrainHeight and finite-difference terrain
 * slope normals so tufts sit flush on banks/hills, blend smoothly into track verges, and
 * strictly avoid roads, wooden bridges, and creek water.
 */
export function generateGrassPlacements(
  track: GeneratedTrack,
  opts: GrassPlacementOptions,
): GrassPlacement[] {
  const preset = opts.preset ?? 'forest';
  if (preset === 'city' || opts.targetCount <= 0) {
    return [];
  }

  const rand = createGrassRandom(opts.seed ?? 9421);
  const noise2D = createNoise2D(rand);
  const placements: GrassPlacement[] = [];
  const maxAttempts = opts.targetCount * 12;
  const minLatClearance = preset === 'school' ? 0.55 : 0.45;
  const isCascade = track.definition.environmentId === 'cascade';
  const eps = 0.35;

  for (let i = 0; i < maxAttempts && placements.length < opts.targetCount; i++) {
    let x: number;
    let z: number;

    // 52% within 0.38..4.2m of road, 26% across 4.2..22m hillsides/banks, 22% across open meadows
    const rollBand = rand();
    if (rollBand < 0.52) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const distOut = minLatClearance + 0.02 + rand() * 3.75;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 0.45;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 0.45;
    } else if (rollBand < 0.78) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const distOut = 4.5 + rand() * 19.5;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 1.1;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 1.1;
    } else if (isCascade) {
      x = -155 + rand() * 320;
      z = -125 + rand() * 310;
    } else {
      x = -145 + rand() * 320;
      z = -125 + rand() * 340;
    }

    const hydro = isCascade ? sampleCascadeHydrology(x, z) : null;
    if (
      hydro &&
      (hydro.distToStream < hydro.streamHalfWidth + 0.55 ||
        hydro.distToPool < CASCADE_WATERFALL.poolRadius + 0.4 ||
        hydro.waterfallCliffWeight > 0.34)
    ) {
      continue;
    }

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;

    if (closest.sample.isBridge || absLat <= halfW + minLatClearance) continue;

    const y = sampleTerrainHeightForPreset(preset, x, z, track, closest.sample, absLat, halfW);
    const minGrassY = isCascade ? CASCADE_WATER_LEVEL_Y + 0.14 : 0.52;
    const maxGrassY = isCascade ? 15.5 : 14.0;
    if (preset === 'forest' && (y < minGrassY || y >= maxGrassY)) continue;

    // Domain-warped simplex clumping (continuous coverage near track verges, natural thinning further out)
    const wx = x * 0.042 + noise2D(x * 0.025, z * 0.025) * 1.4;
    const wz = z * 0.042 + noise2D(x * 0.025 + 11.4, z * 0.025 + 7.2) * 1.4;
    const clusterN = noise2D(wx, wz) * 0.5 + 0.5;

    if (absLat > halfW + 4.5 && clusterN < 0.18 && rand() > 0.35) continue;

    // Finite-difference terrain slope normal
    const cX = track.findClosestSample(x + eps, z);
    const hX = sampleTerrainHeightForPreset(
      preset,
      x + eps,
      z,
      track,
      cX.sample,
      Math.abs(cX.lateralOffset),
      cX.sample.width * 0.5,
    );
    const cZ = track.findClosestSample(x, z + eps);
    const hZ = sampleTerrainHeightForPreset(
      preset,
      x,
      z + eps,
      track,
      cZ.sample,
      Math.abs(cZ.lateralOffset),
      cZ.sample.width * 0.5,
    );
    let nx = (y - hX) * 0.72;
    let ny = eps;
    let nz = (y - hZ) * 0.72;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    let variety: 0 | 1 | 2 = 0;
    if (preset === 'forest') {
      const speciesRoll = rand() * 0.62 + clusterN * 0.38;
      if (speciesRoll > 0.56) {
        variety = 1; // tall wild rye (Foliage001 textured blades)
      } else if (speciesRoll < 0.38 && absLat > halfW + 1.1) {
        variety = 2; // arched sedge (Foliage001 textured curved blades)
      }
    } else {
      variety = rand() < 0.34 ? 1 : rand() < 0.58 ? 2 : 0;
    }

    // Split scale: denser low turf (variety 0/2) vs taller tufts (variety 1); wider variance on Cascade Creek
    const heightBase = variety === 1
      ? 0.70 + rand() * 0.35
      : 0.36 + rand() * 0.26;
    const cascadeHeightMult = isCascade
      ? (0.68 + rand() * 0.82) * (hydro && hydro.distToStream < hydro.streamHalfWidth + 3.2 ? 1.2 : 1.0)
      : 1.0;
    const cascadeWidthMult = isCascade ? 0.74 + rand() * 0.68 : 1.0;
    const scaleY = heightBase * cascadeHeightMult;
    const scaleXZ = (variety === 1 ? 1.25 + rand() * 0.65 : 1.4 + rand() * 0.6) * cascadeWidthMult;

    // Harmonize tint with forestFloor / campus lawn palette
    const tintRoll = rand();
    let rTint = 0.88 + rand() * 0.16;
    let gTint = 0.96 + rand() * 0.14;
    let bTint = 0.82 + rand() * 0.14;
    if (tintRoll < 0.22) {
      // Sunlit golden-olive tips
      rTint = 1.06 + rand() * 0.12;
      gTint = 1.02 + rand() * 0.10;
      bTint = 0.74 + rand() * 0.10;
    } else if (tintRoll < 0.48) {
      // Shaded woodland moss green
      rTint = 0.76 + rand() * 0.10;
      gTint = 0.92 + rand() * 0.10;
      bTint = 0.72 + rand() * 0.10;
    }

    placements.push({
      x,
      y: preset === 'forest' ? Math.max(isCascade ? CASCADE_WATER_LEVEL_Y + 0.08 : 0.42, y - 0.015) : y - 0.015,
      z,
      nx,
      ny,
      nz,
      rotY: rand() * Math.PI * 2,
      scaleXZ,
      scaleY,
      rTint,
      gTint,
      bTint,
      phase: rand() * Math.PI * 2,
      variety,
    });
  }

  return placements;
}

export class GrassSystem {
  public readonly root: TransformNode;
  public readonly clusterCount: number;
  private readonly chunkMeshes: Mesh[] = [];
  private readonly mat: PBRCustomMaterial;
  private readonly foliageMat: PBRCustomMaterial | null = null;
  private readonly windVec = new Vector3(0.4, 0.6, 0.3);
  private readonly cameraVec = new Vector3(0, 6, 0);
  private readonly csOffsetSun = new Vector4(0, 0, 0.58, 0.54);
  private readonly csParams = new Vector4(0, 0.48, 0.46, 0);
  private readonly carVecs: [Vector4, Vector4, Vector4, Vector4] = [
    new Vector4(0, -100, 0, 0),
    new Vector4(0, -100, 0, 0),
    new Vector4(0, -100, 0, 0),
    new Vector4(0, -100, 0, 0),
  ];
  private timeSec = 0;

  constructor(
    track: GeneratedTrack,
    scene: Scene,
    _sunDirectionToSky: Vector3,
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    preset: SkyAtmospherePreset = 'forest',
    assets?: AssetManager,
  ) {
    this.root = new TransformNode('proceduralGrassRoot', scene);

    const baseTarget = isSoftwareGl
      ? 5400
      : quality === 'low'
        ? 9500
        : quality === 'medium'
          ? 16000
          : quality === 'ultra'
            ? 28000
            : 22000;
    const targetCount =
      preset === 'city'
        ? 0
        : preset === 'school'
          ? Math.round(baseTarget * 0.65)
          : baseTarget;
    const bladeSegments = isSoftwareGl ? 2 : 3;

    const placements = generateGrassPlacements(track, { targetCount, preset });
    this.clusterCount = placements.length;

    const defCs = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    this.csOffsetSun.set(defCs.offsetX, defCs.offsetY, defCs.sunProjX, defCs.sunProjZ);
    this.csParams.set(0, defCs.coverage, defCs.shadowStrength, defCs.lowQuality ? 1 : 0);

    const configureWindGrassMaterial = (
      targetMat: PBRCustomMaterial,
      isTexturedAtlas: boolean,
    ) => {
      targetMat.albedoColor = Color3.White();
      targetMat.metallic = 0.0;
      targetMat.backFaceCulling = false;
      targetMat.twoSidedLighting = true;
      if (!isSoftwareGl) {
        targetMat.subSurface.isTranslucencyEnabled = true;
        targetMat.subSurface.translucencyIntensity = isTexturedAtlas ? 0.42 : 0.34;
        targetMat.subSurface.tintColor = new Color3(0.45, 0.65, 0.22);
      } else {
        targetMat.maxSimultaneousLights = 2;
        targetMat.environmentIntensity = 0.55;
      }

      targetMat.AddAttribute('uv');
      targetMat.AddAttribute('aGrassTint');
      targetMat.AddUniform('uTime', 'float', 0.001);
      targetMat.AddUniform('uWindVec', 'vec3', this.windVec);
      targetMat.AddUniform('uCameraPos', 'vec3', this.cameraVec);
      targetMat.AddUniform('uCsOffsetSun', 'vec4', this.csOffsetSun);
      targetMat.AddUniform('uCsParams', 'vec4', this.csParams);
      targetMat.AddUniform('uCarPos0', 'vec4', this.carVecs[0]);
      targetMat.AddUniform('uCarPos1', 'vec4', this.carVecs[1]);
      targetMat.AddUniform('uCarPos2', 'vec4', this.carVecs[2]);
      targetMat.AddUniform('uCarPos3', 'vec4', this.carVecs[3]);

      targetMat.Vertex_Definitions(/* glsl */ `
        #ifndef UV1
        attribute vec2 uv;
        #endif
        attribute vec4 aGrassTint;
        varying vec3 vGrassTint;
        varying float vHeightT;

        vec4 applyGrassCarPush(vec4 wPos, vec3 rootWorld, vec4 car, float bendWeight) {
          if (car.w > 0.01) {
            vec2 toBlade = rootWorld.xz - car.xz;
            float d2 = dot(toBlade, toBlade);
            if (d2 < car.w && abs(rootWorld.y - car.y) < 1.8) {
              float dist = sqrt(max(d2, 0.0001));
              float maxR = sqrt(car.w);
              float prox = 1.0 - smoothstep(0.18, maxR, dist);
              vec2 pushDir = toBlade / dist;
              wPos.xz += pushDir * (prox * 0.52 * bendWeight);
              wPos.y -= prox * 0.28 * bendWeight;
            }
          }
          return wPos;
        }
      `);

      targetMat.Vertex_After_WorldPosComputed(/* glsl */ `
        vec3 rootWorld = finalWorld[3].xyz;
        float camDist = length(uCameraPos - rootWorld);
        float distFade = 1.0 - smoothstep(60.0, 115.0, camDist);

        #ifdef UV2
          float hT = clamp(uv2.y, 0.0, 1.0);
        #else
          float hT = clamp(uv.y, 0.0, 1.0);
        #endif
        vHeightT = hT;
        vGrassTint = aGrassTint.rgb;

        if (distFade <= 0.001) {
          worldPos.xyz = rootWorld;
          vPositionW = rootWorld;
        } else {
          // Smooth distance culling shrink beyond 60m
          worldPos.xyz = mix(rootWorld, worldPos.xyz, distFade);

          float bendWeight = pow(max(hT, 0.0001), 1.65);
          vec2 windXZ = uWindVec.xz;
          float windLen = length(windXZ);
          vec2 windDir = windLen > 0.001 ? windXZ / windLen : vec2(0.7071, 0.7071);
          float windStr = max(0.22, uWindVec.y);

          float projWave = dot(worldPos.xz, windDir);
          float waveFront = sin(projWave * 0.18 - uTime * 2.85 + aGrassTint.w);
          float gustSurge = smoothstep(-0.35, 0.75, waveFront) * 0.42;
          float swell = sin(worldPos.x * 0.08 + worldPos.z * 0.09 - uTime * 1.45) * 0.16;
          float tipFlutter = sin(uTime * 8.6 + worldPos.x * 3.4 + worldPos.z * 3.1) * 0.09;

          float totalSway = (0.14 + gustSurge + swell + tipFlutter) * windStr * bendWeight * distFade;
          vec2 windPerp = vec2(-windDir.y, windDir.x);
          worldPos.xz += windDir * totalSway + windPerp * (tipFlutter * 0.12 * windStr * bendWeight);
          worldPos.y -= min(0.12, totalSway * 0.26);

          worldPos = applyGrassCarPush(worldPos, rootWorld, uCarPos0, bendWeight);
          worldPos = applyGrassCarPush(worldPos, rootWorld, uCarPos1, bendWeight);
          worldPos = applyGrassCarPush(worldPos, rootWorld, uCarPos2, bendWeight);
          worldPos = applyGrassCarPush(worldPos, rootWorld, uCarPos3, bendWeight);

          vPositionW = worldPos.xyz;
          #ifdef NORMAL
            vec3 nBent = vNormalW + vec3(windDir.x, 0.0, windDir.y) * (totalSway * 0.45);
            vNormalW = length(nBent) > 0.0001 ? normalize(nBent) : vec3(0.0, 1.0, 0.0);
          #endif
        }
      `);

      targetMat.Fragment_Definitions(/* glsl */ `
        varying vec3 vGrassTint;
        varying float vHeightT;
        ${CLOUD_SHADOW_GLSL}
      `);

      if (isTexturedAtlas) {
        targetMat.Fragment_Before_Lights(/* glsl */ `
          // Foliage001 albedoTexture is already linearized by Babylon PBR; lift sunlit albedo to match Grass005 terrain
          float rootAo = mix(0.84, 1.12, pow(clamp(vHeightT, 0.001, 1.0), 0.62));
          surfaceAlbedo *= vGrassTint * (rootAo * 1.42);
          float csMask = csSampleCloudMask(vPositionW, uCsOffsetSun, uCsParams);
          float csStrength = clamp(csMask * uCsParams.z * 0.52, 0.0, 0.36);
          surfaceAlbedo *= mix(vec3(1.0), vec3(0.72, 0.78, 0.90), csStrength);
        `);
      } else {
        targetMat.Fragment_Before_Lights(/* glsl */ `
          // Convert sRGB vertex color & instance tint to linear PBR albedo
          float rootAo = mix(0.62, 1.0, pow(clamp(vHeightT, 0.001, 1.0), 0.62));
          surfaceAlbedo = pow(max(surfaceAlbedo * vGrassTint, vec3(0.001)), vec3(2.2)) * rootAo;
          float csMask = csSampleCloudMask(vPositionW, uCsOffsetSun, uCsParams);
          float csStrength = clamp(csMask * uCsParams.z * 0.52, 0.0, 0.36);
          surfaceAlbedo *= mix(vec3(1.0), vec3(0.72, 0.78, 0.90), csStrength);
        `);
      }

      targetMat.onBindObservable.add(() => {
        const effect = targetMat.getEffect();
        if (!effect) return;
        effect.setFloat('uTime', this.timeSec);
        effect.setVector3('uWindVec', this.windVec);
        effect.setVector3('uCameraPos', this.cameraVec);
        effect.setVector4('uCsOffsetSun', this.csOffsetSun);
        effect.setVector4('uCsParams', this.csParams);
        effect.setVector4('uCarPos0', this.carVecs[0]);
        effect.setVector4('uCarPos1', this.carVecs[1]);
        effect.setVector4('uCarPos2', this.carVecs[2]);
        effect.setVector4('uCarPos3', this.carVecs[3]);
      });
    };

    const mat = new PBRCustomMaterial('proceduralGrassMat', scene);
    mat.roughness = 0.72;
    configureWindGrassMaterial(mat, false);
    this.mat = mat;

    const hasFoliage001 = Boolean(
      assets?.foliage001Albedo &&
        assets?.foliage001Opacity &&
        assets?.foliage001Normal &&
        assets?.foliage001Roughness,
    );

    if (hasFoliage001 && assets) {
      const fMat = new PBRCustomMaterial('foliage001GrassMat', scene);
      fMat.albedoTexture = assets.foliage001Albedo;
      fMat.opacityTexture = assets.foliage001Opacity;
      fMat.opacityTexture.getAlphaFromRGB = true;
      fMat.bumpTexture = assets.foliage001Normal;
      fMat.bumpTexture.level = 0.85;
      fMat.metallicTexture = assets.foliage001Roughness;
      fMat.useRoughnessFromMetallicTextureAlpha = false;
      fMat.useRoughnessFromMetallicTextureGreen = true;
      fMat.useMetallnessFromMetallicTextureBlue = false;
      fMat.roughness = 1.0;
      fMat.transparencyMode = PBRMaterial.MATERIAL_ALPHATEST;
      fMat.alphaCutOff = 0.30;
      configureWindGrassMaterial(fMat, true);
      this.foliageMat = fMat;
    }

    if (placements.length === 0) return;

    const gridN = 8;
    const minX = -175;
    const maxX = 215;
    const minZ = -155;
    const maxZ = 250;

    const buckets = new Map<string, GrassPlacement[]>();
    for (const p of placements) {
      const gx = Math.max(0, Math.min(gridN - 1, Math.floor(((p.x - minX) / (maxX - minX)) * gridN)));
      const gz = Math.max(0, Math.min(gridN - 1, Math.floor(((p.z - minZ) / (maxZ - minZ)) * gridN)));
      const key = `${p.variety}_${gx}_${gz}`;
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(p);
    }

    const tmpMat = new Matrix();
    const tmpScale = new Vector3();
    const tmpPos = new Vector3();
    const tmpNormal = new Vector3();
    const tiltQ = new Quaternion();
    const yawQ = new Quaternion();
    const finalQ = new Quaternion();

    // Use Foliage001 textured blade cards for tall rye (1) & sedge (2) when available, with dense 3D turf base (0)
    const procProtos = assets
      ? (['veg:grassTuft0', 'veg:grassTuft1', 'veg:grassTuft2'] as const).map((id) =>
          assets.getGeometry(id, { quality }),
        )
      : null;
    const atlasProtos =
      assets && this.foliageMat
        ? (['veg:foliage001Tuft0', 'veg:foliage001Tuft1', 'veg:foliage001Tuft2'] as const).map((id) =>
            assets.getGeometry(id, { quality }),
          )
        : null;

    buckets.forEach((list, key) => {
      if (list.length === 0) return;
      const varietyCode = Number(key.charAt(0)) as 0 | 1 | 2;
      const useFoliageAtlas = Boolean(this.foliageMat && (varietyCode === 1 || varietyCode === 2));

      let chunkMesh: Mesh;
      if (useFoliageAtlas && atlasProtos) {
        chunkMesh = new Mesh(`grassChunk_${key}`, scene);
        const vd = VertexData.ExtractFromMesh(atlasProtos[varietyCode], true, true);
        vd.applyToMesh(chunkMesh, false);
      } else if (useFoliageAtlas) {
        chunkMesh = createFoliage001TuftGeometry(`grassChunk_${key}`, scene, varietyCode, bladeSegments);
      } else if (procProtos) {
        chunkMesh = new Mesh(`grassChunk_${key}`, scene);
        const vd = VertexData.ExtractFromMesh(procProtos[varietyCode], true, true);
        vd.applyToMesh(chunkMesh, false);
      } else {
        chunkMesh = createGrassClusterGeometry(`grassChunk_${key}`, scene, varietyCode, bladeSegments);
      }
      chunkMesh.isVisible = true;
      chunkMesh.parent = this.root;
      chunkMesh.material = useFoliageAtlas && this.foliageMat ? this.foliageMat : this.mat;
      chunkMesh.isPickable = false;
      chunkMesh.receiveShadows = true;

      const matBuf = new Float32Array(list.length * 16);
      const tintBuf = new Float32Array(list.length * 4);

      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        tmpScale.set(p.scaleXZ, p.scaleY, p.scaleXZ);
        tmpPos.set(p.x, p.y, p.z);
        tmpNormal.set(p.nx, p.ny, p.nz);
        Quaternion.FromUnitVectorsToRef(Vector3.UpReadOnly, tmpNormal, tiltQ);
        Quaternion.RotationYawPitchRollToRef(p.rotY, 0, 0, yawQ);
        tiltQ.multiplyToRef(yawQ, finalQ);
        Matrix.ComposeToRef(tmpScale, finalQ, tmpPos, tmpMat);
        tmpMat.copyToArray(matBuf, i * 16);

        const ti = i * 4;
        tintBuf[ti] = p.rTint;
        tintBuf[ti + 1] = p.gTint;
        tintBuf[ti + 2] = p.bTint;
        tintBuf[ti + 3] = p.phase;
      }

      chunkMesh.thinInstanceRegisterAttribute('aGrassTint', 4);
      chunkMesh.thinInstanceSetBuffer('matrix', matBuf, 16, true);
      chunkMesh.thinInstanceSetBuffer('aGrassTint', tintBuf, 4, true);
      chunkMesh.thinInstanceRefreshBoundingInfo(false);
      this.chunkMeshes.push(chunkMesh);
    });
  }

  public update(
    elapsedSec: number,
    wind: WindSample,
    cameraPos: Vector3,
    _cloudShadow: number,
    carPositions: ReadonlyArray<{ x: number; y: number; z: number }>,
    cloudState?: CloudShadowUniformState,
  ): void {
    if (this.chunkMeshes.length === 0) return;
    this.timeSec = elapsedSec;
    this.windVec.set(wind.velX, wind.strength, wind.velZ);
    this.cameraVec.copyFrom(cameraPos);
    if (cloudState) {
      this.csOffsetSun.set(
        cloudState.offsetX,
        cloudState.offsetY,
        cloudState.sunProjX,
        cloudState.sunProjZ,
      );
      this.csParams.set(
        cloudState.timeSec,
        cloudState.coverage,
        cloudState.shadowStrength,
        cloudState.lowQuality ? 1 : 0,
      );
    }

    for (let i = 0; i < 4; i++) {
      if (i < carPositions.length) {
        const c = carPositions[i];
        this.carVecs[i].set(c.x, c.y, c.z, 2.2 * 2.2);
      } else {
        this.carVecs[i].set(0, -100, 0, 0);
      }
    }
  }

  public dispose(): void {
    this.chunkMeshes.forEach((m) => m.dispose());
    this.mat.dispose(true, false);
    this.foliageMat?.dispose(true, false);
    this.root.dispose();
  }
}
