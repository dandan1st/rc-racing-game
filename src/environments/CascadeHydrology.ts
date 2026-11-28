import type { TrackSample } from '../types/game';

export interface WaterfallConfig {
  crestX: number;
  crestZ: number;
  poolX: number;
  poolZ: number;
  topY: number;
  midLedgeY: number;
  poolWaterY: number;
  poolRadius: number;
  width: number;
}

export const CASCADE_WATER_LEVEL_Y = 0.34;

export const CASCADE_WATERFALL: WaterfallConfig = {
  crestX: 28,
  crestZ: 156,
  poolX: 28,
  poolZ: 141,
  topY: 14.2,
  midLedgeY: 7.2,
  poolWaterY: CASCADE_WATER_LEVEL_Y,
  poolRadius: 13.5,
  width: 11.5,
};

export interface StreamPolyline {
  id: string;
  halfWidth: number;
  waterY: number;
  points: ReadonlyArray<{ x: number; z: number }>;
}

/**
 * Connected mountain-fed stream network for Cascade Creek.
 * Streams intersect the main dirt track across 5 shallow river fords plus flow
 * underneath the elevated wooden bridge gorge.
 */
export const CASCADE_STREAMS: ReadonlyArray<StreamPolyline> = [
  {
    id: 'mainRiver',
    halfWidth: 4.5,
    waterY: CASCADE_WATER_LEVEL_Y,
    points: [
      { x: 28, z: 144 }, // Waterfall plunge pool outflow
      { x: 19, z: 128 },
      { x: 8, z: 112 }, // Underneath elevated timber bridge
      { x: -6, z: 88 },
      { x: -12, z: 64 },
      { x: 0, z: 44 }, // Ford #1 (Start straight crossing)
      { x: -12, z: 16 },
      { x: -30, z: -16 },
      { x: -52, z: -46 }, // Ford #5 (Lower south bend crossing)
      { x: -78, z: -84 },
      { x: -102, z: -115 },
    ],
  },
  {
    id: 'eastSpillway',
    halfWidth: 3.9,
    waterY: CASCADE_WATER_LEVEL_Y,
    points: [
      { x: 33, z: 142 }, // Plunge pool east spillway
      { x: 48, z: 134 }, // Ford #3 (Waterfall overlook ford)
      { x: 68, z: 116 },
      { x: 74, z: 92 },
      { x: 76, z: 62 }, // Ford #2 (East canyon crossing)
      { x: 86, z: 34 },
      { x: 98, z: 4 },
      { x: 112, z: -28 },
    ],
  },
  {
    id: 'westCreek',
    halfWidth: 3.7,
    waterY: CASCADE_WATER_LEVEL_Y,
    points: [
      { x: -145, z: 122 }, // NW mountain spring
      { x: -122, z: 96 },
      { x: -104, z: 74 },
      { x: -88, z: 56 }, // Ford #4 (West pine creek crossing)
      { x: -108, z: 34 },
      { x: -128, z: 12 },
      { x: -148, z: -12 },
    ],
  },
];

export interface CascadeHydrologySample {
  distToStream: number;
  streamHalfWidth: number;
  waterY: number;
  flowDirX: number;
  flowDirZ: number;
  distToPool: number;
  inPool: boolean;
  inStreamChannel: boolean;
  waterfallCliffWeight: number;
  nearWaterfallAlcove: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function distToSegmentXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; dirX: number; dirZ: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) {
    return { dist: Math.hypot(px - ax, pz - az), dirX: 0, dirZ: -1 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  const len = Math.sqrt(lenSq);
  return {
    dist: Math.hypot(px - cx, pz - cz),
    dirX: vx / len,
    dirZ: vz / len,
  };
}

/**
 * Pure spatial hydrology query for Cascade Creek.
 * Shared across TerrainGenerator, WaterSystem, GrassSystem, VegetationGenerator, and AudioManager.
 */
export function sampleCascadeHydrology(x: number, z: number): CascadeHydrologySample {
  let bestDist = Infinity;
  let bestHalfW = 4.0;
  let bestWaterY = CASCADE_WATER_LEVEL_Y;
  let bestFlowX = 0;
  let bestFlowZ = -1;

  for (let s = 0; s < CASCADE_STREAMS.length; s++) {
    const stream = CASCADE_STREAMS[s];
    const pts = stream.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const hit = distToSegmentXZ(x, z, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z);
      // Slight organic meander offset so channels feel carved by real water
      const meanderShift = Math.sin(x * 0.14 + z * 0.11 + s * 1.9) * 0.55;
      const effectiveDist = Math.max(0, hit.dist + meanderShift * 0.35);
      if (effectiveDist < bestDist) {
        bestDist = effectiveDist;
        bestHalfW = stream.halfWidth;
        bestWaterY = stream.waterY;
        bestFlowX = hit.dirX;
        bestFlowZ = hit.dirZ;
      }
    }
  }

  const dxPool = (x - CASCADE_WATERFALL.poolX) / (CASCADE_WATERFALL.poolRadius * 1.05);
  const dzPool = (z - CASCADE_WATERFALL.poolZ) / (CASCADE_WATERFALL.poolRadius * 0.92);
  const distToPool = Math.hypot(dxPool, dzPool) * CASCADE_WATERFALL.poolRadius;
  const inPool = distToPool < CASCADE_WATERFALL.poolRadius;

  // Granite waterfall cliff behind crest (28, 156..196) wrapping slightly around north flanks
  const dxCliff = (x - CASCADE_WATERFALL.crestX) / 24.0;
  const dzCliff = (z - (CASCADE_WATERFALL.crestZ + 17.0)) / 18.0;
  const cliffEllip = Math.hypot(dxCliff, dzCliff);
  const waterfallCliffWeight =
    z >= CASCADE_WATERFALL.crestZ - 5.0 ? Math.max(0, 1.0 - cliffEllip) : 0;

  const nearWaterfallAlcove =
    Math.hypot((x - 28) / 28, (z - 150) / 26) < 1.05;

  const inStreamChannel = bestDist < bestHalfW + 1.8 || inPool;

  return {
    distToStream: bestDist,
    streamHalfWidth: bestHalfW,
    waterY: bestWaterY,
    flowDirX: bestFlowX,
    flowDirZ: bestFlowZ,
    distToPool,
    inPool,
    inStreamChannel,
    waterfallCliffWeight,
    nearWaterfallAlcove,
  };
}

