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
  VertexData,
} from '@babylonjs/core';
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
  const maxAttempts = opts.targetCount * 5;
  const minLatClearance = preset === 'school' ? 3.7 : 1.18;

  for (let i = 0; i < maxAttempts && placements.length < opts.targetCount; i++) {
    let x: number;
    let z: number;

    if (i < maxAttempts * 0.78) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const startOut = preset === 'school' ? 3.85 : 1.28;
      const distOut = startOut + Math.pow(rand(), 1.45) * 21.5;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 1.15;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 1.15;
    } else {
      x = -165 + rand() * 365;
      z = -145 + rand() * 380;
    }

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;

    // Strict road & bridge exclusion
    if (closest.sample.isBridge || absLat <= halfW + minLatClearance) continue;

    // Keep out of stream channel on forest
    const y = track.getSurroundingTerrainHeight(x, z, closest.sample, absLat, halfW);
    if (preset === 'forest' && y < 0.48) continue;

    // Non-repeating domain-warped FBM woodland clumping (no trig checkerboard patterns)
    const warpX = x * 0.045 + grassFbm2D(x * 0.03, z * 0.03) * 1.6;
    const warpZ = z * 0.045 + grassFbm2D(x * 0.03 + 11.4, z * 0.03 + 7.2) * 1.6;
    const clusterFbm = grassFbm2D(warpX, warpZ); // ~0.2 .. 0.85

    if (preset === 'forest') {
      const roadsideBoost = absLat < halfW + 5.5 ? 0.16 : 0.0;
      if (clusterFbm + roadsideBoost < 0.38 && rand() > 0.2) continue;
    }

    const edgeFactor = Math.min(1, (absLat - (halfW + minLatClearance)) / 3.8);
    const heightBase = preset === 'school' ? 0.46 + rand() * 0.22 : 0.65 + rand() * 0.72;
    const scaleY = heightBase * (0.76 + edgeFactor * 0.34);
    const scaleXZ = 0.78 + rand() * 0.54;

    // Select grass species from local moisture/sunlight FBM
    let variety: 0 | 1 | 2 = 0;
    if (preset === 'forest') {
      const speciesRoll = rand() * 0.55 + clusterFbm * 0.45;
      if (speciesRoll > 0.68) {
        variety = 1; // Tall wild meadow grass with seed stalks
      } else if (speciesRoll < 0.32 && absLat > halfW + 2.8) {
        variety = 2; // Broad woodland sedge / fern-tuft clump
      }
    } else if (rand() < 0.18) {
      variety = 2;
    }

    // Muted, cohesive natural chlorophyll tints (eliminates neon lime outliers)
    const tintRoll = rand();
    let rTint = 0.84 + rand() * 0.18;
    let gTint = 0.88 + rand() * 0.16;
    let bTint = 0.78 + rand() * 0.16;
    if (preset === 'forest' && tintRoll < 0.18) {
      // Sun-cured golden straw / dry meadow tuft
      rTint = 1.08 + rand() * 0.14;
      gTint = 0.94 + rand() * 0.1;
      bTint = 0.66 + rand() * 0.1;
    } else if (tintRoll < 0.46) {
      // Shaded woodland moss & deep fescue
      rTint = 0.68 + rand() * 0.12;
      gTint = 0.82 + rand() * 0.12;
      bTint = 0.66 + rand() * 0.1;
    }

    placements.push({
      x,
      y: y - 0.03,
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

/**
 * Builds 3 distinct multi-blade curved 3D grass/sedge cluster geometries (zero flat billboards).
 */
function buildGrassClusterMesh(
  name: string,
  scene: Scene,
  variety: 0 | 1 | 2,
  segments = 3,
): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const isTall = variety === 1;
  const isSedge = variety === 2;
  const bladeCount = isTall ? 7 : isSedge ? 6 : 9;
  const rand = createGrassRandom(variety === 1 ? 3109 : variety === 2 ? 5207 : 1409);

  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    const az = (b / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const rad = b === 0 ? 0.02 : (isSedge ? 0.12 : 0.08) + rand() * 0.22;
    const bx = Math.cos(az) * rad;
    const bz = Math.sin(az) * rad;

    const bladeH = isTall ? 0.56 + rand() * 0.34 : isSedge ? 0.32 + rand() * 0.22 : 0.34 + rand() * 0.26;
    const baseWidth = isTall ? 0.048 + rand() * 0.026 : isSedge ? 0.1 + rand() * 0.04 : 0.068 + rand() * 0.035;
    const lean = (isTall ? 0.18 : isSedge ? 0.26 : 0.14) + rand() * 0.15;

    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const sideX = -dirZ;
    const sideZ = dirX;
    const tone = 0.84 + rand() * 0.28;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const widthCurve = isSedge ? Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.82) * 1.1 : 1 - t * 0.88;
      const w = baseWidth * Math.max(0.08, widthCurve);
      const curve = t * t * lean;
      const cy = t * bladeH - curve * 0.24;
      const cx = bx + dirX * curve;
      const cz = bz + dirZ * curve;

      // Cohesive muted chlorophyll gradient (no neon lime highlights)
      const rCol = (isTall ? 0.11 + t * 0.25 : 0.09 + t * 0.17) * tone;
      const gCol = (isTall ? 0.16 + t * 0.26 : 0.15 + t * 0.24) * tone;
      const bCol = (isTall ? 0.07 + t * 0.1 : 0.06 + t * 0.09) * tone;

      const nx = dirX * 0.35;
      const ny = 0.92;
      const nz = dirZ * 0.35;

      positions.push(cx - sideX * w * 0.5, cy, cz - sideZ * w * 0.5);
      positions.push(cx + sideX * w * 0.5, cy, cz + sideZ * w * 0.5);

      normals.push(nx, ny, nz, nx, ny, nz);
      uvs.push(0, t, 1, t);
      colors.push(rCol, gCol, bCol, 1, rCol, gCol, bCol, 1);
    }

    for (let s = 0; s < segments; s++) {
      const i0 = vertOffset + s * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }

    vertOffset += (segments + 1) * 2;
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  return mesh;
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
  float bendWeight = pow(hT, 1.65);

  vec2 windXZ = uWindVec.xz;
  float windStr = max(0.2, uWindVec.y);
  float wave = sin(wPos.x * 0.16 + wPos.z * 0.14 - uTime * 2.1 + aGrassTint.w);
  float micro = sin(uTime * 4.4 + wPos.x * 2.3 + wPos.z * 2.7 + aGrassTint.w * 2.0) * 0.28;
  float swayAmt = (0.18 + wave * 0.16 + micro * 0.08) * windStr * bendWeight;

  wPos.x += windXZ.x * swayAmt;
  wPos.z += windXZ.y * swayAmt;
  wPos.y -= min(0.18, abs(swayAmt) * 0.25);

  vec3 rootWorld = vec3(world3.x, world3.y, world3.z);
  for (int i = 0; i < 4; i++) {
    vec4 car = uCarPos[i];
    if (car.w > 0.01) {
      vec2 toBlade = rootWorld.xz - car.xz;
      float d2 = dot(toBlade, toBlade);
      float maxR2 = car.w;
      if (d2 < maxR2 && abs(rootWorld.y - car.y) < 1.8) {
        float dist = sqrt(max(d2, 0.0001));
        float prox = 1.0 - smoothstep(0.35, sqrt(maxR2), dist);
        vec2 pushDir = toBlade / dist;
        wPos.xz += pushDir * (prox * 0.48 * bendWeight);
        wPos.y -= prox * 0.34 * bendWeight;
      }
    }
  }

  vWorldPos = wPos.xyz;
  vNormalW = wNorm;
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

  float ndl = abs(dot(N, L)) * 0.65 + 0.35;
  float backLight = pow(max(dot(-V, L), 0.0), 3.0) * vHeightT * 0.32;

  float csMask = csSampleCloudMask(vWorldPos, uCsOffsetSun, uCsParams);
  float localSunTrans = 1.0 - clamp(csMask * uCsParams.z, 0.0, 0.65);

  vec3 skyFill = mix(vec3(0.30, 0.38, 0.32), vec3(0.24, 0.32, 0.36), csMask * 0.5);
  vec3 sunCol = vec3(0.98, 0.92, 0.78) * uCloudShadow * localSunTrans;

  vec3 lit = vColor * (skyFill + sunCol * (ndl * 0.88 + backLight));
  lit *= mix(0.42, 1.02, vHeightT);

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
  ) {
    this.root = new TransformNode('proceduralGrassRoot', scene);

    const baseTarget = isSoftwareGl
      ? 680
      : quality === 'low'
        ? 1800
        : quality === 'medium'
          ? 3600
          : quality === 'ultra'
            ? 9200
            : 6200;
    const targetCount =
      preset === 'city'
        ? 0
        : preset === 'school'
          ? Math.round(baseTarget * 0.45)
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

    buckets.forEach((list, key) => {
      if (list.length === 0) return;
      const varietyCode = Number(key.charAt(0)) as 0 | 1 | 2;
      const chunkMesh = buildGrassClusterMesh(`grassChunk_${key}`, scene, varietyCode, bladeSegments);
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
        this.carVecs[i].set(c.x, c.y, c.z, 2.35 * 2.35);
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
