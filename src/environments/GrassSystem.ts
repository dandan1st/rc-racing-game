import {
  Color3,
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Scene,
  ShaderLanguage,
  SubMesh,
  TransformNode,
  UniformBuffer,
  Vector3,
  Vector4,
  VertexData,
} from '@babylonjs/core';
import { createNoise2D } from 'simplex-noise';
import {
  createFoliage001TuftGeometry,
  createGrassClusterGeometry,
} from '../assets/geometry/NatureGeometryBuilders';
import type { AssetManager } from '../core/AssetManager';
import {
  getSceneComputeField,
  WAKE_FIELD_MIN_X,
  WAKE_FIELD_MIN_Z,
  WAKE_FIELD_SPAN,
} from '../core/WebGPUComputeField';
import {
  createClosestSampleScratch,
  createTrackSampleScratch,
  GeneratedTrack,
} from '../tracks/TrackGenerator';
import type { GraphicsQuality, TrackSample } from '../types/game';
import type { WindSample } from './WindSystem';
import type { SkyAtmospherePreset } from './ProceduralSky';
import {
  CLOUD_SHADOW_GLSL,
  CLOUD_SHADOW_WGSL,
  CloudShadowUniformState,
  createDefaultCloudShadowState,
} from './CloudShadowPlugin';
import { evaluateForestTerrainHeight, evaluateSchoolTerrainHeight } from './TerrainGenerator';
import {
  CASCADE_WATER_LEVEL_Y,
  CASCADE_WATERFALL,
  type CascadeHydrologySample,
  createCascadeHydrologyScratch,
  sampleCascadeHydrologyInto,
} from './CascadeHydrology';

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
  precomputedHydro?: CascadeHydrologySample,
): number {
  if (preset === 'school') {
    return evaluateSchoolTerrainHeight(x, z, track, closestSample, absLat, halfW);
  }
  return evaluateForestTerrainHeight(x, z, track, closestSample, absLat, halfW, precomputedHydro);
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

  const sampleScratch = createTrackSampleScratch();
  const closestScratch = createClosestSampleScratch();
  const cxScratch = createClosestSampleScratch();
  const czScratch = createClosestSampleScratch();
  const hydroScratch = isCascade ? createCascadeHydrologyScratch() : null;
  const probeHydroScratch = isCascade ? createCascadeHydrologyScratch() : null;

  for (let i = 0; i < maxAttempts && placements.length < opts.targetCount; i++) {
    let x: number;
    let z: number;

    const rollBand = rand();
    if (rollBand < 0.52) {
      const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
      if (s.isBridge) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const distOut = minLatClearance + 0.02 + rand() * 3.75;
      const lat = side * (s.width * 0.5 + distOut);
      x = s.position.x + s.flatRight.x * lat + (rand() - 0.5) * 0.45;
      z = s.position.z + s.flatRight.z * lat + (rand() - 0.5) * 0.45;
    } else if (rollBand < 0.78) {
      const s = track.sampleAtDistanceInto(rand() * track.totalLength, sampleScratch);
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

    const hydro = hydroScratch ? sampleCascadeHydrologyInto(x, z, hydroScratch) : undefined;
    if (
      hydro &&
      (hydro.distToStream < hydro.streamHalfWidth + 0.55 ||
        hydro.distToPool < CASCADE_WATERFALL.poolRadius + 0.4 ||
        hydro.waterfallCliffWeight > 0.34)
    ) {
      continue;
    }

    const closest = track.findClosestSampleInto(x, z, closestScratch);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;

    if (closest.sample.isBridge || absLat <= halfW + minLatClearance) continue;

    const y = sampleTerrainHeightForPreset(preset, x, z, track, closest.sample, absLat, halfW, hydro);
    const minGrassY = isCascade ? CASCADE_WATER_LEVEL_Y + 0.14 : 0.52;
    const maxGrassY = isCascade ? 15.5 : 14.0;
    if (preset === 'forest' && (y < minGrassY || y >= maxGrassY)) continue;

    const wx = x * 0.042 + noise2D(x * 0.025, z * 0.025) * 1.4;
    const wz = z * 0.042 + noise2D(x * 0.025 + 11.4, z * 0.025 + 7.2) * 1.4;
    const clusterN = noise2D(wx, wz) * 0.5 + 0.5;

    if (absLat > halfW + 4.5 && clusterN < 0.18 && rand() > 0.35) continue;

    const cX = track.findClosestSampleNearbyInto(x + eps, z, closest.sampleIndex, cxScratch);
    const hydroX = probeHydroScratch ? sampleCascadeHydrologyInto(x + eps, z, probeHydroScratch) : undefined;
    const hX = sampleTerrainHeightForPreset(
      preset,
      x + eps,
      z,
      track,
      cX.sample,
      Math.abs(cX.lateralOffset),
      cX.sample.width * 0.5,
      hydroX,
    );
    const cZ = track.findClosestSampleNearbyInto(x, z + eps, closest.sampleIndex, czScratch);
    const hydroZ = probeHydroScratch ? sampleCascadeHydrologyInto(x, z + eps, probeHydroScratch) : undefined;
    const hZ = sampleTerrainHeightForPreset(
      preset,
      x,
      z + eps,
      track,
      cZ.sample,
      Math.abs(cZ.lateralOffset),
      cZ.sample.width * 0.5,
      hydroZ,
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
        variety = 1;
      } else if (speciesRoll < 0.38 && absLat > halfW + 1.1) {
        variety = 2;
      }
    } else {
      variety = rand() < 0.34 ? 1 : rand() < 0.58 ? 2 : 0;
    }

    const heightBase = variety === 1 ? 0.70 + rand() * 0.35 : 0.36 + rand() * 0.26;
    const cascadeHeightMult = isCascade
      ? (0.68 + rand() * 0.82) * (hydro && hydro.distToStream < hydro.streamHalfWidth + 3.2 ? 1.2 : 1.0)
      : 1.0;
    const cascadeWidthMult = isCascade ? 0.74 + rand() * 0.68 : 1.0;
    const scaleY = heightBase * cascadeHeightMult;
    const scaleXZ = (variety === 1 ? 1.25 + rand() * 0.65 : 1.4 + rand() * 0.6) * cascadeWidthMult;

    const tintRoll = rand();
    let rTint = 0.88 + rand() * 0.16;
    let gTint = 0.96 + rand() * 0.14;
    let bTint = 0.82 + rand() * 0.14;
    if (tintRoll < 0.22) {
      rTint = 1.06 + rand() * 0.12;
      gTint = 1.02 + rand() * 0.10;
      bTint = 0.74 + rand() * 0.10;
    } else if (tintRoll < 0.48) {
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

export interface GrassShaderState {
  timeSec: number;
  windVec: Vector3;
  cameraVec: Vector3;
  csOffsetSun: Vector4;
  csParams: Vector4;
  carVecs: [Vector4, Vector4, Vector4, Vector4];
}

/**
 * Pure PBR MaterialPluginBase replacing legacy PBRCustomMaterial for grass tufts and Foliage001 blades.
 * Supports native WGSL on WebGPU (with persistent GPU compute wake flattening via uWakeFieldTex)
 * plus GLSL fallback for headless NullEngine unit tests.
 */
export class GrassBladePlugin extends MaterialPluginBase {
  private readonly state: GrassShaderState;
  private readonly isTexturedAtlas: boolean;
  private enabled = true;

  constructor(material: Material, state: GrassShaderState, isTexturedAtlas: boolean) {
    super(
      material,
      'GrassBladePlugin',
      205,
      { GRASS_BLADE: false, GRASS_ATLAS: false, GRASS_WAKE: false },
      true,
      true,
    );
    this.state = state;
    this.isTexturedAtlas = isTexturedAtlas;
  }

  public override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.WGSL || shaderLanguage === ShaderLanguage.GLSL;
  }

  public override getClassName(): string {
    return 'GrassBladePlugin';
  }

  public override collectDefines(defines: { [name: string]: { type: string; default: any } }): void {
    defines['GRASS_BLADE'] = { type: 'boolean', default: false };
    defines['GRASS_ATLAS'] = { type: 'boolean', default: false };
    defines['GRASS_WAKE'] = { type: 'boolean', default: false };
  }

  public override prepareDefines(defines: MaterialDefines, scene: Scene): void {
    defines['GRASS_BLADE'] = this.enabled;
    defines['GRASS_ATLAS'] = this.enabled && this.isTexturedAtlas;
    const wakeField = getSceneComputeField(scene);
    defines['GRASS_WAKE'] = Boolean(this.enabled && wakeField && wakeField.supported);
  }

  public override isReadyForSubMesh(_defines: MaterialDefines, scene: Scene): boolean {
    if (!this.enabled) return true;
    const wakeField = getSceneComputeField(scene);
    if (wakeField && wakeField.supported && !wakeField.texture.isReady()) {
      return false;
    }
    return true;
  }

  public override getAttributes(attributes: string[]): void {
    attributes.push('aGrassTint');
  }

  public override getSamplers(samplers: string[]): void {
    samplers.push('uWakeFieldTex');
  }

  public override getUniforms(): {
    ubo?: Array<{ name: string; size: number; type: string }>;
  } {
    return {
      ubo: [
        { name: 'uGrassWindVec', size: 4, type: 'vec4' },
        { name: 'uGrassCameraPos', size: 4, type: 'vec4' },
        { name: 'uGrassCsOffsetSun', size: 4, type: 'vec4' },
        { name: 'uGrassCsParams', size: 4, type: 'vec4' },
        { name: 'uGrassCar0', size: 4, type: 'vec4' },
        { name: 'uGrassCar1', size: 4, type: 'vec4' },
        { name: 'uGrassCar2', size: 4, type: 'vec4' },
        { name: 'uGrassCar3', size: 4, type: 'vec4' },
        { name: 'uGrassWakeBounds', size: 4, type: 'vec4' },
      ],
    };
  }

  public override bindForSubMesh(
    uniformBuffer: UniformBuffer,
    scene: Scene,
    _engine: any,
    _subMesh: SubMesh,
  ): void {
    if (!this.enabled) return;
    uniformBuffer.updateFloat4(
      'uGrassWindVec',
      this.state.windVec.x,
      this.state.windVec.y,
      this.state.windVec.z,
      this.state.timeSec,
    );
    uniformBuffer.updateFloat4(
      'uGrassCameraPos',
      this.state.cameraVec.x,
      this.state.cameraVec.y,
      this.state.cameraVec.z,
      0.0,
    );
    uniformBuffer.updateVector4('uGrassCsOffsetSun', this.state.csOffsetSun);
    uniformBuffer.updateVector4('uGrassCsParams', this.state.csParams);
    uniformBuffer.updateVector4('uGrassCar0', this.state.carVecs[0]);
    uniformBuffer.updateVector4('uGrassCar1', this.state.carVecs[1]);
    uniformBuffer.updateVector4('uGrassCar2', this.state.carVecs[2]);
    uniformBuffer.updateVector4('uGrassCar3', this.state.carVecs[3]);

    const wakeField = getSceneComputeField(scene);
    if (wakeField && wakeField.supported) {
      uniformBuffer.updateFloat4(
        'uGrassWakeBounds',
        WAKE_FIELD_MIN_X,
        WAKE_FIELD_MIN_Z,
        1.0 / WAKE_FIELD_SPAN,
        1.0,
      );
      uniformBuffer.setTexture('uWakeFieldTex', wakeField.texture);
    } else {
      uniformBuffer.updateFloat4(
        'uGrassWakeBounds',
        WAKE_FIELD_MIN_X,
        WAKE_FIELD_MIN_Z,
        1.0 / WAKE_FIELD_SPAN,
        0.0,
      );
    }
  }

  public override getCustomCode(
    shaderType: string,
    shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL,
  ): { [pointName: string]: string } | null {
    if (shaderLanguage === ShaderLanguage.WGSL) {
      if (shaderType === 'vertex') {
        return {
          CUSTOM_VERTEX_DEFINITIONS: /* wgsl */ `
            #ifdef GRASS_BLADE
              attribute aGrassTint: vec4f;
              varying vGrassTint: vec3f;
              varying vHeightT: f32;
              varying vGrassWorldPos: vec3f;

              #ifdef GRASS_WAKE
                var uWakeFieldTexSampler: sampler;
                var uWakeFieldTex: texture_2d<f32>;
              #endif

              fn applyGrassCarPush(wPosIn: vec4f, rootWorld: vec3f, car: vec4f, bendWeight: f32) -> vec4f {
                var wPos = wPosIn;
                if (car.w > 0.01) {
                  let toBlade = rootWorld.xz - car.xz;
                  let d2 = dot(toBlade, toBlade);
                  if (d2 < car.w && abs(rootWorld.y - car.y) < 1.8) {
                    let dist = sqrt(max(d2, 0.0001));
                    let maxR = sqrt(car.w);
                    let prox = 1.0 - smoothstep(0.18, maxR, dist);
                    let pushDir = toBlade / dist;
                    wPos.x += pushDir.x * (prox * 0.52 * bendWeight);
                    wPos.z += pushDir.y * (prox * 0.52 * bendWeight);
                    wPos.y -= prox * 0.28 * bendWeight;
                  }
                }
                return wPos;
              }
            #endif
          `,
          CUSTOM_VERTEX_UPDATE_WORLDPOS: /* wgsl */ `
            #ifdef GRASS_BLADE
              let rootWorld = finalWorld[3].xyz;
              let camDist = length(uniforms.uGrassCameraPos.xyz - rootWorld);
              let distFade = 1.0 - smoothstep(60.0, 115.0, camDist);

              #ifdef UV2
                let hT = clamp(uv2Updated.y, 0.0, 1.0);
              #else
                #ifdef UV1
                  let hT = clamp(uvUpdated.y, 0.0, 1.0);
                #else
                  let hT = 0.5;
                #endif
              #endif
              vertexOutputs.vHeightT = hT;
              vertexOutputs.vGrassTint = vertexInputs.aGrassTint.rgb;

              if (distFade <= 0.001) {
                worldPos = vec4f(rootWorld, worldPos.w);
                vertexOutputs.vPositionW = rootWorld;
                vertexOutputs.vGrassWorldPos = rootWorld;
              } else {
                let fadedXYZ = mix(rootWorld, worldPos.xyz, distFade);
                worldPos = vec4f(fadedXYZ, worldPos.w);

                let bendWeight = pow(max(hT, 0.0001), 1.65);
                let windXZ = uniforms.uGrassWindVec.xz;
                let windLen = length(windXZ);
                let windDir = select(vec2f(0.7071, 0.7071), windXZ / windLen, windLen > 0.001);
                let windStr = max(0.22, uniforms.uGrassWindVec.y);
                let gTime = uniforms.uGrassWindVec.w;

                let projWave = dot(worldPos.xz, windDir);
                let waveFront = sin(projWave * 0.18 - gTime * 2.85 + vertexInputs.aGrassTint.w);
                let gustSurge = smoothstep(-0.35, 0.75, waveFront) * 0.42;
                let swell = sin(worldPos.x * 0.08 + worldPos.z * 0.09 - gTime * 1.45) * 0.16;
                let tipFlutter = sin(gTime * 8.6 + worldPos.x * 3.4 + worldPos.z * 3.1) * 0.09;

                let totalSway = (0.14 + gustSurge + swell + tipFlutter) * windStr * bendWeight * distFade;
                let windPerp = vec2f(-windDir.y, windDir.x);
                worldPos.x += windDir.x * totalSway + windPerp.x * (tipFlutter * 0.12 * windStr * bendWeight);
                worldPos.z += windDir.y * totalSway + windPerp.y * (tipFlutter * 0.12 * windStr * bendWeight);
                worldPos.y -= min(0.12, totalSway * 0.26);

                #ifdef GRASS_WAKE
                  if (uniforms.uGrassWakeBounds.w > 0.5) {
                    let wakeUv = (rootWorld.xz - uniforms.uGrassWakeBounds.xy) * uniforms.uGrassWakeBounds.z;
                    if (wakeUv.x >= 0.0 && wakeUv.x <= 1.0 && wakeUv.y >= 0.0 && wakeUv.y <= 1.0) {
                      let wakeSample = textureSampleLevel(uWakeFieldTex, uWakeFieldTexSampler, wakeUv, 0.0);
                      let wakeBend = wakeSample.g * bendWeight;
                      if (wakeBend > 0.01) {
                        let ang = (wakeSample.a - 0.5) * 6.2831853;
                        let wakeDir = vec2f(cos(ang), sin(ang));
                        worldPos.x += wakeDir.x * (wakeBend * 0.34);
                        worldPos.z += wakeDir.y * (wakeBend * 0.34);
                        worldPos.y -= wakeBend * 0.26;
                      }
                    }
                  }
                #endif

                worldPos = applyGrassCarPush(worldPos, rootWorld, uniforms.uGrassCar0, bendWeight);
                worldPos = applyGrassCarPush(worldPos, rootWorld, uniforms.uGrassCar1, bendWeight);
                worldPos = applyGrassCarPush(worldPos, rootWorld, uniforms.uGrassCar2, bendWeight);
                worldPos = applyGrassCarPush(worldPos, rootWorld, uniforms.uGrassCar3, bendWeight);

                vertexOutputs.vPositionW = worldPos.xyz;
                vertexOutputs.vGrassWorldPos = worldPos.xyz;
                #ifdef NORMAL
                  let nBent = vertexOutputs.vNormalW + vec3f(windDir.x, 0.0, windDir.y) * (totalSway * 0.45);
                  vertexOutputs.vNormalW = select(vec3f(0.0, 1.0, 0.0), normalize(nBent), length(nBent) > 0.0001);
                #endif
              }
            #endif
          `,
        };
      }

      if (shaderType === 'fragment') {
        return {
          CUSTOM_FRAGMENT_DEFINITIONS: /* wgsl */ `
            #ifdef GRASS_BLADE
              varying vGrassTint: vec3f;
              varying vHeightT: f32;
              varying vGrassWorldPos: vec3f;
              ${CLOUD_SHADOW_WGSL}
            #endif
          `,
          CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* wgsl */ `
            #ifdef GRASS_BLADE
              #ifdef GRASS_ATLAS
                let rootAo = mix(0.84, 1.12, pow(clamp(fragmentInputs.vHeightT, 0.001, 1.0), 0.62));
                surfaceAlbedo *= fragmentInputs.vGrassTint * (rootAo * 1.42);
              #else
                let rootAo = mix(0.62, 1.0, pow(clamp(fragmentInputs.vHeightT, 0.001, 1.0), 0.62));
                surfaceAlbedo = pow(max(surfaceAlbedo * fragmentInputs.vGrassTint, vec3f(0.001)), vec3f(2.2)) * rootAo;
              #endif
              let csMask = csSampleCloudMask(fragmentInputs.vGrassWorldPos, uniforms.uGrassCsOffsetSun, uniforms.uGrassCsParams);
              let csStrength = clamp(csMask * uniforms.uGrassCsParams.z * 0.52, 0.0, 0.36);
              surfaceAlbedo *= mix(vec3f(1.0), vec3f(0.72, 0.78, 0.90), csStrength);
            #endif
          `,
        };
      }

      return null;
    }

    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: /* glsl */ `
          #ifdef GRASS_BLADE
            attribute vec4 aGrassTint;
            varying vec3 vGrassTint;
            varying float vHeightT;
            varying vec3 vGrassWorldPos;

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
          #endif
        `,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: /* glsl */ `
          #ifdef GRASS_BLADE
            vec3 rootWorld = finalWorld[3].xyz;
            float camDist = length(uGrassCameraPos.xyz - rootWorld);
            float distFade = 1.0 - smoothstep(60.0, 115.0, camDist);

            #ifdef UV2
              float hT = clamp(uv2.y, 0.0, 1.0);
            #else
              #ifdef UV1
                float hT = clamp(uv.y, 0.0, 1.0);
              #else
                float hT = 0.5;
              #endif
            #endif
            vHeightT = hT;
            vGrassTint = aGrassTint.rgb;

            if (distFade <= 0.001) {
              worldPos.xyz = rootWorld;
              vPositionW = rootWorld;
              vGrassWorldPos = rootWorld;
            } else {
              worldPos.xyz = mix(rootWorld, worldPos.xyz, distFade);

              float bendWeight = pow(max(hT, 0.0001), 1.65);
              vec2 windXZ = uGrassWindVec.xz;
              float windLen = length(windXZ);
              vec2 windDir = windLen > 0.001 ? windXZ / windLen : vec2(0.7071, 0.7071);
              float windStr = max(0.22, uGrassWindVec.y);
              float gTime = uGrassWindVec.w;

              float projWave = dot(worldPos.xz, windDir);
              float waveFront = sin(projWave * 0.18 - gTime * 2.85 + aGrassTint.w);
              float gustSurge = smoothstep(-0.35, 0.75, waveFront) * 0.42;
              float swell = sin(worldPos.x * 0.08 + worldPos.z * 0.09 - gTime * 1.45) * 0.16;
              float tipFlutter = sin(gTime * 8.6 + worldPos.x * 3.4 + worldPos.z * 3.1) * 0.09;

              float totalSway = (0.14 + gustSurge + swell + tipFlutter) * windStr * bendWeight * distFade;
              vec2 windPerp = vec2(-windDir.y, windDir.x);
              worldPos.xz += windDir * totalSway + windPerp * (tipFlutter * 0.12 * windStr * bendWeight);
              worldPos.y -= min(0.12, totalSway * 0.26);

              worldPos = applyGrassCarPush(worldPos, rootWorld, uGrassCar0, bendWeight);
              worldPos = applyGrassCarPush(worldPos, rootWorld, uGrassCar1, bendWeight);
              worldPos = applyGrassCarPush(worldPos, rootWorld, uGrassCar2, bendWeight);
              worldPos = applyGrassCarPush(worldPos, rootWorld, uGrassCar3, bendWeight);

              vPositionW = worldPos.xyz;
              vGrassWorldPos = worldPos.xyz;
              #ifdef NORMAL
                vec3 nBent = vNormalW + vec3(windDir.x, 0.0, windDir.y) * (totalSway * 0.45);
                vNormalW = length(nBent) > 0.0001 ? normalize(nBent) : vec3(0.0, 1.0, 0.0);
              #endif
            }
          #endif
        `,
      };
    }

    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: /* glsl */ `
          #ifdef GRASS_BLADE
            varying vec3 vGrassTint;
            varying float vHeightT;
            varying vec3 vGrassWorldPos;
            ${CLOUD_SHADOW_GLSL}
          #endif
        `,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* glsl */ `
          #ifdef GRASS_BLADE
            #ifdef GRASS_ATLAS
              float rootAo = mix(0.84, 1.12, pow(clamp(vHeightT, 0.001, 1.0), 0.62));
              surfaceAlbedo *= vGrassTint * (rootAo * 1.42);
            #else
              float rootAo = mix(0.62, 1.0, pow(clamp(vHeightT, 0.001, 1.0), 0.62));
              surfaceAlbedo = pow(max(surfaceAlbedo * vGrassTint, vec3(0.001)), vec3(2.2)) * rootAo;
            #endif
            float csMask = csSampleCloudMask(vGrassWorldPos, uGrassCsOffsetSun, uGrassCsParams);
            float csStrength = clamp(csMask * uGrassCsParams.z * 0.52, 0.0, 0.36);
            surfaceAlbedo *= mix(vec3(1.0), vec3(0.72, 0.78, 0.90), csStrength);
          #endif
        `,
      };
    }

    return null;
  }
}

