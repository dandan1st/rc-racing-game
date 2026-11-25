import {
  Color3,
  Matrix,
  Mesh,
  Scene,
  ShaderMaterial,
  TransformNode,
  Vector2,
  Vector3,
  Vector4,
} from '@babylonjs/core';
import { createGrassClusterGeometry } from '../assets/geometry/NatureGeometryBuilders';
import type { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { GraphicsQuality } from '../types/game';
import type { WindSample } from './WindSystem';
import type { SkyAtmospherePreset } from './ProceduralSky';
import {
  CLOUD_SHADOW_GLSL,
  CloudShadowUniformState,
  createDefaultCloudShadowState,
} from './CloudShadowPlugin';

export interface GrassPlacement {
  x: number;
  y: number;
  z: number;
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

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function grassFbm2D(x: number, z: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let o = 0; o < 3; o++) {
    sum += amp * valueNoise2D(x * freq, z * freq);
    freq *= 2.13;
    amp *= 0.5;
  }
  return sum;
}

/**
 * Pure deterministic 3D grass placement generator.
 * Guarantees strict exclusion from the drivable road, curbs, wooden bridges, and stream bed,
 * using non-periodic FBM biome clumping across 3 distinct grass/sedge varieties.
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
  const placements: GrassPlacement[] = [];
  const maxAttempts = opts.targetCount * 12;
  const minLatClearance = preset === 'school' ? 1.25 : 1.18;

  for (let i = 0; i < maxAttempts && placements.length < opts.targetCount; i++) {
    let x: number;
    let z: number;

    // 72% biased along track verges for dense roadside grass, 28% open meadows
    if (i < maxAttempts * 0.72) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const startOut = preset === 'school' ? 1.3 : 1.22;
      const distOut = startOut + Math.pow(rand(), 1.6) * 16.5;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 1.15;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 1.15;
    } else {
      x = -170 + rand() * 370;
      z = -150 + rand() * 390;
    }

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;

    if (closest.sample.isBridge || absLat <= halfW + minLatClearance) continue;

    const y = track.getSurroundingTerrainHeight(x, z, closest.sample, absLat, halfW);
    // Exclude water bed (guarantees y >= 0.40)
    if (preset === 'forest' && y < 0.52) continue;

    const warpX = x * 0.045 + grassFbm2D(x * 0.03, z * 0.03) * 1.6;
    const warpZ = z * 0.045 + grassFbm2D(x * 0.03 + 11.4, z * 0.03 + 7.2) * 1.6;
    const clusterFbm = grassFbm2D(warpX, warpZ);

    const roadsideBoost = absLat < halfW + 6.5 ? 0.24 : 0.0;
    if (clusterFbm + roadsideBoost < 0.34 && rand() > 0.28) continue;

    const edgeFactor = Math.min(1, (absLat - (halfW + minLatClearance)) / 4.2);
    const heightBase = preset === 'school' ? 0.55 + rand() * 0.28 : 0.68 + rand() * 0.65;
    const scaleY = heightBase * (0.82 + edgeFactor * 0.32);
    const scaleXZ = 0.82 + rand() * 0.52;

    let variety: 0 | 1 | 2 = 0;
    if (preset === 'forest') {
      const speciesRoll = rand() * 0.55 + clusterFbm * 0.45;
      if (speciesRoll > 0.66) {
        variety = 1; // tall wild rye
      } else if (speciesRoll < 0.34 && absLat > halfW + 2.2) {
        variety = 2; // sedge / flowering
      }
    } else {
      variety = rand() < 0.28 ? 1 : rand() < 0.52 ? 2 : 0;
    }

    const tintRoll = rand();
    let rTint = 0.94 + rand() * 0.16;
    let gTint = 1.02 + rand() * 0.16;
    let bTint = 0.90 + rand() * 0.14;
    if (tintRoll < 0.22) {
      // Golden sunlit tips
      rTint = 1.12 + rand() * 0.14;
      gTint = 1.08 + rand() * 0.12;
      bTint = 0.82 + rand() * 0.10;
    } else if (tintRoll < 0.48) {
      // Deep shaded green
      rTint = 0.84 + rand() * 0.12;
      gTint = 0.98 + rand() * 0.12;
      bTint = 0.80 + rand() * 0.10;
    }

    placements.push({
      x,
      y: Math.max(0.42, y - 0.02),
      z,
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

const GRASS_VERTEX = /* glsl */ `
precision highp float;

attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
attribute vec4 color;
attribute vec4 world0;
attribute vec4 world1;
attribute vec4 world2;
attribute vec4 world3;
attribute vec4 aGrassTint;

uniform mat4 viewProjection;
uniform float uTime;
uniform vec3 uWindVec;
uniform vec4 uCarPos[4];

varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying float vHeightT;

void main() {
  mat4 instWorld = mat4(world0, world1, world2, world3);
  vec4 wPos = instWorld * vec4(position, 1.0);
  vec3 wNorm = normalize((instWorld * vec4(normal, 0.0)).xyz);

  float hT = clamp(uv.y, 0.0, 1.0);
  float bendWeight = pow(hT, 1.75);

  // Traveling multi-octave wind waves
  vec2 windXZ = uWindVec.xz;
  float windLen = length(windXZ);
  vec2 windDir = windLen > 0.001 ? windXZ / windLen : vec2(0.7071, 0.7071);
  float windStr = max(0.25, uWindVec.y);

  // Coherent wave rolling across track in wind direction
  float projWave = dot(wPos.xz, windDir);
  float waveFront = sin(projWave * 0.16 - uTime * 2.85 + aGrassTint.w);
  float gustSurge = smoothstep(-0.35, 0.75, waveFront) * 0.68;
  float swell = sin(wPos.x * 0.07 + wPos.z * 0.09 - uTime * 1.4) * 0.26;
  
  // High-frequency tip flutter & wind shivering
  float tipFlutter = sin(uTime * 8.8 + wPos.x * 3.2 + wPos.z * 2.9) * 0.14;

  float totalSway = (0.28 + gustSurge + swell + tipFlutter) * windStr * bendWeight;

  // Displace along wind vector + slight perpendicular cross-flutter
  vec2 windPerp = vec2(-windDir.y, windDir.x);
  wPos.xz += windDir * totalSway;
  wPos.xz += windPerp * (tipFlutter * 0.14 * windStr * bendWeight);
  // Blades dip down when bent by wind
  wPos.y -= min(0.24, totalSway * 0.28);

  // Dynamic Car Reaction: Parting, Flattening, and Slipstream Wake
  vec3 rootWorld = vec3(world3.x, world3.y, world3.z);
  for (int i = 0; i < 4; i++) {
    vec4 car = uCarPos[i];
    if (car.w > 0.01) {
      vec2 toBlade = rootWorld.xz - car.xz;
      float d2 = dot(toBlade, toBlade);
      float maxR2 = car.w;
      if (d2 < maxR2 && abs(rootWorld.y - car.y) < 2.2) {
        float dist = sqrt(max(d2, 0.0001));
        float maxR = sqrt(maxR2);
        float prox = 1.0 - smoothstep(0.20, maxR, dist);
        vec2 pushDir = toBlade / dist;
        // Strong outward parting
        wPos.xz += pushDir * (prox * 0.95 * bendWeight);
        // Vertical flattening under wheels/chassis
        wPos.y -= prox * 0.68 * bendWeight;
      }
    }
  }

  // Tilt normals dynamically with displacement for natural specular glints
  wNorm.xz += windDir * (totalSway * 0.35);
  wNorm = normalize(wNorm);

  vWorldPos = wPos.xyz;
  vNormalW = wNorm;
  // Combine rich vertex color gradient with instance variety tint
  vColor = color.rgb * aGrassTint.rgb;
  vHeightT = hT;

  gl_Position = viewProjection * wPos;
}
`;

const GRASS_FRAGMENT = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying float vHeightT;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform float uCloudShadow;
uniform vec4 uCsOffsetSun;
uniform vec4 uCsParams;

${CLOUD_SHADOW_GLSL}

void main() {
  vec3 N = normalize(vNormalW);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  // Cloud shadows
  float csMask = csSampleCloudMask(vWorldPos, uCsOffsetSun, uCsParams);
  float localSunTrans = 1.0 - clamp(csMask * uCsParams.z, 0.0, 0.68);

  // Ambient occlusion at blade roots (roots shaded by foliage canopy)
  float ao = mix(0.42, 1.0, pow(vHeightT, 0.68));

  // Dual-sided diffuse lighting with half-Lambert wrap
  float ndl = abs(dot(N, L)) * 0.62 + 0.38;

  // Subsurface scattering: vibrant sun translucency glowing through blades when backlit
  float backScatter = clamp(dot(-V, L), 0.0, 1.0);
  float sssAmount = pow(backScatter, 2.8) * vHeightT * 0.68;
  vec3 sssColor = vec3(0.58, 0.92, 0.22);
  vec3 sss = sssColor * sssAmount * localSunTrans * uCloudShadow;

  // Waxy cuticle anisotropic specular glint
  vec3 H = normalize(L + V);
  float specAngle = max(dot(N, H), 0.0);
  float spec = pow(specAngle, 26.0) * 0.32 * vHeightT * localSunTrans * uCloudShadow;
  vec3 specCol = vec3(0.92, 0.98, 0.82) * spec;

  // Natural skylight fill and direct sunlight
  vec3 skyFill = mix(vec3(0.32, 0.42, 0.35), vec3(0.24, 0.34, 0.38), csMask * 0.5);
  vec3 sunCol = vec3(1.02, 0.96, 0.82) * uCloudShadow * localSunTrans;

  // Total surface illumination
  vec3 lit = vColor * ao * (skyFill + sunCol * (ndl * 0.92)) + sss + specCol;

  // Distance atmospheric fog
  float dist = length(uCameraPos - vWorldPos);
  float fogFactor = clamp((dist - uFogRange.x) / max(1.0, uFogRange.y - uFogRange.x), 0.0, 1.0);
  vec3 finalCol = mix(lit, uFogColor, fogFactor);

  gl_FragColor = vec4(finalCol, 1.0);
}
`;

export class GrassSystem {
  public readonly root: TransformNode;
  public readonly clusterCount: number;
  private readonly chunkMeshes: Mesh[] = [];
  private readonly mat: ShaderMaterial;
  private readonly carVecs: Vector4[] = [
    new Vector4(0, -100, 0, 0),
    new Vector4(0, -100, 0, 0),
    new Vector4(0, -100, 0, 0),
    new Vector4(0, -100, 0, 0),
  ];

  constructor(
    track: GeneratedTrack,
    scene: Scene,
    sunDirectionToSky: Vector3,
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    preset: SkyAtmospherePreset = 'forest',
    assets?: AssetManager,
  ) {
    this.root = new TransformNode('proceduralGrassRoot', scene);

    const baseTarget = isSoftwareGl
      ? 1400
      : quality === 'low'
        ? 3800
        : quality === 'medium'
          ? 7800
          : quality === 'ultra'
            ? 16000
            : 11500;
    const targetCount =
      preset === 'city'
        ? 0
        : preset === 'school'
          ? Math.round(baseTarget * 0.65)
          : baseTarget;
    const bladeSegments = isSoftwareGl ? 2 : 3;

    const placements = generateGrassPlacements(track, { targetCount, preset });
    this.clusterCount = placements.length;

    this.mat = new ShaderMaterial(
      'proceduralGrassMat',
      scene,
      { vertexSource: GRASS_VERTEX, fragmentSource: GRASS_FRAGMENT },
      {
        attributes: ['position', 'normal', 'uv', 'color', 'world0', 'world1', 'world2', 'world3', 'aGrassTint'],
        uniforms: [
          'viewProjection',
          'uTime',
          'uWindVec',
          'uCarPos',
          'uSunDir',
          'uCameraPos',
          'uFogColor',
          'uFogRange',
          'uCloudShadow',
          'uCsOffsetSun',
          'uCsParams',
        ],
      },
    );
    const defCs = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    this.mat.backFaceCulling = false;
    this.mat.setVector3('uSunDir', sunDirectionToSky.clone().normalize());
    this.mat.setVector3('uWindVec', new Vector3(0.4, 0.6, 0.3));
    this.mat.setFloat('uTime', 0);
    this.mat.setFloat('uCloudShadow', 1.0);
    this.mat.setVector4('uCsOffsetSun', new Vector4(defCs.offsetX, defCs.offsetY, defCs.sunProjX, defCs.sunProjZ));
    this.mat.setVector4('uCsParams', new Vector4(0, defCs.coverage, defCs.shadowStrength, defCs.lowQuality ? 1 : 0));
    this.mat.setColor3('uFogColor', scene.fogColor || new Color3(0.7, 0.8, 0.85));
    this.mat.setVector2('uFogRange', new Vector2(scene.fogStart || 130, scene.fogEnd || 390));

    if (placements.length === 0) return;

    const gridN = 4;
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
    const tmpRot = Matrix.Identity();
    const tmpTrans = new Vector3();

    // Acquire shared prototype geometries from ProceduralGeometryLibrary when assets provided
    const geomIds = ['veg:grassTuft0', 'veg:grassTuft1', 'veg:grassTuft2'] as const;
    const sharedProtos = assets
      ? geomIds.map((id) => assets.getGeometry(id, { quality }))
      : null;

    buckets.forEach((list, key) => {
      if (list.length === 0) return;
      const varietyCode = Number(key.charAt(0)) as 0 | 1 | 2;
      const chunkMesh = sharedProtos
        ? sharedProtos[varietyCode].clone(`grassChunk_${key}`, null, true)!
        : createGrassClusterGeometry(`grassChunk_${key}`, scene, varietyCode, bladeSegments);
      chunkMesh.isVisible = true;
      chunkMesh.parent = this.root;
      chunkMesh.material = this.mat;
      chunkMesh.isPickable = false;

      const matBuf = new Float32Array(list.length * 16);
      const tintBuf = new Float32Array(list.length * 4);

      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        tmpScale.set(p.scaleXZ, p.scaleY, p.scaleXZ);
        Matrix.RotationYToRef(p.rotY, tmpRot);
        Matrix.ScalingToRef(tmpScale.x, tmpScale.y, tmpScale.z, tmpMat);
        tmpMat.multiplyToRef(tmpRot, tmpMat);
        tmpTrans.set(p.x, p.y, p.z);
        tmpMat.setTranslation(tmpTrans);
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
    cloudShadow: number,
    carPositions: ReadonlyArray<{ x: number; y: number; z: number }>,
    cloudState?: CloudShadowUniformState,
  ): void {
    if (this.chunkMeshes.length === 0) return;
    this.mat.setFloat('uTime', elapsedSec);
    this.mat.setVector3('uWindVec', new Vector3(wind.velX, wind.strength, wind.velZ));
    this.mat.setVector3('uCameraPos', cameraPos);
    this.mat.setFloat('uCloudShadow', cloudShadow);
    if (cloudState) {
      this.mat.setVector4(
        'uCsOffsetSun',
        new Vector4(cloudState.offsetX, cloudState.offsetY, cloudState.sunProjX, cloudState.sunProjZ),
      );
      this.mat.setVector4(
        'uCsParams',
        new Vector4(
          cloudState.timeSec,
          cloudState.coverage,
          cloudState.shadowStrength,
          cloudState.lowQuality ? 1 : 0,
        ),
      );
    }

    const flatArr: number[] = [];
    for (let i = 0; i < 4; i++) {
      if (i < carPositions.length) {
        const c = carPositions[i];
        this.carVecs[i].set(c.x, c.y, c.z, 3.2 * 3.2);
      } else {
        this.carVecs[i].set(0, -100, 0, 0);
      }
      flatArr.push(this.carVecs[i].x, this.carVecs[i].y, this.carVecs[i].z, this.carVecs[i].w);
    }
    this.mat.setArray4('uCarPos', flatArr);
  }

  public dispose(): void {
    this.chunkMeshes.forEach((m) => m.dispose());
    this.mat.dispose();
    this.root.dispose();
  }
}
