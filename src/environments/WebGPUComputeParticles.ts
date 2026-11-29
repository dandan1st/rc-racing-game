import {
  Color4,
  ComputeShader,
  Engine,
  Matrix,
  Mesh,
  Scene,
  ShaderLanguage,
  ShaderMaterial,
  ShaderStore,
  StorageBuffer,
  UniformBuffer,
  Vector3,
  VertexData,
  WebGPUEngine,
} from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';
import type { WindSample } from './WindSystem';
import type { SkyAtmospherePreset } from './ProceduralSky';

export const COMPUTE_PARTICLE_WORKGROUP_SIZE = 64;

export const COMPUTE_SWARM_WGSL = /* wgsl */ `
struct SwarmParticle {
  posLife : vec4f,    // xyz = world position, w = remaining life sec
  velMax : vec4f,     // xyz = velocity, w = max lifetime sec
  colorSeed : vec4f,  // rgb = tint, w = phase/size seed
};

struct SwarmParams {
  simDtTime : vec4f,    // x = dt, y = elapsed, z = count, w = resetFlag
  focusWind : vec4f,    // xyz = focusPos, w = windStrength
  windDirRad : vec4f,   // xz = windVelXZ, y = radius, w = ceilingHeight
  tintBase : vec4f,     // rgba = biome particle color
};

@group(0) @binding(0) var<uniform> params : SwarmParams;
@group(0) @binding(1) var<storage, read_write> particles : array<SwarmParticle>;

fn hash11(p : f32) -> f32 {
  var x = fract(p * 0.1031);
  x *= x + 33.33;
  x *= x + x;
  return fract(x);
}

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid : vec3u) {
  let idx : u32 = gid.x;
  let count : u32 = u32(params.simDtTime.z);
  if (idx >= count) {
    return;
  }

  var p : SwarmParticle = particles[idx];
  let dt : f32 = clamp(params.simDtTime.x, 0.001, 0.05);
  let t : f32 = params.simDtTime.y;
  let fi : f32 = f32(idx);
  let seed : f32 = p.colorSeed.w;

  var pos : vec3f = p.posLife.xyz;
  var life : f32 = p.posLife.w - dt;
  var vel : vec3f = p.velMax.xyz;
  let maxLife : f32 = max(p.velMax.w, 1.5);

  if (params.simDtTime.w > 0.5 || life <= 0.0) {
    let r1 : f32 = hash11(fi * 1.13 + t * 0.37);
    let r2 : f32 = hash11(fi * 2.71 + t * 0.61);
    let r3 : f32 = hash11(fi * 4.19 + t * 0.19);
    let rad : f32 = params.windDirRad.y * sqrt(r1);
    let ang : f32 = r2 * 6.2831853;
    pos = vec3f(
      params.focusWind.x + cos(ang) * rad,
      max(0.35, params.focusWind.y + 0.4 + r3 * params.windDirRad.w),
      params.focusWind.z + sin(ang) * rad,
    );
    vel = vec3f(
      params.windDirRad.x * (0.4 + r1 * 0.6),
      0.12 + (r2 - 0.5) * 0.35,
      params.windDirRad.z * (0.4 + r3 * 0.6),
    );
    life = maxLife * (0.55 + r1 * 0.45);
  } else {
    // 3D curl-like wind swirl + buoyant updraft
    let swirlX : f32 = sin(t * 1.4 + pos.z * 0.35 + seed * 6.28) * 0.48;
    let swirlY : f32 = cos(t * 1.9 + pos.x * 0.41 + seed * 4.71) * 0.24;
    let swirlZ : f32 = cos(t * 1.3 + pos.x * 0.31 - seed * 5.13) * 0.48;
    let targetVel : vec3f = vec3f(
      params.windDirRad.x * 0.85 + swirlX,
      0.06 + swirlY,
      params.windDirRad.z * 0.85 + swirlZ,
    );
    vel = mix(vel, targetVel, clamp(dt * 2.6, 0.0, 1.0));
    pos += vel * dt;

    // Toroidal wrap around moving camera/car focus so swarm density never thins out
    let dx : f32 = pos.x - params.focusWind.x;
    let dz : f32 = pos.z - params.focusWind.z;
    let bound : f32 = params.windDirRad.y;
    if (dx > bound) { pos.x -= bound * 2.0; }
    if (dx < -bound) { pos.x += bound * 2.0; }
    if (dz > bound) { pos.z -= bound * 2.0; }
    if (dz < -bound) { pos.z += bound * 2.0; }
    if (pos.y < 0.25) { pos.y = 0.25 + hash11(fi + t) * 2.0; }
  }

  p.posLife = vec4f(pos, life);
  p.velMax = vec4f(vel, maxLife);
  particles[idx] = p;
}
`;

