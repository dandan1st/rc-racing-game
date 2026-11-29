import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
  ShaderLanguage,
  SubMesh,
  UniformBuffer,
} from '@babylonjs/core';

export interface CloudShadowUniformState {
  offsetX: number;
  offsetY: number;
  sunProjX: number;
  sunProjZ: number;
  timeSec: number;
  coverage: number;
  shadowStrength: number;
  lowQuality: boolean;
}

export function createDefaultCloudShadowState(lowQuality = false): CloudShadowUniformState {
  return {
    offsetX: 0,
    offsetY: 0,
    sunProjX: 0.58,
    sunProjZ: 0.54,
    timeSec: 0,
    coverage: 0.48,
    shadowStrength: 0.46,
    lowQuality,
  };
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function csHash21Cpu(px: number, py: number): number {
  let x = fract(px * 123.34);
  let y = fract(py * 456.21);
  const d = x * (x + 45.32) + y * (y + 45.32);
  x += d;
  y += d;
  return fract(x * y);
}

function csNoiseCpu(px: number, py: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = csHash21Cpu(ix, iy);
  const b = csHash21Cpu(ix + 1, iy);
  const c = csHash21Cpu(ix, iy + 1);
  const d = csHash21Cpu(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function csFbmCpu(px: number, py: number, octaves: number): number {
  let v = 0;
  let a = 0.54;
  let x = px;
  let y = py;
  for (let i = 0; i < octaves; i++) {
    v += a * csNoiseCpu(x, y);
    const nx = (0.8 * x - 0.6 * y) * 2.08 + 17.1;
    const ny = (0.6 * x + 0.8 * y) * 2.08 + 31.7;
    x = nx;
    y = ny;
    a *= 0.5;
  }
  return v;
}

/**
 * Pure CPU mirror of the GPU cloud-shadow field at world coordinate (worldX, worldZ).
 * Returns light transmittance in [1 - shadowStrength .. 1.0].
 */
export function computeCloudShadowAt(
  worldX: number,
  worldZ: number,
  state: Readonly<CloudShadowUniformState>,
): number {
  const px = worldX * 0.0115 + state.sunProjX * 0.36 + state.offsetX;
  const pz = worldZ * 0.0115 + state.sunProjZ * 0.36 + state.offsetY;

  const warp = csFbmCpu(px * 0.52 + state.timeSec * 0.004, pz * 0.52 - state.timeSec * 0.003, 2);
  const raw = csFbmCpu(px + warp * 0.65, pz - warp * 0.48, 3);
  const stretched = smoothstep(0.28, 0.72, raw);
  const threshold = 0.68 - state.coverage * 0.54;
  const mask = smoothstep(threshold, threshold + 0.24, stretched);

  return 1.0 - mask * state.shadowStrength;
}

/**
 * Shared GLSL helper snippet retained for NullEngine compatibility.
 */
export const CLOUD_SHADOW_GLSL = /* glsl */ `
float csHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float csVNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(csHash21(i), csHash21(i + vec2(1.0, 0.0)), u.x),
    mix(csHash21(i + vec2(0.0, 1.0)), csHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float csFbm(vec2 p, float lowQual) {
  float v = 0.0;
  float a = 0.54;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  v += a * csVNoise(p);
  p = rot * p * 2.08 + vec2(17.1, 31.7);
  a *= 0.5;
  v += a * csVNoise(p);
  if (lowQual < 0.5) {
    p = rot * p * 2.08 + vec2(17.1, 31.7);
    a *= 0.5;
    v += a * csVNoise(p);
  }
  return v;
}

float csSampleCloudMask(vec3 worldPos, vec4 csOffsetSun, vec4 csParams) {
  vec2 p = worldPos.xz * 0.0115 + csOffsetSun.zw * 0.36 + csOffsetSun.xy;
  float t = csParams.x;
  float coverage = csParams.y;
  float lowQual = csParams.w;

  float warp = csFbm(p * 0.52 + vec2(t * 0.004, -t * 0.003), 1.0);
  float raw = csFbm(p + vec2(warp * 0.65, -warp * 0.48), lowQual);
  float stretched = smoothstep(0.28, 0.72, raw);
  float thresh = 0.68 - coverage * 0.54;
  return smoothstep(thresh, thresh + 0.24, stretched);
}
`;

/**
 * Shared WGSL helper snippet included in CloudShadowPlugin, GrassBladePlugin, and WaterSystem
 * so cloud shadows on terrain, track, grass, water, and trees move coherently in lockstep
 * with the sky dome's drifting cumulus deck under WebGPU.
 */
export const CLOUD_SHADOW_WGSL = /* wgsl */ `
fn csHash21(pin: vec2f) -> f32 {
  var p = fract(pin * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + vec2f(45.32)));
  return fract(p.x * p.y);
}

fn csVNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2f(3.0) - 2.0 * f);
  return mix(
    mix(csHash21(i), csHash21(i + vec2f(1.0, 0.0)), u.x),
    mix(csHash21(i + vec2f(0.0, 1.0)), csHash21(i + vec2f(1.0, 1.0)), u.x),
    u.y
  );
}

fn csFbm(pin: vec2f, lowQual: f32) -> f32 {
  var p = pin;
  var v: f32 = 0.0;
  var a: f32 = 0.54;
  let rot = mat2x2f(0.80, -0.60, 0.60, 0.80);
  v += a * csVNoise(p);
  p = rot * p * 2.08 + vec2f(17.1, 31.7);
  a *= 0.5;
  v += a * csVNoise(p);
  if (lowQual < 0.5) {
    p = rot * p * 2.08 + vec2f(17.1, 31.7);
    a *= 0.5;
    v += a * csVNoise(p);
  }
  return v;
}

fn csSampleCloudMask(worldPos: vec3f, csOffsetSun: vec4f, csParams: vec4f) -> f32 {
  let p = worldPos.xz * 0.0115 + csOffsetSun.zw * 0.36 + csOffsetSun.xy;
  let t = csParams.x;
  let coverage = csParams.y;
  let lowQual = csParams.w;

  let warp = csFbm(p * 0.52 + vec2f(t * 0.004, -t * 0.003), 1.0);
  let raw = csFbm(p + vec2f(warp * 0.65, -warp * 0.48), lowQual);
  let stretched = smoothstep(0.28, 0.72, raw);
  let thresh = 0.68 - coverage * 0.54;
  return smoothstep(thresh, thresh + 0.24, stretched);
}
`;

/**
 * MaterialPluginBase that projects synchronized, wind-driven moving cumulus cloud shadows
 * onto terrain, road surfaces, wooden bridges, rocks, buildings, and forest vegetation.
 */
export class CloudShadowPlugin extends MaterialPluginBase {
  private readonly state: CloudShadowUniformState;
  private readonly weight: number;
  private enabled = true;

  constructor(
    material: Material,
    state: CloudShadowUniformState,
    weight = 1.0,
  ) {
    super(material, 'CloudShadowPlugin', 220, { CLOUDSHADOW: false }, true, true);
    this.state = state;
    this.weight = weight;
  }

  public override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.WGSL || shaderLanguage === ShaderLanguage.GLSL;
  }

  public override getClassName(): string {
    return 'CloudShadowPlugin';
  }

  public override collectDefines(defines: { [name: string]: { type: string; default: any } }): void {
    defines['CLOUDSHADOW'] = { type: 'boolean', default: false };
  }

  public override prepareDefines(defines: MaterialDefines): void {
    defines['CLOUDSHADOW'] = this.enabled;
  }

  public override getUniforms(): {
    ubo?: Array<{ name: string; size: number; type: string }>;
  } {
    return {
      ubo: [
        { name: 'uCsOffsetSun', size: 4, type: 'vec4' },
        { name: 'uCsParams', size: 4, type: 'vec4' },
      ],
    };
  }

  public override bindForSubMesh(
    uniformBuffer: UniformBuffer,
    _scene: Scene,
    _engine: any,
    _subMesh: SubMesh,
  ): void {
    if (!this.enabled) return;
    uniformBuffer.updateFloat4(
      'uCsOffsetSun',
      this.state.offsetX,
      this.state.offsetY,
      this.state.sunProjX,
      this.state.sunProjZ,
    );
    uniformBuffer.updateFloat4(
      'uCsParams',
      this.state.timeSec,
      this.state.coverage,
      this.state.shadowStrength * this.weight,
      this.state.lowQuality ? 1.0 : 0.0,
    );
  }

  public override getCustomCode(
    shaderType: string,
    shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL,
  ): { [pointName: string]: string } | null {
    if (shaderLanguage === ShaderLanguage.WGSL) {
      if (shaderType === 'vertex') {
        return {
          CUSTOM_VERTEX_DEFINITIONS: /* wgsl */ `
            #ifdef CLOUDSHADOW
              varying vCsWorldPos: vec3f;
            #endif
          `,
          CUSTOM_VERTEX_UPDATE_WORLDPOS: /* wgsl */ `
            #ifdef CLOUDSHADOW
              vertexOutputs.vCsWorldPos = worldPos.xyz;
            #endif
          `,
        };
      }

      if (shaderType === 'fragment') {
        return {
          CUSTOM_FRAGMENT_DEFINITIONS: /* wgsl */ `
            #ifdef CLOUDSHADOW
              varying vCsWorldPos: vec3f;
              ${CLOUD_SHADOW_WGSL}
            #endif
          `,
          CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* wgsl */ `
            #ifdef CLOUDSHADOW
              let csMask: f32 = csSampleCloudMask(fragmentInputs.vCsWorldPos, uniforms.uCsOffsetSun, uniforms.uCsParams);
              let csStrength: f32 = clamp(csMask * uniforms.uCsParams.z * 0.52, 0.0, 0.36);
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
          #ifdef CLOUDSHADOW
            varying vec3 vCsWorldPos;
          #endif
        `,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: /* glsl */ `
          #ifdef CLOUDSHADOW
            vCsWorldPos = worldPos.xyz;
          #endif
        `,
      };
    }

    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: /* glsl */ `
          #ifdef CLOUDSHADOW
            varying vec3 vCsWorldPos;
            ${CLOUD_SHADOW_GLSL}
          #endif
        `,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* glsl */ `
          #ifdef CLOUDSHADOW
            float csMask = csSampleCloudMask(vCsWorldPos, uCsOffsetSun, uCsParams);
            float csStrength = clamp(csMask * uCsParams.z * 0.52, 0.0, 0.36);
            surfaceAlbedo *= mix(vec3(1.0), vec3(0.72, 0.78, 0.90), csStrength);
          #endif
        `,
      };
    }

    return null;
  }
}
