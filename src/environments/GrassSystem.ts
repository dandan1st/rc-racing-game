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
  variety: 0 | 1;
}

export interface GrassPlacementOptions {
  targetCount: number;
  seed?: number;
}

function createGrassRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Pure deterministic 3D grass placement generator.
 * Guarantees strict exclusion from the drivable road, curbs, wooden bridges, and stream bed,
 * while concentrating lush natural clumps along roadside banks and woodland clearings.
 */
export function generateGrassPlacements(
  track: GeneratedTrack,
  opts: GrassPlacementOptions,
): GrassPlacement[] {
  const rand = createGrassRandom(opts.seed ?? 9421);
  const placements: GrassPlacement[] = [];
  const maxAttempts = opts.targetCount * 5;

  for (let i = 0; i < maxAttempts && placements.length < opts.targetCount; i++) {
    let x: number;
    let z: number;

    // 78% concentrated in natural organic clusters along the scenic trackside banks
    if (i < maxAttempts * 0.78) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      // Exponential falloff from roadside edge (1.28m .. 22m outside half-width)
      const distOut = 1.28 + Math.pow(rand(), 1.45) * 20.5;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 1.1;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 1.1;
    } else {
      x = -165 + rand() * 365;
      z = -145 + rand() * 380;
    }

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;

    // Strict road & bridge exclusion
    if (closest.sample.isBridge || absLat <= halfW + 1.18) continue;

    // Keep out of stream channel
    const y = track.getSurroundingTerrainHeight(x, z, closest.sample, absLat, halfW);
    if (y < 0.48) continue;

    // Patchy natural woodland distribution (clumps of thick grass vs mossy needle soil)
    const patchNoise =
      Math.sin(x * 0.17 + z * 0.13) * 0.45 +
      Math.cos(x * 0.31 - z * 0.27) * 0.35 +
      Math.sin((x + z) * 0.08) * 0.2;
    const roadsideBoost = absLat < halfW + 5.2 ? 0.35 : 0.0;
    if (patchNoise + roadsideBoost < -0.26 && rand() > 0.22) continue;

    const edgeFactor = Math.min(1, (absLat - (halfW + 1.18)) / 3.5);
    const scaleY = (0.68 + rand() * 0.72) * (0.78 + edgeFactor * 0.34);
    const scaleXZ = 0.78 + rand() * 0.55;

    // Varied natural woodland grass shades (deep moss, meadow green, sunlit chartreuse, dry straw)
    const tintRoll = rand();
    let rTint = 0.85 + rand() * 0.24;
    let gTint = 0.92 + rand() * 0.2;
    let bTint = 0.76 + rand() * 0.22;
    if (tintRoll < 0.16) {
      // Sun-bleached dry wild grass tuft
      rTint = 1.18 + rand() * 0.18;
      gTint = 1.02 + rand() * 0.12;
      bTint = 0.64 + rand() * 0.14;
    } else if (tintRoll < 0.42) {
      // Deep shady woodland fern-green
      rTint = 0.72 + rand() * 0.14;
      gTint = 0.88 + rand() * 0.15;
      bTint = 0.68 + rand() * 0.14;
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
      variety: rand() < 0.68 ? 0 : 1,
    });
  }

  return placements;
}

/**
 * Builds a single multi-blade curved 3D grass cluster mesh (no billboards or flat cards).
 */
