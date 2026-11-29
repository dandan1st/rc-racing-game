import {
  Mesh,
  Scene,
  ShadowGenerator,
  TransformNode,
  VertexData,
} from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';

export type TreeLodTier = 0 | 1 | 2;
export type TreeSpeciesKind = 'pine' | 'spruce' | 'broadleaf';

export interface TreeLodThresholds {
  lod0Dist: number;
  lod1Dist: number;
  hysteresis: number;
  enterLod0Sq: number;
  exitLod0Sq: number;
  enterLod1Sq: number;
  exitLod1Sq: number;
  castLod0TrunkShadows: boolean;
  castLod0FoliageShadows: boolean;
  castLod1TrunkShadows: boolean;
}

export function getTreeLodThresholds(
  quality: GraphicsQuality,
  isSoftwareGl: boolean,
): TreeLodThresholds {
  const effective: GraphicsQuality = isSoftwareGl ? 'low' : quality;
  let lod0Dist: number;
  let lod1Dist: number;
  let hysteresis: number;
  let castLod0TrunkShadows = false;
  let castLod0FoliageShadows = false;
  let castLod1TrunkShadows = false;

  if (effective === 'ultra') {
    lod0Dist = 58;
    lod1Dist = 128;
    hysteresis = 5.0;
    castLod0TrunkShadows = true;
    castLod0FoliageShadows = true;
    castLod1TrunkShadows = true;
  } else if (effective === 'high') {
    lod0Dist = 48;
    lod1Dist = 112;
    hysteresis = 4.5;
    castLod0TrunkShadows = true;
    castLod0FoliageShadows = true;
    castLod1TrunkShadows = true;
  } else if (effective === 'medium') {
    lod0Dist = 38;
    lod1Dist = 92;
    hysteresis = 4.0;
    castLod0TrunkShadows = true;
    castLod0FoliageShadows = false;
    castLod1TrunkShadows = false;
  } else {
    lod0Dist = 34;
    lod1Dist = 92;
    hysteresis = 4.0;
  }

  const enterLod0 = Math.max(4, lod0Dist - hysteresis);
  const exitLod0 = lod0Dist + hysteresis;
  const enterLod1 = Math.max(exitLod0 + 4, lod1Dist - hysteresis);
  const exitLod1 = lod1Dist + hysteresis;

  return {
    lod0Dist,
    lod1Dist,
    hysteresis,
    enterLod0Sq: enterLod0 * enterLod0,
    exitLod0Sq: exitLod0 * exitLod0,
    enterLod1Sq: enterLod1 * enterLod1,
    exitLod1Sq: exitLod1 * exitLod1,
    castLod0TrunkShadows,
    castLod0FoliageShadows,
    castLod1TrunkShadows,
  };
}

/**
 * Selects the next TreeLodTier using hysteresis deadbands around LOD0<->LOD1 and LOD1<->LOD2
 * thresholds so camera turns/jitters near boundary radii never cause popping or flickering.
 */
export function selectTreeLodWithHysteresis(
  currentLod: TreeLodTier,
  distSq: number,
  thresholds: TreeLodThresholds,
): TreeLodTier {
  if (currentLod === 0) {
    if (distSq >= thresholds.exitLod1Sq) return 2;
    if (distSq >= thresholds.exitLod0Sq) return 1;
    return 0;
  }
  if (currentLod === 1) {
    if (distSq <= thresholds.enterLod0Sq) return 0;
    if (distSq >= thresholds.exitLod1Sq) return 2;
    return 1;
  }
  // currentLod === 2
  if (distSq <= thresholds.enterLod0Sq) return 0;
  if (distSq <= thresholds.enterLod1Sq) return 1;
  return 2;
}

/**
 * Reusable dynamic ThinInstance batch container.
 * Allocates one updatable GPU matrix buffer up front and packs active transforms with zero
 * per-frame heap allocations or mesh creation/disposal.
 */
export class DynamicThinInstancePool {
  public readonly mesh: Mesh;
  public readonly maxCapacity: number;
  public readonly castsShadow: boolean;
  private readonly matrixBuffer: Float32Array;
  private activeCount = 0;

  constructor(
    scene: Scene,
    parent: TransformNode,
    sourceProto: Mesh,
    vertexDataCache: WeakMap<Mesh, VertexData>,
    name: string,
    material: Mesh['material'],
    maxCapacity: number,
    options: {
      castShadow?: boolean;
      shadowGenerator?: ShadowGenerator | null;
      isSoftwareGl?: boolean;
      receiveShadows?: boolean;
    } = {},
  ) {
    this.maxCapacity = Math.max(1, maxCapacity);
    let vd = vertexDataCache.get(sourceProto);
    if (!vd) {
      vd = VertexData.ExtractFromMesh(sourceProto);
      vertexDataCache.set(sourceProto, vd);
    }

    const mesh = new Mesh(name, scene);
    vd.applyToMesh(mesh, false);
    mesh.parent = parent;
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = options.receiveShadows ?? true;
    mesh.isVisible = false;

    this.matrixBuffer = new Float32Array(this.maxCapacity * 16);
    mesh.thinInstanceSetBuffer('matrix', this.matrixBuffer, 16, false);
    mesh.thinInstanceCount = 0;

    const castsShadow = Boolean(
      options.castShadow && options.shadowGenerator && !options.isSoftwareGl,
    );
    if (castsShadow && options.shadowGenerator) {
      options.shadowGenerator.addShadowCaster(mesh, false);
    }
    this.castsShadow = castsShadow;
    this.mesh = mesh;
  }

  public beginFrame(): void {
    this.activeCount = 0;
  }

  public pushMatrixSlice(src: Float32Array, srcOffsetFloats: number): void {
    if (this.activeCount >= this.maxCapacity) return;
    const dst = this.activeCount * 16;
    for (let i = 0; i < 16; i++) {
      this.matrixBuffer[dst + i] = src[srcOffsetFloats + i];
    }
    this.activeCount++;
  }

  public commit(): number {
    const count = this.activeCount;
    this.mesh.thinInstanceCount = count;
    this.mesh.isVisible = count > 0;
    if (count > 0) {
      this.mesh.thinInstanceBufferUpdated('matrix');
      this.mesh.thinInstanceRefreshBoundingInfo(false);
    }
    return count;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public dispose(): void {
    this.mesh.dispose();
  }
}