const SWARM_VERTEX_WGSL = /* wgsl */ `
struct SwarmParticle {
  posLife : vec4f,
  velMax : vec4f,
  colorSeed : vec4f,
};

attribute position : vec3f;
attribute uv : vec2f;
attribute uv2 : vec2f;

uniform viewProjection : mat4x4f;
uniform uCameraRight : vec3f;
uniform uCameraUp : vec3f;
uniform uBaseColor : vec4f;

var<storage, read> particles : array<SwarmParticle>;

varying vCornerUv : vec2f;
varying vParticleColor : vec4f;

@vertex
fn main(input : VertexInputs) -> FragmentInputs {
  let pid : u32 = u32(vertexInputs.uv2.x);
  let p : SwarmParticle = particles[pid];

  let lifeT : f32 = clamp(p.posLife.w / max(p.velMax.w, 0.001), 0.0, 1.0);
  let fade : f32 = sin(lifeT * 3.14159265);
  let size : f32 = (0.045 + p.colorSeed.w * 0.055) * (0.65 + 0.35 * fade);

  let corner : vec2f = vertexInputs.uv * 2.0 - vec2f(1.0);
  let worldPos : vec3f = p.posLife.xyz
    + uniforms.uCameraRight * (corner.x * size)
    + uniforms.uCameraUp * (corner.y * size);

  vertexOutputs.position = uniforms.viewProjection * vec4f(worldPos, 1.0);
  vertexOutputs.vCornerUv = corner;
  vertexOutputs.vParticleColor = vec4f(p.colorSeed.rgb * uniforms.uBaseColor.rgb, uniforms.uBaseColor.a * fade);
}
`;

const SWARM_FRAGMENT_WGSL = /* wgsl */ `
varying vCornerUv : vec2f;
varying vParticleColor : vec4f;

@fragment
fn main(input : FragmentInputs) -> FragmentOutputs {
  let d2 : f32 = dot(fragmentInputs.vCornerUv, fragmentInputs.vCornerUv);
  if (d2 > 1.0) {
    discard;
  }
  let soft : f32 = exp(-d2 * 3.2) * (1.0 - d2);
  let alpha : f32 = fragmentInputs.vParticleColor.a * soft;
  if (alpha < 0.01) {
    discard;
  }
  fragmentOutputs.color = vec4f(fragmentInputs.vParticleColor.rgb, alpha);
}
`;

const SHADER_KEY = 'webgpuComputeSwarm';
if (!ShaderStore.ShadersStoreWGSL[`${SHADER_KEY}VertexShader`]) {
  ShaderStore.ShadersStoreWGSL[`${SHADER_KEY}VertexShader`] = SWARM_VERTEX_WGSL;
}
if (!ShaderStore.ShadersStoreWGSL[`${SHADER_KEY}FragmentShader`]) {
  ShaderStore.ShadersStoreWGSL[`${SHADER_KEY}FragmentShader`] = SWARM_FRAGMENT_WGSL;
}

export function getComputeSwarmParticleCount(quality: GraphicsQuality): number {
  switch (quality) {
    case 'low':
      return 192;
    case 'medium':
      return 320;
    case 'ultra':
      return 768;
    default:
      return 512;
  }
}