function buildGrassClusterMesh(name: string, scene: Scene, tallWild: boolean, segments = 3): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const bladeCount = tallWild ? 7 : 9;
  const rand = createGrassRandom(tallWild ? 3109 : 1409);

  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    const az = (b / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    const rad = b === 0 ? 0.02 : 0.09 + rand() * 0.22;
    const bx = Math.cos(az) * rad;
    const bz = Math.sin(az) * rad;

    const bladeH = tallWild ? 0.54 + rand() * 0.36 : 0.36 + rand() * 0.3;
    const baseWidth = tallWild ? 0.055 + rand() * 0.03 : 0.075 + rand() * 0.04;
    const lean = (tallWild ? 0.18 : 0.14) + rand() * 0.16;

    // Blade tangent perpendicular to lean direction
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const sideX = -dirZ;
    const sideZ = dirX;

    // Per-blade brightness variation
    const tone = 0.85 + rand() * 0.32;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const w = baseWidth * (1 - t * 0.88);
      const curve = t * t * lean;
      const cy = t * bladeH - curve * 0.22;
      const cx = bx + dirX * curve;
      const cz = bz + dirZ * curve;

      // Root is shaded moss green; tip transitions to sunlit lush blade green
      const rCol = (0.14 + t * 0.36) * tone;
      const gCol = (0.26 + t * 0.5) * tone;
      const bCol = (0.09 + t * 0.18) * tone;

      const nx = dirX * 0.35;
      const ny = 0.92;
      const nz = dirZ * 0.35;

      // Left & right edge of tapered blade segment (tip converges almost to point)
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
      const i3 = i0 + 3;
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

  // Traveling spatial gust waves + high-frequency blade flutter
  vec2 windXZ = uWindVec.xz;
  float windStr = max(0.2, uWindVec.y);
  float wave = sin(wPos.x * 0.16 + wPos.z * 0.14 - uTime * 2.1 + aGrassTint.w);
  float micro = sin(uTime * 4.4 + wPos.x * 2.3 + wPos.z * 2.7 + aGrassTint.w * 2.0) * 0.28;
  float swayAmt = (0.18 + wave * 0.16 + micro * 0.08) * windStr * bendWeight;

  wPos.x += windXZ.x * swayAmt;
  wPos.z += windXZ.y * swayAmt;
  wPos.y -= min(0.18, abs(swayAmt) * 0.25);

  // Vehicle proximity crush & radial parting interaction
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

  // Soft two-sided foliage diffuse + sunlit translucency rim
  float ndl = abs(dot(N, L)) * 0.68 + 0.32;
  float backLight = pow(max(dot(-V, L), 0.0), 3.0) * vHeightT * 0.38;

  // World-space moving cumulus cloud shadow across grass banks
  float csMask = csSampleCloudMask(vWorldPos, uCsOffsetSun, uCsParams);
  float localSunTrans = 1.0 - clamp(csMask * uCsParams.z, 0.0, 0.65);

  vec3 skyFill = mix(vec3(0.32, 0.42, 0.34), vec3(0.24, 0.34, 0.38), csMask * 0.5);
  vec3 sunCol = vec3(1.04, 0.96, 0.8) * uCloudShadow * localSunTrans;

  vec3 lit = vColor * (skyFill + sunCol * (ndl * 0.92 + backLight));
  // Root ambient occlusion depth
  lit *= mix(0.48, 1.06, vHeightT);

  // Linear distance fog matching scene.fogStart / scene.fogEnd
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
  ) {
    this.root = new TransformNode('proceduralGrassRoot', scene);

    const targetCount = isSoftwareGl
      ? 680
      : quality === 'low'
        ? 1800
        : quality === 'medium'
          ? 3600
          : quality === 'ultra'
            ? 9200
            : 6200;
    const bladeSegments = isSoftwareGl ? 2 : 3;

    const placements = generateGrassPlacements(track, { targetCount });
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
    this.mat.setColor3('uFogColor', scene.fogColor || new Color3(0.75, 0.84, 0.84));
    this.mat.setVector2('uFogRange', new Vector2(scene.fogStart || 115, scene.fogEnd || 360));

    // Bucket placements into 4x4 spatial grid chunks & 2 varieties for automatic frustum culling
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
      const isWild = key.startsWith('1_');
      const chunkMesh = buildGrassClusterMesh(`grassChunk_${key}`, scene, isWild, bladeSegments);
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