export class GrassSystem {
  public readonly root: TransformNode;
  public readonly clusterCount: number;
  public readonly placementDurationMs: number;
  public readonly meshBuildDurationMs: number;
  private readonly chunkMeshes: Mesh[] = [];
  private readonly mat: PBRMaterial;
  private readonly foliageMat: PBRMaterial | null = null;
  private readonly shaderState: GrassShaderState;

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

    const tPlaceStart = performance.now();
    const placements = generateGrassPlacements(track, { targetCount, preset });
    this.placementDurationMs = performance.now() - tPlaceStart;
    this.clusterCount = placements.length;

    const defCs = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    this.shaderState = {
      timeSec: 0,
      windVec: new Vector3(0.4, 0.6, 0.3),
      cameraVec: new Vector3(0, 6, 0),
      csOffsetSun: new Vector4(defCs.offsetX, defCs.offsetY, defCs.sunProjX, defCs.sunProjZ),
      csParams: new Vector4(0, defCs.coverage, defCs.shadowStrength, defCs.lowQuality ? 1 : 0),
      carVecs: [
        new Vector4(0, -100, 0, 0),
        new Vector4(0, -100, 0, 0),
        new Vector4(0, -100, 0, 0),
        new Vector4(0, -100, 0, 0),
      ],
    };

