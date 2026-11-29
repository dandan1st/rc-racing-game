import {
  Color3,
  Engine,
  Mesh,
  MeshBuilder,
  Scene,
  ShaderLanguage,
  ShaderMaterial,
  Vector2,
  Vector3,
} from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';
import type { WindSample } from './WindSystem';
import {
  CloudShadowUniformState,
  createDefaultCloudShadowState,
} from './CloudShadowPlugin';

export type SkyAtmospherePreset = 'forest' | 'city' | 'school';

export interface AtmospherePalette {
  zenith: Color3;
  midSky: Color3;
  horizon: Color3;
  haze: Color3;
  groundBounce: Color3;
  sunTint: Color3;
  cloudShadowTint: Color3;
  cloudCoverage: number;
  cloudShadowStrength: number;
}

export const ATMOSPHERE_PRESETS: Record<SkyAtmospherePreset, AtmospherePalette> = {
  forest: {
    zenith: new Color3(0.11, 0.36, 0.76),
    midSky: new Color3(0.36, 0.65, 0.92),
    horizon: new Color3(0.76, 0.86, 0.89),
    haze: new Color3(0.75, 0.84, 0.84),
    groundBounce: new Color3(0.24, 0.36, 0.21),
    sunTint: new Color3(1.0, 0.94, 0.81),
    cloudShadowTint: new Color3(0.54, 0.64, 0.78),
    cloudCoverage: 0.48,
    cloudShadowStrength: 0.46,
  },
  city: {
    zenith: new Color3(0.13, 0.34, 0.71),
    midSky: new Color3(0.42, 0.63, 0.87),
    horizon: new Color3(0.78, 0.82, 0.85),
    haze: new Color3(0.70, 0.78, 0.84),
    groundBounce: new Color3(0.24, 0.26, 0.29),
    sunTint: new Color3(1.03, 0.91, 0.74),
    cloudShadowTint: new Color3(0.56, 0.63, 0.74),
    cloudCoverage: 0.44,
    cloudShadowStrength: 0.42,
  },
  school: {
    zenith: new Color3(0.12, 0.39, 0.80),
    midSky: new Color3(0.39, 0.69, 0.94),
    horizon: new Color3(0.76, 0.85, 0.90),
    haze: new Color3(0.74, 0.82, 0.88),
    groundBounce: new Color3(0.27, 0.36, 0.24),
    sunTint: new Color3(1.0, 0.95, 0.84),
    cloudShadowTint: new Color3(0.55, 0.65, 0.79),
    cloudCoverage: 0.46,
    cloudShadowStrength: 0.44,
  },
};

const SKY_VERTEX_WGSL = /* wgsl */ `
attribute position : vec3f;
uniform worldViewProjection : mat4x4f;
varying vLocalDir : vec3f;

@vertex
fn main(input : VertexInputs) -> FragmentInputs {
  vertexOutputs.vLocalDir = normalize(vertexInputs.position);
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}
`;

