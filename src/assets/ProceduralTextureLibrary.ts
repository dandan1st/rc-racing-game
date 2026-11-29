import {
  BaseTexture,
  DynamicTexture,
  Engine,
  RawCubeTexture,
  RawTexture,
  Scene,
  Texture,
} from '@babylonjs/core';
import {
  ATMOSPHERE_PRESETS,
  type SkyAtmospherePreset,
} from '../environments/ProceduralSky';
import type { GraphicsQuality } from '../types/game';
import type { AssetRegistry } from './AssetRegistry';



export type SurfaceTextureKind =
  | 'dirt'
  | 'gravel'
  | 'asphalt'
  | 'mud'
  | 'grass'
  | 'soil'
  | 'rock'
  | 'wood'
  | 'metal'
  | 'concrete'
  | 'water'
  | 'sand'
  | 'forestFloor';

export interface SurfaceTextureMaps {
  size: number;
  albedo: Uint8Array;
  height: Float32Array;
  normal: Uint8Array;
  orm: Uint8Array;
}

export interface SurfaceTextureSet {
  albedo: RawTexture;
  normal: RawTexture;
  orm: RawTexture;
}

export function getTextureResolutionForQuality(
  quality: GraphicsQuality = 'high',
  isSoftwareGl = false,
): number {
  if (isSoftwareGl || quality === 'low') return 256;
  if (quality === 'medium') return 512;
  return 1024;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return fract(n);
}

function valueNoisePeriodic(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);

  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbmPeriodic(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoisePeriodic(u, v, p, seed + o * 19) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function voronoiF1F2Periodic(
  u: number,
  v: number,
  period: number,
  seed: number,
): { f1: number; f2: number; edge: number; id: number; id2: number } {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 10.0;
  let f2 = 10.0;
  let id = 0;
  let id2 = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = hash2Periodic(cx, cy, period, seed);
      const py = hash2Periodic(cx + 17, cy + 31, period, seed + 1);
      const d = Math.hypot(cx + px - x, cy + py - y);
      if (d < f1) {
        f2 = f1;
        id2 = id;
        f1 = d;
        id = hash2Periodic(cx, cy, period, seed + 2);
      } else if (d < f2) {
        f2 = d;
        id2 = hash2Periodic(cx, cy, period, seed + 2);
      }
    }
  }
  return {
    f1: Math.min(1, f1),
    f2: Math.min(1, f2),
    edge: clamp01(f2 - f1),
    id,
    id2,
  };
}

export function buildNormalAndOrmBuffers(
  size: number,
  height: Float32Array,
  strength: number,
  roughBase: number,
  roughVar: number,
  roughOverride?: Float32Array,
  aoOverride?: Float32Array,
  metallicOverride?: Float32Array,
): { normal: Uint8Array; orm: Uint8Array } {
  const nBuf = new Uint8Array(size * size * 4);
  const ormBuf = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = height[y * size + xm];
      const hR = height[y * size + xp];
      const hU = height[ym * size + x];
      const hD = height[yp * size + x];

      const dx = (hR - hL) * strength;
      const dy = (hD - hU) * strength;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = invLen;

      const pIdx = y * size + x;
      const idx = pIdx * 4;
      nBuf[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      nBuf[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      nBuf[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      nBuf[idx + 3] = 255;

      const h = height[pIdx];
      const aoVal = aoOverride ? aoOverride[pIdx] : 0.64 + h * 0.36;
      const roughVal = roughOverride
        ? roughOverride[pIdx]
        : roughBase + (1 - h) * roughVar;
      const metVal = metallicOverride ? metallicOverride[pIdx] : 0;

      ormBuf[idx] = clampByte(clamp01(aoVal) * 255);
      ormBuf[idx + 1] = clampByte(clamp01(roughVal) * 255);
      ormBuf[idx + 2] = clampByte(clamp01(metVal) * 255);
      ormBuf[idx + 3] = 255;
    }
  }

  return { normal: nBuf, orm: ormBuf };
}

export function generateAtmosphereCubeFaces(
  size: number,
  preset: SkyAtmospherePreset,
  sunDirToSky: { x: number; y: number; z: number },
): Uint8Array[] {
  const pal = ATMOSPHERE_PRESETS[preset];
  const sLen = Math.hypot(sunDirToSky.x, sunDirToSky.y, sunDirToSky.z) || 1;
  const sx = sunDirToSky.x / sLen;
  const sy = sunDirToSky.y / sLen;
  const sz = sunDirToSky.z / sLen;

  const faces: Uint8Array[] = [];
  const dirForFace = (face: number, u: number, v: number) => {
    switch (face) {
      case 0: return { x: 1, y: -v, z: -u };
      case 1: return { x: -1, y: -v, z: u };
      case 2: return { x: u, y: 1, z: v };
      case 3: return { x: u, y: -1, z: -v };
      case 4: return { x: u, y: -v, z: 1 };
      default: return { x: -u, y: -v, z: -1 };
    }
  };

  for (let f = 0; f < 6; f++) {
    const buf = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = (y / (size - 1)) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const u = (x / (size - 1)) * 2 - 1;
        const d = dirForFace(f, u, v);
        const len = Math.hypot(d.x, d.y, d.z) || 1;
        const dx = d.x / len;
        const dy = d.y / len;
        const dz = d.z / len;

        let r = 0;
        let g = 0;
        let b = 0;

        if (dy >= 0) {
          const optical = 1 - Math.exp(-Math.pow(dy + 0.02, 0.65) * 3.2);
          const tMid = smoothstep(0, 0.34, optical);
          const tZen = smoothstep(0.32, 0.96, optical);

          r = (1 - tMid) * pal.horizon.r + tMid * pal.midSky.r;
          g = (1 - tMid) * pal.horizon.g + tMid * pal.midSky.g;
          b = (1 - tMid) * pal.horizon.b + tMid * pal.midSky.b;

          r = (1 - tZen) * r + tZen * pal.zenith.r;
          g = (1 - tZen) * g + tZen * pal.zenith.g;
          b = (1 - tZen) * b + tZen * pal.zenith.b;

          if (dy > 0.04) {
            const proj = 1 / (dy + 0.16);
            const cu = (dx * proj * 0.18 + 5.0) * 0.5;
            const cv = (dz * proj * 0.18 + 5.0) * 0.5;
            const warp = fbmPeriodic(fract(cu * 0.5), fract(cv * 0.5), 4, 2, 19);
            const cVal = fbmPeriodic(fract(cu + warp * 0.2), fract(cv - warp * 0.18), 6, 3, 47);
            const cMask = smoothstep(0.51, 0.74, cVal) * smoothstep(0.04, 0.24, dy);
            if (cMask > 0.01) {
              const cSun = fbmPeriodic(
                fract(cu + sx * 0.04 + warp * 0.2),
                fract(cv + sz * 0.04 - warp * 0.18),
                6,
                2,
                47,
              );
              const lit = Math.max(0.32, Math.min(1, 0.85 - (cSun - cVal) * 2.5));
              const cr = (1 - lit) * pal.cloudShadowTint.r + lit * pal.sunTint.r;
              const cg = (1 - lit) * pal.cloudShadowTint.g + lit * pal.sunTint.g;
              const cb = (1 - lit) * pal.cloudShadowTint.b + lit * pal.sunTint.b;
              r = (1 - cMask * 0.82) * r + cMask * 0.82 * cr;
              g = (1 - cMask * 0.82) * g + cMask * 0.82 * cg;
              b = (1 - cMask * 0.82) * b + cMask * 0.82 * cb;
            }
          }

          const dotSun = Math.max(0, dx * sx + dy * sy + dz * sz);
          const sunBoost = Math.pow(dotSun, 48) * 1.15 + Math.pow(dotSun, 5) * 0.28;
          r += sunBoost * pal.sunTint.r;
          g += sunBoost * pal.sunTint.g;
          b += sunBoost * pal.sunTint.b;
        } else {
          const t = smoothstep(0, -0.35, dy);
          r = (1 - t) * pal.haze.r * 0.72 + t * pal.groundBounce.r;
          g = (1 - t) * pal.haze.g * 0.72 + t * pal.groundBounce.g;
          b = (1 - t) * pal.haze.b * 0.72 + t * pal.groundBounce.b;
        }

        const idx = (y * size + x) * 4;
        buf[idx] = clampByte(r * 255);
        buf[idx + 1] = clampByte(g * 255);
        buf[idx + 2] = clampByte(b * 255);
        buf[idx + 3] = 255;
      }
    }
    faces.push(buf);
  }
  return faces;
}

/**
 * Pure deterministic procedural generator producing coherent Albedo, Height, Normal, and ORM maps
 * for all 12 core physical & environmental surface types plus forestFloor.
 */