/**
 * Computes Cascade Creek surrounding terrain height with carved stream beds,
 * waterfall plunge basin, sculpted rocky waterfall cliffside, and smooth road blending.
 */
export function evaluateCascadeSurroundingTerrain(
  x: number,
  z: number,
  closestSample: TrackSample,
  absLat: number,
  halfWidth: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): number {
  const hydro = sampleCascadeHydrology(x, z);

  // Rolling woodland terrain noise
  const hillNoise =
    Math.sin(x * 0.024) * Math.cos(z * 0.024) * 3.6 +
    Math.sin(x * 0.052 + 1.1) * Math.sin(z * 0.046 + 0.8) * 1.8 +
    Math.cos((x - z) * 0.019) * 2.2;

  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const radialDist = Math.hypot(x - cx, z - cz);
  const rimRise = Math.max(0, radialDist - 150) * 0.14;

  // Gorge valley carved under the timber bridge (around x ~ 8, z ~ 112)
  const gorgeDx = (x - 10) / 34;
  const gorgeDz = (z - 114) / 20;
  const bridgeGorgeCarve = Math.exp(-(gorgeDx * gorgeDx * 0.45 + gorgeDz * gorgeDz)) * 4.8;

  // Sculpted cliff massif rising steeply behind the waterfall crest
  let cliffHeight = 0;
  if (hydro.waterfallCliffWeight > 0.001) {
    const w = hydro.waterfallCliffWeight;
    const smoothW = w * w * (3 - 2 * w);
    const crag =
      Math.sin(x * 0.22) * Math.cos(z * 0.19) * 1.15 +
      Math.cos(x * 0.41 + z * 0.37) * 0.55;
    cliffHeight = smoothW * 16.4 + smoothW * crag;
  }

  let rawNaturalY = Math.max(
    -1.6,
    closestSample.position.y * 0.55 + hillNoise * 0.65 + rimRise - bridgeGorgeCarve + cliffHeight,
  );

  // Carve smooth riverbed trough along all cross-streams outside the road corridor
  if (hydro.distToStream < hydro.streamHalfWidth + 3.4) {
    const bankT = Math.max(0, Math.min(1, hydro.distToStream / (hydro.streamHalfWidth + 3.4)));
    const carveMask = 1.0 - bankT * bankT * (3 - 2 * bankT);
    const targetBedY =
      hydro.waterY - 0.52 + (bankT * bankT) * 0.34;
    rawNaturalY = lerp(rawNaturalY, Math.min(rawNaturalY, targetBedY), carveMask * 0.94);
  }

  // Carve deeper emerald plunge pool directly beneath the waterfall
  if (hydro.distToPool < CASCADE_WATERFALL.poolRadius + 4.0) {
    const poolT = Math.max(
      0,
      Math.min(1, hydro.distToPool / (CASCADE_WATERFALL.poolRadius + 4.0)),
    );
    const poolMask = 1.0 - poolT * poolT * (3 - 2 * poolT);
    const targetPoolY = hydro.waterY - 1.05 + poolT * poolT * 0.55;
    rawNaturalY = lerp(rawNaturalY, Math.min(rawNaturalY, targetPoolY), poolMask);
  }

  // Keep terrain low under the elevated timber bridge so the river flows unobstructed
  if (closestSample.isBridge) {
    const bridgeClearanceBlend = Math.min(1, Math.max(0, (absLat - halfWidth) / 14));
    const underBridgeY = -0.25 + bridgeClearanceBlend * 0.4;
    return lerp(underBridgeY, rawNaturalY, bridgeClearanceBlend);
  }

  // Blend smoothly from track shoulder outward; tighten blend at stream fords so riverbanks meet the water cleanly
  const isAtStreamBank = hydro.distToStream < hydro.streamHalfWidth + 1.5;
  const blendDist = isAtStreamBank ? 4.2 : 10.5;
  const edgeDist = Math.max(0, absLat - (halfWidth + 0.55));
  const blend = Math.min(1, edgeDist / blendDist);
  const smoothBlend = blend * blend * (3 - 2 * blend);
  const roadEdgeBaseY = closestSample.position.y - 0.18;

  return lerp(roadEdgeBaseY, rawNaturalY, smoothBlend);
}
