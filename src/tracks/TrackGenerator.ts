import type {
  PuddleZone,
  SurfaceType,
  TrackControlPoint,
  TrackDefinition,
  TrackSample,
  Vec3,
} from '../types/game';
import {
  type CascadeHydrologySample,
  evaluateCascadeSurroundingTerrain,
} from '../environments/CascadeHydrology';

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export interface ClosestTrackSampleResult {
  sample: TrackSample;
  sampleIndex: number;
  lateralOffset: number;
  distSqXZ: number;
}

export function createTrackSampleScratch(): TrackSample {
  return {
    distance: 0,
    t: 0,
    position: { x: 0, y: 0, z: 0 },
    tangent: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    flatRight: { x: 1, y: 0, z: 0 },
    width: 8,
    bankAngle: 0,
    curvature: 0,
    slope: 0,
    surface: 'dirt',
    isBridge: false,
    isRamp: false,
    hasWalls: false,
  };
}

export function createClosestSampleScratch(): ClosestTrackSampleResult {
  return {
    sample: createTrackSampleScratch(),
    sampleIndex: 0,
    lateralOffset: 0,
    distSqXZ: 0,
  };
}

function normalizeInto(ax: number, ay: number, az: number, bx: number, by: number, bz: number, alpha: number, out: Vec3): void {
  const vx = ax + (bx - ax) * alpha;
  const vy = ay + (by - ay) * alpha;
  const vz = az + (bz - az) * alpha;
  const len = Math.hypot(vx, vy, vz);
  if (len < 1e-6) {
    out.x = 0;
    out.y = 0;
    out.z = 1;
  } else {
    const inv = 1 / len;
    out.x = vx * inv;
    out.y = vy * inv;
    out.z = vz * inv;
  }
}

export class GeneratedTrack {
  public readonly definition: TrackDefinition;
  public readonly samples: TrackSample[];
  public readonly totalLength: number;
  public readonly puddles: PuddleZone[];
  public readonly checkpoints: TrackSample[];
  public readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  public readonly generationStats: { trackMs: number; spatialIndexMs: number };

  private readonly sampleCount: number;
  private readonly posX: Float64Array;
  private readonly posY: Float64Array;
  private readonly posZ: Float64Array;
  private readonly gridMinX: number;
  private readonly gridMinZ: number;
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly gridCols: number;
  private readonly gridRows: number;
  private readonly cellOffsets: Int32Array;
  private readonly cellIndices: Int32Array;