export function generateSurfaceTextureMaps(
  kind: SurfaceTextureKind,
  size: number,
  seedOffset = 0,
): SurfaceTextureMaps {
  const total = size * size;
  const albedo = new Uint8Array(total * 4);
  const height = new Float32Array(total);
  const roughBuf = new Float32Array(total);
  const aoBuf = new Float32Array(total);
  const metalBuf = new Float32Array(total);

  let normalStrength = 3.5;

  if (kind === 'dirt') {
    normalStrength = 3.8;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const warpU = fract(u + (fbmPeriodic(u, v, 4, 2, 7 + seedOffset) - 0.5) * 0.07);
        const warpV = fract(v + (fbmPeriodic(u, v, 4, 2, 13 + seedOffset) - 0.5) * 0.07);
        const coarse = fbmPeriodic(warpU, warpV, 5, 4, 11 + seedOffset);
        const midSoil = fbmPeriodic(u, v, 16, 3, 37 + seedOffset);
        const fineGrain = fbmPeriodic(u, v, 48, 3, 61 + seedOffset);
        const grit = valueNoisePeriodic(u, v, 112, 73 + seedOffset);
        const micro = valueNoisePeriodic(u, v, 224, 91 + seedOffset);

        const rutWarp = (fbmPeriodic(u, v, 3, 2, 19 + seedOffset) - 0.5) * 0.04;
        const dR1 = Math.abs(u - (0.31 + rutWarp));
        const dR2 = Math.abs(u - (0.69 + rutWarp));
        const rut = Math.exp(-(dR1 * dR1) / 0.0075) + Math.exp(-(dR2 * dR2) / 0.0075);
        const lugWave = 0.5 + 0.5 * Math.sin(v * Math.PI * 52 + dR1 * 16);
        const shoulderDry = Math.pow(Math.abs(u - 0.5) * 2.0, 2.0);
        const pebble = grit > 0.89 ? (grit - 0.89) * 5.2 : 0;

        const h = clamp01(
          coarse * 0.36 + midSoil * 0.28 + fineGrain * 0.2 + micro * 0.14 + pebble * 0.2 -
            rut * (0.14 + lugWave * 0.025) + shoulderDry * 0.06,
        );
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.66 + h * 0.34);
        roughBuf[pIdx] = clamp01(0.84 - rut * 0.24 + shoulderDry * 0.1 + (1 - h) * 0.07);

        let r = 88 + coarse * 24 + midSoil * 14 + fineGrain * 8 + micro * 5;
        let g = 63 + coarse * 18 + midSoil * 10 + fineGrain * 6 + micro * 4;
        let b = 42 + coarse * 12 + midSoil * 7 + fineGrain * 4 + micro * 3;
        const rutShade = rut * (0.9 + lugWave * 0.16);
        r -= rutShade * 21;
        g -= rutShade * 15;
        b -= rutShade * 11;
        r += shoulderDry * 11;
        g += shoulderDry * 9;
        b += shoulderDry * 6;
        if (pebble > 0.12) {
          r += 18;
          g += 16;
          b += 13;
        }
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r);
        albedo[idx + 1] = clampByte(g);
        albedo[idx + 2] = clampByte(b);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'gravel') {
    normalStrength = 6.2;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const wU = fract(u + (valueNoisePeriodic(u, v, 36, 17 + seedOffset) - 0.5) * 0.014);
        const wV = fract(v + (valueNoisePeriodic(u, v, 36, 29 + seedOffset) - 0.5) * 0.014);
        const coarseStone = voronoiF1F2Periodic(wU, wV, 22, 67 + seedOffset);
        const medStone = voronoiF1F2Periodic(wU, wV, 44, 131 + seedOffset);
        const fineGrit = valueNoisePeriodic(u, v, 112, 88 + seedOffset);
        const stoneSurface = fbmPeriodic(u, v, 32, 3, 211 + seedOffset);

        const coarseMask = smoothstep(0.04, 0.16, coarseStone.edge) * smoothstep(0.35, 0.72, coarseStone.id);
        const coarseFacet = clamp01(0.45 + smoothstep(0.03, 0.24, coarseStone.edge) * 0.55);
        const medFacet = clamp01(0.28 + smoothstep(0.02, 0.2, medStone.edge) * 0.52);

        const stoneRelief = coarseMask * coarseFacet * 0.92 + (1 - coarseMask) * medFacet * 0.74;
        const crevice = smoothstep(0.0, 0.1, coarseMask > 0.45 ? coarseStone.edge : medStone.edge);
        const h = clamp01(stoneRelief * 0.76 + stoneSurface * 0.14 + fineGrit * 0.1);
        const stoneFacet = coarseMask > 0.45 ? coarseFacet : medFacet;

        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.42 + crevice * 0.42 + h * 0.16);
        roughBuf[pIdx] = clamp01(0.84 + (1 - stoneFacet) * 0.12);

        const stoneId = coarseMask > 0.45 ? coarseStone.id : medStone.id;
        let r = 98 + stoneSurface * 28 + fineGrit * 16;
        let g = 95 + stoneSurface * 26 + fineGrit * 15;
        let b = 89 + stoneSurface * 24 + fineGrit * 14;
        if (stoneId < 0.24) {
          r *= 0.68;
          g *= 0.69;
          b *= 0.72;
        } else if (stoneId < 0.52) {
          r += 24;
          g += 14;
          b -= 6;
        } else if (stoneId > 0.8) {
          r += 34;
          g += 33;
          b += 30;
        } else {
          b += 8;
        }
        const gapShade = 0.54 + crevice * 0.46;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r * gapShade);
        albedo[idx + 1] = clampByte(g * gapShade);
        albedo[idx + 2] = clampByte(b * gapShade);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'asphalt') {
    normalStrength = 3.2;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const chipsCoarse = voronoiF1F2Periodic(u, v, 44, 17 + seedOffset);
        const chipsFine = voronoiF1F2Periodic(u, v, 88, 61 + seedOffset);
        const binder = fbmPeriodic(u, v, 14, 3, 59 + seedOffset);
        const microGrain = valueNoisePeriodic(u, v, 160, 43 + seedOffset);

        const crackWarp = (fbmPeriodic(u, v, 8, 3, 149 + seedOffset) - 0.5) * 0.14;
        const crackDist = Math.abs(fract(u * 2 + v * 0.35 + crackWarp) - 0.5);
        const crack = (1 - smoothstep(0.0008, 0.0042, crackDist)) * smoothstep(0.42, 0.72, binder);

        const t1 = Math.exp(-Math.pow((u - 0.28) / 0.12, 2));
        const t2 = Math.exp(-Math.pow((u - 0.72) / 0.12, 2));
        const tireWear = clamp01(t1 + t2);

        const chip1 = chipsCoarse.f1 < 0.62 ? (0.62 - chipsCoarse.f1) * 1.45 : 0;
        const chip2 = chipsFine.f1 < 0.56 ? (0.56 - chipsFine.f1) * 1.2 : 0;
        const h = clamp01(0.42 + chip1 * 0.32 + chip2 * 0.18 + binder * 0.1 + microGrain * 0.08 - crack * 0.16);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.74 - crack * 0.26 + h * 0.26);
        roughBuf[pIdx] = clamp01(0.86 - tireWear * 0.22 + chip1 * 0.06);

        let tone = 44 + binder * 14 + microGrain * 14;
        if (chip1 > 0.12 || chip2 > 0.14) {
          const idHue = (chipsCoarse.id * 97 + chipsFine.id * 53) % 24;
          tone += 15 + idHue * 0.85;
        }
        tone -= tireWear * 10;
        tone *= 1 - crack * 0.34;
        const tintWarm = chipsCoarse.id > 0.72 ? 4 : 0;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(tone + tintWarm);
        albedo[idx + 1] = clampByte(tone + 1 + tintWarm * 0.4);
        albedo[idx + 2] = clampByte(tone + 4);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'concrete') {
    normalStrength = 3.0;
    const slabs = 4;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const slabV = Math.floor(v * slabs);
      const localV = fract(v * slabs);
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const slabU = Math.floor(u * slabs);
        const localU = fract(u * slabs);
        const slabTint = (hash2Periodic(slabU, slabV, slabs * 4, 211 + seedOffset) - 0.5) * 18;

        const jU = Math.min(localU, 1 - localU);
        const jV = Math.min(localV, 1 - localV);
        const jointMask = Math.max(1 - smoothstep(0.006, 0.022, jU), 1 - smoothstep(0.006, 0.022, jV));

        const brushed = fbmPeriodic(u * 2.5, v * 0.45, 32, 3, 83 + seedOffset);
        const stain = fbmPeriodic(u, v, 4, 3, 179 + seedOffset);
        const microPit = valueNoisePeriodic(u, v, 112, 97 + seedOffset);
        const agg = voronoiF1F2Periodic(u, v, 34, 103 + seedOffset);

        const hairlineWarp = (fbmPeriodic(u, v, 8, 2, 233 + seedOffset) - 0.5) * 0.1;
        const hLineDist = Math.abs(fract(u * 1.4 - v * 0.8 + hairlineWarp) - 0.5);
        const hairline = (1 - smoothstep(0.001, 0.006, hLineDist)) * smoothstep(0.55, 0.82, stain);

        const pit = microPit < 0.13 ? (0.13 - microPit) * 5.2 : 0;
        const aggSpeck = agg.f1 < 0.18 ? (0.18 - agg.f1) * 1.8 : 0;

        const h = clamp01(0.54 + brushed * 0.24 - pit * 0.36 + aggSpeck * 0.16 - jointMask * 0.42 - hairline * 0.25);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.72 - jointMask * 0.48 - pit * 0.22 + h * 0.28);
        roughBuf[pIdx] = clamp01(0.68 + stain * 0.18 + jointMask * 0.18 - brushed * 0.08);

        let tone = 160 + slabTint + brushed * 24 - pit * 46 - stain * 22;
        if (aggSpeck > 0.1) tone -= 20;
        tone *= 1 - jointMask * 0.46 - hairline * 0.32;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(tone + jointMask * 6 + stain * 4);
        albedo[idx + 1] = clampByte(tone - 1);
        albedo[idx + 2] = clampByte(tone - 5 - stain * 4);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'wood') {
    normalStrength = 4.6;
    const planks = 10;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const plankIdx = Math.floor(v * planks);
      const localV = fract(v * planks);
      const seam = localV < 0.04 || localV > 0.96;
      const seamChamfer = smoothstep(0.04, 0.12, localV) * smoothstep(0.04, 0.12, 1 - localV);
      const plankTone = 0.72 + hash2Periodic(plankIdx, 3, 32, 55 + seedOffset) * 0.52;
      const buttOffset = (plankIdx % 2) * 0.5 + hash2Periodic(plankIdx, 9, 32, 81 + seedOffset) * 0.18;

      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const buttDist = Math.abs(fract(u + buttOffset) - 0.5);
        const buttSeam = buttDist < 0.007;

        const warp = fbmPeriodic(u * 0.4 + plankIdx * 0.17, v * 3.0, 12, 3, 41 + seedOffset);
        const rings = 0.5 + 0.5 * Math.sin((localV * 11.0 + warp * 5.2 + Math.sin(u * Math.PI * 3) * 0.8) * Math.PI);
        const transverseGrain = Math.sin(u * Math.PI * 16.0 + warp * 2.5) * 0.5 + 0.5;
        const rayFiber = valueNoisePeriodic(u * 0.25, v * 8.0, 64, 127 + seedOffset);

        const knotU = fract(0.28 + plankIdx * 0.37);
        const du = Math.min(Math.abs(u - knotU), 1 - Math.abs(u - knotU));
        const dv = localV - 0.5;
        const knotDist = Math.hypot(du * 7.5, dv * 2.6);
        const knot = Math.exp(-knotDist * knotDist * 2.4);

        const isGap = seam || buttSeam;
        const boltU = Math.abs(fract(u * 2.0) - 0.5) < 0.08;
        const boltV = localV < 0.08 || localV > 0.92;
        const isBolt = boltU && boltV && !isGap;

        const h = isGap
          ? 0.02
          : clamp01(0.32 + rings * 0.45 + transverseGrain * 0.2 + rayFiber * 0.14 + seamChamfer * 0.18 - knot * 0.25 + (isBolt ? 0.08 : 0));
        height[pIdx] = h;
        aoBuf[pIdx] = isGap ? 0.24 : clamp01(0.52 + seamChamfer * 0.32 + h * 0.22);
        roughBuf[pIdx] = isGap ? 0.94 : (isBolt ? 0.35 : clamp01(0.6 + (1 - rings) * 0.26 + knot * 0.1));
        metalBuf[pIdx] = isBolt ? 220 : 0.0;

        let r = (98 + rings * 44 + transverseGrain * 28 + rayFiber * 14) * plankTone;
        let g = (66 + rings * 30 + transverseGrain * 18 + rayFiber * 10) * plankTone;
        let b = (38 + rings * 18 + transverseGrain * 12 + rayFiber * 7) * plankTone;
        r *= 1 - knot * 0.55;
        g *= 1 - knot * 0.6;
        b *= 1 - knot * 0.64;
        const gapDim = 0.52 + 0.48 * seamChamfer;
        r *= gapDim;
        g *= gapDim;
        b *= gapDim;
        if (isGap) {
          r *= 0.12;
          g *= 0.11;
          b *= 0.1;
        }
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r);
        albedo[idx + 1] = clampByte(g);
        albedo[idx + 2] = clampByte(b);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'forestFloor') {
    normalStrength = 4.0;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const soilBase = fbmPeriodic(u, v, 5, 4, 123 + seedOffset);
        const mossPatch = smoothstep(0.34, 0.72, fbmPeriodic(u + 0.13, v + 0.27, 6, 3, 211 + seedOffset));
        const leafBed = smoothstep(0.45, 0.78, fbmPeriodic(u + 0.41, v + 0.19, 14, 3, 347 + seedOffset));
        const needleGridA = valueNoisePeriodic(u * 2.8 + v * 1.1, v * 0.7 - u * 1.3, 56, 309 + seedOffset);
        const needleGridB = valueNoisePeriodic(u * 0.8 - v * 2.4, v * 2.6 + u * 0.9, 64, 401 + seedOffset);
        const rootNoise = fbmPeriodic(u * 0.5, v * 2.0, 5, 3, 509 + seedOffset);
        const rootRidge = smoothstep(0.78, 0.92, Math.sin(u * Math.PI * 6 + rootNoise * 5.0) * 0.5 + 0.5);
        const microLoam = valueNoisePeriodic(u, v, 128, 613 + seedOffset);
        const pineNeedle = Math.max(
          needleGridA > 0.8 ? (needleGridA - 0.8) * 4.2 : 0,
          needleGridB > 0.81 ? (needleGridB - 0.81) * 4.4 : 0,
        );
        const h = clamp01(
          soilBase * 0.44 + mossPatch * 0.24 + rootRidge * 0.18 + microLoam * 0.1 + Math.min(0.14, pineNeedle * 0.14),
        );
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.58 + h * 0.42);
        roughBuf[pIdx] = clamp01(0.84 + (1 - mossPatch) * 0.1);

        let r = 52 + soilBase * 24 + microLoam * 9;
        let g = 45 + soilBase * 21 + microLoam * 8;
        let b = 30 + soilBase * 13 + microLoam * 5;
        r = r * (1 - mossPatch * 0.65) + (46 + mossPatch * 22) * (mossPatch * 0.65);
        g = g * (1 - mossPatch * 0.65) + (74 + mossPatch * 26) * (mossPatch * 0.65);
        b = b * (1 - mossPatch * 0.65) + (34 + mossPatch * 12) * (mossPatch * 0.65);
        r = r * (1 - leafBed * 0.34) + 84 * (leafBed * 0.34);
        g = g * (1 - leafBed * 0.34) + 56 * (leafBed * 0.34);
        b = b * (1 - leafBed * 0.34) + 30 * (leafBed * 0.34);
        if (pineNeedle > 0.1) {
          const pn = Math.min(0.55, pineNeedle * 0.55);
          r = r * (1 - pn) + 86 * pn;
          g = g * (1 - pn) + 60 * pn;
          b = b * (1 - pn) + 32 * pn;
        }
        if (rootRidge > 0.15) {
          const rt = rootRidge * 0.6;
          r = r * (1 - rt) + 72 * rt;
          g = g * (1 - rt) + 52 * rt;
          b = b * (1 - rt) + 34 * rt;
        }
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r);
        albedo[idx + 1] = clampByte(g);
        albedo[idx + 2] = clampByte(b);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'mud') {
    normalStrength = 4.8;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const wU = fract(u + (fbmPeriodic(u, v, 4, 2, 71 + seedOffset) - 0.5) * 0.12);
        const wV = fract(v + (fbmPeriodic(u, v, 4, 2, 89 + seedOffset) - 0.5) * 0.12);
        const basin = fbmPeriodic(wU, wV, 4, 4, 313 + seedOffset);
        const clod = voronoiF1F2Periodic(wU, wV, 16, 421 + seedOffset);
        const fineSilt = valueNoisePeriodic(u, v, 84, 519 + seedOffset);

        const wetness = 1 - smoothstep(0.38, 0.64, basin);
        const clodLift = smoothstep(0.03, 0.25, clod.edge) * (1 - wetness * 0.65);

        const h = clamp01(basin * 0.62 + clodLift * 0.28 + fineSilt * 0.1);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.48 + smoothstep(0.0, 0.14, clod.edge) * 0.24 + h * 0.28);
        roughBuf[pIdx] = clamp01(0.88 * (1 - wetness) + 0.14 * wetness);

        const dryR = 114 + clodLift * 24 + fineSilt * 12;
        const dryG = 88 + clodLift * 18 + fineSilt * 9;
        const dryB = 62 + clodLift * 12 + fineSilt * 7;
        const wetR = 38 + fineSilt * 8;
        const wetG = 29 + fineSilt * 6;
        const wetB = 20 + fineSilt * 5;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(dryR * (1 - wetness) + wetR * wetness);
        albedo[idx + 1] = clampByte(dryG * (1 - wetness) + wetG * wetness);
        albedo[idx + 2] = clampByte(dryB * (1 - wetness) + wetB * wetness);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'grass') {
    normalStrength = 3.6;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const macro = fbmPeriodic(u, v, 5, 3, 211 + seedOffset);
        const tuft = fbmPeriodic(u * 2, v * 2, 18, 3, 317 + seedOffset);
        const blade = valueNoisePeriodic(u * 1.5, v * 3.0, 72, 419 + seedOffset);
        const thatch = smoothstep(0.55, 0.85, fbmPeriodic(u, v, 10, 2, 511 + seedOffset));
        const h = clamp01(0.32 + macro * 0.25 + tuft * 0.24 + blade * 0.19);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.54 + h * 0.46);
        roughBuf[pIdx] = clamp01(0.76 + (1 - h) * 0.16);
        let r = 56 + macro * 22 + blade * 16 + thatch * 26;
        let g = 88 + macro * 28 + tuft * 18 + blade * 14;
        let b = 40 + macro * 14 + blade * 8 + thatch * 10;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r);
        albedo[idx + 1] = clampByte(g);
        albedo[idx + 2] = clampByte(b);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'soil') {
    normalStrength = 4.2;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const loam = fbmPeriodic(u, v, 6, 4, 601 + seedOffset);
        const crumb = voronoiF1F2Periodic(u, v, 24, 617 + seedOffset);
        const grain = valueNoisePeriodic(u, v, 96, 631 + seedOffset);
        const humus = clamp01(0.45 + loam * 0.35 + crumb.edge * 0.2);
        const h = clamp01(loam * 0.48 + smoothstep(0.02, 0.24, crumb.edge) * 0.34 + grain * 0.18);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.52 + h * 0.44);
        roughBuf[pIdx] = clamp01(0.84 + (1 - humus) * 0.1);
        const r = 64 + loam * 26 + grain * 10 - (1 - crumb.edge) * 14;
        const g = 47 + loam * 19 + grain * 8 - (1 - crumb.edge) * 10;
        const b = 32 + loam * 13 + grain * 5 - (1 - crumb.edge) * 7;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r);
        albedo[idx + 1] = clampByte(g);
        albedo[idx + 2] = clampByte(b);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'rock') {
    normalStrength = 4.4;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const strata = fbmPeriodic(u, v * 1.4, 6, 4, 521 + seedOffset);
        const fracture = voronoiF1F2Periodic(u, v, 10, 773 + seedOffset);
        const crack = 1 - smoothstep(0.01, 0.09, fracture.edge);
        const speck = valueNoisePeriodic(u, v, 48, 613 + seedOffset);
        const h = clamp01(strata * 0.62 + speck * 0.24 + (1 - crack) * 0.14);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.54 + (1 - crack) * 0.32 + h * 0.14);
        roughBuf[pIdx] = clamp01(0.8 + crack * 0.16 - speck * 0.06);
        const mineralShift = (fracture.id - 0.5) * 26;
        const base = (86 + strata * 54 + speck * 20 + mineralShift) * (1 - crack * 0.36);
        const mossTint = strata > 0.68 ? (strata - 0.68) * 58 : 0;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(base + 3 - mossTint * 0.25);
        albedo[idx + 1] = clampByte(base + mossTint * 0.42);
        albedo[idx + 2] = clampByte(base - 4 - mossTint * 0.35);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'metal') {
    normalStrength = 1.6;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const brush = valueNoisePeriodic(u * 0.25, v * 8.0, 64, 709 + seedOffset);
        const wear = fbmPeriodic(u, v, 8, 3, 727 + seedOffset);
        const pit = valueNoisePeriodic(u, v, 96, 743 + seedOffset);
        const scratch = smoothstep(0.82, 0.96, valueNoisePeriodic(u * 4.0, v * 0.35, 32, 761 + seedOffset));
        const h = clamp01(0.55 + brush * 0.22 + scratch * 0.12 - (pit < 0.12 ? 0.18 : 0));
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.8 + h * 0.2);
        roughBuf[pIdx] = clamp01(0.28 + wear * 0.2 + brush * 0.1 - scratch * 0.12);
        metalBuf[pIdx] = clamp01(0.86 - wear * 0.12);
        const tone = 136 + brush * 22 + scratch * 26 - wear * 18;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(tone);
        albedo[idx + 1] = clampByte(tone + 3);
        albedo[idx + 2] = clampByte(tone + 8);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'water') {
    normalStrength = 2.6;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const w1 = fbmPeriodic(u, v, 8, 3, 911 + seedOffset);
        const w2 = Math.sin(u * Math.PI * 10 + w1 * 4) * 0.25 + 0.5;
        const h = clamp01(w1 * 0.6 + w2 * 0.4);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.88 + h * 0.12);
        roughBuf[pIdx] = clamp01(0.06 + h * 0.06);
        const idx = pIdx * 4;
        albedo[idx] = clampByte(24 + h * 18);
        albedo[idx + 1] = clampByte(78 + h * 34);
        albedo[idx + 2] = clampByte(94 + h * 36);
        albedo[idx + 3] = 255;
      }
    }
  } else {
    // 'sand': wind-rippled desert/creekbank silica & fine mineral grains
    normalStrength = 3.1;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;
        const warp = (fbmPeriodic(u, v, 4, 3, 811 + seedOffset) - 0.5) * 0.14;
        const ripple = 0.5 + 0.5 * Math.sin((u * 10 + v * 2.5 + warp * 4) * Math.PI * 2);
        const dune = fbmPeriodic(u, v, 6, 3, 823 + seedOffset);
        const grain = valueNoisePeriodic(u, v, 144, 839 + seedOffset);
        const h = clamp01(ripple * 0.42 + dune * 0.36 + grain * 0.22);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.68 + h * 0.32);
        roughBuf[pIdx] = clamp01(0.8 + (1 - grain) * 0.12);
        const sparkle = grain > 0.92 ? 14 : 0;
        const r = 178 + dune * 26 + ripple * 12 + sparkle;
        const g = 152 + dune * 22 + ripple * 10 + sparkle;
        const b = 108 + dune * 16 + ripple * 8 + sparkle;
        const idx = pIdx * 4;
        albedo[idx] = clampByte(r);
        albedo[idx + 1] = clampByte(g);
        albedo[idx + 2] = clampByte(b);
        albedo[idx + 3] = 255;
      }
    }
  }

  const { normal, orm } = buildNormalAndOrmBuffers(
    size,
    height,
    normalStrength,
    0.75,
    0.2,
    roughBuf,
    aoBuf,
    metalBuf,
  );
  return { size, albedo, height, normal, orm };
}

