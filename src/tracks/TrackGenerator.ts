import type {
  PuddleZone,
  SurfaceType,
  TrackControlPoint,
  TrackDefinition,
  TrackSample,
  Vec3,
} from '../types/game';
import { evaluateCascadeSurroundingTerrain } from '../environments/CascadeHydrology';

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

export class GeneratedTrack {
  public readonly definition: TrackDefinition;
  public readonly samples: TrackSample[];
  public readonly totalLength: number;
  public readonly puddles: PuddleZone[];
  public readonly checkpoints: TrackSample[];
  public readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };

  private readonly sampleCount: number;

  constructor(definition: TrackDefinition, samplesPerSegment = 24) {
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

    // 4. Generate evenly spaced checkpoints (index 0 is at finish/start line, then 1..N-1)
    this.checkpoints = [];
    const cpCount = Math.max(4, definition.checkpointCount);
    for (let c = 0; c < cpCount; c++) {
      const dist = (c / cpCount) * this.totalLength;
      this.checkpoints.push(this.sampleAtDistance(dist));
    }
  }

  public wrapDistance(distance: number): number {
    let d = distance % this.totalLength;
    if (d < 0) d += this.totalLength;
    return d;
  }

  public sampleAtDistance(distance: number): TrackSample {
    const d = this.wrapDistance(distance);
    const exactIdx = (d / this.totalLength) * this.sampleCount;
    const i0 = Math.floor(exactIdx) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const alpha = exactIdx - Math.floor(exactIdx);

    const a = this.samples[i0];
    const b = this.samples[i1];

    return {
      distance: d,
      t: d / this.totalLength,
      position: {
        x: lerp(a.position.x, b.position.x, alpha),
        y: lerp(a.position.y, b.position.y, alpha),
        z: lerp(a.position.z, b.position.z, alpha),
      },
      tangent: normalizeVec3({
        x: lerp(a.tangent.x, b.tangent.x, alpha),
        y: lerp(a.tangent.y, b.tangent.y, alpha),
        z: lerp(a.tangent.z, b.tangent.z, alpha),
      }),
      right: normalizeVec3({
        x: lerp(a.right.x, b.right.x, alpha),
        y: lerp(a.right.y, b.right.y, alpha),
        z: lerp(a.right.z, b.right.z, alpha),
      }),
      up: normalizeVec3({
        x: lerp(a.up.x, b.up.x, alpha),
        y: lerp(a.up.y, b.up.y, alpha),
        z: lerp(a.up.z, b.up.z, alpha),
      }),
      flatRight: normalizeVec3({
        x: lerp(a.flatRight.x, b.flatRight.x, alpha),
        y: lerp(a.flatRight.y, b.flatRight.y, alpha),
        z: lerp(a.flatRight.z, b.flatRight.z, alpha),
      }),
      width: lerp(a.width, b.width, alpha),
      bankAngle: lerp(a.bankAngle, b.bankAngle, alpha),
      curvature: lerp(a.curvature, b.curvature, alpha),
      slope: lerp(a.slope, b.slope, alpha),
      surface: alpha < 0.5 ? a.surface : b.surface,
      isBridge: alpha < 0.5 ? a.isBridge : b.isBridge,
      isRamp: alpha < 0.5 ? a.isRamp : b.isRamp,
      hasWalls: alpha < 0.5 ? a.hasWalls : b.hasWalls,
    };
  }

  /**
   * Finds the closest track sample to a world (x, z) point.
   * Uses an optional hintDistance for fast local search, falling back to full scan.
   */
  public findClosestSample(
    x: number,
    z: number,
    hintDistance?: number,
    yHint?: number,
  ): { sample: TrackSample; lateralOffset: number; distSqXZ: number } {
    let bestIdx = 0;
    let bestScore = Infinity;

    const evalIdx = (idx: number) => {
      const s = this.samples[idx];
      const dx = x - s.position.x;
      const dz = z - s.position.z;
      let score = dx * dx + dz * dz;
      if (yHint !== undefined) {
        const dy = yHint - s.position.y;
        score += dy * dy * 0.35;
      }
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    };

    if (hintDistance !== undefined) {
      const centerIdx =
        Math.floor((this.wrapDistance(hintDistance) / this.totalLength) * this.sampleCount) %
        this.sampleCount;
      const windowRadius = 35;
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (centerIdx + offset + this.sampleCount) % this.sampleCount;
        evalIdx(idx);
      }
      // If far from track locally, verify full scan
      if (bestScore > 26 * 26) {
        for (let i = 0; i < this.sampleCount; i += 2) {
          evalIdx(i);
        }
      }
    } else {
      for (let i = 0; i < this.sampleCount; i += 2) {
        evalIdx(i);
      }
      const coarse = bestIdx;
      for (let offset = -3; offset <= 3; offset++) {
        evalIdx((coarse + offset + this.sampleCount) % this.sampleCount);
      }
    }

    // Refine sub-sample interpolation using adjacent samples
    const center = this.samples[bestIdx];
    const prev = this.samples[(bestIdx - 1 + this.sampleCount) % this.sampleCount];
    const next = this.samples[(bestIdx + 1) % this.sampleCount];

    const vx = x - center.position.x;
    const vz = z - center.position.z;
    const proj = vx * center.tangent.x + vz * center.tangent.z;
    const segStep = this.totalLength / this.sampleCount;
    const refinedDist = this.wrapDistance(center.distance + Math.max(-segStep, Math.min(segStep, proj)));
    const sample = this.sampleAtDistance(refinedDist);

    const dx = x - sample.position.x;
    const dz = z - sample.position.z;
    const lateralOffset = dx * sample.flatRight.x + dz * sample.flatRight.z;
    const distSqXZ = dx * dx + dz * dz;

    void prev;
    void next;
    return { sample, lateralOffset, distSqXZ };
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
