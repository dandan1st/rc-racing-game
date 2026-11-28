import {
  Color3,
  Material,
  Mesh,
  Scene,
  StandardMaterial,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { evaluateForestTerrainHeight } from '../environments/TerrainGenerator';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { SurfaceType, VehiclePhysicsState } from '../types/game';

export const WET_TIRE_DURATION_SEC = 2.5;
export const SKID_TELEPORT_DIST_SQ = 4.0;

export interface SkidMarkAppearance {
  emit: boolean;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

export function getSkidMarkSegmentCapacity(isSoftwareGl: boolean): number {
  return isSoftwareGl ? 160 : 480;
}

/**
 * Pure calculation deciding whether a grounded moving vehicle emits tire tracks
 * and what color/alpha those tracks have based on surface, slip, and wet-tire state.
 */
export function computeSkidMarkAppearance(
  state: Pick<VehiclePhysicsState, 'grounded' | 'speed' | 'slipRatio' | 'currentSurface'>,
  wetTireTimerSec: number,
): SkidMarkAppearance {
  if (!state.grounded || state.speed <= 1.8) {
    return { emit: false, r: 0, g: 0, b: 0, alpha: 0 };
  }

  const surf: SurfaceType = state.currentSurface;
  const slipping = state.slipRatio > 0.14;
  const isLooseOrSoftSurface =
    surf === 'dirt' || surf === 'mud' || surf === 'gravel' || surf === 'grass';
  const wetRatio = Math.max(0, Math.min(1, wetTireTimerSec / WET_TIRE_DURATION_SEC));
  const isWetStreak = wetRatio > 0.02;

  if (!slipping && !isLooseOrSoftSurface && !isWetStreak) {
    return { emit: false, r: 0, g: 0, b: 0, alpha: 0 };
  }

  const slipIntensity = Math.max(0, Math.min(1, (state.slipRatio - 0.14) / 0.55));

  let r = 0.08;
  let g = 0.08;
  let b = 0.09;
  let alpha = 0.42 + slipIntensity * 0.36;

  if (surf === 'asphalt' || surf === 'concrete' || surf === 'wood') {
    // Dark rubber on paved/wooden surfaces, transitioning smoothly from glossy wet streak after puddles
    r = 0.08;
    g = 0.08;
    b = 0.09;
    alpha = slipping ? 0.42 + slipIntensity * 0.38 : 0;
    if (isWetStreak) {
      const wetAlpha = wetRatio * 0.54;
      r = r * (1 - wetRatio * 0.35) + 0.05 * wetRatio * 0.35;
      g = g * (1 - wetRatio * 0.35) + 0.06 * wetRatio * 0.35;
      b = b * (1 - wetRatio * 0.35) + 0.075 * wetRatio * 0.35;
      alpha = Math.max(alpha, wetAlpha);
    }
  } else if (surf === 'mud') {
    // Dark wet mud ruts
    r = 0.15;
    g = 0.10;
    b = 0.065;
    alpha = Math.max(0.50 + slipIntensity * 0.25, wetRatio * 0.68);
  } else if (surf === 'dirt') {
    // Darker compacted/wet ruts on dirt, deepened by puddle moisture
    const baseR = 0.23;
    const baseG = 0.16;
    const baseB = 0.10;
    r = baseR * (1 - wetRatio * 0.48) + 0.11 * wetRatio * 0.48;
    g = baseG * (1 - wetRatio * 0.48) + 0.08 * wetRatio * 0.48;
    b = baseB * (1 - wetRatio * 0.48) + 0.055 * wetRatio * 0.48;
    alpha = Math.max(0.42 + slipIntensity * 0.28, wetRatio * 0.62);
  } else if (surf === 'grass') {
    // Scuffed torn turf & soil
    r = 0.25;
    g = 0.23;
    b = 0.13;
    alpha = Math.max(0.38 + slipIntensity * 0.26, wetRatio * 0.52);
  } else if (surf === 'gravel' || surf === 'sand') {
    // Scuffed earth & displaced aggregate
    r = 0.29;
    g = 0.25;
    b = 0.20;
    alpha = Math.max(0.36 + slipIntensity * 0.26, wetRatio * 0.50);
  } else if (surf === 'puddle') {
    // Subtle dark submerged track under shallow water edge
    r = 0.12;
    g = 0.09;
    b = 0.06;
    alpha = 0.24;
  }

  return {
    emit: alpha > 0.01,
    r,
    g,
    b,
    alpha: Math.min(0.84, alpha),
  };
}

export function shouldResetSkidWheel(
  prevX: number,
  prevY: number,
  prevZ: number,
  currX: number,
  currY: number,
  currZ: number,
): boolean {
  const dx = currX - prevX;
  const dy = currY - prevY;
  const dz = currZ - prevZ;
  return dx * dx + dy * dy + dz * dz > SKID_TELEPORT_DIST_SQ;
}

export class SkidMarkSystem {
  public readonly maxSegments: number;
  public readonly mesh: Mesh;
  private readonly mat: StandardMaterial;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly colors: Float32Array;
  private readonly prevWheels: [Vector3, Vector3, Vector3, Vector3];
  private readonly hasPrev: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  private head = 0;
  private filledCount = 0;

  constructor(
    id: string,
    scene: Scene,
    isSoftwareGl: boolean,
    private readonly track?: GeneratedTrack,
  ) {
    this.maxSegments = getSkidMarkSegmentCapacity(isSoftwareGl);
    const vertCount = this.maxSegments * 4;
    const indexCount = this.maxSegments * 6;

    this.positions = new Float32Array(vertCount * 3);
    this.normals = new Float32Array(vertCount * 3);
    this.colors = new Float32Array(vertCount * 4);
    const indices = new Uint16Array(indexCount);

    for (let s = 0; s < this.maxSegments; s++) {
      const vb = s * 4;
      const ib = s * 6;
      for (let v = 0; v < 4; v++) {
        this.normals[(vb + v) * 3 + 1] = 1;
      }
      indices[ib] = vb;
      indices[ib + 1] = vb + 1;
      indices[ib + 2] = vb + 2;
      indices[ib + 3] = vb + 1;
      indices[ib + 4] = vb + 3;
      indices[ib + 5] = vb + 2;
    }

    this.mesh = new Mesh(`skidMarks_${id}`, scene);
    const vd = new VertexData();
    vd.positions = this.positions;
    vd.normals = this.normals;
    vd.colors = this.colors;
    vd.indices = indices;
    vd.applyToMesh(this.mesh, true);

    this.mesh.hasVertexAlpha = true;
    this.mesh.isPickable = false;
    this.mesh.receiveShadows = true;
    this.mesh.alwaysSelectAsActiveMesh = true;

    this.mat = new StandardMaterial(`skidMarkMat_${id}`, scene);
    this.mat.diffuseColor = Color3.White();
    this.mat.specularColor = Color3.Black();
    this.mat.emissiveColor = Color3.Black();
    this.mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    this.mat.zOffset = -2;
    this.mat.backFaceCulling = false;
    this.mesh.material = this.mat;

    this.prevWheels = [Vector3.Zero(), Vector3.Zero(), Vector3.Zero(), Vector3.Zero()];
  }

  public getFilledSegmentCount(): number {
    return this.filledCount;
  }

  public getHeadIndex(): number {
    return this.head;
  }

  public resetPrevWheels(): void {
    this.hasPrev[0] = false;
    this.hasPrev[1] = false;
    this.hasPrev[2] = false;
    this.hasPrev[3] = false;
  }

  private sampleWheelGroundY(wx: number, wz: number, state: VehiclePhysicsState): number {
    if (!this.track) {
      return state.position.y + 0.015;
    }
    const info = this.track.getSurfaceInfo(wx, wz, state.trackDistance, state.position.y);
    if (info.onTrack || info.onBridge) {
      // Track surface ribbon is offset by +0.045 above physics sample Y
      return info.height + 0.049;
    }
    const envId = this.track.definition.environmentId;
    if (envId === 'forest' || envId === 'cascade') {
      const absLat = Math.abs(info.lateralOffset);
      const halfW = info.sample.width * 0.5;
      const terrainY = evaluateForestTerrainHeight(wx, wz, this.track, info.sample, absLat, halfW);
      return Math.max(info.height, terrainY) + 0.016;
    }
    return info.height + 0.016;
  }

  public update(state: VehiclePhysicsState, wetTireTimerSec = 0): void {
    const spec = state.spec;
    const halfWb = spec.wheelbase * 0.5;
    const halfTw = spec.trackWidth * 0.5;
    const fwdX = Math.sin(state.yaw);
    const fwdZ = Math.cos(state.yaw);
    const rightX = Math.cos(state.yaw);
    const rightZ = -Math.sin(state.yaw);
    const trackHalfWidth = Math.max(0.08, spec.wheelWidth * 0.46);

    const offsets: ReadonlyArray<readonly [number, number]> = [
      [halfWb, -halfTw],
      [halfWb, halfTw],
      [-halfWb, -halfTw],
      [-halfWb, halfTw],
    ];

    const appearance = computeSkidMarkAppearance(state, wetTireTimerSec);
    let dirty = false;

    for (let w = 0; w < 4; w++) {
      const [wf, wr] = offsets[w];
      const wx = state.position.x + fwdX * wf + rightX * wr;
      const wz = state.position.z + fwdZ * wf + rightZ * wr;
      const wy = this.sampleWheelGroundY(wx, wz, state);

      const prev = this.prevWheels[w];
      if (!this.hasPrev[w] || shouldResetSkidWheel(prev.x, prev.y, prev.z, wx, wy, wz)) {
        prev.set(wx, wy, wz);
        this.hasPrev[w] = true;
        continue;
      }

      if (!state.grounded || !appearance.emit) {
        prev.set(wx, wy, wz);
        continue;
      }

      const dx = wx - prev.x;
      const dz = wz - prev.z;
      const distSqXZ = dx * dx + dz * dz;
      if (distSqXZ < 0.04) {
        continue;
      }

      const len = Math.sqrt(distSqXZ);
      const perpX = (-dz / len) * trackHalfWidth;
      const perpZ = (dx / len) * trackHalfWidth;

      const segIdx = this.head;
      this.head = (this.head + 1) % this.maxSegments;
      if (this.filledCount < this.maxSegments) {
        this.filledCount++;
      }

      const pBase = segIdx * 12;
      // Prev left, Prev right, Curr left, Curr right
      this.positions[pBase] = prev.x - perpX;
      this.positions[pBase + 1] = prev.y;
      this.positions[pBase + 2] = prev.z - perpZ;

      this.positions[pBase + 3] = prev.x + perpX;
      this.positions[pBase + 4] = prev.y;
      this.positions[pBase + 5] = prev.z + perpZ;

      this.positions[pBase + 6] = wx - perpX;
      this.positions[pBase + 7] = wy;
      this.positions[pBase + 8] = wz - perpZ;

      this.positions[pBase + 9] = wx + perpX;
      this.positions[pBase + 10] = wy;
      this.positions[pBase + 11] = wz + perpZ;

      const cBase = segIdx * 16;
      for (let v = 0; v < 4; v++) {
        this.colors[cBase + v * 4] = appearance.r;
        this.colors[cBase + v * 4 + 1] = appearance.g;
        this.colors[cBase + v * 4 + 2] = appearance.b;
        this.colors[cBase + v * 4 + 3] = appearance.alpha;
      }

      prev.set(wx, wy, wz);
      dirty = true;
    }

    if (dirty) {
      // Softly taper oldest ring-buffer segments so wraparound never creates a hard cut
      if (this.filledCount === this.maxSegments) {
        const fadeCount = Math.min(24, Math.floor(this.maxSegments * 0.08));
        for (let f = 0; f < fadeCount; f++) {
          const oldIdx = (this.head + f) % this.maxSegments;
          const factor = f / fadeCount;
          const cBase = oldIdx * 16;
          for (let v = 0; v < 4; v++) {
            this.colors[cBase + v * 4 + 3] *= factor;
          }
        }
      }
      this.mesh.updateVerticesData(VertexBuffer.PositionKind, this.positions, false, false);
      this.mesh.updateVerticesData(VertexBuffer.ColorKind, this.colors, false, false);
    }
  }

  public dispose(): void {
    this.mat.dispose();
    this.mesh.dispose();
  }
}