export function buildInitialParticleSwarmData(
  count: number,
  preset: SkyAtmospherePreset,
): Float32Array {
  const data = new Float32Array(count * 12);
  for (let i = 0; i < count; i++) {
    const base = i * 12;
    const s1 = ((i * 73 + 17) % 997) / 997;
    const s2 = ((i * 193 + 53) % 991) / 991;
    const maxLife = 2.6 + s1 * 2.8;

    data[base] = (s1 - 0.5) * 32;
    data[base + 1] = 0.6 + s2 * 7.5;
    data[base + 2] = (s2 - 0.5) * 32;
    data[base + 3] = maxLife * (0.2 + s1 * 0.8);

    data[base + 4] = (s1 - 0.5) * 0.5;
    data[base + 5] = 0.08;
    data[base + 6] = (s2 - 0.5) * 0.5;
    data[base + 7] = maxLife;

    if (preset === 'city') {
      data[base + 8] = 0.96;
      data[base + 9] = 0.88;
      data[base + 10] = 0.72;
    } else if (preset === 'school') {
      data[base + 8] = 0.98;
      data[base + 9] = 0.94;
      data[base + 10] = 0.78;
    } else {
      data[base + 8] = 0.88 + s1 * 0.12;
      data[base + 9] = 0.96;
      data[base + 10] = 0.70 + s2 * 0.16;
    }
    data[base + 11] = s1;
  }
  return data;
}

export function resolveParticleCameraBasis(
  scene: Scene,
  camRightOut: Vector3,
  camUpOut: Vector3,
): Matrix | null {
  const camera = scene.activeCamera;
  if (!camera) return null;

  // Force view matrix computation so view.m is guaranteed initialized before scene.render()
  const view = camera.getViewMatrix(true);
  if (!view || !view.m) return null;

  // Keep scene's transform matrix synchronized with the newly updated active camera
  scene.updateTransformMatrix();
  const m = view.m;
  camRightOut.set(m[0], m[4], m[8]);
  camUpOut.set(m[1], m[5], m[9]);
  return scene.getTransformMatrix();
}

/**
 * Pure WebGPU ComputeShader + StorageBuffer atmospheric mote/pollen swarm rendered directly
 * from GPU memory with a WGSL ShaderMaterial (zero CPU update loop, zero GPU-CPU readback).
 */
export class WebGPUComputeParticles {
  public readonly supported: boolean;
  public readonly particleCount: number;
  private readonly mesh: Mesh | null = null;
  private readonly mat: ShaderMaterial | null = null;
  private readonly computeShader: ComputeShader | null = null;
  private readonly storageBuffer: StorageBuffer | null = null;
  private readonly paramsUbo: UniformBuffer | null = null;
  private readonly tintColor: Color4;
  private readonly camRight = new Vector3(1, 0, 0);
  private readonly camUp = new Vector3(0, 1, 0);
  private needsInitReset = 1.0;
  private disposed = false;