const SKY_FRAGMENT_WGSL = /* wgsl */ `
varying vLocalDir : vec3f;

uniform uSunDir : vec3f;
uniform uZenithColor : vec3f;
uniform uMidSkyColor : vec3f;
uniform uHorizonColor : vec3f;
uniform uHazeColor : vec3f;
uniform uGroundBounceColor : vec3f;
uniform uSunTint : vec3f;
uniform uTime : f32;

fn hgPhase(cosTheta : f32, g : f32) -> f32 {
  let g2 = g * g;
  let denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
}

fn acesToneMap(x : vec3f) -> vec3f {
  let a = x * (2.51 * x + vec3f(0.03));
  let b = x * (2.43 * x + vec3f(0.59)) + vec3f(0.14);
  return clamp(a / b, vec3f(0.0), vec3f(1.0));
}

@fragment
fn main(input : FragmentInputs) -> FragmentOutputs {
  let dir = normalize(fragmentInputs.vLocalDir);
  let sunDir = normalize(uniforms.uSunDir);
  let h = dir.y;
  let sunDot = dot(dir, sunDir);
  let cosSun = max(sunDot, 0.0001);

  let upT = clamp(h, 0.0, 1.0);
  let optical = 1.0 - exp(-pow(upT + 0.02, 0.65) * 3.2);
  var skyCol = mix(uniforms.uHorizonColor, uniforms.uMidSkyColor, smoothstep(0.0, 0.34, optical));
  skyCol = mix(skyCol, uniforms.uZenithColor, smoothstep(0.32, 0.96, optical));

  let dirHoriz = normalize(vec3f(dir.x, 0.0, dir.z) + vec3f(0.0001));
  let sunHoriz = normalize(vec3f(sunDir.x, 0.0, sunDir.z) + vec3f(0.0001));
  let sunHorizFactor = pow(max(dot(dirHoriz, sunHoriz), 0.0001), 2.5);
  let horizonBand = exp(-abs(h) * 8.5);
  let warmHorizon = mix(uniforms.uHazeColor, uniforms.uSunTint * vec3f(1.04, 0.98, 0.9), 0.32 * sunHorizFactor);
  skyCol = mix(skyCol, warmHorizon, horizonBand * 0.72);

  if (h < 0.0) {
    let belowT = smoothstep(0.0, 0.32, -h);
    skyCol = mix(warmHorizon, uniforms.uGroundBounceColor, belowT);
  }

  let mieBroad = hgPhase(sunDot, 0.52) * 0.55;
  let mieTight = hgPhase(sunDot, 0.87) * 0.42;
  let solarCorona = pow(cosSun, 96.0) * 0.55;
  let sunDisc = smoothstep(0.99905, 0.99958, sunDot);
  let sunLimb = smoothstep(0.9985, 0.9993, sunDot) * 0.35;

  let aboveHoriz = smoothstep(-0.04, 0.06, h);
  var solarLight = uniforms.uSunTint * (mieBroad + mieTight + solarCorona) * aboveHoriz;
  solarLight += (uniforms.uSunTint * 1.45 + vec3f(0.28, 0.24, 0.16)) * (sunDisc + sunLimb * 0.4) * aboveHoriz;

  var col = skyCol + solarLight;
  let hazeBand = exp(-abs(h) * 18.0);
  col = mix(col, mix(uniforms.uHazeColor, uniforms.uSunTint * 0.98, sunHorizFactor * 0.18), hazeBand * 0.58);
  col = acesToneMap(col * 1.02);
  fragmentOutputs.color = vec4f(col, 1.0);
}
`;

const CLOUD_VERTEX_WGSL = /* wgsl */ `
attribute position : vec3f;
uniform worldViewProjection : mat4x4f;
varying vLocalDir : vec3f;

@vertex
fn main(input : VertexInputs) -> FragmentInputs {
  vertexOutputs.vLocalDir = normalize(vertexInputs.position);
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}
`;

