import {
  Color3,
  Matrix,
  Mesh,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  Vector4,
  VertexData,
} from '@babylonjs/core';
import { PBRCustomMaterial } from '@babylonjs/materials';
import { createNoise2D } from 'simplex-noise';
import { createGrassClusterGeometry } from '../assets/geometry/NatureGeometryBuilders';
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
  const eps = 0.35;

  for (let i = 0; i < maxAttempts && placements.length < opts.targetCount; i++) {
    let x: number;
    let z: number;

    // 70% tight roadside verge carpet, 22% adjacent slopes & hills, 8% open meadows
    const rollBand = rand();
    if (rollBand < 0.70) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const distOut = minLatClearance + 0.04 + Math.pow(rand(), 1.55) * 4.8;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 0.55;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 0.55;
    } else if (rollBand < 0.92) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const distOut = minLatClearance + 4.2 + rand() * 9.5;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 1.1;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 1.1;
    } else {
      x = -145 + rand() * 320;
      z = -125 + rand() * 340;
    }

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;

    if (closest.sample.isBridge || absLat <= halfW + minLatClearance) continue;

    const y = sampleTerrainHeightForPreset(preset, x, z, track, closest.sample, absLat, halfW);
    if (preset === 'forest' && y < 0.52) continue;

    // Domain-warped simplex clumping
    const wx = x * 0.042 + noise2D(x * 0.025, z * 0.025) * 1.4;
    const wz = z * 0.042 + noise2D(x * 0.025 + 11.4, z * 0.025 + 7.2) * 1.4;
    const clusterN = noise2D(wx, wz) * 0.5 + 0.5;

    const roadsideBoost = absLat < halfW + 7.0 ? 0.36 : 0.08;
    if (clusterN + roadsideBoost < 0.28 && rand() > 0.32) continue;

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
    // Cross(tangentZ, tangentX) = (y - hX, eps, y - hZ) normalized (with gentle 0.72 slope blend so blades still reach skyward)
    let nx = (y - hX) * 0.72;
    let ny = eps;
    let nz = (y - hZ) * 0.72;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    const edgeFactor = Math.min(1, (absLat - (halfW + minLatClearance)) / 2.6);
    const heightBase = preset === 'school' ? 0.75 + rand() * 0.40 : 0.88 + rand() * 0.60;
    const scaleY = heightBase * (0.80 + edgeFactor * 0.30);
    const scaleXZ = 1.25 + rand() * 0.65;

    let variety: 0 | 1 | 2 = 0;
    if (preset === 'forest') {
      const speciesRoll = rand() * 0.55 + clusterN * 0.45;
      if (speciesRoll > 0.66) {
        variety = 1; // tall wild rye
      } else if (speciesRoll < 0.34 && absLat > halfW + 1.8) {
        variety = 2; // sedge
      }
    } else {
      variety = rand() < 0.24 ? 1 : rand() < 0.48 ? 2 : 0;
    }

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
      y: preset === 'forest' ? Math.max(0.42, y - 0.015) : y - 0.015,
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

    const mat = new PBRCustomMaterial('proceduralGrassMat', scene);
    mat.albedoColor = Color3.White();
    mat.roughness = 0.72;
    mat.metallic = 0.0;
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;
    if (!isSoftwareGl) {
      mat.subSurface.isTranslucencyEnabled = true;
      mat.subSurface.translucencyIntensity = 0.34;
      mat.subSurface.tintColor = new Color3(0.56, 0.88, 0.24);
    } else {
      mat.maxSimultaneousLights = 2;
      mat.environmentIntensity = 0.55;
    }

    mat.AddAttribute('uv');
    mat.AddAttribute('aGrassTint');
    mat.AddUniform('uTime', 'float', 0.001);
    mat.AddUniform('uWindVec', 'vec3', this.windVec);
    mat.AddUniform('uCameraPos', 'vec3', this.cameraVec);
    mat.AddUniform('uCsOffsetSun', 'vec4', this.csOffsetSun);
    mat.AddUniform('uCsParams', 'vec4', this.csParams);
    mat.AddUniform('uCarPos0', 'vec4', this.carVecs[0]);
    mat.AddUniform('uCarPos1', 'vec4', this.carVecs[1]);
    mat.AddUniform('uCarPos2', 'vec4', this.carVecs[2]);
    mat.AddUniform('uCarPos3', 'vec4', this.carVecs[3]);

    mat.Vertex_Definitions(/* glsl */ `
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

    mat.Vertex_After_WorldPosComputed(/* glsl */ `
      vec3 rootWorld = finalWorld[3].xyz;
      float camDist = length(uCameraPos - rootWorld);
      float distFade = 1.0 - smoothstep(60.0, 115.0, camDist);

      float hT = clamp(uv.y, 0.0, 1.0);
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

    mat.Fragment_Definitions(/* glsl */ `
      varying vec3 vGrassTint;
      varying float vHeightT;
      ${CLOUD_SHADOW_GLSL}
    `);

    mat.Fragment_Before_Lights(/* glsl */ `
      // Convert sRGB vertex color & instance tint to linear PBR albedo
      float rootAo = mix(0.62, 1.0, pow(clamp(vHeightT, 0.001, 1.0), 0.62));
      surfaceAlbedo = pow(max(surfaceAlbedo * vGrassTint, vec3(0.001)), vec3(2.2)) * rootAo;
      float csMask = csSampleCloudMask(vPositionW, uCsOffsetSun, uCsParams);
      float csStrength = clamp(csMask * uCsParams.z * 0.52, 0.0, 0.36);
      surfaceAlbedo *= mix(vec3(1.0), vec3(0.72, 0.78, 0.90), csStrength);
    `);

    mat.onBindObservable.add(() => {
      const effect = mat.getEffect();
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

    this.mat = mat;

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

    const geomIds = ['veg:grassTuft0', 'veg:grassTuft1', 'veg:grassTuft2'] as const;
    const sharedProtos = assets
      ? geomIds.map((id) => assets.getGeometry(id, { quality }))
      : null;

    buckets.forEach((list, key) => {
      if (list.length === 0) return;
      const varietyCode = Number(key.charAt(0)) as 0 | 1 | 2;
      let chunkMesh: Mesh;
      if (sharedProtos) {
        chunkMesh = new Mesh(`grassChunk_${key}`, scene);
        const vd = VertexData.ExtractFromMesh(sharedProtos[varietyCode], true, true);
        vd.applyToMesh(chunkMesh, false);
      } else {
        chunkMesh = createGrassClusterGeometry(`grassChunk_${key}`, scene, varietyCode, bladeSegments);
      }
      chunkMesh.isVisible = true;
      chunkMesh.parent = this.root;
      chunkMesh.material = this.mat;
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
    this.mat.dispose();
    this.root.dispose();
  }
}