  constructor(definition: TrackDefinition, samplesPerSegment = 24) {
    const trackStartMs = performance.now();
    this.definition = definition;
    this.puddles = definition.puddles;
    const pts = definition.controlPoints;
    const n = pts.length;
    const rawCount = n * samplesPerSegment;

    // 1. Sample raw points along closed Catmull-Rom spline
    interface RawPoint {
      pos: Vec3;
      width: number;
      bank: number;
      surface: SurfaceType;
      isBridge: boolean;
      isRamp: boolean;
      hasWalls: boolean;
      dist: number;
    }

    const raw: RawPoint[] = [];
    let accumDist = 0;

    for (let i = 0; i < rawCount; i++) {
      const segFloat = (i / rawCount) * n;
      const idx1 = Math.floor(segFloat) % n;
      const idx0 = (idx1 - 1 + n) % n;
      const idx2 = (idx1 + 1) % n;
      const idx3 = (idx1 + 2) % n;
      const localT = segFloat - Math.floor(segFloat);

      const cp0 = pts[idx0];
      const cp1 = pts[idx1];
      const cp2 = pts[idx2];
      const cp3 = pts[idx3];

      const x = catmullRom(cp0.x, cp1.x, cp2.x, cp3.x, localT);
      const y = catmullRom(cp0.y, cp1.y, cp2.y, cp3.y, localT);
      const z = catmullRom(cp0.z, cp1.z, cp2.z, cp3.z, localT);

      const w1 = cp1.width ?? definition.defaultWidth;
      const w2 = cp2.width ?? definition.defaultWidth;
      const width = lerp(w1, w2, localT);

      const b1 = cp1.bankAngle ?? 0;
      const b2 = cp2.bankAngle ?? 0;
      const bank = lerp(b1, b2, localT);

      const surface = localT < 0.5 ? (cp1.surface ?? 'dirt') : (cp2.surface ?? cp1.surface ?? 'dirt');
      const isBridge = Boolean(cp1.isBridge && (localT < 0.5 || cp2.isBridge));
      const isRamp = Boolean(cp1.isRamp && (localT < 0.65 || cp2.isRamp));
      const hasWalls = Boolean(isBridge || (cp1.hasWalls && (localT < 0.5 || cp2.hasWalls)));

      if (i > 0) {
        const prev = raw[i - 1].pos;
        accumDist += Math.hypot(x - prev.x, y - prev.y, z - prev.z);
      }

      raw.push({
        pos: { x, y, z },
        width,
        bank,
        surface,
        isBridge,
        isRamp,
        hasWalls,
        dist: accumDist,
      });
    }

    const closingSegLen = Math.hypot(
      raw[0].pos.x - raw[raw.length - 1].pos.x,
      raw[0].pos.y - raw[raw.length - 1].pos.y,
      raw[0].pos.z - raw[raw.length - 1].pos.z,
    );
    this.totalLength = accumDist + closingSegLen;

    // 2. Resample uniformly by arc length so sampling & minimap are O(1)
    this.sampleCount = Math.max(360, Math.round(this.totalLength / 1.0));
    const step = this.totalLength / this.sampleCount;
    const uniformRaw: RawPoint[] = [];

    let rawIdx = 0;
    for (let i = 0; i < this.sampleCount; i++) {
      const targetDist = i * step;
      while (rawIdx < raw.length - 1 && raw[rawIdx + 1].dist < targetDist) {
        rawIdx++;
      }
      const nextIdx = (rawIdx + 1) % raw.length;
      const d0 = raw[rawIdx].dist;
      const d1 = nextIdx === 0 ? this.totalLength : raw[nextIdx].dist;
      const span = Math.max(1e-5, d1 - d0);
      const alpha = Math.max(0, Math.min(1, (targetDist - d0) / span));

      const a = raw[rawIdx];
      const b = raw[nextIdx];
      uniformRaw.push({
        pos: {
          x: lerp(a.pos.x, b.pos.x, alpha),
          y: lerp(a.pos.y, b.pos.y, alpha),
          z: lerp(a.pos.z, b.pos.z, alpha),
        },
        width: lerp(a.width, b.width, alpha),
        bank: lerp(a.bank, b.bank, alpha),
        surface: alpha < 0.5 ? a.surface : b.surface,
        isBridge: alpha < 0.5 ? a.isBridge : b.isBridge,
        isRamp: alpha < 0.5 ? a.isRamp : b.isRamp,
        hasWalls: alpha < 0.5 ? a.hasWalls : b.hasWalls,
        dist: targetDist,
      });
    }

    // 3. Compute tangent, right, up, curvature, slope, and bounds
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    this.posX = new Float64Array(this.sampleCount);
    this.posY = new Float64Array(this.sampleCount);
    this.posZ = new Float64Array(this.sampleCount);

    this.samples = uniformRaw.map((rp, i) => {
      const prev = uniformRaw[(i - 1 + this.sampleCount) % this.sampleCount];
      const next = uniformRaw[(i + 1) % this.sampleCount];

      const tangent = normalizeVec3({
        x: next.pos.x - prev.pos.x,
        y: next.pos.y - prev.pos.y,
        z: next.pos.z - prev.pos.z,
      });

      const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
      const flatRight = normalizeVec3(cross(worldUp, tangent));
      const baseUp = normalizeVec3(cross(tangent, flatRight));

      // Apply banking rotation around tangent
      const cosB = Math.cos(rp.bank);
      const sinB = Math.sin(rp.bank);
      const right: Vec3 = {
        x: flatRight.x * cosB + baseUp.x * sinB,
        y: flatRight.y * cosB + baseUp.y * sinB,
        z: flatRight.z * cosB + baseUp.z * sinB,
      };
      const up = normalizeVec3(cross(tangent, right));

      // Signed horizontal curvature
      const yawPrev = Math.atan2(rp.pos.x - prev.pos.x, rp.pos.z - prev.pos.z);
      const yawNext = Math.atan2(next.pos.x - rp.pos.x, next.pos.z - rp.pos.z);
      let dYaw = yawNext - yawPrev;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const segDist = Math.max(0.1, step * 2);
      const curvature = dYaw / segDist;
      const slope = (next.pos.y - prev.pos.y) / segDist;

      this.posX[i] = rp.pos.x;
      this.posY[i] = rp.pos.y;
      this.posZ[i] = rp.pos.z;

      minX = Math.min(minX, rp.pos.x);
      maxX = Math.max(maxX, rp.pos.x);
      minZ = Math.min(minZ, rp.pos.z);
      maxZ = Math.max(maxZ, rp.pos.z);

      return {
        distance: rp.dist,
        t: rp.dist / this.totalLength,
        position: rp.pos,
        tangent,
        right,
        up,
        flatRight,
        width: rp.width,
        bankAngle: rp.bank,
        curvature,
        slope,
        surface: rp.surface,
        isBridge: rp.isBridge,
        isRamp: rp.isRamp,
        hasWalls: rp.hasWalls,
      };
    });

    this.bounds = { minX, maxX, minZ, maxZ };

    // 3b. Build 2D CSR spatial grid index over X/Z track coordinates for O(1) closest-sample queries
    const spatialStartMs = performance.now();
    this.cellSize = 12.0;
    this.invCellSize = 1.0 / this.cellSize;
    this.gridMinX = minX;
    this.gridMinZ = minZ;
    this.gridCols = Math.max(1, Math.floor((maxX - minX) * this.invCellSize) + 1);
    this.gridRows = Math.max(1, Math.floor((maxZ - minZ) * this.invCellSize) + 1);
    const totalCells = this.gridCols * this.gridRows;

    const counts = new Int32Array(totalCells);
    const sampleCells = new Int32Array(this.sampleCount);
    for (let i = 0; i < this.sampleCount; i++) {
      const gx = Math.min(this.gridCols - 1, Math.max(0, Math.floor((this.posX[i] - this.gridMinX) * this.invCellSize)));
      const gz = Math.min(this.gridRows - 1, Math.max(0, Math.floor((this.posZ[i] - this.gridMinZ) * this.invCellSize)));
      const cellId = gz * this.gridCols + gx;
      sampleCells[i] = cellId;
      counts[cellId]++;
    }

    this.cellOffsets = new Int32Array(totalCells + 1);
    for (let c = 0; c < totalCells; c++) {
      this.cellOffsets[c + 1] = this.cellOffsets[c] + counts[c];
    }

    counts.fill(0);
    this.cellIndices = new Int32Array(this.sampleCount);
    for (let i = 0; i < this.sampleCount; i++) {
      const cellId = sampleCells[i];
      const dst = this.cellOffsets[cellId] + counts[cellId];
      counts[cellId]++;
      this.cellIndices[dst] = i;
    }
    const spatialIndexMs = performance.now() - spatialStartMs;

    // 4. Generate evenly spaced checkpoints (index 0 is at finish/start line, then 1..N-1)
    this.checkpoints = [];
    const cpCount = Math.max(4, definition.checkpointCount);
    for (let c = 0; c < cpCount; c++) {
      const dist = (c / cpCount) * this.totalLength;
      this.checkpoints.push(this.sampleAtDistance(dist));
    }

    this.generationStats = {
      trackMs: performance.now() - trackStartMs,
      spatialIndexMs,
    };
  }