function buildCloudFragmentWGSL(octaves: number, lightMarchSteps: number): string {
  const billowOctaves = Math.min(octaves, 4);
  return /* wgsl */ `
varying vLocalDir : vec3f;

uniform uSunDir : vec3f;
uniform uCameraPos : vec3f;
uniform uCloudOffset : vec2f;
uniform uTime : f32;
uniform uWindStrength : f32;
uniform uCoverage : f32;
uniform uHazeColor : vec3f;
uniform uSunTint : vec3f;
uniform uShadowTint : vec3f;
uniform uGroundBounce : vec3f;

fn hash21(pin : vec2f) -> f32 {
  var p = fract(pin * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + vec2f(45.32)));
  return fract(p.x * p.y);
}

fn vnoise(p : vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2f(3.0) - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2f(1.0, 0.0));
  let c = hash21(i + vec2f(0.0, 1.0));
  let d = hash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbmN(pin : vec2f) -> f32 {
  var p = pin;
  var v : f32 = 0.0;
  var a : f32 = 0.54;
  let rot = mat2x2f(0.80, -0.60, 0.60, 0.80);
  for (var i : i32 = 0; i < ${octaves}; i = i + 1) {
    v += a * vnoise(p);
    p = rot * p * 2.08 + vec2f(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

fn billowFbm(pin : vec2f) -> f32 {
  var p = pin;
  var v : f32 = 0.0;
  var a : f32 = 0.52;
  let rot = mat2x2f(0.80, -0.60, 0.60, 0.80);
  for (var i : i32 = 0; i < ${billowOctaves}; i = i + 1) {
    let n = vnoise(p);
    let ridge = 1.0 - abs(n * 2.0 - 1.0);
    v += a * (n * 0.55 + ridge * ridge * 0.45);
    p = rot * p * 2.12 + vec2f(23.4, 11.9);
    a *= 0.48;
  }
  return v;
}

fn hgPhase(cosTheta : f32, g : f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

fn sampleCumulusDensity(p : vec2f, evo : f32) -> f32 {
  let warpA = vec2f(
    fbmN(p * 0.52 + vec2f(evo, -evo * 0.7)),
    fbmN(p * 0.52 + vec2f(5.2 - evo * 0.5, 1.3 + evo))
  );
  let warpedP = p + (warpA - vec2f(0.5)) * 0.85;
  let baseShape = smoothstep(0.28, 0.72, fbmN(warpedP));
  let puffs = smoothstep(0.26, 0.74, billowFbm(warpedP * 1.85 + vec2f(evo * 1.4, evo * 0.8)));
  let raw = baseShape * 0.66 + puffs * 0.34;
  let thresh = 0.68 - uniforms.uCoverage * 0.54;
  return smoothstep(thresh, thresh + 0.24, raw);
}

@fragment
fn main(input : FragmentInputs) -> FragmentOutputs {
  let dir = normalize(fragmentInputs.vLocalDir);
  if (dir.y <= 0.005) {
    discard;
  }

  let sunDir = normalize(uniforms.uSunDir);
  let sunDot = dot(dir, sunDir);
  let evo = uniforms.uTime * 0.008;

  let curv = 0.185 * (1.0 - dir.y * 0.30);
  let projDist = 1.0 / (dir.y + curv);
  let worldParallax = uniforms.uCameraPos.xz * 0.0022;

  let cirrusDrift = vec2f(
    uniforms.uCloudOffset.x * 1.45 + uniforms.uCloudOffset.y * 0.18,
    uniforms.uCloudOffset.y * 1.45 - uniforms.uCloudOffset.x * 0.18
  );
  let cirrusUV = (dir.xz * projDist * 1.45 + worldParallax * 0.45) + cirrusDrift;
  let cWarp = vnoise(cirrusUV * 0.8 + vec2f(evo * 0.9, -evo * 0.6));
  let stretchedCirrus = vec2f(
    cirrusUV.x * 1.7 + cirrusUV.y * 0.45,
    cirrusUV.y * 0.52 - cirrusUV.x * 0.2
  ) + vec2f(cWarp * 0.55);
  let cirrusRaw = smoothstep(0.28, 0.74, fbmN(stretchedCirrus));
  let cirrusDetail = vnoise(stretchedCirrus * 3.4 - vec2f(evo * 1.5, 0.0));
  let cirrusAlpha = smoothstep(0.42, 0.84, cirrusRaw * 0.75 + cirrusDetail * 0.25) * 0.42;
  let cirrusCol = mix(vec3f(0.92, 0.95, 1.0), uniforms.uSunTint * 1.08, 0.45 + 0.35 * max(sunDot, 0.0));

  let cumulusUV = dir.xz * projDist * 1.06 + worldParallax + uniforms.uCloudOffset;
  let cumDensity = sampleCumulusDensity(cumulusUV, evo);

  var sunOcclusion : f32 = 0.0;
  let sunStepXZ = sunDir.xz / max(sunDir.y, 0.28);
  ${
    lightMarchSteps > 1
      ? `
  for (var s : i32 = 1; s <= ${lightMarchSteps}; s = s + 1) {
    let stepFrac = f32(s) / f32(${lightMarchSteps});
    let sPos = cumulusUV + sunStepXZ * (0.065 * stepFrac + 0.035);
    sunOcclusion += sampleCumulusDensity(sPos, evo) * (1.15 - stepFrac * 0.35);
  }
  sunOcclusion /= f32(${lightMarchSteps});
  `
      : `
  sunOcclusion = sampleCumulusDensity(cumulusUV + sunStepXZ * 0.085, evo);
  `
  }

  let beer = exp(-sunOcclusion * 1.45);
  let powder = 1.0 - exp(-cumDensity * 2.5);
  let topBias = smoothstep(0.03, 0.55, dir.y);
  let litFactor = clamp(mix(0.32, 1.0, beer) * (0.76 + 0.24 * powder) + (1.0 - cumDensity) * 0.18 * topBias, 0.28, 1.0);

  let deepBase = mix(
    uniforms.uShadowTint * 0.96 + vec3f(0.16, 0.19, 0.25),
    uniforms.uGroundBounce * 0.45 + vec3f(0.36, 0.40, 0.46),
    0.16
  );
  var cloudBody = mix(deepBase, vec3f(0.98, 0.99, 1.0), smoothstep(0.24, 0.76, litFactor));
  cloudBody = mix(cloudBody, uniforms.uSunTint * 1.10, smoothstep(0.66, 1.0, litFactor) * 0.58);

  let silverLining = hgPhase(sunDot, 0.68) * (1.0 - cumDensity * 0.52) * 0.58;
  cloudBody += uniforms.uSunTint * silverLining;

  let cumAlpha = clamp(cumDensity * 0.97, 0.0, 0.96);
  var totalAlpha = clamp(cumAlpha + cirrusAlpha * (1.0 - cumAlpha * 0.85), 0.0, 0.97);
  let horizonFade = smoothstep(0.008, 0.085, dir.y);
  totalAlpha *= horizonFade;
  if (totalAlpha < 0.01) {
    discard;
  }

  var combinedCol = mix(cirrusCol, cloudBody, clamp(cumAlpha / max(totalAlpha, 0.001), 0.0, 1.0));
  let hazeMix = smoothstep(0.012, 0.16, dir.y);
  let horizonTint = mix(uniforms.uHazeColor, uniforms.uSunTint * 0.98, pow(max(sunDot, 0.0001), 4.0) * 0.24);
  combinedCol = mix(horizonTint, combinedCol, hazeMix);
  combinedCol = clamp(
    (combinedCol * (2.51 * combinedCol + vec3f(0.03))) /
      (combinedCol * (2.43 * combinedCol + vec3f(0.59)) + vec3f(0.14)),
    vec3f(0.0),
    vec3f(1.0)
  );

  fragmentOutputs.color = vec4f(combinedCol, totalAlpha);
}
`;
}