export function uploadSurfaceMapsToScene(
  scene: Scene,
  name: string,
  maps: SurfaceTextureMaps,
  isSoftwareGl: boolean,
  uScale = 1,
  vScale = 1,
): SurfaceTextureSet {
  const aniso = isSoftwareGl ? 1 : 16;

  const albedo = RawTexture.CreateRGBATexture(
    maps.albedo,
    maps.size,
    maps.size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  albedo.name = `${name}_albedo`;
  albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  albedo.uScale = uScale;
  albedo.vScale = vScale;
  albedo.anisotropicFilteringLevel = aniso;

  const normal = RawTexture.CreateRGBATexture(
    maps.normal,
    maps.size,
    maps.size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = `${name}_normal`;
  normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;
  normal.uScale = uScale;
  normal.vScale = vScale;
  normal.anisotropicFilteringLevel = aniso;

  const orm = RawTexture.CreateRGBATexture(
    maps.orm,
    maps.size,
    maps.size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  orm.name = `${name}_orm`;
  orm.wrapU = orm.wrapV = Texture.WRAP_ADDRESSMODE;
  orm.uScale = uScale;
  orm.vScale = vScale;
  orm.anisotropicFilteringLevel = aniso;

  return { albedo, normal, orm };
}

function buildNormalFromHeight(
  scene: Scene,
  name: string,
  size: number,
  height: Float32Array,
  strength: number,
  roughBase: number,
  roughVar: number,
  isSoftwareGl: boolean,
): { normal: RawTexture; orm: RawTexture } {
  const { normal: nBuf, orm: ormBuf } = buildNormalAndOrmBuffers(
    size,
    height,
    strength,
    roughBase,
    roughVar,
  );

  const normal = RawTexture.CreateRGBATexture(
    nBuf,
    size,
    size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = `${name}_normal`;
  normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;
  normal.anisotropicFilteringLevel = isSoftwareGl ? 1 : 8;

  const orm = RawTexture.CreateRGBATexture(
    ormBuf,
    size,
    size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  orm.name = `${name}_orm`;
  orm.wrapU = orm.wrapV = Texture.WRAP_ADDRESSMODE;
  orm.anisotropicFilteringLevel = isSoftwareGl ? 1 : 8;

  return { normal, orm };
}

export function createBarkTextures(scene: Scene, isSoftwareGl: boolean): { albedo: RawTexture; normal: RawTexture } {
  const size = 256;
  const albedoBuf = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const furrow = fbmPeriodic(u * 3.0, v * 0.45, 8, 4, 419);
      const plate = valueNoisePeriodic(u * 2.0, v * 0.8, 16, 211);
      const ridge = Math.sin(u * Math.PI * 16 + furrow * 5.2) * 0.5 + 0.5;
      const fissure = smoothstep(0.18, 0.48, ridge * 0.72 + plate * 0.28);
      const h = clamp01(fissure * 0.72 + furrow * 0.28);
      height[y * size + x] = h;

      const lichen = furrow > 0.68 && plate > 0.62 ? (furrow - 0.68) * 32 : 0;
      const r = 48 + h * 46 + lichen * 0.6;
      const g = 35 + h * 34 + lichen * 0.9;
      const b = 25 + h * 23 + lichen * 0.4;
      const idx = (y * size + x) * 4;
      albedoBuf[idx] = clampByte(r);
      albedoBuf[idx + 1] = clampByte(g);
      albedoBuf[idx + 2] = clampByte(b);
      albedoBuf[idx + 3] = 255;
    }
  }

  const albedo = RawTexture.CreateRGBATexture(albedoBuf, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  albedo.name = 'bark_albedo';
  albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  albedo.uScale = 2;
  albedo.vScale = 3;

  const { normal } = buildNormalFromHeight(scene, 'bark', size, height, 4.2, 0.92, 0.06, isSoftwareGl);
  normal.uScale = 2;
  normal.vScale = 3;
  return { albedo, normal };
}

export function createTireTreadTextures(scene: Scene, isSoftwareGl: boolean): { albedo: RawTexture; normal: RawTexture } {
  const size = 256;
  const albedoBuf = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const centerDist = Math.abs(u - 0.5);
      const row = fract(v * 14 + (u < 0.5 ? u * 1.4 : (1 - u) * 1.4));
      const isLug = centerDist > 0.08 && centerDist < 0.45 && row > 0.22 && row < 0.72;
      const microRubber = valueNoisePeriodic(u, v, 64, 77);
      const h = isLug ? 0.88 + microRubber * 0.1 : 0.2 + microRubber * 0.1;
      height[y * size + x] = h;

      const shade = isLug ? 42 + microRubber * 10 : 24 + microRubber * 8;
      const idx = (y * size + x) * 4;
      albedoBuf[idx] = clampByte(shade);
      albedoBuf[idx + 1] = clampByte(shade + 1);
      albedoBuf[idx + 2] = clampByte(shade + 3);
      albedoBuf[idx + 3] = 255;
    }
  }

  const albedo = RawTexture.CreateRGBATexture(albedoBuf, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  albedo.name = 'tireTread_albedo';
  albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  const { normal } = buildNormalFromHeight(scene, 'tire', size, height, 5.2, 0.86, 0.08, isSoftwareGl);
  return { albedo, normal };
}

export interface Grass005TextureSet {
  albedo: Texture;
  normal: Texture;
  roughness: Texture;
  ao: Texture;
}

export interface Foliage001TextureSet {
  albedo: Texture;
  normal: Texture;
  roughness: Texture;
  opacity: Texture;
}

export function createGrass005Textures(
  scene: Scene,
  isSoftwareGl: boolean,
  uScale = 72,
  vScale = 72,
): Grass005TextureSet {
  const aniso = isSoftwareGl ? 4 : 16;
  const albedo = new Texture(
    new URL('./textures/ground/grass005/Grass005_2K-PNG_Color_c27fd2fb.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  albedo.name = 'grass005_albedo';
  albedo.gammaSpace = true;
  albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  albedo.uScale = uScale;
  albedo.vScale = vScale;
  albedo.anisotropicFilteringLevel = aniso;

  const normal = new Texture(
    new URL('./textures/ground/grass005/Grass005_2K-PNG_NormalGL_64364bc8.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = 'grass005_normal';
  normal.gammaSpace = false;
  normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;
  normal.uScale = uScale;
  normal.vScale = vScale;
  normal.anisotropicFilteringLevel = aniso;

  const roughness = new Texture(
    new URL('./textures/ground/grass005/Grass005_2K-PNG_Roughness_2e05a1d2.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  roughness.name = 'grass005_roughness';
  roughness.gammaSpace = false;
  roughness.wrapU = roughness.wrapV = Texture.WRAP_ADDRESSMODE;
  roughness.uScale = uScale;
  roughness.vScale = vScale;
  roughness.anisotropicFilteringLevel = aniso;

  const ao = new Texture(
    new URL('./textures/ground/grass005/Grass005_2K-PNG_AmbientOcclusion_efa6181b.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  ao.name = 'grass005_ao';
  ao.gammaSpace = false;
  ao.wrapU = ao.wrapV = Texture.WRAP_ADDRESSMODE;
  ao.uScale = uScale;
  ao.vScale = vScale;
  ao.anisotropicFilteringLevel = aniso;

  return { albedo, normal, roughness, ao };
}

export function createFoliage001Textures(scene: Scene, isSoftwareGl: boolean): Foliage001TextureSet {
  const aniso = isSoftwareGl ? 2 : 16;
  const albedo = new Texture(
    new URL('./textures/foliage/foliage001/Foliage001_2K-PNG_Color_58b20ed2.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  albedo.name = 'foliage001_albedo';
  albedo.gammaSpace = true;
  albedo.wrapU = albedo.wrapV = Texture.CLAMP_ADDRESSMODE;
  albedo.anisotropicFilteringLevel = aniso;

  const normal = new Texture(
    new URL('./textures/foliage/foliage001/Foliage001_2K-PNG_NormalGL_e735f6fa.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = 'foliage001_normal';
  normal.gammaSpace = false;
  normal.wrapU = normal.wrapV = Texture.CLAMP_ADDRESSMODE;
  normal.anisotropicFilteringLevel = aniso;

  const roughness = new Texture(
    new URL('./textures/foliage/foliage001/Foliage001_2K-PNG_Roughness_41ec40d3.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  roughness.name = 'foliage001_roughness';
  roughness.gammaSpace = false;
  roughness.wrapU = roughness.wrapV = Texture.CLAMP_ADDRESSMODE;
  roughness.anisotropicFilteringLevel = aniso;

  const opacity = new Texture(
    new URL('./textures/foliage/foliage001/Foliage001_2K-PNG_Opacity_f1e0f64a.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  opacity.name = 'foliage001_opacity';
  opacity.gammaSpace = false;
  opacity.wrapU = opacity.wrapV = Texture.CLAMP_ADDRESSMODE;
  opacity.getAlphaFromRGB = true;
  opacity.anisotropicFilteringLevel = aniso;

  return { albedo, normal, roughness, opacity };
}

export interface Bark012TextureSet {
  albedo: Texture;
  normal: Texture;
  roughness: Texture;
  ao: Texture;
}

export interface LeafSet001TextureSet {
  albedo: Texture;
  normal: Texture;
  roughness: Texture;
  opacity: Texture;
}

export interface PineNeedles001TextureSet {
  albedo: Texture;
  normal: Texture;
  roughness: Texture;
  opacity: Texture;
}

export function createBark012Textures(
  scene: Scene,
  isSoftwareGl: boolean,
  uScale = 1,
  vScale = 1,
): Bark012TextureSet {
  const aniso = isSoftwareGl ? 2 : 16;
  const albedo = new Texture(
    new URL('./textures/trees/bark012/Bark012_2K-PNG_Color.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  albedo.name = 'bark012_albedo';
  albedo.gammaSpace = true;
  albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  albedo.uScale = uScale;
  albedo.vScale = vScale;
  albedo.anisotropicFilteringLevel = aniso;

  const normal = new Texture(
    new URL('./textures/trees/bark012/Bark012_2K-PNG_NormalGL.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = 'bark012_normal';
  normal.gammaSpace = false;
  normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;
  normal.uScale = uScale;
  normal.vScale = vScale;
  normal.anisotropicFilteringLevel = aniso;

  const roughness = new Texture(
    new URL('./textures/trees/bark012/Bark012_2K-PNG_Roughness.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  roughness.name = 'bark012_roughness';
  roughness.gammaSpace = false;
  roughness.wrapU = roughness.wrapV = Texture.WRAP_ADDRESSMODE;
  roughness.uScale = uScale;
  roughness.vScale = vScale;
  roughness.anisotropicFilteringLevel = aniso;

  const ao = new Texture(
    new URL('./textures/trees/bark012/Bark012_2K-PNG_AmbientOcclusion.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  ao.name = 'bark012_ao';
  ao.gammaSpace = false;
  ao.wrapU = ao.wrapV = Texture.WRAP_ADDRESSMODE;
  ao.uScale = uScale;
  ao.vScale = vScale;
  ao.anisotropicFilteringLevel = aniso;

  return { albedo, normal, roughness, ao };
}

export function createLeafSet001Textures(
  scene: Scene,
  isSoftwareGl: boolean,
): LeafSet001TextureSet {
  const aniso = isSoftwareGl ? 2 : 16;
  const albedo = new Texture(
    new URL('./textures/trees/leafset001/LeafSet001_2K-PNG_Color.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  albedo.name = 'leafset001_albedo';
  albedo.gammaSpace = true;
  albedo.wrapU = albedo.wrapV = Texture.CLAMP_ADDRESSMODE;
  albedo.anisotropicFilteringLevel = aniso;

  const normal = new Texture(
    new URL('./textures/trees/leafset001/LeafSet001_2K-PNG_NormalGL.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = 'leafset001_normal';
  normal.gammaSpace = false;
  normal.wrapU = normal.wrapV = Texture.CLAMP_ADDRESSMODE;
  normal.anisotropicFilteringLevel = aniso;

  const roughness = new Texture(
    new URL('./textures/trees/leafset001/LeafSet001_2K-PNG_Roughness.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  roughness.name = 'leafset001_roughness';
  roughness.gammaSpace = false;
  roughness.wrapU = roughness.wrapV = Texture.CLAMP_ADDRESSMODE;
  roughness.anisotropicFilteringLevel = aniso;

  const opacity = new Texture(
    new URL('./textures/trees/leafset001/LeafSet001_2K-PNG_Opacity.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  opacity.name = 'leafset001_opacity';
  opacity.gammaSpace = false;
  opacity.wrapU = opacity.wrapV = Texture.CLAMP_ADDRESSMODE;
  opacity.getAlphaFromRGB = true;
  opacity.level = 1.22;
  opacity.anisotropicFilteringLevel = aniso;

  return { albedo, normal, roughness, opacity };
}

export function createPineNeedles001Textures(
  scene: Scene,
  isSoftwareGl: boolean,
): PineNeedles001TextureSet {
  const aniso = isSoftwareGl ? 2 : 16;
  const albedo = new Texture(
    new URL('./textures/trees/pineneedles001/PineNeedles001_2K-PNG_Color.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  albedo.name = 'pineneedles001_albedo';
  albedo.gammaSpace = true;
  albedo.wrapU = albedo.wrapV = Texture.CLAMP_ADDRESSMODE;
  albedo.anisotropicFilteringLevel = aniso;

  const normal = new Texture(
    new URL('./textures/trees/pineneedles001/PineNeedles001_2K-PNG_NormalGL.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  normal.name = 'pineneedles001_normal';
  normal.gammaSpace = false;
  normal.wrapU = normal.wrapV = Texture.CLAMP_ADDRESSMODE;
  normal.anisotropicFilteringLevel = aniso;

  const roughness = new Texture(
    new URL('./textures/trees/pineneedles001/PineNeedles001_2K-PNG_Roughness.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  roughness.name = 'pineneedles001_roughness';
  roughness.gammaSpace = false;
  roughness.wrapU = roughness.wrapV = Texture.CLAMP_ADDRESSMODE;
  roughness.anisotropicFilteringLevel = aniso;

  const opacity = new Texture(
    new URL('./textures/trees/pineneedles001/PineNeedles001_2K-PNG_Opacity.png', import.meta.url).href,
    scene,
    false,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  opacity.name = 'pineneedles001_opacity';
  opacity.gammaSpace = false;
  opacity.wrapU = opacity.wrapV = Texture.CLAMP_ADDRESSMODE;
  opacity.getAlphaFromRGB = true;
  // Balanced opacity boost keeps thin conifer needles crisp across mipmaps without expanding white background fringes
  opacity.level = 1.38;
  opacity.anisotropicFilteringLevel = aniso;

  return { albedo, normal, roughness, opacity };
}

export function createCityFacadeTexture(scene: Scene, name = 'cityFacadeTex'): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture(name, size, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#333b46';
  ctx.fillRect(0, 0, size, size);
  const cols = 8;
  const rows = 12;
  const cellW = size / cols;
  const cellH = size / rows;
  for (let r = 0; r < rows; r++) {
    ctx.fillStyle = r % 3 === 0 ? '#454e59' : '#3a424d';
    ctx.fillRect(0, r * cellH, size, 4);
    for (let c = 0; c < cols; c++) {
      const x = c * cellW + 4;
      const y = r * cellH + 5;
      const w = cellW - 8;
      const h = cellH - 8;
      const hash = Math.abs(Math.sin((r * 31 + c * 17) * 12.9898) * 43758.5453) % 1;
      if (hash > 0.82) ctx.fillStyle = '#d4b882';
      else if (hash > 0.65) ctx.fillStyle = '#6f8ea8';
      else ctx.fillStyle = '#486075';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(205, 224, 240, 0.22)';
      ctx.fillRect(x, y, w, 2);
    }
  }
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 2;
  tex.vScale = 4;
  return tex;
}

export function createBrickFacadeTexture(scene: Scene, name = 'schoolBrickTex'): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture(name, size, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#7e3f32';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 8) {
    ctx.fillStyle = y % 16 === 0 ? 'rgba(62, 26, 18, 0.28)' : 'rgba(210, 175, 145, 0.14)';
    ctx.fillRect(0, y, size, 1.5);
  }
  ctx.fillStyle = '#cfc5b4';
  ctx.fillRect(0, 0, size, 12);
  ctx.fillRect(0, size * 0.5, size, 8);
  const cols = 4;
  const rows = 4;
  const cellW = size / cols;
  const cellH = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 14;
      const wy = r * cellH + 16;
      const ww = cellW - 28;
      const wh = cellH - 26;
      ctx.fillStyle = '#d8d0c1';
      ctx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
      const lit = (r * 5 + c * 3) % 4 === 0;
      ctx.fillStyle = lit ? '#ccb488' : '#3a4a58';
      ctx.fillRect(wx, wy, ww, wh);
      ctx.fillStyle = '#dfd8ca';
      ctx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      ctx.fillRect(wx, wy + wh * 0.5 - 1, ww, 2);
    }
  }
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 2;
  tex.vScale = 2;
  return tex;
}

export function createFoliageCutoutTextures(scene: Scene): {
  pineBranchTex: DynamicTexture;
  leafClusterTex: DynamicTexture;
  fernFrondTex: DynamicTexture;
  grassTuftTex: DynamicTexture;
} {
  const s = 512;
  const pineTex = new DynamicTexture('pineBranchTex', s, scene, true);
  const pCtx = pineTex.getContext() as unknown as CanvasRenderingContext2D;
  pCtx.clearRect(0, 0, s, s);

  // Central woody bough spine + lateral twigs
  pCtx.strokeStyle = '#3d281b';
  pCtx.lineCap = 'round';
  pCtx.lineWidth = 10;
  pCtx.beginPath();
  pCtx.moveTo(s * 0.5, s * 0.96);
  pCtx.quadraticCurveTo(s * 0.495, s * 0.55, s * 0.5, s * 0.14);
  pCtx.stroke();

  for (let b = 0; b < 14; b++) {
    const t = b / 13;
    const by = s * (0.88 - t * 0.68);
    const side = b % 2 === 0 ? -1 : 1;
    const twigLen = (1 - t * 0.72) * 164 + 26;
    pCtx.strokeStyle = '#4a3121';
    pCtx.lineWidth = 4.5 - t * 2.2;
    pCtx.beginPath();
    pCtx.moveTo(s * 0.5, by);
    pCtx.quadraticCurveTo(s * 0.5 + side * twigLen * 0.5, by - 14, s * 0.5 + side * twigLen, by - 36);
    pCtx.stroke();
  }

  // Dense multi-layered pine needle sprays along spine and lateral twigs
  for (let i = 0; i < 680; i++) {
    const t = i / 680;
    const cy = s * (0.91 - t * 0.78);
    const spread = (1 - t * 0.7) * 195 + 22;
    const side = i % 2 === 0 ? -1 : 1;
    const twigT = ((i * 37) % 100) / 100;
    const ox = s * 0.5 + side * twigT * spread * 0.62;
    const oy = cy - twigT * 24;
    const needleLen = 28 + ((i * 19) % 26) * (1 - t * 0.35);
    const ang = side * (0.36 + ((i * 23) % 18) * 0.055) + Math.sin(i * 1.7) * 0.25;
    const tx = ox + Math.sin(ang) * needleLen;
    const ty = oy - Math.cos(ang) * needleLen * 0.68;
    const shade = (i * 29) % 5;
    pCtx.strokeStyle =
      shade === 0
        ? '#18381c'
        : shade === 1
          ? '#224c24'
          : shade === 2
            ? '#2c5e2b'
            : shade === 3
              ? '#386f33'
              : '#46803a';
    pCtx.lineWidth = 3.2;
    pCtx.beginPath();
    pCtx.moveTo(ox, oy);
    pCtx.lineTo(tx, ty);
    pCtx.stroke();
  }
  pineTex.hasAlpha = true;
  pineTex.update();
  pineTex.updateSamplingMode(Texture.TRILINEAR_SAMPLINGMODE);
  pineTex.anisotropicFilteringLevel = 4;

  const leafTex = new DynamicTexture('leafClusterTex', s, scene, true);
  const lCtx = leafTex.getContext() as unknown as CanvasRenderingContext2D;
  lCtx.clearRect(0, 0, s, s);

  // Inner twigs branching from cluster center
  lCtx.strokeStyle = '#483424';
  lCtx.lineCap = 'round';
  for (let tw = 0; tw < 7; tw++) {
    const ang = (tw / 7) * Math.PI * 2 + 0.3;
    const len = s * (0.22 + (tw % 3) * 0.05);
    lCtx.lineWidth = 5;
    lCtx.beginPath();
    lCtx.moveTo(s * 0.5, s * 0.54);
    lCtx.lineTo(s * 0.5 + Math.cos(ang) * len, s * 0.5 + Math.sin(ang) * len);
    lCtx.stroke();
  }

  // Layered overlapping serrated broadleaf leaves with center veins
  for (let i = 0; i < 110; i++) {
    const ang = i * 2.39996;
    const rad = Math.sqrt(i / 110) * (s * 0.37);
    const lx = s * 0.5 + Math.cos(ang) * rad;
    const ly = s * 0.5 + Math.sin(ang) * rad;
    const len = 32 + (i % 5) * 7;
    const wid = 17 + (i % 4) * 4;
    const rot = ang + Math.sin(i * 1.9) * 0.35;
    const layer = i < 38 ? 0 : i < 78 ? 1 : 2;
    const gBase = layer === 0 ? 72 : layer === 1 ? 94 : 114;
    const g = gBase + (i % 6) * 8;
    const r = Math.round(g * (layer === 2 ? 0.64 : 0.56));
    const b = Math.round(g * 0.4);

    lCtx.save();
    lCtx.translate(lx, ly);
    lCtx.rotate(rot);

    // Serrated leaf silhouette
    lCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    lCtx.beginPath();
    lCtx.moveTo(-len * 0.9, 0);
    const teeth = 5;
    for (let k = 1; k <= teeth; k++) {
      const ft = k / teeth;
      const x = -len * 0.9 + ft * len * 1.8;
      const env = Math.sin(ft * Math.PI);
      lCtx.lineTo(x - len * 0.08, -wid * env * 1.05);
      lCtx.lineTo(x, -wid * env * 0.82);
    }
    lCtx.lineTo(len * 0.95, 0);
    for (let k = teeth; k >= 1; k--) {
      const ft = k / teeth;
      const x = -len * 0.9 + ft * len * 1.8;
      const env = Math.sin(ft * Math.PI);
      lCtx.lineTo(x, wid * env * 0.82);
      lCtx.lineTo(x - len * 0.08, wid * env * 1.05);
    }
    lCtx.closePath();
    lCtx.fill();

    // Subtle midrib vein
    lCtx.strokeStyle = `rgba(${Math.min(255, r + 26)}, ${Math.min(255, g + 28)}, ${Math.min(255, b + 14)}, 0.55)`;
    lCtx.lineWidth = 1.6;
    lCtx.beginPath();
    lCtx.moveTo(-len * 0.78, 0);
    lCtx.lineTo(len * 0.8, 0);
    lCtx.stroke();

    lCtx.restore();
  }
  leafTex.hasAlpha = true;
  leafTex.update();
  leafTex.updateSamplingMode(Texture.TRILINEAR_SAMPLINGMODE);
  leafTex.anisotropicFilteringLevel = 4;

  const fernTex = new DynamicTexture('fernFrondTex', s, scene, true);
  const fCtx = fernTex.getContext() as unknown as CanvasRenderingContext2D;
  fCtx.clearRect(0, 0, s, s);
  fCtx.strokeStyle = '#335f28';
  fCtx.lineCap = 'round';
  fCtx.lineWidth = 7;
  fCtx.beginPath();
  fCtx.moveTo(s * 0.5, s * 0.98);
  fCtx.quadraticCurveTo(s * 0.52, s * 0.45, s * 0.5, s * 0.04);
  fCtx.stroke();
  for (let p = 0; p < 30; p++) {
    const t = p / 30;
    const py = s * (0.93 - t * 0.85);
    const pinnaLen = Math.sin(t * Math.PI * 0.92) * 185 + 14;
    for (const side of [-1, 1]) {
      fCtx.fillStyle = p % 2 === 0 ? '#3a722d' : '#4a8837';
      fCtx.beginPath();
      fCtx.ellipse(
        s * 0.5 + side * pinnaLen * 0.52,
        py - 8,
        pinnaLen * 0.52,
        12 * (1 - t * 0.45),
        side * -0.26,
        0,
        Math.PI * 2,
      );
      fCtx.fill();

      // Pinna sub-serrations
      const lobes = Math.max(3, Math.floor((1 - t * 0.6) * 8));
      fCtx.fillStyle = p % 2 === 0 ? '#458135' : '#579640';
      for (let l = 1; l < lobes; l++) {
        const lt = l / lobes;
        const lx = s * 0.5 + side * pinnaLen * lt;
        const ly = py - 8 - lt * 12;
        fCtx.beginPath();
        fCtx.ellipse(lx, ly, 9 * (1 - t * 0.4), 5.5, side * 0.5, 0, Math.PI * 2);
        fCtx.fill();
      }
    }
  }
  fernTex.hasAlpha = true;
  fernTex.update();
  fernTex.updateSamplingMode(Texture.TRILINEAR_SAMPLINGMODE);
  fernTex.anisotropicFilteringLevel = 4;

  const grassTex = new DynamicTexture('grassTuftTex', s, scene, true);
  const gCtx = grassTex.getContext() as unknown as CanvasRenderingContext2D;
  gCtx.clearRect(0, 0, s, s);
  for (let i = 0; i < 32; i++) {
    const bx = s * (0.16 + (i / 31) * 0.68);
    const lean = (i - 15.5) * 10.5;
    const topY = 26 + (i % 5) * 44;
    gCtx.fillStyle = i % 3 === 0 ? '#4a7a31' : i % 3 === 1 ? '#5d8e39' : '#739f42';
    gCtx.beginPath();
    gCtx.moveTo(bx - 8, s);
    gCtx.quadraticCurveTo(bx + lean * 0.4, s * 0.55, bx + lean, topY);
    gCtx.quadraticCurveTo(bx + lean * 0.4 + 6, s * 0.55, bx + 8, s);
    gCtx.closePath();
    gCtx.fill();
  }
  grassTex.hasAlpha = true;
  grassTex.update();
  grassTex.updateSamplingMode(Texture.TRILINEAR_SAMPLINGMODE);

  return { pineBranchTex: pineTex, leafClusterTex: leafTex, fernFrondTex: fernTex, grassTuftTex: grassTex };
}

export function createGraphicAndParticleTextures(scene: Scene): {
  carbonTex: DynamicTexture;
  checkeredTex: DynamicTexture;
  bannerTex: DynamicTexture;
  sponsorTex: DynamicTexture;
  chevronTex: DynamicTexture;
  waterTex: DynamicTexture;
  puddleTex: DynamicTexture;
  particleSoftTex: DynamicTexture;
  particleDustTex: DynamicTexture;
  particleSmokeTex: DynamicTexture;
  particleGravelTex: DynamicTexture;
  particleMudTex: DynamicTexture;
  particleLeafTex: DynamicTexture;
  particleWaterTex: DynamicTexture;
  contactShadowTex: DynamicTexture;
} {
  const cTex = new DynamicTexture('carbonWeave', 128, scene, true);
  const cCtx = cTex.getContext() as unknown as CanvasRenderingContext2D;
  cCtx.fillStyle = '#14171c';
  cCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      cCtx.fillStyle = (x / 8 + y / 8) % 2 === 0 ? '#262b34' : '#181c23';
      cCtx.fillRect(x, y, 7, 7);
    }
  }
  cTex.update();
  cTex.wrapU = cTex.wrapV = Texture.WRAP_ADDRESSMODE;
  cTex.uScale = 5;
  cTex.vScale = 5;

  const chk = new DynamicTexture('checkeredLine', 512, scene, true);
  const chkCtx = chk.getContext() as unknown as CanvasRenderingContext2D;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 16; c++) {
      chkCtx.fillStyle = (r + c) % 2 === 0 ? '#f1f5f9' : '#111827';
      chkCtx.fillRect(c * 32, r * 128, 32, 128);
    }
  }
  chk.update();

  const ban = new DynamicTexture('raceBanner', { width: 1024, height: 128 }, scene, true);
  paintBannerCanvas(ban, 'forest');

  const sp = new DynamicTexture('sponsorBoard', { width: 512, height: 128 }, scene, true);
  const sCtx = sp.getContext() as unknown as CanvasRenderingContext2D;
  sCtx.fillStyle = '#141e18';
  sCtx.fillRect(0, 0, 512, 128);
  sCtx.fillStyle = '#dc2626';
  sCtx.fillRect(0, 0, 28, 128);
  sCtx.fillStyle = '#f59e0b';
  sCtx.fillRect(28, 0, 14, 128);
  sCtx.fillStyle = '#f8fafc';
  sCtx.font = 'bold 38px sans-serif';
  sCtx.textAlign = 'center';
  sCtx.textBaseline = 'middle';
  sCtx.fillText('APEX BRUSHLESS', 274, 52);
  sCtx.fillStyle = '#94a3b8';
  sCtx.font = 'bold 20px sans-serif';
  sCtx.fillText('1:10 OFF-ROAD CHAMPIONSHIP', 274, 92);
  sp.update();

  const chv = new DynamicTexture('chevronSign', { width: 256, height: 128 }, scene, true);
  const chvCtx = chv.getContext() as unknown as CanvasRenderingContext2D;
  chvCtx.fillStyle = '#f59e0b';
  chvCtx.fillRect(0, 0, 256, 128);
  chvCtx.fillStyle = '#111827';
  for (let i = 0; i < 3; i++) {
    const ox = 24 + i * 74;
    chvCtx.beginPath();
    chvCtx.moveTo(ox, 18);
    chvCtx.lineTo(ox + 42, 64);
    chvCtx.lineTo(ox, 110);
    chvCtx.lineTo(ox + 26, 110);
    chvCtx.lineTo(ox + 68, 64);
    chvCtx.lineTo(ox + 26, 18);
    chvCtx.closePath();
    chvCtx.fill();
  }
  chv.update();

  const wTex = new DynamicTexture('waterStream', 256, scene, true);
  const wCtx = wTex.getContext() as unknown as CanvasRenderingContext2D;
  const wGrad = wCtx.createLinearGradient(0, 0, 256, 256);
  wGrad.addColorStop(0, '#184e5c');
  wGrad.addColorStop(0.5, '#246c7d');
  wGrad.addColorStop(1, '#164654');
  wCtx.fillStyle = wGrad;
  wCtx.fillRect(0, 0, 256, 256);
  wTex.update();
  wTex.wrapU = wTex.wrapV = Texture.WRAP_ADDRESSMODE;
  wTex.uScale = 5;
  wTex.vScale = 2;

  const pudTex = new DynamicTexture('roadPuddleTex', 256, scene, true);
  const pudCtx = pudTex.getContext() as unknown as CanvasRenderingContext2D;
  pudCtx.clearRect(0, 0, 256, 256);
  const pudGrad = pudCtx.createRadialGradient(128, 128, 10, 128, 128, 118);
  pudGrad.addColorStop(0.0, 'rgba(38, 68, 68, 0.88)');
  pudGrad.addColorStop(0.54, 'rgba(44, 74, 70, 0.8)');
  pudGrad.addColorStop(0.76, 'rgba(62, 50, 36, 0.65)');
  pudGrad.addColorStop(1.0, 'rgba(62, 50, 36, 0.0)');
  pudCtx.fillStyle = pudGrad;
  pudCtx.beginPath();
  pudCtx.ellipse(128, 128, 118, 96, 0.25, 0, Math.PI * 2);
  pudCtx.fill();
  pudTex.hasAlpha = true;
  pudTex.update();

  const pTex = new DynamicTexture('particleSoft', 128, scene, true);
  const pCtx = pTex.getContext() as unknown as CanvasRenderingContext2D;
  const pGrad = pCtx.createRadialGradient(64, 64, 2, 64, 64, 64);
  pGrad.addColorStop(0, 'rgba(255,255,255,1)');
  pGrad.addColorStop(0.45, 'rgba(255,255,255,0.6)');
  pGrad.addColorStop(1, 'rgba(255,255,255,0)');
  pCtx.fillStyle = pGrad;
  pCtx.fillRect(0, 0, 128, 128);
  pTex.hasAlpha = true;
  pTex.update();

  const dustTex = new DynamicTexture('particleDust', 512, scene, true);
  const dCtx = dustTex.getContext() as unknown as CanvasRenderingContext2D;
  dCtx.clearRect(0, 0, 512, 512);
  for (let cell = 0; cell < 16; cell++) {
    const col = cell % 4;
    const row = Math.floor(cell / 4);
    const ox = col * 128;
    const oy = row * 128;
    dCtx.save();
    dCtx.beginPath();
    dCtx.rect(ox, oy, 128, 128);
    dCtx.clip();

    const baseAng = cell * 1.17;
    const lobeCount = 11;
    for (let k = 0; k < lobeCount; k++) {
      const h1 = Math.sin(cell * 17.3 + k * 7.91) * 0.5 + 0.5;
      const h2 = Math.cos(cell * 11.7 + k * 5.37) * 0.5 + 0.5;
      const ang = baseAng + k * 0.85 + (h1 - 0.5) * 0.65;
      const dist = k === 0 ? 0 : 10 + h2 * 24;
      const lx = ox + 64 + Math.cos(ang) * dist;
      const ly = oy + 64 + Math.sin(ang) * dist * 0.86;
      const lr = k === 0 ? 44 + h1 * 8 : 20 + h1 * 22;
      const la = k === 0 ? 0.42 : 0.16 + h2 * 0.22;

      const g = dCtx.createRadialGradient(lx, ly, 0, lx, ly, lr);
      g.addColorStop(0.0, `rgba(255,253,249,${la})`);
      g.addColorStop(0.32, `rgba(250,245,238,${la * 0.58})`);
      g.addColorStop(0.68, `rgba(242,236,228,${la * 0.18})`);
      g.addColorStop(1.0, 'rgba(235,230,222,0)');
      dCtx.fillStyle = g;
      dCtx.beginPath();
      dCtx.ellipse(lx, ly, lr * (0.85 + h1 * 0.28), lr * (0.72 + h2 * 0.26), ang, 0, Math.PI * 2);
      dCtx.fill();
    }
    dCtx.restore();
  }
  dustTex.wrapU = Texture.CLAMP_ADDRESSMODE;
  dustTex.wrapV = Texture.CLAMP_ADDRESSMODE;
  dustTex.hasAlpha = true;
  dustTex.update();

  const smokeTex = new DynamicTexture('particleSmoke', 128, scene, true);
  const smCtx = smokeTex.getContext() as unknown as CanvasRenderingContext2D;
  smCtx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 14; i++) {
    const ang = i * 1.15;
    const rad = 8 + (i % 4) * 10;
    const sx = 64 + Math.cos(ang) * rad;
    const sy = 64 + Math.sin(ang) * rad;
    const sr = 28 + (i % 3) * 11;
    const g = smCtx.createRadialGradient(sx, sy, 0, sx, sy, sr);
    g.addColorStop(0.0, 'rgba(255,255,255,0.42)');
    g.addColorStop(0.4, 'rgba(246,247,250,0.22)');
    g.addColorStop(0.75, 'rgba(240,242,246,0.06)');
    g.addColorStop(1.0, 'rgba(240,240,245,0)');
    smCtx.fillStyle = g;
    smCtx.beginPath();
    smCtx.arc(sx, sy, sr, 0, Math.PI * 2);
    smCtx.fill();
  }
  smokeTex.hasAlpha = true;
  smokeTex.update();

  const gravTex = new DynamicTexture('particleGravel', 64, scene, true);
  const grCtx = gravTex.getContext() as unknown as CanvasRenderingContext2D;
  grCtx.clearRect(0, 0, 64, 64);
  grCtx.fillStyle = '#d8d2c8';
  grCtx.beginPath();
  grCtx.moveTo(18, 12);
  grCtx.lineTo(48, 10);
  grCtx.lineTo(54, 34);
  grCtx.lineTo(42, 54);
  grCtx.lineTo(14, 48);
  grCtx.lineTo(10, 28);
  grCtx.closePath();
  grCtx.fill();
  grCtx.fillStyle = '#9a9286';
  grCtx.beginPath();
  grCtx.moveTo(32, 30);
  grCtx.lineTo(54, 34);
  grCtx.lineTo(42, 54);
  grCtx.lineTo(14, 48);
  grCtx.closePath();
  grCtx.fill();
  gravTex.hasAlpha = true;
  gravTex.update();

  const mudTex = new DynamicTexture('particleMud', 64, scene, true);
  const mCtx = mudTex.getContext() as unknown as CanvasRenderingContext2D;
  mCtx.clearRect(0, 0, 64, 64);
  mCtx.fillStyle = 'rgba(235,230,222,0.96)';
  mCtx.beginPath();
  mCtx.ellipse(32, 32, 20, 14, 0.35, 0, Math.PI * 2);
  mCtx.fill();
  for (const [bx, by, br] of [[14, 22, 6], [48, 20, 5], [50, 44, 7], [18, 46, 5], [34, 12, 5]]) {
    mCtx.beginPath();
    mCtx.arc(bx, by, br, 0, Math.PI * 2);
    mCtx.fill();
  }
  mudTex.hasAlpha = true;
  mudTex.update();

  const leafPTex = new DynamicTexture('particleLeaf', 64, scene, true);
  const lpCtx = leafPTex.getContext() as unknown as CanvasRenderingContext2D;
  lpCtx.clearRect(0, 0, 64, 64);
  lpCtx.fillStyle = 'rgba(245,250,235,0.95)';
  lpCtx.beginPath();
  lpCtx.moveTo(10, 54);
  lpCtx.quadraticCurveTo(22, 22, 52, 8);
  lpCtx.quadraticCurveTo(38, 36, 16, 56);
  lpCtx.closePath();
  lpCtx.fill();
  leafPTex.hasAlpha = true;
  leafPTex.update();

  const watPTex = new DynamicTexture('particleWater', 256, scene, true);
  const wPCtx = watPTex.getContext() as unknown as CanvasRenderingContext2D;
  wPCtx.clearRect(0, 0, 256, 256);
  for (let cell = 0; cell < 16; cell++) {
    const col = cell % 4;
    const row = Math.floor(cell / 4);
    const ox = col * 64;
    const oy = row * 64;
    wPCtx.save();
    wPCtx.beginPath();
    wPCtx.rect(ox, oy, 64, 64);
    wPCtx.clip();
    for (let k = 0; k < 8; k++) {
      const h1 = Math.sin(cell * 19.3 + k * 8.47) * 0.5 + 0.5;
      const h2 = Math.cos(cell * 13.1 + k * 4.21) * 0.5 + 0.5;
      const dx = ox + 32 + (h1 - 0.5) * 44;
      const dy = oy + 32 + (h2 - 0.5) * 44;
      const dr = 2 + h1 * 5;
      wPCtx.fillStyle = `rgba(230, 246, 255, ${0.4 + h2 * 0.5})`;
      wPCtx.beginPath();
      wPCtx.ellipse(dx, dy, dr, dr * (1.2 + h1 * 1.5), h1 * Math.PI, 0, Math.PI * 2);
      wPCtx.fill();
    }
    wPCtx.restore();
  }
  watPTex.wrapU = Texture.CLAMP_ADDRESSMODE;
  watPTex.wrapV = Texture.CLAMP_ADDRESSMODE;
  watPTex.hasAlpha = true;
  watPTex.update();

  const sTex = new DynamicTexture('contactShadow', 128, scene, true);
  const csCtx = sTex.getContext() as unknown as CanvasRenderingContext2D;
  const csGrad = csCtx.createRadialGradient(64, 64, 10, 64, 64, 64);
  csGrad.addColorStop(0, 'rgba(0,0,0,0.68)');
  csGrad.addColorStop(0.65, 'rgba(0,0,0,0.28)');
  csGrad.addColorStop(1, 'rgba(0,0,0,0)');
  csCtx.fillStyle = csGrad;
  csCtx.fillRect(0, 0, 128, 128);
  sTex.hasAlpha = true;
  sTex.update();

  return {
    carbonTex: cTex,
    checkeredTex: chk,
    bannerTex: ban,
    sponsorTex: sp,
    chevronTex: chv,
    waterTex: wTex,
    puddleTex: pudTex,
    particleSoftTex: pTex,
    particleDustTex: dustTex,
    particleSmokeTex: smokeTex,
    particleGravelTex: gravTex,
    particleMudTex: mudTex,
    particleLeafTex: leafPTex,
    particleWaterTex: watPTex,
    contactShadowTex: sTex,
  };
}

export function paintBannerCanvas(
  tex: DynamicTexture,
  preset: SkyAtmospherePreset | 'cascade',
): void {
  const bCtx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const label =
    preset === 'city'
      ? 'RC RUSH  ·  METRO PRIX'
      : preset === 'school'
        ? 'RC RUSH  ·  CAMPUS CUP'
        : preset === 'cascade'
          ? 'RC RUSH  ·  CASCADE CREEK'
          : 'RC RUSH  ·  FOREST PRO';
  const accent =
    preset === 'city'
      ? '#38bdf8'
      : preset === 'school'
        ? '#ef4444'
        : preset === 'cascade'
          ? '#10b981'
          : '#f59e0b';
  bCtx.fillStyle = '#0f1712';
  bCtx.fillRect(0, 0, 1024, 128);
  bCtx.fillStyle = accent;
  bCtx.fillRect(0, 0, 1024, 12);
  bCtx.fillRect(0, 116, 1024, 12);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      bCtx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#1e293b';
      bCtx.fillRect(24 + c * 20, 24 + r * 20, 20, 20);
      bCtx.fillRect(920 + c * 20, 24 + r * 20, 20, 20);
    }
  }
  bCtx.fillStyle = '#f8fafc';
  bCtx.font = 'bold 52px sans-serif';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillText(label, 512, 66);
  tex.update();
}

export function createNumberDecalTexture(
  scene: Scene,
  numText: string,
  bgHex: string,
  fgHex: string,
): DynamicTexture {
  const tex = new DynamicTexture(`numDecal_${numText}`, 128, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = fgHex;
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 116, 116);
  ctx.fillStyle = fgHex;
  ctx.font = 'bold 74px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numText, 64, 68);
  tex.update();
  return tex;
}

export function createAtmosphereCubeTexture(
  scene: Scene,
  preset: SkyAtmospherePreset,
  sunDirToSky: { x: number; y: number; z: number },
  isSoftwareGl: boolean,
): RawCubeTexture {
  const size = isSoftwareGl ? 64 : 128;
  const faces = generateAtmosphereCubeFaces(size, preset, sunDirToSky);
  const cube = new RawCubeTexture(
    scene,
    faces,
    size,
    Engine.TEXTUREFORMAT_RGBA,
    Engine.TEXTURETYPE_UNSIGNED_BYTE,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  cube.name = `envCube_${preset}`;
  return cube;
}

export class ProceduralTextureLibrary {
  constructor(
    private readonly scene: Scene,
    private readonly registry: AssetRegistry,
    private readonly isSoftwareGl: boolean,
  ) {
    this.registerFactories();
  }

  private registerFactories(): void {
    const surfaceKinds: SurfaceTextureKind[] = [
      'dirt',
      'gravel',
      'asphalt',
      'mud',
      'grass',
      'soil',
      'rock',
      'wood',
      'metal',
      'concrete',
      'water',
      'sand',
      'forestFloor',
    ];

    for (const kind of surfaceKinds) {
      this.registry.registerFactory<SurfaceTextureSet, { uScale?: number; vScale?: number }>(
        'texture',
        `surface:${kind}`,
        (desc) => {
          const quality = (desc.quality as GraphicsQuality | undefined) ?? 'high';
          const size = getTextureResolutionForQuality(quality, this.isSoftwareGl);
          const maps = generateSurfaceTextureMaps(kind, size, desc.seed ?? 0);
          const uScale = desc.params?.uScale ?? (kind === 'forestFloor' ? 64 : 1);
          const vScale = desc.params?.vScale ?? (kind === 'forestFloor' ? 64 : 1);
          const set = uploadSurfaceMapsToScene(
            this.scene,
            `${kind}_${desc.variant ?? 'default'}`,
            maps,
            this.isSoftwareGl,
            uScale,
            vScale,
          );
          return {
            resource: set,
            disposer: (s) => {
              s.albedo.dispose();
              s.normal.dispose();
              s.orm.dispose();
            },
          };
        },
      );
    }

    this.registry.registerFactory<{ albedo: RawTexture; normal: RawTexture }>(
      'texture',
      'surface:bark',
      () => {
        const res = createBarkTextures(this.scene, this.isSoftwareGl);
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
          },
        };
      },
    );

    this.registry.registerFactory<{ albedo: RawTexture; normal: RawTexture }>(
      'texture',
      'surface:tireTread',
      () => {
        const res = createTireTreadTextures(this.scene, this.isSoftwareGl);
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
          },
        };
      },
    );

    this.registry.registerFactory<DynamicTexture>('texture', 'facade:city', () =>
      createCityFacadeTexture(this.scene, 'cityFacadeTex'),
    );
    this.registry.registerFactory<DynamicTexture>('texture', 'facade:brick', () =>
      createBrickFacadeTexture(this.scene, 'schoolBrickTex'),
    );

    this.registry.registerFactory<Grass005TextureSet, { uScale?: number; vScale?: number }>(
      'texture',
      'surface:grass005',
      (desc) => {
        const res = createGrass005Textures(
          this.scene,
          this.isSoftwareGl,
          desc.params?.uScale ?? 72,
          desc.params?.vScale ?? 72,
        );
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
            r.roughness.dispose();
            r.ao.dispose();
          },
        };
      },
    );

    this.registry.registerFactory<Foliage001TextureSet>(
      'texture',
      'atlas:foliage001',
      () => {
        const res = createFoliage001Textures(this.scene, this.isSoftwareGl);
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
            r.roughness.dispose();
            r.opacity.dispose();
          },
        };
      },
    );

    this.registry.registerFactory<Bark012TextureSet, { uScale?: number; vScale?: number }>(
      'texture',
      'surface:bark012',
      (desc) => {
        const res = createBark012Textures(
          this.scene,
          this.isSoftwareGl,
          desc.params?.uScale ?? 1,
          desc.params?.vScale ?? 1,
        );
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
            r.roughness.dispose();
            r.ao.dispose();
          },
        };
      },
    );

    this.registry.registerFactory<LeafSet001TextureSet>(
      'texture',
      'atlas:leafset001',
      () => {
        const res = createLeafSet001Textures(this.scene, this.isSoftwareGl);
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
            r.roughness.dispose();
            r.opacity.dispose();
          },
        };
      },
    );

    this.registry.registerFactory<PineNeedles001TextureSet>(
      'texture',
      'atlas:pineneedles001',
      () => {
        const res = createPineNeedles001Textures(this.scene, this.isSoftwareGl);
        return {
          resource: res,
          disposer: (r) => {
            r.albedo.dispose();
            r.normal.dispose();
            r.roughness.dispose();
            r.opacity.dispose();
          },
        };
      },
    );
  }

  public getGrass005Textures(uScale = 72, vScale = 72): Grass005TextureSet {
    return this.registry.getOrCreate<Grass005TextureSet, { uScale?: number; vScale?: number }>({
      category: 'texture',
      id: 'surface:grass005',
      pinned: true,
      params: { uScale, vScale },
    });
  }

  public getFoliage001Textures(): Foliage001TextureSet {
    return this.registry.getOrCreate<Foliage001TextureSet>({
      category: 'texture',
      id: 'atlas:foliage001',
      pinned: true,
    });
  }

  public getBark012Textures(uScale = 1, vScale = 1): Bark012TextureSet {
    return this.registry.getOrCreate<Bark012TextureSet, { uScale?: number; vScale?: number }>({
      category: 'texture',
      id: 'surface:bark012',
      pinned: true,
      params: { uScale, vScale },
    });
  }

  public getLeafSet001Textures(): LeafSet001TextureSet {
    return this.registry.getOrCreate<LeafSet001TextureSet>({
      category: 'texture',
      id: 'atlas:leafset001',
      pinned: true,
    });
  }

  public getPineNeedles001Textures(): PineNeedles001TextureSet {
    return this.registry.getOrCreate<PineNeedles001TextureSet>({
      category: 'texture',
      id: 'atlas:pineneedles001',
      pinned: true,
    });
  }

  public getSurfaceMaps(
    kind: SurfaceTextureKind,
    opts?: {
      quality?: GraphicsQuality;
      variant?: string;
      seed?: number;
      uScale?: number;
      vScale?: number;
      pinned?: boolean;
    },
  ): SurfaceTextureSet {
    return this.registry.getOrCreate<SurfaceTextureSet>({
      category: 'texture',
      id: `surface:${kind}`,
      quality: opts?.quality ?? (this.isSoftwareGl ? 'low' : 'high'),
      variant: opts?.variant ?? 'default',
      seed: opts?.seed ?? 0,
      pinned: opts?.pinned ?? true,
      params: {
        uScale: opts?.uScale ?? (kind === 'forestFloor' ? 64 : 1),
        vScale: opts?.vScale ?? (kind === 'forestFloor' ? 64 : 1),
      },
    });
  }

  public getBarkTextures(): { albedo: RawTexture; normal: RawTexture } {
    return this.registry.getOrCreate({
      category: 'texture',
      id: 'surface:bark',
      pinned: true,
    });
  }

  public getTireTreadTextures(): { albedo: RawTexture; normal: RawTexture } {
    return this.registry.getOrCreate({
      category: 'texture',
      id: 'surface:tireTread',
      pinned: true,
    });
  }

  public getFacadeTexture(kind: 'city' | 'brick'): DynamicTexture {
    return this.registry.getOrCreate({
      category: 'texture',
      id: `facade:${kind}`,
      pinned: true,
    });
  }

  public registerSingleTexture<T extends BaseTexture>(id: string, tex: T, pinned = true): T {
    this.registry.registerExisting(
      {
        category: 'texture',
        id,
        pinned,
      },
      tex,
    );
    return tex;
  }
}
