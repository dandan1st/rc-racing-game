import {
  AbstractMesh,
  BaseTexture,
  Color3,
  Engine,
  Mesh,
  Scene,
  ShaderMaterial,
  TransformNode,
  Vector2,
  Vector3,
  Vector4,
  VertexData,
} from '@babylonjs/core';
import { WaterMaterial } from '@babylonjs/materials';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { GraphicsQuality } from '../types/game';
import { evaluateForestTerrainHeight } from './TerrainGenerator';
import type { WindSample } from './WindSystem';
import {
  CLOUD_SHADOW_GLSL,
  CloudShadowUniformState,
  createDefaultCloudShadowState,
} from './CloudShadowPlugin';
import {
  CASCADE_STREAMS,
  CASCADE_WATERFALL,
  CASCADE_WATER_LEVEL_Y,
  sampleCascadeHydrology,
  type StreamPolyline,
} from './CascadeHydrology';

export const CREEK_WATER_LEVEL_Y = 0.38;
export const PUDDLE_SURFACE_OFFSET_Y = 0.004;

export interface WaterSystemOptions {
  quality?: GraphicsQuality;
  bumpTexture?: BaseTexture;
  reflectorMeshes?: ReadonlyArray<AbstractMesh>;
}

export interface PuddleSplashState {
  distance: number;
  lateralOffset: number;
  radius: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  lastSplashTime: number;
  splashX: number;
  splashZ: number;
  splashIntensity: number;
}

export interface PuddleSplashEvent {
  puddleIndex: number;
  splashX: number;
  splashZ: number;
  intensity: number;
}

/**
 * Computes exact creek riverbed depth below water level for smooth shoreline tapering.
 */
export function computeRiverbedDepth(
  terrainY: number,
  waterLevelY = CREEK_WATER_LEVEL_Y,
): number {
  return Math.max(0, waterLevelY - terrainY);
}

/**
 * Pure helper detecting whether any moving vehicle is currently splashing through a road puddle.
 */
export function detectPuddleSplashes(
  puddles: ReadonlyArray<PuddleSplashState>,
  vehicles: ReadonlyArray<{ x: number; y: number; z: number; speed: number; grounded: boolean }>,
  elapsedSec: number,
): PuddleSplashEvent[] {
  const events: PuddleSplashEvent[] = [];
  for (let i = 0; i < puddles.length; i++) {
    const p = puddles[i];
    if (elapsedSec - p.lastSplashTime < 0.24) continue;
    for (let v = 0; v < vehicles.length; v++) {
      const car = vehicles[v];
      if (!car.grounded || car.speed < 1.4) continue;
      const dx = car.x - p.worldX;
      const dz = car.z - p.worldZ;
      const d = Math.hypot(dx, dz);
      if (d <= p.radius + 0.55) {
        events.push({
          puddleIndex: i,
          splashX: car.x,
          splashZ: car.z,
          intensity: Math.min(1.4, 0.45 + car.speed / 24),
        });
        break;
      }
    }
  }
  return events;
}

const STREAM_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec2 uv2;
attribute vec4 color;
uniform mat4 worldViewProjection;
uniform mat4 world;
uniform float uTime;
uniform vec3 uWindVec;

varying vec3 vWorldPos;
varying vec2 vUv;
varying float vDepth;
varying float vWaveH;
varying vec4 vStreamData;