const SKY_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vLocalDir;

uniform vec3 uSunDir;
uniform vec3 uZenithColor;
uniform vec3 uMidSkyColor;
uniform vec3 uHorizonColor;
uniform vec3 uHazeColor;
uniform vec3 uGroundBounceColor;
uniform vec3 uSunTint;
uniform float uTime;

// Henyey-Greenstein Mie scattering phase function
float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
}

vec3 acesToneMap(vec3 x) {
  vec3 a = x * (2.51 * x + 0.03);
  vec3 b = x * (2.43 * x + 0.59) + 0.14;
  return clamp(a / b, 0.0, 1.0);
}

void main() {
  vec3 dir = normalize(vLocalDir);
  vec3 sunDir = normalize(uSunDir);
  float h = dir.y;
  float sunDot = dot(dir, sunDir);
  float cosSun = max(sunDot, 0.0);

  // Optical airmass curve: thicker Rayleigh/aerosol scattering near horizon, clear azure zenith
  float upT = clamp(h, 0.0, 1.0);
  float optical = 1.0 - exp(-pow(upT + 0.02, 0.65) * 3.2);
  vec3 skyCol = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.34, optical));
  skyCol = mix(skyCol, uZenithColor, smoothstep(0.32, 0.96, optical));

  // Warm atmospheric scattering toward the sun azimuth along the horizon
  float sunHorizFactor = pow(max(dot(normalize(vec3(dir.x, 0.0, dir.z) + vec3(0.0001)), normalize(vec3(sunDir.x, 0.0, sunDir.z) + vec3(0.0001))), 0.0), 2.5);
  float horizonBand = exp(-abs(h) * 8.5);
  vec3 warmHorizon = mix(uHazeColor, uSunTint * vec3(1.04, 0.98, 0.9), 0.32 * sunHorizFactor);
  skyCol = mix(skyCol, warmHorizon, horizonBand * 0.72);

  // Subtle below-horizon terrain bounce & distance mist
  if (h < 0.0) {
    float belowT = smoothstep(0.0, -0.32, h);
    skyCol = mix(warmHorizon, uGroundBounceColor, belowT);
  }

  // Forward Mie scattering aureole + crisp limb-darkened solar disc
  float mieBroad = hgPhase(sunDot, 0.52) * 0.55;
  float mieTight = hgPhase(sunDot, 0.87) * 0.42;
  float solarCorona = pow(cosSun, 96.0) * 0.55;
  float sunDisc = smoothstep(0.99905, 0.99958, sunDot);
  float sunLimb = smoothstep(0.9985, 0.9993, sunDot) * 0.35;

  // Attenuate sun brightness cleanly below the horizon
  float aboveHoriz = smoothstep(-0.04, 0.06, h);
  vec3 solarLight = uSunTint * (mieBroad + mieTight + solarCorona) * aboveHoriz;
  solarLight += (uSunTint * 1.45 + vec3(0.28, 0.24, 0.16)) * (sunDisc + sunLimb * 0.4) * aboveHoriz;

  vec3 col = skyCol + solarLight;

  // Seamless blend into exact scene fog/haze color right at horizon
  float hazeBand = exp(-abs(h) * 18.0);
  col = mix(col, mix(uHazeColor, uSunTint * 0.98, sunHorizFactor * 0.18), hazeBand * 0.58);

  col = acesToneMap(col * 1.02);
  gl_FragColor = vec4(col, 1.0);
}
`;

const CLOUD_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

function buildCloudFragment(octaves: number, lightMarchSteps: number): string {
  return /* glsl */ `
