import {
  ComputeShader,
  Constants,
  RawTexture,
  Scene,
  StorageBuffer,
  Texture,
  UniformBuffer,
  WebGPUEngine,
} from '@babylonjs/core';

export const WAKE_FIELD_SIZE = 256;
export const WAKE_FIELD_MIN_X = -190.0;
export const WAKE_FIELD_MIN_Z = -160.0;
export const WAKE_FIELD_SPAN = 416.0; // Covers [-190..226] x [-160..256] (~1.62m per texel, smooth bilinear sampling)

export interface ComputeVehicleWakeInput {
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  slip: number;
  grounded: boolean;
  wetnessCarry?: number;
}

export const WAKE_FIELD_COMPUTE_WGSL = /* wgsl */ `
struct WakeParams {
  simInfo : vec4f,     // x = dt, y = elapsedSec, z = worldMinX, w = worldMinZ
  gridInfo : vec4f,    // x = invSpan, y = fieldSize, z = cellSizeMeters, w = clearFlag
  carPos : array<vec4f, 4>,   // xy = worldXZ, zw = forwardDirXZ
  carKin : array<vec4f, 4>,   // x = speed, y = slip, z = grounded(0/1), w = wetnessCarry
};

@group(0) @binding(0) var<uniform> params : WakeParams;
@group(0) @binding(1) var<storage, read_write> fieldState : array<vec4f>;
@group(0) @binding(2) var outTex : texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid : vec3u) {
  let size : u32 = u32(params.gridInfo.y);
  if (gid.x >= size || gid.y >= size) {
    return;
  }

  let idx : u32 = gid.y * size + gid.x;
  var prev : vec4f = fieldState[idx];
  if (params.gridInfo.w > 0.5) {
    prev = vec4f(0.0);
  }

  let dt : f32 = clamp(params.simInfo.x, 0.0, 0.1);
  // Exponential persistence: r = tire compression/rut, g = grass wake bend, b = wet tire track moisture, a = wash direction encode
  var rut : f32 = prev.r * exp(-dt * 0.14);
  var grassBend : f32 = prev.g * exp(-dt * 0.28);
  var wetness : f32 = prev.b * exp(-dt * 0.20);
  var dirSum : vec2f = vec2f(0.0);

  let uv : vec2f = (vec2f(f32(gid.x), f32(gid.y)) + vec2f(0.5)) / params.gridInfo.y;
  let invSpan : f32 = params.gridInfo.x;
  let worldSpan : f32 = 1.0 / max(invSpan, 0.0001);
  let wx : f32 = params.simInfo.z + uv.x * worldSpan;
  let wz : f32 = params.simInfo.w + uv.y * worldSpan;
  let cellPos : vec2f = vec2f(wx, wz);

  for (var i : i32 = 0; i < 4; i = i + 1) {
    let cp : vec4f = params.carPos[i];
    let ck : vec4f = params.carKin[i];
    let grounded : f32 = ck.z;
    if (grounded > 0.5) {
      let fwd : vec2f = cp.zw;
      let right : vec2f = vec2f(-fwd.y, fwd.x);
      let rel : vec2f = cellPos - cp.xy;
      let along : f32 = dot(rel, fwd);
      let across : f32 = dot(rel, right);

      // Left & right tire track lanes (+/-0.68m) across wheelbase
      let axL : f32 = (across + 0.68) / 0.85;
      let axR : f32 = (across - 0.68) / 0.85;
      let az : f32 = along / 1.35;
      let tireMaskL : f32 = exp(-(axL * axL + az * az));
      let tireMaskR : f32 = exp(-(axR * axR + az * az));
      let tireMask : f32 = clamp(tireMaskL + tireMaskR, 0.0, 1.0);

      let speedFactor : f32 = clamp(ck.x / 18.0, 0.15, 1.0);
      let slipBoost : f32 = clamp(ck.y * 1.4, 0.0, 0.9);
      let imprint : f32 = tireMask * (0.28 + 0.52 * speedFactor + 0.45 * slipBoost);
      rut = max(rut, clamp(rut + imprint * (dt * 12.0 + 0.18), 0.0, 1.0));

      // Broader aerodynamic + chassis grass flattening wake behind car
      let hullDist : f32 = length(vec2f(across / 1.55, (along + 0.25) / 2.25));
      let wakeMask : f32 = 1.0 - smoothstep(0.45, 1.45, hullDist);
      grassBend = max(grassBend, clamp(wakeMask * (0.55 + 0.45 * speedFactor), 0.0, 1.0));
      dirSum += fwd * wakeMask;

      if (ck.w > 0.01) {
        wetness = max(wetness, tireMask * ck.w);
      }
    }
  }

  let dirLen : f32 = length(dirSum);
  var encAngle : f32 = prev.a;
  if (dirLen > 0.01) {
    let nd : vec2f = dirSum / dirLen;
    encAngle = atan2(nd.y, nd.x) / 6.2831853 + 0.5;
  }

  let nextState : vec4f = vec4f(rut, grassBend, wetness, clamp(encAngle, 0.0, 1.0));
  fieldState[idx] = nextState;
  textureStore(outTex, vec2i(gid.xy), clamp(nextState, vec4f(0.0), vec4f(1.0)));
}
`;