void main() {
  vec3 pos = position;
  vec4 wPos = world * vec4(pos, 1.0);

  // Dampen vertical wave chop smoothly to zero where riverbed depth reaches the bank
  float depthFade = smoothstep(0.0, 0.18, uv2.x);
  float bankMask = sin(uv.y * 3.14159265) * depthFade;
  float w1 = sin(wPos.x * 0.95 - uTime * 3.2 + wPos.z * 0.55);
  float w2 = cos(wPos.z * 1.65 + uTime * 2.5 - wPos.x * 0.45);
  float w3 = sin(wPos.x * 2.1 + uTime * 4.8 - wPos.z * 1.8);
  float disp = (w1 * 0.028 + w2 * 0.018 + w3 * 0.010) * bankMask * (0.65 + uWindVec.y * 0.45);
  pos.y += disp;

  wPos = world * vec4(pos, 1.0);
  vWorldPos = wPos.xyz;
  vUv = uv;
  vDepth = uv2.x;
  vWaveH = disp;
  vStreamData = color;
  gl_Position = worldViewProjection * vec4(pos, 1.0);
}
`;

const STREAM_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
varying vec2 vUv;
varying float vDepth;
varying float vWaveH;
varying vec4 vStreamData;

uniform float uTime;
uniform float uCascadeMode;
uniform vec3 uWindVec;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform vec4 uSplashInfo;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform vec4 uCsOffsetSun;
uniform vec4 uCsParams;

${CLOUD_SHADOW_GLSL}

float wHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}

float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
    mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 acesWaterToneMap(vec3 x) {
  vec3 a = x * (2.51 * x + 0.03);
  vec3 b = x * (2.43 * x + 0.59) + 0.14;
  return clamp(a / b, 0.0, 1.0);
}

void main() {
  // Exact terrain riverbed depth taper + subtle organic shoreline ripple
  float shoreAlpha = smoothstep(0.005, 0.16, vDepth);
  if (shoreAlpha < 0.01) discard;

  vec2 flow1;
  vec2 flow2;
  if (uCascadeMode > 0.5) {
    vec2 dirRaw = vStreamData.rg * 2.0 - 1.0;
    float dLen = length(dirRaw);
    vec2 fDir = dLen > 0.01 ? dirRaw / dLen : vec2(0.0, -1.0);
    vec2 fPerp = vec2(-fDir.y, fDir.x);
    vec2 aligned = vec2(dot(vWorldPos.xz, fPerp), dot(vWorldPos.xz, fDir));
    flow1 = aligned * vec2(1.55, 0.92) + vec2(0.18 * uTime, -uTime * 1.95);
    flow2 = aligned * vec2(2.65, 1.45) + vec2(-0.24 * uTime, -uTime * 1.35) + uWindVec.xz * uTime * 0.35;
  } else {
    flow1 = vWorldPos.xz * vec2(1.05, 1.75) + vec2(-uTime * 1.55, uTime * 0.22);
    flow2 = vWorldPos.xz * vec2(2.15, 2.75) + vec2(-uTime * 0.95, -uTime * 0.48) + uWindVec.xz * uTime * 0.42;
  }

  float n1 = wNoise(flow1 * 1.5);
  float n2 = wNoise(flow2 * 2.4);
  float nx = (wNoise(flow1 * 1.5 + vec2(0.08, 0.0)) - n1) * 1.6 + (wNoise(flow2 * 2.4 + vec2(0.06, 0.0)) - n2) * 1.25;
  float nz = (wNoise(flow1 * 1.5 + vec2(0.0, 0.08)) - n1) * 1.6 + (wNoise(flow2 * 2.4 + vec2(0.0, 0.06)) - n2) * 1.25;

  if (uCascadeMode > 0.5 && uSplashInfo.w > 0.01) {
    float splashAge = uTime - uSplashInfo.z;
    if (splashAge >= 0.0 && splashAge < 2.2) {
      vec2 toSplash = vWorldPos.xz - uSplashInfo.xy;
      float sDist = length(toSplash);
      float ringFront = splashAge * 3.4;
      float ringEnv = exp(-abs(sDist - ringFront) * 1.55) * exp(-splashAge * 1.3) * uSplashInfo.w;
      float ringWave = cos((sDist - ringFront) * 17.0) * ringEnv;
      vec2 sDir = sDist > 0.001 ? toSplash / sDist : vec2(1.0, 0.0);
      nx += sDir.x * ringWave * 0.22;
      nz += sDir.y * ringWave * 0.22;
    }
  }

  vec3 N = normalize(vec3(-nx * (0.52 + uWindVec.y * 0.38), 1.0, -nz * (0.52 + uWindVec.y * 0.38)));
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
  fresnel = clamp(0.14 + fresnel * 0.82, 0.0, 0.96);

  vec3 reflDir = reflect(-V, N);
  float skyT = clamp(reflDir.y, 0.0, 1.0);
  vec3 skyReflect = mix(vec3(0.68, 0.82, 0.90), vec3(0.18, 0.46, 0.84), smoothstep(0.0, 0.72, skyT));
  if (reflDir.y > 0.04) {
    vec2 rCloudUV = (reflDir.xz / (reflDir.y + 0.19)) * 1.06 + uCsOffsetSun.xy;
    float rCloud = smoothstep(0.28, 0.72, csFbm(rCloudUV, 1.0));
    float rMask = smoothstep(0.42, 0.68, rCloud) * smoothstep(0.04, 0.20, reflDir.y);
    skyReflect = mix(skyReflect, vec3(0.96, 0.98, 1.0), rMask * 0.85);
  }
  skyReflect = mix(vec3(0.22, 0.35, 0.24), skyReflect, smoothstep(-0.15, 0.12, reflDir.y));

  float csMask = csSampleCloudMask(vWorldPos, uCsOffsetSun, uCsParams);
  float sunTrans = 1.0 - clamp(csMask * uCsParams.z, 0.0, 0.65);

  float depthT = smoothstep(0.02, 0.38, vDepth);
  vec3 shallowCol = uCascadeMode > 0.5 ? vec3(0.22, 0.34, 0.31) : vec3(0.26, 0.36, 0.30);
  vec3 deepCol = uCascadeMode > 0.5 ? vec3(0.05, 0.24, 0.31) : vec3(0.06, 0.22, 0.28);
  vec3 waterBody = mix(shallowCol, deepCol, depthT) * mix(0.64, 1.0, sunTrans);

  float riffle = smoothstep(0.58, 0.90, n1 * 0.56 + n2 * 0.44);
  float shoreFoam = (1.0 - smoothstep(0.02, 0.14, vDepth)) * smoothstep(0.45, 0.80, n2);
  float poolChurn = uCascadeMode > 0.5 ? vStreamData.b * smoothstep(0.32, 0.85, n1 * 0.5 + n2 * 0.5) : 0.0;
  waterBody += vec3(0.22, 0.25, 0.24) * (riffle * (0.45 + 0.55 * (1.0 - depthT)) + shoreFoam * 0.48)
    + vec3(0.62, 0.68, 0.72) * poolChurn * 0.85;

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 150.0) * 1.8 * sunTrans;
  float broadSpec = pow(max(dot(N, H), 0.0), 24.0) * 0.25 * sunTrans;

  vec3 col = mix(waterBody, skyReflect, fresnel) + vec3(1.0, 0.96, 0.84) * (spec + broadSpec);

  float dist = length(uCameraPos - vWorldPos);
  float fogFactor = clamp((dist - uFogRange.x) / max(1.0, uFogRange.y - uFogRange.x), 0.0, 1.0);
  col = mix(col, uFogColor, fogFactor);
  col = acesWaterToneMap(col);

  float baseAlpha = shoreAlpha * mix(0.60, 0.94, depthT * 0.72 + fresnel * 0.28);
  float alpha = clamp(max(baseAlpha, poolChurn * 0.92), 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

const WATERFALL_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
uniform mat4 worldViewProjection;
uniform mat4 world;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;

void main() {
  vec3 pos = position;
  // Dynamic forward/outward billowing along middle-to-lower drop
  float wave = sin(uv.y * 14.0 - uTime * 9.5 + uv.x * 12.0) * 0.14 * smoothstep(0.05, 0.45, uv.y);
  pos += normal * wave;

  vec4 wPos = world * vec4(pos, 1.0);
  vWorldPos = wPos.xyz;
  vWorldNormal = normalize((world * vec4(normal, 0.0)).xyz);
  vUv = uv;
  gl_Position = worldViewProjection * vec4(pos, 1.0);
}
`;

const WATERFALL_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform vec4 uCsOffsetSun;
uniform vec4 uCsParams;

${CLOUD_SHADOW_GLSL}

float wfHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}

float wfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), u.x),
    mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 acesWfToneMap(vec3 x) {
  vec3 a = x * (2.51 * x + 0.03);
  vec3 b = x * (2.43 * x + 0.59) + 0.14;
  return clamp(a / b, 0.0, 1.0);
}