  constructor(
    scene: Scene,
    quality: GraphicsQuality,
    preset: SkyAtmospherePreset,
  ) {
    this.particleCount = getComputeSwarmParticleCount(quality);
    const engine = scene.getEngine();
    this.supported = Boolean(engine.isWebGPU && engine.getCaps().supportComputeShaders);

    this.tintColor =
      preset === 'city'
        ? new Color4(0.95, 0.88, 0.76, 0.34)
        : preset === 'school'
          ? new Color4(0.98, 0.94, 0.80, 0.40)
          : new Color4(0.94, 0.98, 0.78, 0.48);

    if (!this.supported) return;

    const webgpuEngine = engine as WebGPUEngine;
    const strideBytes = 48; // 3 x vec4f per particle
    this.storageBuffer = new StorageBuffer(
      webgpuEngine,
      this.particleCount * strideBytes,
      undefined,
      'computeSwarmParticles',
    );
    this.storageBuffer.update(buildInitialParticleSwarmData(this.particleCount, preset));

    this.paramsUbo = new UniformBuffer(engine, undefined, false, 'computeSwarmParamsUBO');
    this.paramsUbo.addUniform('simDtTime', 4);
    this.paramsUbo.addUniform('focusWind', 4);
    this.paramsUbo.addUniform('windDirRad', 4);
    this.paramsUbo.addUniform('tintBase', 4);

    this.computeShader = new ComputeShader(
      'computeSwarmSim',
      engine,
      { computeSource: COMPUTE_SWARM_WGSL },
      {
        bindingsMapping: {
          params: { group: 0, binding: 0 },
          particles: { group: 0, binding: 1 },
        },
      },
    );
    this.computeShader.setUniformBuffer('params', this.paramsUbo);
    this.computeShader.setStorageBuffer('particles', this.storageBuffer);

    // Single merged billboard-quad mesh referencing GPU StorageBuffer indices in uv2.x
    const positions: number[] = [];
    const uvs: number[] = [];
    const uv2s: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < this.particleCount; i++) {
      const vBase = i * 4;
      positions.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      uv2s.push(i, 0, i, 0, i, 0, i, 0);
      indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    }

    const mesh = new Mesh(`computeSwarmMesh_${preset}`, scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.uvs = uvs;
    vd.uvs2 = uv2s;
    vd.indices = indices;
    vd.applyToMesh(mesh);
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.isPickable = false;

    const mat = new ShaderMaterial(
      `computeSwarmMat_${preset}`,
      scene,
      SHADER_KEY,
      {
        attributes: ['position', 'uv', 'uv2'],
        uniforms: ['viewProjection', 'uCameraRight', 'uCameraUp', 'uBaseColor'],
        storageBuffers: ['particles'],
        needAlphaBlending: true,
        shaderLanguage: ShaderLanguage.WGSL,
      },
      false,
    );
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.alphaMode = Engine.ALPHA_ADD;
    mat.setStorageBuffer('particles', this.storageBuffer);
    mat.setVector3('uCameraRight', this.camRight);
    mat.setVector3('uCameraUp', this.camUp);
    mat.setColor4('uBaseColor', this.tintColor);

    mesh.material = mat;
    this.mesh = mesh;
    this.mat = mat;
  }

  public update(
    dt: number,
    elapsedSec: number,
    wind: WindSample,
    focusPos: Vector3,
    scene: Scene,
  ): void {
    if (this.disposed || !this.computeShader || !this.paramsUbo || !this.mat) return;

    const viewProjection = resolveParticleCameraBasis(scene, this.camRight, this.camUp);
    if (!viewProjection) return;

    this.paramsUbo.updateFloat4('simDtTime', dt, elapsedSec, this.particleCount, this.needsInitReset);
    this.paramsUbo.updateFloat4('focusWind', focusPos.x, focusPos.y, focusPos.z, wind.strength);
    this.paramsUbo.updateFloat4('windDirRad', wind.velX, 24.0, wind.velZ, 8.5);
    this.paramsUbo.updateFloat4(
      'tintBase',
      this.tintColor.r,
      this.tintColor.g,
      this.tintColor.b,
      this.tintColor.a,
    );
    this.paramsUbo.update();

    if (this.computeShader.isReady()) {
      const workgroups = Math.ceil(this.particleCount / COMPUTE_PARTICLE_WORKGROUP_SIZE);
      this.computeShader.dispatch(workgroups, 1, 1);
      this.needsInitReset = 0.0;
    }

    this.mat.setMatrix('viewProjection', viewProjection);
    this.mat.setVector3('uCameraRight', this.camRight);
    this.mat.setVector3('uCameraUp', this.camUp);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh?.dispose();
    this.mat?.dispose();
    this.paramsUbo?.dispose();
    this.storageBuffer?.dispose();
  }
}