precision highp float;
varying vec3 vLocalDir;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform vec2 uCloudOffset;
uniform float uTime;
uniform float uWindStrength;
uniform float uCoverage;
uniform vec3 uHazeColor;
uniform vec3 uSunTint;
uniform vec3 uShadowTint;
uniform vec3 uGroundBounce;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmN(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < ${octaves}; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.08 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

// Billowing ridged-turbulence field for puffy cumulus cloud tops
float billowFbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < ${Math.min(octaves, 4)}; i++) {
    float n = vnoise(p);
    float ridge = 1.0 - abs(n * 2.0 - 1.0);
    v += a * (n * 0.55 + ridge * ridge * 0.45);
    p = rot * p * 2.12 + vec2(23.4, 11.9);
    a *= 0.48;
  }
  return v;
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

// Evaluates cumulus optical density at horizontal cloud-plane coordinate p
float sampleCumulusDensity(vec2 p, float evo) {
  vec2 warpA = vec2(
    fbmN(p * 0.52 + vec2(evo, -evo * 0.7)),
    fbmN(p * 0.52 + vec2(5.2 - evo * 0.5, 1.3 + evo))
  );
  vec2 warpedP = p + (warpA - 0.5) * 0.85;
  float baseShape = smoothstep(0.28, 0.72, fbmN(warpedP));
  float puffs = smoothstep(0.26, 0.74, billowFbm(warpedP * 1.85 + vec2(evo * 1.4, evo * 0.8)));
  float raw = baseShape * 0.66 + puffs * 0.34;

  float thresh = 0.68 - uCoverage * 0.54;
  return smoothstep(thresh, thresh + 0.24, raw);
}