void main() {
  float sideEdgeNoise = wfNoise(vec2(vUv.x * 6.0, vUv.y * 8.0 - uTime * 2.1));
  float sideMask = smoothstep(0.02, 0.16, vUv.x + (sideEdgeNoise - 0.5) * 0.09)
                 * smoothstep(1.0, 0.84, vUv.x + (sideEdgeNoise - 0.5) * 0.09);
  if (sideMask < 0.02) discard;

  // Multi-speed vertical falling water streaks
  vec2 streakUv1 = vec2(vUv.x * 16.0, vUv.y * 7.5 - uTime * 3.1);
  vec2 streakUv2 = vec2(vUv.x * 28.0 + 3.4, vUv.y * 12.0 - uTime * 4.5);
  float s1 = wfNoise(streakUv1);
  float s2 = wfNoise(streakUv2);
  float streaks = s1 * 0.58 + s2 * 0.42;

  // Aerated whitewater foam peaks at crest lip, rocky ledges, and splashdown base
  float crestFoam = 1.0 - smoothstep(0.0, 0.18, vUv.y);
  float baseFoam = smoothstep(0.74, 0.98, vUv.y);
  float midAirBreakup = smoothstep(0.56, 0.88, streaks);
  float foamFactor = clamp(crestFoam * 0.85 + baseFoam * 0.92 + midAirBreakup * 0.78, 0.0, 1.0);

  vec3 N = normalize(vWorldNormal + vec3((s1 - 0.5) * 0.35, 0.0, (s2 - 0.5) * 0.35));
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float csMask = csSampleCloudMask(vWorldPos, uCsOffsetSun, uCsParams);
  float sunTrans = 1.0 - clamp(csMask * uCsParams.z, 0.0, 0.55);
  float ndotl = 0.55 + 0.45 * max(dot(N, L), 0.0);

  vec3 deepCascadeCol = vec3(0.16, 0.43, 0.52) * ndotl * mix(0.72, 1.0, sunTrans);
  vec3 foamCol = vec3(0.88, 0.95, 0.98) * mix(0.76, 1.06, sunTrans * ndotl);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 90.0) * 0.75 * sunTrans;

  vec3 col = mix(deepCascadeCol, foamCol, foamFactor) + vec3(1.0, 0.98, 0.92) * spec;

  float dist = length(uCameraPos - vWorldPos);
  float fogFactor = clamp((dist - uFogRange.x) / max(1.0, uFogRange.y - uFogRange.x), 0.0, 1.0);
  col = mix(col, uFogColor, fogFactor);
  col = acesWfToneMap(col);

  float alpha = sideMask * clamp(0.68 + foamFactor * 0.28, 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

const PUDDLE_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
uniform mat4 world;

varying vec3 vWorldPos;
varying vec2 vLocalUv;

void main() {
  vec4 wPos = world * vec4(position, 1.0);
  vWorldPos = wPos.xyz;
  vLocalUv = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const PUDDLE_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
varying vec2 vLocalUv;

uniform float uTime;
uniform vec3 uWindVec;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform vec4 uSplashInfo; // xy = splash world xz, z = splash start time, w = splash intensity
uniform vec3 uFogColor;
uniform vec2 uFogRange;
uniform vec4 uCsOffsetSun;
uniform vec4 uCsParams;

${CLOUD_SHADOW_GLSL}

float pHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float pNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pHash(i), pHash(i + vec2(1.0, 0.0)), u.x),
    mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 acesPuddleToneMap(vec3 x) {
  vec3 a = x * (2.51 * x + 0.03);
  vec3 b = x * (2.43 * x + 0.59) + 0.14;
  return clamp(a / b, 0.0, 1.0);
}

void main() {
  // Organic irregular boundary shape in local [-1..1] UV
  vec2 c = vLocalUv * 2.0 - 1.0;
  float ang = atan(c.y, c.x);
  float lobe = 0.84
    + sin(ang * 3.0 + 0.9) * 0.08
    + cos(ang * 5.0 - 1.4) * 0.05
    + (pNoise(vWorldPos.xz * 1.4) - 0.5) * 0.14;
  float r = length(c) / lobe;
  if (r > 1.04) discard;

  // Outer wet darkened soil rim fading into dry track dirt, inner glossy water surface
  float waterMask = 1.0 - smoothstep(0.66, 0.82, r);
  float wetRimAlpha = (1.0 - smoothstep(0.74, 1.03, r)) * 0.75;

  // Wind ripples + expanding concentric vehicle splash rings
  vec2 windDrift = uWindVec.xz * uTime * 0.48;
  float wN1 = pNoise(vWorldPos.xz * 4.2 + windDrift);
  float wN2 = pNoise(vWorldPos.xz * 7.0 - windDrift * 0.6);
  float nx = (pNoise(vWorldPos.xz * 4.2 + windDrift + vec2(0.06, 0.0)) - wN1) * 0.6 * uWindVec.y;
  float nz = (pNoise(vWorldPos.xz * 4.2 + windDrift + vec2(0.0, 0.06)) - wN1) * 0.6 * uWindVec.y;

  float splashAge = uTime - uSplashInfo.z;
  if (uSplashInfo.w > 0.01 && splashAge >= 0.0 && splashAge < 2.4) {
    vec2 toSplash = vWorldPos.xz - uSplashInfo.xy;
    float sDist = length(toSplash);
    float ringFront = splashAge * 3.1;
    float ringEnv = exp(-abs(sDist - ringFront) * 1.65) * exp(-splashAge * 1.25) * uSplashInfo.w;
    float ringWave = cos((sDist - ringFront) * 18.0) * ringEnv;
    vec2 sDir = sDist > 0.001 ? toSplash / sDist : vec2(1.0, 0.0);
    nx += sDir.x * ringWave * 0.11;
    nz += sDir.y * ringWave * 0.11;
  }

  vec3 N = normalize(vec3(-nx, 1.0, -nz));
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float fresnel = clamp(0.03 + 0.92 * pow(1.0 - max(dot(N, V), 0.0), 5.0), 0.0, 0.98);
  vec3 reflDir = reflect(-V, N);
  vec3 skyReflect = mix(vec3(0.64, 0.78, 0.88), vec3(0.18, 0.46, 0.84), smoothstep(0.0, 0.72, clamp(reflDir.y, 0.0, 1.0)));
  if (reflDir.y > 0.05) {
    vec2 rCloudUV = (reflDir.xz / (reflDir.y + 0.19)) * 1.06 + uCsOffsetSun.xy;
    float rCloud = smoothstep(0.28, 0.72, csFbm(rCloudUV, 1.0));
    float rMask = smoothstep(0.42, 0.68, rCloud) * smoothstep(0.05, 0.20, reflDir.y);
    skyReflect = mix(skyReflect, vec3(0.96, 0.98, 1.0), rMask * 0.82);
  }

  float csMask = csSampleCloudMask(vWorldPos, uCsOffsetSun, uCsParams);
  float sunTrans = 1.0 - clamp(csMask * uCsParams.z, 0.0, 0.65);

  vec3 muddyWater = vec3(0.045, 0.06, 0.05) * mix(0.68, 1.0, sunTrans);
  vec3 waterCol = mix(muddyWater, skyReflect, fresnel);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 120.0) * 1.6 * sunTrans;
  waterCol += vec3(1.0, 0.95, 0.84) * spec;

  vec3 wetMudRim = vec3(0.16, 0.11, 0.07) * (0.85 + wN2 * 0.26) * mix(0.65, 1.0, sunTrans);
  vec3 col = mix(wetMudRim, waterCol, waterMask);

  float dist = length(uCameraPos - vWorldPos);
  float fogFactor = clamp((dist - uFogRange.x) / max(1.0, uFogRange.y - uFogRange.x), 0.0, 1.0);
  col = mix(col, uFogColor, fogFactor);
  col = acesPuddleToneMap(col);

  float alpha = max(wetRimAlpha, waterMask * 0.72);
  gl_FragColor = vec4(col, alpha);
}
`;

export class WaterSystem {
  public readonly root: TransformNode;
  public readonly puddles: PuddleSplashState[] = [];
  private readonly streamMesh: Mesh | null;
  private readonly cascadeWaterMeshes: Mesh[] = [];
  private readonly streamShaderMat: ShaderMaterial | null = null;
  private readonly waterfallShaderMat: ShaderMaterial | null = null;
  private readonly waterMat: WaterMaterial | null = null;
  private readonly reflectorSet = new Set<AbstractMesh>();
  private readonly puddleMeshes: Mesh[] = [];
  private readonly puddleMats: ShaderMaterial[] = [];
  private readonly puddleRefs: PuddleSplashState[] = [];
  private latestSplash: { x: number; z: number; time: number; intensity: number } = {
    x: 0,
    z: 0,
    time: -10,
    intensity: 0,
  };

  constructor(
    track: GeneratedTrack,
    scene: Scene,
    sunDirectionToSky: Vector3,
    isSoftwareGl: boolean,
    includeStream = true,
    opts?: WaterSystemOptions,
  ) {
    this.root = new TransformNode('proceduralWaterRoot', scene);

    const quality: GraphicsQuality = opts?.quality ?? (isSoftwareGl ? 'low' : 'high');
    const defCs = createDefaultCloudShadowState(isSoftwareGl || quality === 'low');
    const isCascade = track.definition.environmentId === 'cascade';

    // 1. Organic Meandering Creek Stream / Cascade River Network & Waterfall
    if (includeStream) {
      const createStreamShaderMaterial = (cascadeMode: boolean): ShaderMaterial => {
        const sm = new ShaderMaterial(
          cascadeMode ? 'cascadeStreamWaterShader' : 'streamWaterShader',
          scene,
          { vertexSource: STREAM_VERTEX, fragmentSource: STREAM_FRAGMENT },
          {
            attributes: ['position', 'uv', 'uv2', 'color'],
            uniforms: [
              'worldViewProjection',
              'world',
              'uTime',
              'uCascadeMode',
              'uWindVec',
              'uSunDir',
              'uCameraPos',
              'uSplashInfo',
              'uFogColor',
              'uFogRange',
              'uCsOffsetSun',
              'uCsParams',
            ],
            needAlphaBlending: true,
          },
        );
        sm.backFaceCulling = false;
        sm.alphaMode = Engine.ALPHA_COMBINE;
        sm.setFloat('uCascadeMode', cascadeMode ? 1.0 : 0.0);
        sm.setVector3('uSunDir', sunDirectionToSky.clone().normalize());
        sm.setVector3('uWindVec', new Vector3(0.4, 0.6, 0.3));
        sm.setFloat('uTime', 0);
        sm.setVector4('uSplashInfo', new Vector4(0, 0, -10, 0));
        sm.setColor3('uFogColor', scene.fogColor || new Color3(0.75, 0.84, 0.84));
        sm.setVector2('uFogRange', new Vector2(scene.fogStart || 115, scene.fogEnd || 360));
        sm.setVector4('uCsOffsetSun', new Vector4(defCs.offsetX, defCs.offsetY, defCs.sunProjX, defCs.sunProjZ));
        sm.setVector4('uCsParams', new Vector4(0, defCs.coverage, defCs.shadowStrength, defCs.lowQuality ? 1 : 0));
        return sm;
      };

      if (isCascade) {
        const sm = createStreamShaderMaterial(true);
        this.streamShaderMat = sm;

        // Build all 3 connected cross-streams + plunge pool
        for (const streamDef of CASCADE_STREAMS) {
          const sMesh = this.buildCascadeStreamRibbon(track, streamDef, scene, isSoftwareGl);
          sMesh.parent = this.root;
          sMesh.position.y = streamDef.waterY;
          sMesh.isPickable = false;
          sMesh.hasVertexAlpha = true;
          sMesh.material = sm;
          this.cascadeWaterMeshes.push(sMesh);
        }
        const poolMesh = this.buildCascadePlungePoolDisk(track, scene, isSoftwareGl);
        poolMesh.parent = this.root;
        poolMesh.position.y = CASCADE_WATERFALL.poolWaterY;
        poolMesh.isPickable = false;
        poolMesh.hasVertexAlpha = true;
        poolMesh.material = sm;
        this.cascadeWaterMeshes.push(poolMesh);
        this.streamMesh = this.cascadeWaterMeshes[0] ?? null;

        // Build animated 2-tier rock cliff Waterfall & plunge foam
        const wfMat = new ShaderMaterial(
          'cascadeWaterfallShader',
          scene,
          { vertexSource: WATERFALL_VERTEX, fragmentSource: WATERFALL_FRAGMENT },
          {
            attributes: ['position', 'normal', 'uv'],
            uniforms: [
              'worldViewProjection',
              'world',
              'uTime',
              'uSunDir',
              'uCameraPos',
              'uFogColor',
              'uFogRange',
              'uCsOffsetSun',
              'uCsParams',
            ],
            needAlphaBlending: true,
          },
        );
        wfMat.backFaceCulling = false;
        wfMat.alphaMode = Engine.ALPHA_COMBINE;
        wfMat.setVector3('uSunDir', sunDirectionToSky.clone().normalize());
        wfMat.setFloat('uTime', 0);
        wfMat.setColor3('uFogColor', scene.fogColor || new Color3(0.75, 0.84, 0.84));
        wfMat.setVector2('uFogRange', new Vector2(scene.fogStart || 115, scene.fogEnd || 360));
        wfMat.setVector4('uCsOffsetSun', new Vector4(defCs.offsetX, defCs.offsetY, defCs.sunProjX, defCs.sunProjZ));
        wfMat.setVector4('uCsParams', new Vector4(0, defCs.coverage, defCs.shadowStrength, defCs.lowQuality ? 1 : 0));
        this.waterfallShaderMat = wfMat;

        const wfMeshes = this.buildCascadeWaterfallMeshes(scene, isSoftwareGl);
        for (const m of wfMeshes) {
          m.parent = this.root;
          m.isPickable = false;
          m.material = wfMat;
          this.cascadeWaterMeshes.push(m);
        }
      } else {
        this.streamMesh = this.buildMeanderingStreamMesh(track, scene, isSoftwareGl);
        this.streamMesh.parent = this.root;
        this.streamMesh.position.y = CREEK_WATER_LEVEL_Y;
        this.streamMesh.isPickable = false;
        this.streamMesh.hasVertexAlpha = true;

        const useReflectiveWaterMaterial = !isSoftwareGl && quality !== 'low' && Boolean(opts?.bumpTexture);

        if (useReflectiveWaterMaterial && opts?.bumpTexture) {
          // BabylonJS 9.37.1 WaterMaterial._createRenderTargets references bare `name`; ensure it exists in non-window runtimes
          if (typeof (globalThis as { name?: unknown }).name === 'undefined') {
            (globalThis as { name?: string }).name = '';
          }
          const rttRes = quality === 'ultra' ? new Vector2(1024, 1024) : new Vector2(512, 512);
          const wm = new WaterMaterial('forestStreamWaterMat', scene, rttRes);
          wm.bumpTexture = opts.bumpTexture;
          wm.waveHeight = 0.05;
          wm.bumpHeight = 0.28;
          wm.windForce = -6.5;
          wm.windDirection = new Vector2(1.0, 0.18);
          wm.waveLength = 0.24;
          wm.waveSpeed = 1.6;
          wm.waveCount = 24;
          wm.waterColor = new Color3(0.08, 0.21, 0.21);
          wm.colorBlendFactor = 0.34;
          wm.waterColor2 = new Color3(0.14, 0.28, 0.32);
          wm.colorBlendFactor2 = 0.24;
          wm.specularColor = new Color3(0.95, 0.92, 0.82);
          wm.specularPower = 96;
          wm.fresnelSeparate = true;
          wm.bumpAffectsReflection = true;
          wm.bumpSuperimpose = true;
          wm.alpha = 0.96;
          wm.backFaceCulling = false;

          this.waterMat = wm;
          this.streamMesh.material = wm;
          if (opts.reflectorMeshes && opts.reflectorMeshes.length > 0) {
            this.addReflectorMeshes(opts.reflectorMeshes);
          }
        } else {
          const sm = createStreamShaderMaterial(false);
          this.streamShaderMat = sm;
          this.streamMesh.material = sm;
        }
      }
    } else {
      this.streamMesh = null;
    }

    // 2. Crown-Conformed Organic Road Puddles with Interactive Splash Ripples
    track.puddles.forEach((p, idx) => {
      const s = track.sampleAtDistance(p.distance);
      const centerX = s.position.x + s.flatRight.x * p.lateralOffset;
      const centerZ = s.position.z + s.flatRight.z * p.lateralOffset;
      const halfW = s.width * 0.5;
      const latFactor = Math.max(-1, Math.min(1, p.lateralOffset / halfW));
      const centerCrown = s.isBridge ? 0 : Math.max(0, 1 - latFactor * latFactor) * 0.06;

      const splashState: PuddleSplashState = {
        distance: p.distance,
        lateralOffset: p.lateralOffset,
        radius: p.radius,
        worldX: centerX,
        worldY: s.position.y + 0.045 + centerCrown + PUDDLE_SURFACE_OFFSET_Y,
        worldZ: centerZ,
        lastSplashTime: -10,
        splashX: centerX,
        splashZ: centerZ,
        splashIntensity: 0,
      };
      this.puddles.push(splashState);

      // Stream fords use the flowing river mesh directly over the dipped road surface
      if (p.isStreamFord) return;

      const mat = new ShaderMaterial(
        `puddleShader_${idx}`,
        scene,
        { vertexSource: PUDDLE_VERTEX, fragmentSource: PUDDLE_FRAGMENT },
        {
          attributes: ['position', 'uv'],
          uniforms: [
            'worldViewProjection',
            'world',
            'uTime',
            'uWindVec',
            'uSunDir',
            'uCameraPos',
            'uSplashInfo',
            'uFogColor',
            'uFogRange',
            'uCsOffsetSun',
            'uCsParams',
          ],
          needAlphaBlending: true,
        },
      );
      mat.backFaceCulling = false;
      mat.alphaMode = Engine.ALPHA_COMBINE;
      mat.zOffset = -1;
      mat.setVector3('uSunDir', sunDirectionToSky.clone().normalize());
      mat.setVector3('uWindVec', new Vector3(0.4, 0.6, 0.3));
      mat.setFloat('uTime', 0);
      mat.setVector4('uSplashInfo', new Vector4(centerX, centerZ, -10, 0));
      mat.setColor3('uFogColor', scene.fogColor || new Color3(0.75, 0.84, 0.84));
      mat.setVector2('uFogRange', new Vector2(scene.fogStart || 115, scene.fogEnd || 360));
      mat.setVector4('uCsOffsetSun', new Vector4(defCs.offsetX, defCs.offsetY, defCs.sunProjX, defCs.sunProjZ));
      mat.setVector4('uCsParams', new Vector4(0, defCs.coverage, defCs.shadowStrength, defCs.lowQuality ? 1 : 0));

      const puddleMesh = this.buildConformedPuddleMesh(
        `puddle_${idx}`,
        track,
        p.distance,
        p.lateralOffset,
        p.radius * 1.24,
        scene,
      );
      puddleMesh.parent = this.root;
      puddleMesh.material = mat;
      puddleMesh.isPickable = false;

      this.puddleMeshes.push(puddleMesh);
      this.puddleMats.push(mat);
      this.puddleRefs.push(splashState);
    });
  }

  public addReflectorMeshes(meshes: ReadonlyArray<AbstractMesh>): void {
    if (!this.waterMat) return;
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (!m || m === this.streamMesh || this.reflectorSet.has(m)) continue;
      this.reflectorSet.add(m);
      this.waterMat.addToRenderList(m);
    }
  }

  public removeReflectorMeshes(meshes: ReadonlyArray<AbstractMesh>): void {
    if (!this.waterMat) return;
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (!m || !this.reflectorSet.has(m)) continue;
      this.reflectorSet.delete(m);
      this.waterMat.removeFromRenderList(m);
    }
  }

  public isUsingWaterMaterial(): boolean {
    return this.waterMat !== null;
  }

  private buildMeanderingStreamMesh(
    track: GeneratedTrack,
    scene: Scene,
    isSoftwareGl: boolean,
  ): Mesh {
    const segU = isSoftwareGl ? 24 : 44;
    const segV = isSoftwareGl ? 10 : 16;
    const length = 98;
    const width = 20;

    const positions: number[] = [];
    const uvs: number[] = [];
    const uvs2: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const cosA = Math.cos(0.18);
    const sinA = Math.sin(0.18);

    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const localX = (u - 0.5) * length;
        const meander = Math.sin(u * Math.PI * 2.3) * 3.2 + Math.cos(u * Math.PI * 4.5) * 1.1;
        const localZ = (v - 0.5) * width + meander;

        // Rotate gently by 0.18 rad around (140, 125)
        const wx = 140 + localX * cosA - localZ * sinA;
        const wz = 125 + localX * sinA + localZ * cosA;

        const closest = track.findClosestSample(wx, wz);
        const absLat = Math.abs(closest.lateralOffset);
        const halfW = closest.sample.width * 0.5;
        const terrainY = evaluateForestTerrainHeight(wx, wz, track, closest.sample, absLat, halfW);
        const depth = computeRiverbedDepth(terrainY, CREEK_WATER_LEVEL_Y);
        const shoreAlpha = Math.max(0, Math.min(1, depth / 0.16));

        // Local y = 0 since streamMesh.position.y = CREEK_WATER_LEVEL_Y (0.38)
        // Gently dip zero-depth bank edges 2cm down so waves never poke out over the bank
        const edgeDip = (1 - shoreAlpha) * 0.025;
        positions.push(wx, -edgeDip, wz);
        uvs.push(u, v);
        uvs2.push(depth, shoreAlpha);
        colors.push(1.0, 1.0, 1.0, shoreAlpha);
      }
    }

    const stride = segU + 1;
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const i0 = iv * stride + iu;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        indices.push(i0, i1, i2);
        indices.push(i1, i3, i2);
      }
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);

    const mesh = new Mesh('forestStream', scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.uvs2 = uvs2;
    vd.colors = colors;
    vd.indices = indices;
    vd.applyToMesh(mesh);
    return mesh;
  }

  private sampleRiverbedYForWater(
    wx: number,
    wz: number,
    track: GeneratedTrack,
  ): number {
    const closest = track.findClosestSample(wx, wz);
    const absLat = Math.abs(closest.lateralOffset);
    const halfW = closest.sample.width * 0.5;
    if (absLat <= halfW && !closest.sample.isBridge) {
      const bankOffset = closest.lateralOffset * Math.sin(closest.sample.bankAngle);
      const latF = Math.min(1, absLat / Math.max(0.01, halfW));
      const crown = Math.max(0, 1 - latF * latF) * 0.06;
      return closest.sample.position.y + 0.045 + bankOffset + crown;
    }
    return evaluateForestTerrainHeight(wx, wz, track, closest.sample, absLat, halfW);
  }

  private samplePolylinePoint(
    pts: ReadonlyArray<{ x: number; z: number }>,
    u: number,
  ): { x: number; z: number; dirX: number; dirZ: number } {
    const segTotal = pts.length - 1;
    const f = Math.max(0, Math.min(segTotal, u * segTotal));
    const idx = Math.min(segTotal - 1, Math.floor(f));
    const t = f - idx;
    const a = pts[idx];
    const b = pts[idx + 1];
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const len = Math.hypot(vx, vz) || 1;
    return {
      x: a.x + vx * t,
      z: a.z + vz * t,
      dirX: vx / len,
      dirZ: vz / len,
    };
  }

  private buildCascadeStreamRibbon(
    track: GeneratedTrack,
    stream: StreamPolyline,
    scene: Scene,
    isSoftwareGl: boolean,
  ): Mesh {
    const segU = isSoftwareGl ? 42 : 76;
    const segV = isSoftwareGl ? 8 : 14;
    const ribbonWidth = (stream.halfWidth + 2.8) * 2.0;

    const positions: number[] = [];
    const uvs: number[] = [];
    const uvs2: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const center = this.samplePolylinePoint(stream.points, u);
        const perpX = -center.dirZ;
        const perpZ = center.dirX;
        const lat = (v - 0.5) * ribbonWidth;
        const wx = center.x + perpX * lat;
        const wz = center.z + perpZ * lat;

        const terrainY = this.sampleRiverbedYForWater(wx, wz, track);
        const depth = computeRiverbedDepth(terrainY, stream.waterY);
        const shoreAlpha = Math.max(0, Math.min(1, depth / 0.14));
        const edgeDip = (1 - shoreAlpha) * 0.025;

        const poolDist = Math.hypot(wx - CASCADE_WATERFALL.poolX, wz - (CASCADE_WATERFALL.poolZ + 4.5));
        const poolChurn = Math.max(0, Math.min(1, 1.0 - poolDist / 12.0)) * 0.72;

        positions.push(wx, -edgeDip, wz);
        uvs.push(u, v);
        uvs2.push(depth, shoreAlpha);
        colors.push(
          center.dirX * 0.5 + 0.5,
          center.dirZ * 0.5 + 0.5,
          poolChurn,
          shoreAlpha,
        );
      }
    }

    const stride = segU + 1;
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const i0 = iv * stride + iu;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        indices.push(i0, i1, i2);
        indices.push(i1, i3, i2);
      }
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);

    const mesh = new Mesh(`cascadeStream_${stream.id}`, scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.uvs2 = uvs2;
    vd.colors = colors;
    vd.indices = indices;
    vd.applyToMesh(mesh);
    return mesh;
  }

  private buildCascadePlungePoolDisk(
    track: GeneratedTrack,
    scene: Scene,
    isSoftwareGl: boolean,
  ): Mesh {
    const segR = isSoftwareGl ? 10 : 16;
    const segAng = isSoftwareGl ? 24 : 40;
    const maxR = CASCADE_WATERFALL.poolRadius + 3.2;

    const positions: number[] = [];
    const uvs: number[] = [];
    const uvs2: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let ir = 0; ir <= segR; ir++) {
      const rNorm = ir / segR;
      const rad = rNorm * maxR;
      for (let ia = 0; ia <= segAng; ia++) {
        const ang = (ia / segAng) * Math.PI * 2;
        const wx = CASCADE_WATERFALL.poolX + Math.cos(ang) * rad * 1.06;
        const wz = CASCADE_WATERFALL.poolZ + Math.sin(ang) * rad * 0.94;

        const hydro = sampleCascadeHydrology(wx, wz);
        const terrainY = this.sampleRiverbedYForWater(wx, wz, track);
        const depth = computeRiverbedDepth(terrainY, CASCADE_WATERFALL.poolWaterY);
        const shoreAlpha = Math.max(0, Math.min(1, depth / 0.14));
        const edgeDip = (1 - shoreAlpha) * 0.025;

        const impactDist = Math.hypot(wx - CASCADE_WATERFALL.crestX, wz - (CASCADE_WATERFALL.poolZ + 4.5));
        const poolChurn = Math.max(0, Math.min(1, 1.0 - impactDist / 10.5));

        positions.push(wx, -edgeDip, wz);
        uvs.push(ia / segAng, rNorm);
        uvs2.push(depth, shoreAlpha);
        colors.push(
          hydro.flowDirX * 0.5 + 0.5,
          hydro.flowDirZ * 0.5 + 0.5,
          poolChurn,
          shoreAlpha,
        );
      }
    }

    const stride = segAng + 1;
    for (let ir = 0; ir < segR; ir++) {
      for (let ia = 0; ia < segAng; ia++) {
        const i0 = ir * stride + ia;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        indices.push(i0, i1, i2);
        indices.push(i1, i3, i2);
      }
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);

    const mesh = new Mesh('cascadePlungePool', scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.uvs2 = uvs2;
    vd.colors = colors;
    vd.indices = indices;
    vd.applyToMesh(mesh);
    return mesh;
  }

  private buildCascadeWaterfallMeshes(scene: Scene, isSoftwareGl: boolean): Mesh[] {
    const buildCurvedCurtain = (
      name: string,
      segU: number,
      segV: number,
      evalPos: (u: number, v: number) => [number, number, number],
    ): Mesh => {
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV;
        for (let iu = 0; iu <= segU; iu++) {
          const u = iu / segU;
          const [px, py, pz] = evalPos(u, v);
          positions.push(px, py, pz);
          uvs.push(u, v);
        }
      }

      const stride = segU + 1;
      for (let iv = 0; iv < segV; iv++) {
        for (let iu = 0; iu < segU; iu++) {
          const i0 = iv * stride + iu;
          const i1 = i0 + 1;
          const i2 = i0 + stride;
          const i3 = i2 + 1;
          indices.push(i0, i1, i2);
          indices.push(i1, i3, i2);
        }
      }

      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);

      const mesh = new Mesh(name, scene);
      const vd = new VertexData();
      vd.positions = positions;
      vd.normals = normals;
      vd.uvs = uvs;
      vd.indices = indices;
      vd.applyToMesh(mesh);
      return mesh;
    };

    const wf = CASCADE_WATERFALL;
    const segU = isSoftwareGl ? 14 : 24;
    const segV = isSoftwareGl ? 12 : 20;

    // 1. Upper cliff feeder stream running toward crest lip
    const feeder = buildCurvedCurtain('cascadeWaterfallFeeder', segU, 8, (u, v) => {
      const halfW = wf.width * 0.46;
      const x = wf.crestX + (u - 0.5) * 2 * halfW;
      const z = wf.crestZ + 14.0 - v * 14.0;
      const lipDrop = Math.pow(v, 3.0) * 0.45;
      const y = wf.topY + 0.15 - lipDrop + Math.sin(u * Math.PI * 3) * 0.08;
      return [x, y, z];
    });

    // 2. Upper Tier cascading from crest (y=14.2, z=156) down to rocky mid-ledge (y=7.2, z=150.4)
    const upperTier = buildCurvedCurtain('cascadeWaterfallUpper', segU, segV, (u, v) => {
      const halfW = (wf.width * 0.47) * (1.0 + v * 0.14);
      const x = wf.crestX + (u - 0.5) * 2 * halfW;
      const arcOut = Math.sin(v * Math.PI * 0.5) * 1.1;
      const z = wf.crestZ - v * 5.6 - arcOut * 0.45 + Math.sin(u * Math.PI * 3.0) * 0.35;
      const y = wf.topY - (wf.topY - wf.midLedgeY) * Math.pow(v, 1.32);
      return [x, y, z];
    });

    // 3. Lower Tier bouncing off rocky ledge (y=7.25, z=150.2) into emerald plunge pool (y=0.14, z=144.6)
    const lowerTier = buildCurvedCurtain('cascadeWaterfallLower', segU, segV, (u, v) => {
      const halfW = (wf.width * 0.53) * (1.0 + v * 0.18);
      const x = wf.crestX + (u - 0.5) * 2 * halfW;
      const rockLedgeSplit = Math.cos((u - 0.48) * Math.PI * 4.5) * 0.32 * (1 - v * 0.4);
      const arcOut = Math.sin(v * Math.PI * 0.5) * 1.35;
      const z = 150.2 - v * 5.6 - arcOut * 0.55 + rockLedgeSplit;
      const y = wf.midLedgeY + 0.1 - (wf.midLedgeY - 0.14) * Math.pow(v, 1.28);
      return [x, y, z];
    });

    // 4. Frothy plunge pool impact apron curving out across water surface
    const plungeApron = buildCurvedCurtain('cascadeWaterfallApron', segU, 6, (u, v) => {
      const halfW = wf.width * (0.64 + v * 0.18);
      const x = wf.crestX + (u - 0.5) * 2 * halfW;
      const z = 144.9 - v * 3.8 + Math.cos((u - 0.5) * Math.PI) * 1.4;
      const y = wf.poolWaterY + 0.04 + (1 - v) * 0.16;
      return [x, y, z];
    });

    return [feeder, upperTier, lowerTier, plungeApron];
  }

  private buildConformedPuddleMesh(
    name: string,
    track: GeneratedTrack,
    dist: number,
    latOffset: number,
    radius: number,
    scene: Scene,
  ): Mesh {
    const seg = 10;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const sCenter = track.sampleAtDistance(dist);
    const yaw = Math.atan2(sCenter.tangent.x, sCenter.tangent.z);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let iz = 0; iz <= seg; iz++) {
      const v = iz / seg;
      const lz = (v * 2 - 1) * radius * 1.15;
      for (let ix = 0; ix <= seg; ix++) {
        const u = ix / seg;
        const lx = (u * 2 - 1) * radius * 1.15;

        const wx = sCenter.position.x + sCenter.flatRight.x * latOffset + lx * cosY + lz * sinY;
        const wz = sCenter.position.z + sCenter.flatRight.z * latOffset - lx * sinY + lz * cosY;

        // Follow local road surface & parabolic crown flush at +0.004 above road top
        const closest = track.findClosestSample(wx, wz);
        const halfW = closest.sample.width * 0.5;
        const latF = Math.max(-1, Math.min(1, closest.lateralOffset / halfW));
        const crown = closest.sample.isBridge ? 0 : Math.max(0, 1 - latF * latF) * 0.06;
        const wy = closest.sample.position.y + 0.045 + crown + PUDDLE_SURFACE_OFFSET_Y;

        positions.push(wx, wy, wz);
        uvs.push(u, v);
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

    const mesh = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.indices = indices;
    vd.applyToMesh(mesh);
    return mesh;
  }

  public update(
    elapsedSec: number,
    wind: WindSample,
    cameraPos: Vector3,
    vehicles: ReadonlyArray<{ x: number; y: number; z: number; speed: number; grounded: boolean }>,
    cloudState?: CloudShadowUniformState,
  ): PuddleSplashEvent[] {
    const splashes = detectPuddleSplashes(this.puddles, vehicles, elapsedSec);
    for (const ev of splashes) {
      const p = this.puddles[ev.puddleIndex];
      p.lastSplashTime = elapsedSec;
      p.splashX = ev.splashX;
      p.splashZ = ev.splashZ;
      p.splashIntensity = ev.intensity;
      this.latestSplash = {
        x: ev.splashX,
        z: ev.splashZ,
        time: elapsedSec,
        intensity: ev.intensity,
      };
    }

    const windVec = new Vector3(wind.velX, wind.strength, wind.velZ);
    const csOff = cloudState
      ? new Vector4(cloudState.offsetX, cloudState.offsetY, cloudState.sunProjX, cloudState.sunProjZ)
      : null;
    const csPar = cloudState
      ? new Vector4(
          cloudState.timeSec,
          cloudState.coverage,
          cloudState.shadowStrength,
          cloudState.lowQuality ? 1 : 0,
        )
      : null;

    if (this.waterMat) {
      const len = Math.hypot(wind.dirX, wind.dirZ) || 1;
      this.waterMat.windDirection.set(wind.dirX / len, wind.dirZ / len);
      this.waterMat.windForce = -6.5 * (0.8 + wind.strength * 0.35);
    }

    if (this.streamShaderMat) {
      this.streamShaderMat.setFloat('uTime', elapsedSec);
      this.streamShaderMat.setVector3('uWindVec', windVec);
      this.streamShaderMat.setVector3('uCameraPos', cameraPos);
      this.streamShaderMat.setVector4(
        'uSplashInfo',
        new Vector4(
          this.latestSplash.x,
          this.latestSplash.z,
          this.latestSplash.time,
          this.latestSplash.intensity,
        ),
      );
      if (csOff && csPar) {
        this.streamShaderMat.setVector4('uCsOffsetSun', csOff);
        this.streamShaderMat.setVector4('uCsParams', csPar);
      }
    }

    if (this.waterfallShaderMat) {
      this.waterfallShaderMat.setFloat('uTime', elapsedSec);
      this.waterfallShaderMat.setVector3('uCameraPos', cameraPos);
      if (csOff && csPar) {
        this.waterfallShaderMat.setVector4('uCsOffsetSun', csOff);
        this.waterfallShaderMat.setVector4('uCsParams', csPar);
      }
    }

    for (let i = 0; i < this.puddleMats.length; i++) {
      const p = this.puddleRefs[i];
      const mat = this.puddleMats[i];
      if (!p || !mat) continue;
      mat.setFloat('uTime', elapsedSec);
      mat.setVector3('uWindVec', windVec);
      mat.setVector3('uCameraPos', cameraPos);
      mat.setVector4('uSplashInfo', new Vector4(p.splashX, p.splashZ, p.lastSplashTime, p.splashIntensity));
      if (csOff && csPar) {
        mat.setVector4('uCsOffsetSun', csOff);
        mat.setVector4('uCsParams', csPar);
      }
    }

    return splashes;
  }

  public dispose(): void {
    this.reflectorSet.clear();
    if (this.cascadeWaterMeshes.length > 0) {
      this.cascadeWaterMeshes.forEach((m) => m.dispose());
    } else {
      this.streamMesh?.dispose();
    }
    if (this.waterMat) {
      // WaterMaterial.dispose() disposes bumpTexture internally; detach shared AssetManager texture first
      (this.waterMat as unknown as { bumpTexture: BaseTexture | null }).bumpTexture = null;
      this.waterMat.dispose();
    }
    this.streamShaderMat?.dispose();
    this.waterfallShaderMat?.dispose();
    this.puddleMeshes.forEach((m) => m.dispose());
    this.puddleMats.forEach((m) => m.dispose());
    this.root.dispose();
  }
}