  public wrapDistance(distance: number): number {
    let d = distance % this.totalLength;
    if (d < 0) d += this.totalLength;
    return d;
  }

  public sampleAtDistanceInto(distance: number, out: TrackSample): TrackSample {
    const d = this.wrapDistance(distance);
    const exactIdx = (d / this.totalLength) * this.sampleCount;
    const i0 = Math.floor(exactIdx) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const alpha = exactIdx - Math.floor(exactIdx);

    const a = this.samples[i0];
    const b = this.samples[i1];

    out.distance = d;
    out.t = d / this.totalLength;
    out.position.x = a.position.x + (b.position.x - a.position.x) * alpha;
    out.position.y = a.position.y + (b.position.y - a.position.y) * alpha;
    out.position.z = a.position.z + (b.position.z - a.position.z) * alpha;

    normalizeInto(a.tangent.x, a.tangent.y, a.tangent.z, b.tangent.x, b.tangent.y, b.tangent.z, alpha, out.tangent);
    normalizeInto(a.right.x, a.right.y, a.right.z, b.right.x, b.right.y, b.right.z, alpha, out.right);
    normalizeInto(a.up.x, a.up.y, a.up.z, b.up.x, b.up.y, b.up.z, alpha, out.up);
    normalizeInto(a.flatRight.x, a.flatRight.y, a.flatRight.z, b.flatRight.x, b.flatRight.y, b.flatRight.z, alpha, out.flatRight);

    out.width = a.width + (b.width - a.width) * alpha;
    out.bankAngle = a.bankAngle + (b.bankAngle - a.bankAngle) * alpha;
    out.curvature = a.curvature + (b.curvature - a.curvature) * alpha;
    out.slope = a.slope + (b.slope - a.slope) * alpha;
    out.surface = alpha < 0.5 ? a.surface : b.surface;
    out.isBridge = alpha < 0.5 ? a.isBridge : b.isBridge;
    out.isRamp = alpha < 0.5 ? a.isRamp : b.isRamp;
    out.hasWalls = alpha < 0.5 ? a.hasWalls : b.hasWalls;
    return out;
  }

