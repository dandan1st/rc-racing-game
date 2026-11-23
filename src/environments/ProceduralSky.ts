import {
  Color3,
  Engine,
  Mesh,
  MeshBuilder,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
} from '@babylonjs/core';
import type { WindSample } from './WindSystem';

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
uniform vec3 uGroundBounceColor;
uniform float uTime;

void main() {
  vec3 dir = normalize(vLocalDir);
  float h = dir.y;

  // Rayleigh sky gradient from bright horizon up to rich azure zenith
  float upT = clamp(h, 0.0, 1.0);
  vec3 skyCol = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.28, upT));
  skyCol = mix(skyCol, uZenithColor, smoothstep(0.2, 0.85, upT));

  // Warm atmospheric horizon band + woodland ground bounce below horizon
  float horizonBand = exp(-abs(h) * 7.5);
  skyCol = mix(skyCol, uHorizonColor * vec3(1.07, 1.03, 0.96), horizonBand * 0.5);
  if (h < 0.0) {
    skyCol = mix(uHorizonColor, uGroundBounceColor, smoothstep(0.0, -0.35, h));
  }

  // Sun disc + Mie scattering glow + solar corona
  float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
  float mieGlow = pow(sunDot, 4.5) * 0.3 + pow(sunDot, 24.0) * 0.52;
  float sunDisc = smoothstep(0.9985, 0.9995, sunDot);
  float sunCorona = pow(sunDot, 140.0) * 0.9;
  float sunHorizGlow = pow(sunDot, 2.2) * exp(-max(h, 0.0) * 3.8) * 0.28;

  vec3 sunTint = vec3(1.0, 0.94, 0.8);
  vec3 col = skyCol + sunTint * (mieGlow + sunCorona + sunHorizGlow) + vec3(1.35, 1.24, 1.02) * sunDisc;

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