    const configureWindGrassMaterial = (
      targetMat: PBRMaterial,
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
      new GrassBladePlugin(targetMat, this.shaderState, isTexturedAtlas);
    };

    const mat = new PBRMaterial('proceduralGrassMat', scene);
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
      const fMat = new PBRMaterial('foliage001GrassMat', scene);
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

    if (placements.length === 0) {
      this.meshBuildDurationMs = 0;
      return;
    }

    const tBuildStart = performance.now();
    const gridN = 8;
    const minX = -175;
    const maxX = 215;
    const minZ = -155;
    const maxZ = 250;
    const invSpanX = gridN / (maxX - minX);
    const invSpanZ = gridN / (maxZ - minZ);
    const gridCellCount = gridN * gridN;

    const buckets: Array<GrassPlacement[] | undefined> = new Array(3 * gridCellCount);
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      let gx = Math.floor((p.x - minX) * invSpanX);
      if (gx < 0) gx = 0;
      else if (gx >= gridN) gx = gridN - 1;
      let gz = Math.floor((p.z - minZ) * invSpanZ);
      if (gz < 0) gz = 0;
      else if (gz >= gridN) gz = gridN - 1;
      const bucketIdx = (p.variety * gridN + gz) * gridN + gx;
      let list = buckets[bucketIdx];
      if (!list) {
        list = [];
        buckets[bucketIdx] = list;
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

    const procVertexData = assets
      ? (['veg:grassTuft0', 'veg:grassTuft1', 'veg:grassTuft2'] as const).map((id) =>
          VertexData.ExtractFromMesh(assets.getGeometry(id, { quality })),
        )
      : null;
    const atlasVertexData =
      assets && this.foliageMat
        ? (['veg:foliage001Tuft0', 'veg:foliage001Tuft1', 'veg:foliage001Tuft2'] as const).map((id) =>
            VertexData.ExtractFromMesh(assets.getGeometry(id, { quality })),
          )
        : null;

    for (let bucketIdx = 0; bucketIdx < buckets.length; bucketIdx++) {
      const list = buckets[bucketIdx];
      if (!list || list.length === 0) continue;

      const varietyCode = Math.floor(bucketIdx / gridCellCount) as 0 | 1 | 2;
      const rem = bucketIdx % gridCellCount;
      const gz = Math.floor(rem / gridN);
      const gx = rem % gridN;
      const chunkName = `grassChunk_${varietyCode}_${gx}_${gz}`;
      const useFoliageAtlas = Boolean(this.foliageMat && (varietyCode === 1 || varietyCode === 2));

      let chunkMesh: Mesh;
      if (useFoliageAtlas && atlasVertexData) {
        chunkMesh = new Mesh(chunkName, scene);
        atlasVertexData[varietyCode].applyToMesh(chunkMesh, false);
        chunkMesh.parent = this.root;
      } else if (useFoliageAtlas) {
        chunkMesh = createFoliage001TuftGeometry(chunkName, scene, varietyCode, bladeSegments);
        chunkMesh.parent = this.root;
      } else if (procVertexData) {
        chunkMesh = new Mesh(chunkName, scene);
        procVertexData[varietyCode].applyToMesh(chunkMesh, false);
        chunkMesh.parent = this.root;
      } else {
        chunkMesh = createGrassClusterGeometry(chunkName, scene, varietyCode, bladeSegments);
        chunkMesh.parent = this.root;
      }
      chunkMesh.isVisible = true;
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
    }
    this.meshBuildDurationMs = performance.now() - tBuildStart;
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
    this.shaderState.timeSec = elapsedSec;
    this.shaderState.windVec.set(wind.velX, wind.strength, wind.velZ);
    this.shaderState.cameraVec.copyFrom(cameraPos);
    if (cloudState) {
      this.shaderState.csOffsetSun.set(
        cloudState.offsetX,
        cloudState.offsetY,
        cloudState.sunProjX,
        cloudState.sunProjZ,
      );
      this.shaderState.csParams.set(
        cloudState.timeSec,
        cloudState.coverage,
        cloudState.shadowStrength,
        cloudState.lowQuality ? 1 : 0,
      );
    }

    for (let i = 0; i < 4; i++) {
      if (i < carPositions.length) {
        const c = carPositions[i];
        this.shaderState.carVecs[i].set(c.x, c.y, c.z, 2.2 * 2.2);
      } else {
        this.shaderState.carVecs[i].set(0, -100, 0, 0);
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