  public sampleAtDistance(distance: number): TrackSample {
    const out = createTrackSampleScratch();
    return this.sampleAtDistanceInto(distance, out);
  }

  private findBestSampleIndex(
    x: number,
    z: number,
    hintDistance?: number,
    yHint?: number,
  ): number {
    let bestIdx = 0;
    let bestScore = Infinity;
    const pxArr = this.posX;
    const pyArr = this.posY;
    const pzArr = this.posZ;
    const count = this.sampleCount;

    if (hintDistance !== undefined) {
      const centerIdx =
        Math.floor((this.wrapDistance(hintDistance) / this.totalLength) * count) % count;
      const windowRadius = 35;
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (centerIdx + offset + count) % count;
        const dx = x - pxArr[idx];
        const dz = z - pzArr[idx];
        let score = dx * dx + dz * dz;
        if (yHint !== undefined) {
          const dy = yHint - pyArr[idx];
          score += dy * dy * 0.35;
        }
        if (score < bestScore) {
          bestScore = score;
          bestIdx = idx;
        }
      }
      if (bestScore <= 26 * 26) {
        return bestIdx;
      }
    }

    // Spatial grid acceleration (exact search over relevant X/Z cells)
    const cx = Math.floor((x - this.gridMinX) * this.invCellSize);
    const cz = Math.floor((z - this.gridMinZ) * this.invCellSize);
    const cols = this.gridCols;
    const rows = this.gridRows;
    const offsets = this.cellOffsets;
    const indices = this.cellIndices;

    const cMinX = Math.max(0, cx - 1);
    const cMaxX = Math.min(cols - 1, cx + 1);
    const cMinZ = Math.max(0, cz - 1);
    const cMaxZ = Math.min(rows - 1, cz + 1);

    for (let gz = cMinZ; gz <= cMaxZ; gz++) {
      const rowBase = gz * cols;
      for (let gx = cMinX; gx <= cMaxX; gx++) {
        const cellId = rowBase + gx;
        const start = offsets[cellId];
        const end = offsets[cellId + 1];
        for (let k = start; k < end; k++) {
          const idx = indices[k];
          const dx = x - pxArr[idx];
          const dz = z - pzArr[idx];
          let score = dx * dx + dz * dz;
          if (yHint !== undefined) {
            const dy = yHint - pyArr[idx];
            score += dy * dy * 0.35;
          }
          if (score < bestScore) {
            bestScore = score;
            bestIdx = idx;
          }
        }
      }
    }