void main() {
  vec3 dir = normalize(vLocalDir);
  // Softly fade well below horizon boundary to prevent sharp plane clipping
  if (dir.y <= 0.005) {
    discard;
  }

  vec3 sunDir = normalize(uSunDir);
  float sunDot = dot(dir, sunDir);
  float evo = uTime * 0.008;

  // Curved atmospheric ceiling projection anchored softly in world space
  float curv = 0.185 * (1.0 - dir.y * 0.30);
  float projDist = 1.0 / (dir.y + curv);
  vec2 worldParallax = uCameraPos.xz * 0.0022;

  // ---- LAYER 1: High-Altitude Wispy Cirrus Streaks (moves 1.45x faster with crosswind shear) ----
  vec2 cirrusDrift = vec2(
    uCloudOffset.x * 1.45 + uCloudOffset.y * 0.18,
    uCloudOffset.y * 1.45 - uCloudOffset.x * 0.18
  );
  vec2 cirrusUV = (dir.xz * projDist * 1.45 + worldParallax * 0.45) + cirrusDrift;
  float cWarp = vnoise(cirrusUV * 0.8 + vec2(evo * 0.9, -evo * 0.6));
  vec2 stretchedCirrus = vec2(cirrusUV.x * 1.7 + cirrusUV.y * 0.45, cirrusUV.y * 0.52 - cirrusUV.x * 0.2) + cWarp * 0.55;
  float cirrusRaw = smoothstep(0.28, 0.74, fbmN(stretchedCirrus));
  float cirrusDetail = vnoise(stretchedCirrus * 3.4 - vec2(evo * 1.5, 0.0));
  float cirrusAlpha = smoothstep(0.42, 0.84, cirrusRaw * 0.75 + cirrusDetail * 0.25) * 0.42;
  vec3 cirrusCol = mix(vec3(0.92, 0.95, 1.0), uSunTint * 1.08, 0.45 + 0.35 * max(sunDot, 0.0));

  // ---- LAYER 2: Mid-Altitude Volumetric-Appearance Cumulus Deck ----
  // Scale matches CloudShadowPlugin world coordinate drift
  vec2 cumulusUV = dir.xz * projDist * 1.06 + worldParallax + uCloudOffset;
  float cumDensity = sampleCumulusDensity(cumulusUV, evo);

  // Directional self-shadowing light march toward sun
  float sunOcclusion = 0.0;
  vec2 sunStepXZ = sunDir.xz / max(sunDir.y, 0.28);
  ${
    lightMarchSteps > 1
      ? `
  for (int s = 1; s <= ${lightMarchSteps}; s++) {
    float stepFrac = float(s) / float(${lightMarchSteps});
    vec2 sPos = cumulusUV + sunStepXZ * (0.065 * stepFrac + 0.035);
    sunOcclusion += sampleCumulusDensity(sPos, evo) * (1.15 - stepFrac * 0.35);
  }
  sunOcclusion /= float(${lightMarchSteps});
  `
      : `
  sunOcclusion = sampleCumulusDensity(cumulusUV + sunStepXZ * 0.085, evo);
  `
  }

  // Beer-Lambert optical transmission + powder edge brightening + sky ambient fill
  float beer = exp(-sunOcclusion * 1.45);
  float powder = 1.0 - exp(-cumDensity * 2.5);
  float topBias = smoothstep(0.03, 0.55, dir.y);
  float litFactor = clamp(mix(0.32, 1.0, beer) * (0.76 + 0.24 * powder) + (1.0 - cumDensity) * 0.18 * topBias, 0.28, 1.0);

  // Sunlit cream-white cloud crowns vs airy atmospheric blue-silver undersides (never dark smoke)
  vec3 deepBase = mix(uShadowTint * 0.96 + vec3(0.16, 0.19, 0.25), uGroundBounce * 0.45 + vec3(0.36, 0.40, 0.46), 0.16);
  vec3 cloudBody = mix(deepBase, vec3(0.98, 0.99, 1.0), smoothstep(0.24, 0.76, litFactor));
  cloudBody = mix(cloudBody, uSunTint * 1.10, smoothstep(0.66, 1.0, litFactor) * 0.58);

  // Forward Mie scattering silver-lining around thin cumulus margins near the sun
  float silverLining = hgPhase(sunDot, 0.68) * (1.0 - cumDensity * 0.52) * 0.58;
  cloudBody += uSunTint * silverLining;

  // Combine cirrus behind cumulus
  float cumAlpha = clamp(cumDensity * 0.97, 0.0, 0.96);
  float totalAlpha = clamp(cumAlpha + cirrusAlpha * (1.0 - cumAlpha * 0.85), 0.0, 0.97);

  // Smooth aerial perspective fade right along horizon band (preserves low-angle sky clouds)
  float horizonFade = smoothstep(0.008, 0.085, dir.y);
  totalAlpha *= horizonFade;
  if (totalAlpha < 0.01) {
    discard;
  }

  vec3 combinedCol = mix(cirrusCol, cloudBody, clamp(cumAlpha / max(totalAlpha, 0.001), 0.0, 1.0));
  float hazeMix = smoothstep(0.012, 0.16, dir.y);
  vec3 horizonTint = mix(uHazeColor, uSunTint * 0.98, pow(max(sunDot, 0.0), 4.0) * 0.24);
  combinedCol = mix(horizonTint, combinedCol, hazeMix);
  combinedCol = clamp((combinedCol * (2.51 * combinedCol + 0.03)) / (combinedCol * (2.43 * combinedCol + 0.59) + 0.14), 0.0, 1.0);

  gl_FragColor = vec4(combinedCol, totalAlpha);
}
`;
}

export function computeCloudShadowFactor(elapsedSec: number): number {
  const wave1 = Math.sin(elapsedSec * 0.19) * 0.5 + 0.5;
  const wave2 = Math.cos(elapsedSec * 0.085 + 1.1) * 0.5 + 0.5;
  const cloudCover = wave1 * 0.6 + wave2 * 0.4;
  return 0.89 + (1 - cloudCover) * 0.13;
}

export class ProceduralSky {
  public readonly skyDome: Mesh;
  public readonly cloudDome: Mesh;
  public readonly shadowState: CloudShadowUniformState;
  private readonly skyMat: ShaderMaterial;
  private readonly cloudMat: ShaderMaterial;
  private readonly sunDirToSky: Vector3;
  private cloudOffset = new Vector2(0, 0);

  constructor(
    scene: Scene,
    sunDirectionToSky: Vector3,
    isSoftwareGl: boolean,
    quality: GraphicsQuality = 'high',
    preset: SkyAtmospherePreset = 'forest',
    sharedShadowState?: CloudShadowUniformState,
  ) {
    const palette = ATMOSPHERE_PRESETS[preset];
    this.sunDirToSky = sunDirectionToSky.clone().normalize();

    const useWgsl = scene.getEngine().isWebGPU;
    const shaderLang = useWgsl ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
    const effectiveQuality: GraphicsQuality = isSoftwareGl ? 'low' : quality;
    const segments = effectiveQuality === 'low' ? 18 : effectiveQuality === 'medium' ? 26 : 36;
    const octaves =
      effectiveQuality === 'low'
        ? 3
        : effectiveQuality === 'medium'
          ? 4
          : effectiveQuality === 'ultra'
            ? 6
            : 5;
    const lightMarchSteps =
      effectiveQuality === 'ultra' ? 4 : effectiveQuality === 'high' ? 3 : 1;

    this.shadowState = sharedShadowState ?? createDefaultCloudShadowState(effectiveQuality === 'low');
    this.shadowState.coverage = palette.cloudCoverage;
    this.shadowState.shadowStrength = palette.cloudShadowStrength;
    this.shadowState.lowQuality = effectiveQuality === 'low';
    const sunDenom = Math.max(0.28, this.sunDirToSky.y);
    this.shadowState.sunProjX = this.sunDirToSky.x / sunDenom;
    this.shadowState.sunProjZ = this.sunDirToSky.z / sunDenom;

    this.skyDome = MeshBuilder.CreateSphere(
      'proceduralSkyDome',
      { diameter: 820, segments, sideOrientation: Mesh.BACKSIDE },
      scene,
    );
    this.skyDome.isPickable = false;
    this.skyDome.infiniteDistance = false;

    this.skyMat = new ShaderMaterial(
      'proceduralSkyShader',
      scene,
      {
        vertexSource: useWgsl ? SKY_VERTEX_WGSL : SKY_VERTEX,
        fragmentSource: useWgsl ? SKY_FRAGMENT_WGSL : SKY_FRAGMENT,
      },
      {
        attributes: ['position'],
        uniforms: [
          'worldViewProjection',
          'uSunDir',
          'uZenithColor',
          'uMidSkyColor',
          'uHorizonColor',
          'uHazeColor',
          'uGroundBounceColor',
          'uSunTint',
          'uTime',
        ],
        shaderLanguage: shaderLang,
      },
    );
    this.skyMat.backFaceCulling = false;
    this.skyMat.disableDepthWrite = true;
    this.skyMat.setVector3('uSunDir', this.sunDirToSky);
    this.skyMat.setColor3('uZenithColor', palette.zenith);
    this.skyMat.setColor3('uMidSkyColor', palette.midSky);
    this.skyMat.setColor3('uHorizonColor', palette.horizon);
    this.skyMat.setColor3('uHazeColor', palette.haze);
    this.skyMat.setColor3('uGroundBounceColor', palette.groundBounce);
    this.skyMat.setColor3('uSunTint', palette.sunTint);
    this.skyMat.setFloat('uTime', 0);
    this.skyDome.material = this.skyMat;
    this.skyDome.renderingGroupId = 0;

    // Multi-layer FBM + domain-warped volumetric-appearance cloud canopy inside sky dome
    this.cloudDome = MeshBuilder.CreateSphere(
      'proceduralCloudDome',
      { diameter: 760, segments, sideOrientation: Mesh.BACKSIDE },
      scene,
    );
    this.cloudDome.isPickable = false;

    this.cloudMat = new ShaderMaterial(
      'proceduralCloudShader',
      scene,
      {
        vertexSource: useWgsl ? CLOUD_VERTEX_WGSL : CLOUD_VERTEX,
        fragmentSource: useWgsl
          ? buildCloudFragmentWGSL(octaves, lightMarchSteps)
          : buildCloudFragment(octaves, lightMarchSteps),
      },
      {
        attributes: ['position'],
        uniforms: [
          'worldViewProjection',
          'uSunDir',
          'uCameraPos',
          'uCloudOffset',
          'uTime',
          'uWindStrength',
          'uCoverage',
          'uHazeColor',
          'uSunTint',
          'uShadowTint',
          'uGroundBounce',
        ],
        needAlphaBlending: true,
        shaderLanguage: shaderLang,
      },
    );
    this.cloudMat.backFaceCulling = false;
    this.cloudMat.disableDepthWrite = true;
    this.cloudMat.alphaMode = Engine.ALPHA_COMBINE;
    this.cloudMat.setVector3('uSunDir', this.sunDirToSky);
    this.cloudMat.setVector3('uCameraPos', Vector3.Zero());
    this.cloudMat.setVector2('uCloudOffset', this.cloudOffset);
    this.cloudMat.setFloat('uTime', 0);
    this.cloudMat.setFloat('uWindStrength', 0.6);
    this.cloudMat.setFloat('uCoverage', palette.cloudCoverage);
    this.cloudMat.setColor3('uHazeColor', palette.haze);
    this.cloudMat.setColor3('uSunTint', palette.sunTint);
    this.cloudMat.setColor3('uShadowTint', palette.cloudShadowTint);
    this.cloudMat.setColor3('uGroundBounce', palette.groundBounce);
    this.cloudDome.material = this.cloudMat;
    this.cloudDome.renderingGroupId = 0;
  }

  public update(
    dt: number,
    elapsedSec: number,
    wind: WindSample,
    focusPos: Vector3,
    cameraPos?: Vector3,
  ): void {
    // Anchor sky & cloud spheres exactly at camera position so dome edges/seams are never exposed
    const anchor = cameraPos ?? focusPos;
    this.skyDome.position.set(anchor.x, anchor.y, anchor.z);
    this.cloudDome.position.set(anchor.x, anchor.y, anchor.z);

    // Advance cloud drift along live wind vector (synchronized between sky shader & ground cloud shadows)
    this.cloudOffset.x += wind.velX * dt * 0.036;
    this.cloudOffset.y += wind.velZ * dt * 0.036;

    this.shadowState.offsetX = this.cloudOffset.x;
    this.shadowState.offsetY = this.cloudOffset.y;
    this.shadowState.timeSec = elapsedSec;

    this.skyMat.setFloat('uTime', elapsedSec);
    this.cloudMat.setVector3('uCameraPos', anchor);
    this.cloudMat.setVector2('uCloudOffset', this.cloudOffset);
    this.cloudMat.setFloat('uTime', elapsedSec);
    this.cloudMat.setFloat('uWindStrength', wind.strength);
  }

  public dispose(): void {
    this.cloudDome.dispose();
    this.skyDome.dispose();
    this.cloudMat.dispose();
    this.skyMat.dispose();
  }
}