export function packComputeVehiclesPayload(
  vehicles: ReadonlyArray<ComputeVehicleWakeInput>,
  carPosOut: Float32Array,
  carKinOut: Float32Array,
): void {
  for (let i = 0; i < 4; i++) {
    const base = i * 4;
    if (i < vehicles.length) {
      const v = vehicles[i];
      const len = Math.hypot(v.dirX, v.dirZ) || 1;
      carPosOut[base] = v.x;
      carPosOut[base + 1] = v.z;
      carPosOut[base + 2] = v.dirX / len;
      carPosOut[base + 3] = v.dirZ / len;

      carKinOut[base] = v.speed;
      carKinOut[base + 1] = v.slip;
      carKinOut[base + 2] = v.grounded ? 1.0 : 0.0;
      carKinOut[base + 3] = v.wetnessCarry ?? 0.0;
    } else {
      carPosOut[base] = 0;
      carPosOut[base + 1] = 0;
      carPosOut[base + 2] = 0;
      carPosOut[base + 3] = 1;

      carKinOut[base] = 0;
      carKinOut[base + 1] = 0;
      carKinOut[base + 2] = 0;
      carKinOut[base + 3] = 0;
    }
  }
}

const sceneComputeFields = new WeakMap<Scene, WebGPUComputeField>();

export function registerSceneComputeField(scene: Scene, field: WebGPUComputeField): void {
  sceneComputeFields.set(scene, field);
}

export function getSceneComputeField(scene: Scene): WebGPUComputeField | null {
  return sceneComputeFields.get(scene) ?? null;
}

/**
 * Persistent WebGPU ComputeShader + StorageBuffer surface disturbance field.
 * Updates tire ruts, wet tire sheen trails, and persistent grass wake flattening purely on the GPU
 * with zero per-frame CPU-GPU readbacks.
 */
export class WebGPUComputeField {
  public readonly supported: boolean;
  public readonly texture: RawTexture;
  private readonly computeShader: ComputeShader | null = null;
  private readonly stateBuffer: StorageBuffer | null = null;
  private readonly paramsUbo: UniformBuffer | null = null;
  private readonly carPosScratch = new Float32Array(16);
  private readonly carKinScratch = new Float32Array(16);
  private needsClear = 1.0;
  private disposed = false;

  constructor(scene: Scene) {
    const engine = scene.getEngine();
    const hasCompute = Boolean(engine.isWebGPU && engine.getCaps().supportComputeShaders);
    this.supported = hasCompute;

    if (hasCompute) {
      this.texture = RawTexture.CreateRGBAStorageTexture(
        null,
        WAKE_FIELD_SIZE,
        WAKE_FIELD_SIZE,
        scene,
        false,
        false,
        Texture.BILINEAR_SAMPLINGMODE,
        Constants.TEXTURETYPE_UNSIGNED_BYTE,
      );
      this.texture.name = 'webgpuComputeWakeFieldTex';
      this.texture.wrapU = Texture.CLAMP_ADDRESSMODE;
      this.texture.wrapV = Texture.CLAMP_ADDRESSMODE;

      const webgpuEngine = engine as WebGPUEngine;
      const cellBytes = 16; // vec4<f32>
      this.stateBuffer = new StorageBuffer(
        webgpuEngine,
        WAKE_FIELD_SIZE * WAKE_FIELD_SIZE * cellBytes,
        undefined,
        'wakeFieldStateStorage',
      );
      this.stateBuffer.clear();

      this.paramsUbo = new UniformBuffer(engine, undefined, false, 'wakeFieldParamsUBO');
      this.paramsUbo.addUniform('simInfo', 4);
      this.paramsUbo.addUniform('gridInfo', 4);
      this.paramsUbo.addUniform('carPos', 4, 4);
      this.paramsUbo.addUniform('carKin', 4, 4);

      this.computeShader = new ComputeShader(
        'wakeFieldCompute',
        engine,
        { computeSource: WAKE_FIELD_COMPUTE_WGSL },
        {
          bindingsMapping: {
            params: { group: 0, binding: 0 },
            fieldState: { group: 0, binding: 1 },
            outTex: { group: 0, binding: 2 },
          },
        },
      );
      this.computeShader.setUniformBuffer('params', this.paramsUbo);
      this.computeShader.setStorageBuffer('fieldState', this.stateBuffer);
      this.computeShader.setStorageTexture('outTex', this.texture);
    } else {
      // Headless NullEngine fallback texture (zero GPU work in Node tests)
      const zeroData = new Uint8Array([0, 0, 0, 128]);
      this.texture = RawTexture.CreateRGBATexture(
        zeroData,
        1,
        1,
        scene,
        false,
        false,
        Texture.BILINEAR_SAMPLINGMODE,
      );
    }
  }

  public reset(): void {
    this.needsClear = 1.0;
    if (this.stateBuffer) {
      this.stateBuffer.clear();
    }
  }

  public update(
    dt: number,
    elapsedSec: number,
    vehicles: ReadonlyArray<ComputeVehicleWakeInput>,
  ): void {
    if (this.disposed || !this.computeShader || !this.paramsUbo) return;

    packComputeVehiclesPayload(vehicles, this.carPosScratch, this.carKinScratch);

    this.paramsUbo.updateFloat4('simInfo', dt, elapsedSec, WAKE_FIELD_MIN_X, WAKE_FIELD_MIN_Z);
    this.paramsUbo.updateFloat4(
      'gridInfo',
      1.0 / WAKE_FIELD_SPAN,
      WAKE_FIELD_SIZE,
      WAKE_FIELD_SPAN / WAKE_FIELD_SIZE,
      this.needsClear,
    );
    this.paramsUbo.updateFloatArray('carPos', this.carPosScratch);
    this.paramsUbo.updateFloatArray('carKin', this.carKinScratch);
    this.paramsUbo.update();
    this.needsClear = 0.0;

    if (this.computeShader.isReady()) {
      const wg = Math.ceil(WAKE_FIELD_SIZE / 8);
      this.computeShader.dispatch(wg, wg, 1);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.paramsUbo?.dispose();
    this.stateBuffer?.dispose();
    this.texture.dispose();
  }
}