    // Fallback coarse seed if the local 3x3 cell neighborhood was empty
    if (bestScore === Infinity) {
      const stride = Math.max(1, Math.floor(count / 48));
      for (let i = 0; i < count; i += stride) {
        const dx = x - pxArr[i];
        const dz = z - pzArr[i];
        let score = dx * dx + dz * dz;
        if (yHint !== undefined) {
          const dy = yHint - pyArr[i];
          score += dy * dy * 0.35;
        }
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }

    // Check any remaining cells that intersect the exact conservative search circle of radius sqrt(bestScore)
    let r = Math.sqrt(bestScore);
    let rMinX = Math.max(0, Math.floor((x - r - this.gridMinX) * this.invCellSize));
    let rMaxX = Math.min(cols - 1, Math.floor((x + r - this.gridMinX) * this.invCellSize));
    let rMinZ = Math.max(0, Math.floor((z - r - this.gridMinZ) * this.invCellSize));
    let rMaxZ = Math.min(rows - 1, Math.floor((z + r - this.gridMinZ) * this.invCellSize));

    if (rMinX < cMinX || rMaxX > cMaxX || rMinZ < cMinZ || rMaxZ > cMaxZ) {
      const cSize = this.cellSize;
      for (let gz = rMinZ; gz <= rMaxZ; gz++) {
        const cellZ0 = this.gridMinZ + gz * cSize;
        const cellZ1 = cellZ0 + cSize;
        const dzCell = z < cellZ0 ? cellZ0 - z : z > cellZ1 ? z - cellZ1 : 0;
        const dzCellSq = dzCell * dzCell;
        if (dzCellSq >= bestScore) continue;
        const rowBase = gz * cols;
        const inCoreZ = gz >= cMinZ && gz <= cMaxZ;

        for (let gx = rMinX; gx <= rMaxX; gx++) {
          if (inCoreZ && gx >= cMinX && gx <= cMaxX) continue;
          const cellId = rowBase + gx;
          const start = offsets[cellId];
          const end = offsets[cellId + 1];
          if (start === end) continue;

          const cellX0 = this.gridMinX + gx * cSize;
          const cellX1 = cellX0 + cSize;
          const dxCell = x < cellX0 ? cellX0 - x : x > cellX1 ? x - cellX1 : 0;
          if (dxCell * dxCell + dzCellSq >= bestScore) continue;

          let tightened = false;
          for (let k = start; k < end; k++) {
            const idx = indices[k];
            const dx = x - pxArr[idx];
            const dz = z - pzArr[idx];
            let score = dx * dx + dz * dz;
            if (yHint !== undefined) {
              const dy = yHint - pyArr[idx];
              score += dy * dy * 0.35;
            }
            if (score < bestScore) {
              bestScore = score;
              bestIdx = idx;
              tightened = true;
            }
          }
          if (tightened) {
            r = Math.sqrt(bestScore);
            rMinX = Math.max(0, Math.floor((x - r - this.gridMinX) * this.invCellSize));
            rMaxX = Math.min(cols - 1, Math.floor((x + r - this.gridMinX) * this.invCellSize));
            rMinZ = Math.max(0, Math.floor((z - r - this.gridMinZ) * this.invCellSize));
            rMaxZ = Math.min(rows - 1, Math.floor((z + r - this.gridMinZ) * this.invCellSize));
          }
        }
      }
    }

    return bestIdx;
  }

  private finalizeClosestResult(
    x: number,
    z: number,
    bestIdx: number,
    out: ClosestTrackSampleResult,
  ): ClosestTrackSampleResult {
    const center = this.samples[bestIdx];
    const vx = x - center.position.x;
    const vz = z - center.position.z;
    const proj = vx * center.tangent.x + vz * center.tangent.z;
    const segStep = this.totalLength / this.sampleCount;
    const refinedDist = this.wrapDistance(center.distance + Math.max(-segStep, Math.min(segStep, proj)));
    this.sampleAtDistanceInto(refinedDist, out.sample);

    const dx = x - out.sample.position.x;
    const dz = z - out.sample.position.z;
    out.sampleIndex = bestIdx;
    out.lateralOffset = dx * out.sample.flatRight.x + dz * out.sample.flatRight.z;
    out.distSqXZ = dx * dx + dz * dz;
    return out;
  }