function buildCloudFragment(octaves: number): string {
  return /* glsl */ `
precision highp float;
varying vec3 vLocalDir;
uniform vec3 uSunDir;
uniform vec2 uCloudOffset;
uniform float uTime;
uniform float uWindStrength;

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

void main() {
  vec3 dir = normalize(vLocalDir);
  if (dir.y <= 0.015) {
    discard;
  }

  // Project dome ray onto curved atmospheric cloud ceiling
  float projHeight = 1.0 / (dir.y + 0.16);
  vec2 skyUV = dir.xz * projHeight * 1.1;

  vec2 driftA = uCloudOffset * 0.6;
  float warp = fbmN(skyUV * 0.65 + driftA * 0.4);
  float baseShape = fbmN(skyUV * 0.92 + driftA + vec2(warp * 0.55, -warp * 0.4));
  float detail = vnoise(skyUV * 2.6 + driftA * 1.4 + vec2(uTime * 0.01));

  // Crisp sunlit cumulus patches with clear blue sky openings between clouds
  float density = baseShape * 0.78 + detail * 0.22;
  float cloudMask = smoothstep(0.51, 0.76, density);

  float cirrus = vnoise(vec2(skyUV.x * 1.5 + skyUV.y * 0.35, skyUV.y * 0.7) + driftA * 0.5);
  float cirrusMask = smoothstep(0.62, 0.86, cirrus) * 0.26;

  float totalAlpha = clamp(cloudMask + cirrusMask * (1.0 - cloudMask * 0.6), 0.0, 0.95);
  float horizonFade = smoothstep(0.02, 0.22, dir.y);
  totalAlpha *= horizonFade;
  if (totalAlpha < 0.02) {
    discard;
  }

  // Directional self-shadowing: bright cream-white sunlit cloud tops, soft blue-slate undersides
  vec3 sunDir = normalize(uSunDir);
  float densityTowardSun = fbmN((skyUV + sunDir.xz * 0.13) * 0.92 + driftA + vec2(warp * 0.55, -warp * 0.4));
  float litTop = clamp(1.0 - (densityTowardSun - baseShape) * 3.2, 0.3, 1.0);
  float thickness = clamp((density - 0.5) * 2.5, 0.0, 1.0);

  vec3 shadowBase = vec3(0.72, 0.80, 0.89);
  vec3 midCloud = vec3(0.96, 0.97, 0.99);
  vec3 sunlitRim = vec3(1.06, 1.02, 0.96);

  vec3 cloudCol = mix(shadowBase, midCloud, smoothstep(0.28, 0.82, litTop) * (1.0 - thickness * 0.22));
  cloudCol = mix(cloudCol, sunlitRim, smoothstep(0.58, 0.95, litTop) * 0.65);

  // Forward Mie silver-lining near the sun
  float sunDot = max(dot(dir, sunDir), 0.0);
  cloudCol += vec3(1.0, 0.95, 0.84) * pow(sunDot, 7.0) * 0.36;

  // Gentle blend into horizon mist
  vec3 horizonHaze = vec3(0.78, 0.87, 0.91);
  cloudCol = mix(horizonHaze, cloudCol, smoothstep(0.02, 0.28, dir.y));

  gl_FragColor = vec4(cloudCol, totalAlpha);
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
  private readonly skyMat: ShaderMaterial;
  private readonly cloudMat: ShaderMaterial;
  private cloudOffset = new Vector2(0, 0);

  constructor(scene: Scene, sunDirectionToSky: Vector3, isSoftwareGl: boolean) {
    const segments = isSoftwareGl ? 16 : 28;

    this.skyDome = MeshBuilder.CreateSphere(
      'forestSkyDome',
      { diameter: 780, segments, sideOrientation: Mesh.BACKSIDE },
      scene,
    );
    this.skyDome.isPickable = false;
    this.skyDome.infiniteDistance = false;

    this.skyMat = new ShaderMaterial(
      'proceduralSkyShader',
      scene,
      { vertexSource: SKY_VERTEX, fragmentSource: SKY_FRAGMENT },
      {
        attributes: ['position'],
        uniforms: [
          'worldViewProjection',
          'uSunDir',
          'uZenithColor',
          'uMidSkyColor',
          'uHorizonColor',
          'uGroundBounceColor',
          'uTime',
        ],
      },
    );
    this.skyMat.backFaceCulling = false;
    this.skyMat.disableDepthWrite = true;
    this.skyMat.setVector3('uSunDir', sunDirectionToSky.clone().normalize());
    this.skyMat.setColor3('uZenithColor', new Color3(0.14, 0.42, 0.78));
    this.skyMat.setColor3('uMidSkyColor', new Color3(0.42, 0.71, 0.94));
    this.skyMat.setColor3('uHorizonColor', new Color3(0.78, 0.88, 0.92));
    this.skyMat.setColor3('uGroundBounceColor', new Color3(0.35, 0.46, 0.31));
    this.skyMat.setFloat('uTime', 0);
    this.skyDome.material = this.skyMat;
    this.skyDome.renderingGroupId = 0;

    // Volumetric-looking drifting FBM cloud canopy inside sky dome
    this.cloudDome = MeshBuilder.CreateSphere(
      'forestCloudDome',
      { diameter: 710, segments, sideOrientation: Mesh.BACKSIDE },
      scene,
    );
    this.cloudDome.isPickable = false;

    this.cloudMat = new ShaderMaterial(
      'proceduralCloudShader',
      scene,
      { vertexSource: CLOUD_VERTEX, fragmentSource: buildCloudFragment(isSoftwareGl ? 2 : 4) },
      {
        attributes: ['position'],
        uniforms: ['worldViewProjection', 'uSunDir', 'uCloudOffset', 'uTime', 'uWindStrength'],
        needAlphaBlending: true,
      },
    );
    this.cloudMat.backFaceCulling = false;
    this.cloudMat.disableDepthWrite = true;
    this.cloudMat.alphaMode = Engine.ALPHA_COMBINE;
    this.cloudMat.setVector3('uSunDir', sunDirectionToSky.clone().normalize());
    this.cloudMat.setVector2('uCloudOffset', this.cloudOffset);
    this.cloudMat.setFloat('uTime', 0);
    this.cloudMat.setFloat('uWindStrength', 0.6);
    this.cloudDome.material = this.cloudMat;
    this.cloudDome.renderingGroupId = 0;
  }

  public update(dt: number, elapsedSec: number, wind: WindSample, focusPos: Vector3): void {
    this.skyDome.position.set(focusPos.x, 0, focusPos.z);
    this.cloudDome.position.set(focusPos.x, 0, focusPos.z);

    this.cloudOffset.x += wind.velX * dt * 0.032;
    this.cloudOffset.y += wind.velZ * dt * 0.032;

    this.skyMat.setFloat('uTime', elapsedSec);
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