  /**
   * Allocation-free closest track sample lookup writing into caller-provided scratch object.
   */
  public findClosestSampleInto(
    x: number,
    z: number,
    out: ClosestTrackSampleResult,
    hintDistance?: number,
    yHint?: number,
  ): ClosestTrackSampleResult {
    const bestIdx = this.findBestSampleIndex(x, z, hintDistance, yHint);
    return this.finalizeClosestResult(x, z, bestIdx, out);
  }

  /**
   * Ultra-fast local refinement around a previously found sampleIndex for sub-meter probes
   * (e.g. finite-difference terrain slope normals at +eps offsets).
   */
  public findClosestSampleNearbyInto(
    x: number,
    z: number,
    nearSampleIndex: number,
    out: ClosestTrackSampleResult,
  ): ClosestTrackSampleResult {
    const count = this.sampleCount;
    const pxArr = this.posX;
    const pzArr = this.posZ;
    let bestIdx = nearSampleIndex;
    let bestScore = Infinity;

    for (let offset = -2; offset <= 2; offset++) {
      const idx = (nearSampleIndex + offset + count) % count;
      const dx = x - pxArr[idx];
      const dz = z - pzArr[idx];
      const score = dx * dx + dz * dz;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
    return this.finalizeClosestResult(x, z, bestIdx, out);
  }

  /**
   * Finds the closest track sample to a world (x, z) point.
   * Uses an optional hintDistance for fast local search, accelerated by a 2D CSR spatial grid.
   */
  public findClosestSample(
    x: number,
    z: number,
    hintDistance?: number,
    yHint?: number,
  ): ClosestTrackSampleResult {
    const out = createClosestSampleScratch();
    return this.findClosestSampleInto(x, z, out, hintDistance, yHint);
  }

  /**
   * Computes ground/track height, normal, and surface at any world (x, z).
   * Seamlessly blends the track surface into rolling surrounding forest terrain.
   */
  public getSurfaceInfo(
    x: number,
    z: number,
    hintDistance?: number,
    currentY?: number,
  ): {
    height: number;
    normal: Vec3;
    surface: SurfaceType;
    onTrack: boolean;
    onBridge: boolean;
    sample: TrackSample;
    lateralOffset: number;
  } {
    const { sample, lateralOffset } = this.findClosestSample(x, z, hintDistance, currentY);
    const halfWidth = sample.width * 0.5;
    const absLat = Math.abs(lateralOffset);

    // Check if within drivable road surface (plus small curb shoulder)
    const shoulderWidth = halfWidth + 1.1;
    const onRoadSurface = absLat <= halfWidth;

    // Surrounding procedural terrain height (rolling forest hills + stream depression under bridge)
    const terrainY = this.getSurroundingTerrainHeight(x, z, sample, absLat, halfWidth);

    if (absLat <= shoulderWidth) {
      // Height on road plane with banking
      const bankOffset = lateralOffset * Math.sin(sample.bankAngle);
      // Subtle road crown in center on dirt
      const crown = sample.isBridge ? 0 : Math.max(0, 1 - (absLat / halfWidth) ** 2) * 0.06;
      const roadY = sample.position.y + bankOffset + crown;

      let surface: SurfaceType = sample.surface;
      if (!onRoadSurface && !sample.isBridge) {
        surface = 'grass';
      } else {
        // Check puddle zones on the track
        for (const p of this.puddles) {
          let dd = Math.abs(sample.distance - p.distance);
          if (dd > this.totalLength * 0.5) dd = this.totalLength - dd;
          const dLat = lateralOffset - p.lateralOffset;
          if (dd * dd + dLat * dLat <= p.radius * p.radius) {
            surface = 'puddle';
            break;
          }
        }
      }

      // Smoothly blend shoulder edge to terrain when not on elevated bridge
      if (!onRoadSurface && !sample.isBridge) {
        const edgeAlpha = (absLat - halfWidth) / (shoulderWidth - halfWidth);
        const h = lerp(roadY, terrainY, edgeAlpha);
        return {
          height: h,
          normal: sample.up,
          surface,
          onTrack: false,
          onBridge: false,
          sample,
          lateralOffset,
        };
      }

      return {
        height: roadY,
        normal: sample.up,
        surface,
        onTrack: onRoadSurface,
        onBridge: sample.isBridge,
        sample,
        lateralOffset,
      };
    }

    return {
      height: terrainY,
      normal: { x: 0, y: 1, z: 0 },
      surface: 'grass',
      onTrack: false,
      onBridge: false,
      sample,
      lateralOffset,
    };
  }

  /**
   * Computes natural terrain height outside the road corridor, blending smoothly
   * from the road edges into rolling forest hills, creek valley, and jump depressions.
   */
  public getSurroundingTerrainHeight(
    x: number,
    z: number,
    closestSample?: TrackSample,
    absLat?: number,
    halfWidth?: number,
    precomputedHydro?: CascadeHydrologySample,
  ): number {
    const info =
      closestSample && absLat !== undefined && halfWidth !== undefined
        ? { sample: closestSample, absLat, halfWidth }
        : (() => {
            const c = this.findClosestSample(x, z);
            return {
              sample: c.sample,
              absLat: Math.abs(c.lateralOffset),
              halfWidth: c.sample.width * 0.5,
            };
          })();

    if (this.definition.environmentId === 'cascade') {
      return evaluateCascadeSurroundingTerrain(
        x,
        z,
        info.sample,
        info.absLat,
        info.halfWidth,
        this.bounds,
        precomputedHydro,
      );
    }

    // Multi-octave deterministic hills
    const hillNoise =
      Math.sin(x * 0.025) * Math.cos(z * 0.025) * 3.8 +
      Math.sin(x * 0.055 + 1.3) * Math.sin(z * 0.048 + 0.7) * 1.9 +
      Math.cos((x + z) * 0.018) * 2.5;

    // Gentle perimeter bowl rise far outside circuit (> 150m from center)
    const cx = (this.bounds.minX + this.bounds.maxX) * 0.5;
    const cz = (this.bounds.minZ + this.bounds.maxZ) * 0.5;
    const radialDist = Math.hypot(x - cx, z - cz);
    const rimRise = Math.max(0, radialDist - 145) * 0.14;

    // Stream valley carved under the wooden bridge (near x ~ 141, z ~ 125)
    const streamDx = (x - 141) / 36;
    const streamDz = (z - 125) / 14;
    const streamValley = Math.exp(-(streamDx * streamDx * 0.35 + streamDz * streamDz)) * 5.2;

    const rawNaturalY = Math.max(-1.8, info.sample.position.y * 0.65 + hillNoise * 0.7 + rimRise - streamValley);

    // If near the bridge, keep terrain depressed under the bridge so water stream flows beneath!
    if (info.sample.isBridge) {
      const bridgeClearanceBlend = Math.min(1, Math.max(0, (info.absLat - info.halfWidth) / 14));
      const underBridgeY = 0.85 - streamValley * 0.35;
      return lerp(underBridgeY, rawNaturalY, bridgeClearanceBlend);
    }

    // Smooth blend from road shoulder out to natural terrain over 11m
    const edgeDist = Math.max(0, info.absLat - (info.halfWidth + 0.65));
    const blend = Math.min(1, edgeDist / 11.0);
    const smoothBlend = blend * blend * (3 - 2 * blend);
    return lerp(info.sample.position.y - 0.22, rawNaturalY, smoothBlend);
  }

  public getMinimapPath(stepCount = 96): Array<{ x: number; z: number }> {
    const pts: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < stepCount; i++) {
      const s = this.sampleAtDistance((i / stepCount) * this.totalLength);
      pts.push({ x: s.position.x, z: s.position.z });
    }
    return pts;
  }
}

export function createTrackFromDefinition(def: TrackDefinition): GeneratedTrack {
  return new GeneratedTrack(def);
}
