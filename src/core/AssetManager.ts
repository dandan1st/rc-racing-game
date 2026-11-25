import {
  BaseTexture,
  Color3,
  DynamicTexture,
  Engine,
  PBRMaterial,
  RawCubeTexture,
  RawTexture,
  Scene,
  Texture,
  Vector3,
} from '@babylonjs/core';
import {
  ATMOSPHERE_PRESETS,
  type SkyAtmospherePreset,
} from '../environments/ProceduralSky';

function fract(x: number): number {
  return x - Math.floor(x);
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

function fbmPeriodic(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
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

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function voronoi2Periodic(u: number, v: number, period: number, seed: number): { dist: number; id: number } {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let minDist = 10.0;
  let cellId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = hash2Periodic(cx, cy, period, seed);
      const py = hash2Periodic(cx + 17, cy + 31, period, seed + 1);
      const d = Math.hypot(cx + px - x, cy + py - y);
      if (d < minDist) {
        minDist = d;
        cellId = hash2Periodic(cx, cy, period, seed + 2);
      }
    }
  }
  return { dist: Math.min(1, minDist), id: cellId };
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
      case 0: return { x: 1, y: -v, z: -u }; // +X
      case 1: return { x: -1, y: -v, z: u }; // -X
      case 2: return { x: u, y: 1, z: v }; // +Y
      case 3: return { x: u, y: -1, z: -v }; // -Y
      case 4: return { x: u, y: -v, z: 1 }; // +Z
      default: return { x: -u, y: -v, z: -1 }; // -Z
    }
  };

  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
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

          // Procedural cumulus cloud reflections across upper dome for rich PBR clearcoat highlights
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

          // Sun disc & Mie scattering corona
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

export type SurfaceTextureKind =
  | 'dirt'
  | 'gravel'
  | 'asphalt'
  | 'concrete'
  | 'wood'
  | 'forestFloor'
  | 'mud';

export interface SurfaceTextureMaps {
  size: number;
  albedo: Uint8Array;
  height: Float32Array;
  normal: Uint8Array;
  orm: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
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

function buildNormalAndOrmBuffers(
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

/**
 * Pure deterministic procedural generator producing coherent Albedo, Height, Normal, and ORM maps
 * for all 7 core RC RUSH physical terrain and track surfaces.
 */
export function generateSurfaceTextureMaps(
  kind: SurfaceTextureKind,
  size: number,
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

        const warpU = fract(u + (fbmPeriodic(u, v, 4, 2, 7) - 0.5) * 0.07);
        const warpV = fract(v + (fbmPeriodic(u, v, 4, 2, 13) - 0.5) * 0.07);
        const coarse = fbmPeriodic(warpU, warpV, 5, 4, 11);
        const midSoil = fbmPeriodic(u, v, 16, 3, 37);
        const fineGrain = fbmPeriodic(u, v, 48, 3, 61);
        const grit = valueNoisePeriodic(u, v, 112, 73);
        const micro = valueNoisePeriodic(u, v, 224, 91);

        // Domain-warped dual compacted racing ruts with subtle lug ribs
        const rutWarp = (fbmPeriodic(u, v, 3, 2, 19) - 0.5) * 0.04;
        const dR1 = Math.abs(u - (0.31 + rutWarp));
        const dR2 = Math.abs(u - (0.69 + rutWarp));
        const rut =
          Math.exp(-(dR1 * dR1) / 0.0075) + Math.exp(-(dR2 * dR2) / 0.0075);
        const lugWave = 0.5 + 0.5 * Math.sin(v * Math.PI * 52 + dR1 * 16);
        const shoulderDry = Math.pow(Math.abs(u - 0.5) * 2.0, 2.0);

        const pebble = grit > 0.89 ? (grit - 0.89) * 5.2 : 0;

        const h = clamp01(
          coarse * 0.36 +
            midSoil * 0.28 +
            fineGrain * 0.2 +
            micro * 0.14 +
            pebble * 0.2 -
            rut * (0.14 + lugWave * 0.025) +
            shoulderDry * 0.06,
        );
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.66 + h * 0.34);
        // Compacted moist racing groove is smoother; dry dusty margin is matte
        roughBuf[pIdx] = clamp01(0.84 - rut * 0.24 + shoulderDry * 0.1 + (1 - h) * 0.07);

        let r = 88 + coarse * 24 + midSoil * 14 + fineGrain * 8 + micro * 5;
        let g = 63 + coarse * 18 + midSoil * 10 + fineGrain * 6 + micro * 4;
        let b = 42 + coarse * 12 + midSoil * 7 + fineGrain * 4 + micro * 3;

        // Compacted damp clay groove shading + subtle tread imprint
        const rutShade = rut * (0.9 + lugWave * 0.16);
        r -= rutShade * 21;
        g -= rutShade * 15;
        b -= rutShade * 11;

        // Loose dusty outer shoulder (restrained so it matches terrain shoulder seamlessly)
        r += shoulderDry * 11;
        g += shoulderDry * 9;
        b += shoulderDry * 6;

        // Tiny subtle quartz/granite flecks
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

        const wU = fract(u + (valueNoisePeriodic(u, v, 36, 17) - 0.5) * 0.014);
        const wV = fract(v + (valueNoisePeriodic(u, v, 36, 29) - 0.5) * 0.014);
        const coarseStone = voronoiF1F2Periodic(wU, wV, 22, 67);
        const medStone = voronoiF1F2Periodic(wU, wV, 44, 131);
        const fineGrit = valueNoisePeriodic(u, v, 112, 88);
        const stoneSurface = fbmPeriodic(u, v, 32, 3, 211);

        // Layer coarse crushed angular stones over smaller ballast & soil fines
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
        // Varied natural crushed mineral palette: slate, granite, warm sandstone, dark basalt
        let r = 98 + stoneSurface * 28 + fineGrit * 16;
        let g = 95 + stoneSurface * 26 + fineGrit * 15;
        let b = 89 + stoneSurface * 24 + fineGrit * 14;
        if (stoneId < 0.24) {
          // Dark basalt
          r *= 0.68;
          g *= 0.69;
          b *= 0.72;
        } else if (stoneId < 0.52) {
          // Warm sandstone / ochre pebble
          r += 24;
          g += 14;
          b -= 6;
        } else if (stoneId > 0.8) {
          // Pale quartz / limestone chip
          r += 34;
          g += 33;
          b += 30;
        } else {
          // Cool grey granite
          b += 8;
        }

        // Crevice mineral shadow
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

        const chipsCoarse = voronoiF1F2Periodic(u, v, 44, 17);
        const chipsFine = voronoiF1F2Periodic(u, v, 88, 61);
        const binder = fbmPeriodic(u, v, 14, 3, 59);
        const microGrain = valueNoisePeriodic(u, v, 160, 43);

        // Ultra-fine hairline asphalt micro-crack (never a wide canyon)
        const crackWarp = (fbmPeriodic(u, v, 8, 3, 149) - 0.5) * 0.14;
        const crackDist = Math.abs(fract(u * 2 + v * 0.35 + crackWarp) - 0.5);
        const crack = (1 - smoothstep(0.0008, 0.0042, crackDist)) * smoothstep(0.42, 0.72, binder);

        // Subtle longitudinal tire polish & rubber streaks around 0.28 and 0.72
        const t1 = Math.exp(-Math.pow((u - 0.28) / 0.12, 2));
        const t2 = Math.exp(-Math.pow((u - 0.72) / 0.12, 2));
        const tireWear = clamp01(t1 + t2);

        const chip1 = chipsCoarse.f1 < 0.62 ? (0.62 - chipsCoarse.f1) * 1.45 : 0;
        const chip2 = chipsFine.f1 < 0.56 ? (0.56 - chipsFine.f1) * 1.2 : 0;
        const h = clamp01(
          0.42 + chip1 * 0.32 + chip2 * 0.18 + binder * 0.1 + microGrain * 0.08 - crack * 0.16,
        );
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.74 - crack * 0.26 + h * 0.26);
        // Worn tire lanes slightly smoother; exposed aggregate crisp matte
        roughBuf[pIdx] = clamp01(0.86 - tireWear * 0.22 + chip1 * 0.06);

        let tone = 44 + binder * 14 + microGrain * 14;
        if (chip1 > 0.12 || chip2 > 0.14) {
          const idHue = ((chipsCoarse.id * 97 + chipsFine.id * 53) % 24);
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
        const slabTint = (hash2Periodic(slabU, slabV, slabs * 4, 211) - 0.5) * 18;

        // Expansion joints & chamfered slab borders
        const jU = Math.min(localU, 1 - localU);
        const jV = Math.min(localV, 1 - localV);
        const jointMask = Math.max(1 - smoothstep(0.006, 0.022, jU), 1 - smoothstep(0.006, 0.022, jV));

        // Brushed finish, weathering blotches & subtle hairline craze crack
        const brushed = fbmPeriodic(u * 2.5, v * 0.45, 32, 3, 83);
        const stain = fbmPeriodic(u, v, 4, 3, 179);
        const microPit = valueNoisePeriodic(u, v, 112, 97);
        const agg = voronoiF1F2Periodic(u, v, 34, 103);

        const hairlineWarp = (fbmPeriodic(u, v, 8, 2, 233) - 0.5) * 0.1;
        const hLineDist = Math.abs(fract(u * 1.4 - v * 0.8 + hairlineWarp) - 0.5);
        const hairline = (1 - smoothstep(0.001, 0.006, hLineDist)) * smoothstep(0.55, 0.82, stain);

        const pit = microPit < 0.13 ? (0.13 - microPit) * 5.2 : 0;
        const aggSpeck = agg.f1 < 0.18 ? (0.18 - agg.f1) * 1.8 : 0;

        const h = clamp01(
          0.54 + brushed * 0.24 - pit * 0.36 + aggSpeck * 0.16 - jointMask * 0.42 - hairline * 0.25,
        );
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.72 - jointMask * 0.48 - pit * 0.22 + h * 0.28);
        roughBuf[pIdx] = clamp01(0.68 + stain * 0.18 + jointMask * 0.18 - brushed * 0.08);

        let tone = 160 + slabTint + brushed * 24 - pit * 46 - stain * 22;
        if (aggSpeck > 0.1) tone -= 20;
        tone *= 1 - jointMask * 0.46 - hairline * 0.32;

        // Slight warm brown weathering inside stains/joints
        const idx = pIdx * 4;
        albedo[idx] = clampByte(tone + jointMask * 6 + stain * 4);
        albedo[idx + 1] = clampByte(tone - 1);
        albedo[idx + 2] = clampByte(tone - 5 - stain * 4);
        albedo[idx + 3] = 255;
      }
    }
  } else if (kind === 'wood') {
    normalStrength = 4.2;
    const planks = 10;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const plankIdx = Math.floor(v * planks);
      const localV = fract(v * planks);
      const seam = localV < 0.042 || localV > 0.958;
      const seamChamfer = smoothstep(0.042, 0.11, localV) * smoothstep(0.042, 0.11, 1 - localV);
      const plankTone = 0.82 + hash2Periodic(plankIdx, 3, 32, 55) * 0.34;
      const buttOffset = (plankIdx % 2) * 0.5 + hash2Periodic(plankIdx, 9, 32, 81) * 0.18;

      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;

        const buttDist = Math.abs(fract(u + buttOffset) - 0.5);
        const buttSeam = buttDist < 0.008;

        // Stretched organic wood fibers & growth-ring cathedral arches
        const warp = fbmPeriodic(u * 0.4 + plankIdx * 0.17, v * 3.0, 12, 3, 41);
        const rings = 0.5 + 0.5 * Math.sin((localV * 9.0 + warp * 4.8 + Math.sin(u * Math.PI * 2) * 0.7) * Math.PI);
        const rayFiber = valueNoisePeriodic(u * 0.25, v * 8.0, 64, 127);

        // Wood knot per plank
        const knotU = fract(0.28 + plankIdx * 0.37);
        const du = Math.min(Math.abs(u - knotU), 1 - Math.abs(u - knotU));
        const dv = localV - 0.5;
        const knotDist = Math.hypot(du * 7.5, dv * 2.6);
        const knot = Math.exp(-knotDist * knotDist * 2.4);

        // Galvanized hex bolts near butt joint / edges
        const boltU = fract(u + buttOffset - 0.045);
        const boltU2 = fract(u + buttOffset + 0.045);
        const b1 = Math.hypot(Math.min(boltU, 1 - boltU) * 18, (localV - 0.26) * 2.8);
        const b2 = Math.hypot(Math.min(boltU2, 1 - boltU2) * 18, (localV - 0.74) * 2.8);
        const isBolt = !seam && !buttSeam && (b1 < 0.32 || b2 < 0.32);

        const isGap = seam || buttSeam;
        const h = isGap
          ? 0.06
          : isBolt
            ? 0.94
            : clamp01(0.42 + rings * 0.34 + rayFiber * 0.16 + seamChamfer * 0.1 - knot * 0.2);
        height[pIdx] = h;
        aoBuf[pIdx] = isGap ? 0.36 : clamp01(0.56 + seamChamfer * 0.24 + h * 0.2);
        roughBuf[pIdx] = isBolt ? 0.36 : isGap ? 0.94 : clamp01(0.64 + (1 - rings) * 0.24 + knot * 0.08);
        metalBuf[pIdx] = isBolt ? 0.82 : 0.0;

        let r = (108 + rings * 38 + rayFiber * 16) * plankTone;
        let g = (76 + rings * 27 + rayFiber * 11) * plankTone;
        let b = (49 + rings * 18 + rayFiber * 8) * plankTone;

        // Weathered darker wood grain & knot darkening
        r *= 1 - knot * 0.48;
        g *= 1 - knot * 0.52;
        b *= 1 - knot * 0.54;

        // Mossy/damp chamfer darkening near plank gaps
        const gapDim = 0.78 + 0.22 * seamChamfer;
        r *= gapDim;
        g *= gapDim;
        b *= gapDim;

        if (isGap) {
          r *= 0.26;
          g *= 0.25;
          b *= 0.24;
        } else if (isBolt) {
          r = 124;
          g = 128;
          b = 132;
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

        const soilBase = fbmPeriodic(u, v, 5, 4, 123);
        const mossPatch = smoothstep(0.34, 0.72, fbmPeriodic(u + 0.13, v + 0.27, 6, 3, 211));
        const leafBed = smoothstep(0.45, 0.78, fbmPeriodic(u + 0.41, v + 0.19, 14, 3, 347));
        const needleGridA = valueNoisePeriodic(u * 2.8 + v * 1.1, v * 0.7 - u * 1.3, 56, 309);
        const needleGridB = valueNoisePeriodic(u * 0.8 - v * 2.4, v * 2.6 + u * 0.9, 64, 401);
        const rootNoise = fbmPeriodic(u * 0.5, v * 2.0, 5, 3, 509);
        const rootRidge = smoothstep(0.78, 0.92, Math.sin(u * Math.PI * 6 + rootNoise * 5.0) * 0.5 + 0.5);
        const microLoam = valueNoisePeriodic(u, v, 128, 613);

        const pineNeedle = Math.max(
          needleGridA > 0.8 ? (needleGridA - 0.8) * 4.2 : 0,
          needleGridB > 0.81 ? (needleGridB - 0.81) * 4.4 : 0,
        );

        const h = clamp01(
          soilBase * 0.44 +
            mossPatch * 0.24 +
            rootRidge * 0.18 +
            microLoam * 0.1 +
            Math.min(0.14, pineNeedle * 0.14),
        );
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.58 + h * 0.42);
        roughBuf[pIdx] = clamp01(0.84 + (1 - mossPatch) * 0.1);

        // Rich woodland forest floor: dark humus -> natural olive-moss -> pine needle litter -> fallen leaves
        let r = 52 + soilBase * 24 + microLoam * 9;
        let g = 45 + soilBase * 21 + microLoam * 8;
        let b = 30 + soilBase * 13 + microLoam * 5;

        // Soft mossy cushions (muted woodland olive-moss instead of bright chartreuse)
        r = r * (1 - mossPatch * 0.65) + (46 + mossPatch * 22) * (mossPatch * 0.65);
        g = g * (1 - mossPatch * 0.65) + (74 + mossPatch * 26) * (mossPatch * 0.65);
        b = b * (1 - mossPatch * 0.65) + (34 + mossPatch * 12) * (mossPatch * 0.65);

        // Warm russet fallen leaf pocket shading
        r = r * (1 - leafBed * 0.34) + 84 * (leafBed * 0.34);
        g = g * (1 - leafBed * 0.34) + 56 * (leafBed * 0.34);
        b = b * (1 - leafBed * 0.34) + 30 * (leafBed * 0.34);

        // Pine needle litter
        if (pineNeedle > 0.1) {
          const pn = Math.min(0.55, pineNeedle * 0.55);
          r = r * (1 - pn) + 86 * pn;
          g = g * (1 - pn) + 60 * pn;
          b = b * (1 - pn) + 32 * pn;
        }

        // Exposed tree roots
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
  } else {
    // 'mud': Churned wet & dry clay-silt terrain with glossy waterlogged pockets & cracked dry crowns
    normalStrength = 4.8;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const pIdx = y * size + x;

        const wU = fract(u + (fbmPeriodic(u, v, 4, 2, 71) - 0.5) * 0.12);
        const wV = fract(v + (fbmPeriodic(u, v, 4, 2, 89) - 0.5) * 0.12);
        const basin = fbmPeriodic(wU, wV, 4, 4, 313);
        const clod = voronoiF1F2Periodic(wU, wV, 16, 421);
        const fineSilt = valueNoisePeriodic(u, v, 84, 519);

        // Depressions collect dark glossy mud water; high mounds dry out matte
        const wetness = 1 - smoothstep(0.38, 0.64, basin);
        const clodLift = smoothstep(0.03, 0.25, clod.edge) * (1 - wetness * 0.65);

        const h = clamp01(basin * 0.62 + clodLift * 0.28 + fineSilt * 0.1);
        height[pIdx] = h;
        aoBuf[pIdx] = clamp01(0.48 + smoothstep(0.0, 0.14, clod.edge) * 0.24 + h * 0.28);
        // Dramatic wet/dry PBR contrast: glossy puddles vs dry baked ridges
        roughBuf[pIdx] = clamp01(0.88 * (1 - wetness) + 0.14 * wetness);

        // Dark espresso-chocolate wet silt vs lighter taupe dry crust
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

export class AssetManager {
  public readonly scene: Scene;
  private readonly isSoftwareGl: boolean;
  private textures: BaseTexture[] = [];
  private materials: PBRMaterial[] = [];
  private envCubeCache: Partial<Record<SkyAtmospherePreset, RawCubeTexture>> = {};

  public envCubeTex!: RawCubeTexture;

  public dirtAlbedo!: RawTexture;
  public dirtNormal!: RawTexture;
  public dirtOrm!: RawTexture;

  public asphaltAlbedo!: RawTexture;
  public asphaltNormal!: RawTexture;
  public asphaltOrm!: RawTexture;

  public concreteAlbedo!: RawTexture;
  public concreteNormal!: RawTexture;
  public concreteOrm!: RawTexture;

  public woodAlbedo!: RawTexture;
  public woodNormal!: RawTexture;
  public woodOrm!: RawTexture;

  public gravelAlbedo!: RawTexture;
  public gravelNormal!: RawTexture;
  public gravelOrm!: RawTexture;

  public mudAlbedo!: RawTexture;
  public mudNormal!: RawTexture;
  public mudOrm!: RawTexture;

  public terrainAlbedo!: RawTexture;
  public terrainNormal!: RawTexture;
  public terrainOrm!: RawTexture;

  public barkAlbedo!: RawTexture;
  public barkNormal!: RawTexture;

  public rockAlbedo!: RawTexture;
  public rockNormal!: RawTexture;

  public tireTreadAlbedo!: RawTexture;
  public tireTreadNormal!: RawTexture;

  public carbonTex!: DynamicTexture;
  public checkeredTex!: DynamicTexture;
  public bannerTex!: DynamicTexture;
  public sponsorTex!: DynamicTexture;
  public chevronTex!: DynamicTexture;
  public waterTex!: DynamicTexture;
  public waterNormalTex!: RawTexture;
  public puddleTex!: DynamicTexture;

  public pineBranchTex!: DynamicTexture;
  public leafClusterTex!: DynamicTexture;
  public fernFrondTex!: DynamicTexture;
  public grassTuftTex!: DynamicTexture;

  public particleSoftTex!: DynamicTexture;
  public particleDustTex!: DynamicTexture;
  public particleSmokeTex!: DynamicTexture;
  public particleGravelTex!: DynamicTexture;
  public particleMudTex!: DynamicTexture;
  public particleLeafTex!: DynamicTexture;
  public particleWaterTex!: DynamicTexture;
  public contactShadowTex!: DynamicTexture;

  constructor(scene: Scene, isSoftwareGl = false) {
    this.scene = scene;
    this.isSoftwareGl = isSoftwareGl;
    this.createEnvironmentReflection();
    this.createDirtPBR();
    this.createAsphaltPBR();
    this.createConcretePBR();
    this.createWoodPBR();
    this.createGravelPBR();
    this.createMudPBR();
    this.createTerrainPBR();
    this.createBarkPBR();
    this.createRockPBR();
    this.createTireTreadPBR();
    this.createWaterNormal();
    this.createFoliageCutouts();
    this.createGraphicTextures();
  }

  private reg<T extends BaseTexture>(t: T): T {
    this.textures.push(t);
    return t;
  }

  private uploadSurfaceMaps(
    name: string,
    maps: SurfaceTextureMaps,
    uScale = 1,
    vScale = 1,
  ): { albedo: RawTexture; normal: RawTexture; orm: RawTexture } {
    const aniso = this.isSoftwareGl ? 1 : 16;

    const albedo = this.reg(
      RawTexture.CreateRGBATexture(
        maps.albedo,
        maps.size,
        maps.size,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      ),
    );
    albedo.name = `${name}_albedo`;
    albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;
    albedo.uScale = uScale;
    albedo.vScale = vScale;
    albedo.anisotropicFilteringLevel = aniso;

    const normal = this.reg(
      RawTexture.CreateRGBATexture(
        maps.normal,
        maps.size,
        maps.size,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      ),
    );
    normal.name = `${name}_normal`;
    normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;
    normal.uScale = uScale;
    normal.vScale = vScale;
    normal.anisotropicFilteringLevel = aniso;

    const orm = this.reg(
      RawTexture.CreateRGBATexture(
        maps.orm,
        maps.size,
        maps.size,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      ),
    );
    orm.name = `${name}_orm`;
    orm.wrapU = orm.wrapV = Texture.WRAP_ADDRESSMODE;
    orm.uScale = uScale;
    orm.vScale = vScale;
    orm.anisotropicFilteringLevel = aniso;

    return { albedo, normal, orm };
  }

  private buildNormalAndOrmFromHeight(
    name: string,
    size: number,
    height: Float32Array,
    strength: number,
    roughBase: number,
    roughVar: number,
  ): { normal: RawTexture; orm: RawTexture } {
    const { normal: nBuf, orm: ormBuf } = buildNormalAndOrmBuffers(
      size,
      height,
      strength,
      roughBase,
      roughVar,
    );

    const normal = this.reg(
      RawTexture.CreateRGBATexture(
        nBuf,
        size,
        size,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      ),
    );
    normal.name = `${name}_normal`;
    normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;
    normal.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 8;

    const orm = this.reg(
      RawTexture.CreateRGBATexture(
        ormBuf,
        size,
        size,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      ),
    );
    orm.name = `${name}_orm`;
    orm.wrapU = orm.wrapV = Texture.WRAP_ADDRESSMODE;
    orm.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 8;

    return { normal, orm };
  }

  private createEnvironmentReflection(): void {
    this.setAtmospherePreset('forest', new Vector3(0.45, 0.78, 0.42));
  }

  public setAtmospherePreset(
    preset: SkyAtmospherePreset,
    sunDirToSky: Vector3,
  ): void {
    this.updateBannerPreset(preset);
    const cached = this.envCubeCache[preset];
    if (cached) {
      this.envCubeTex = cached;
      this.scene.environmentTexture = cached;
      this.scene.environmentIntensity = preset === 'city' ? 0.92 : 0.88;
      return;
    }

    const size = this.isSoftwareGl ? 32 : 64;
    const faces = generateAtmosphereCubeFaces(size, preset, {
      x: sunDirToSky.x,
      y: sunDirToSky.y,
      z: sunDirToSky.z,
    });

    const cube = new RawCubeTexture(
      this.scene,
      faces,
      size,
      Engine.TEXTUREFORMAT_RGBA,
      Engine.TEXTURETYPE_UNSIGNED_BYTE,
      true,
    );
    cube.name = `envCube_${preset}`;
    this.envCubeCache[preset] = cube;
    this.textures.push(cube);
    this.envCubeTex = cube;
    this.scene.environmentTexture = cube;
    this.scene.environmentIntensity = preset === 'city' ? 0.92 : 0.88;
  }

  private updateBannerPreset(preset: SkyAtmospherePreset): void {
    if (!this.bannerTex) return;
    const bCtx = this.bannerTex.getContext() as unknown as CanvasRenderingContext2D;
    const label =
      preset === 'city'
        ? 'RC RUSH  ·  METRO PRIX'
        : preset === 'school'
          ? 'RC RUSH  ·  CAMPUS CUP'
          : 'RC RUSH  ·  FOREST PRO';
    const accent = preset === 'city' ? '#38bdf8' : preset === 'school' ? '#ef4444' : '#f59e0b';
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
    this.bannerTex.update();
  }

  private surfaceResolution(): number {
    return this.isSoftwareGl ? 256 : 1024;
  }

  private createDirtPBR(): void {
    const maps = generateSurfaceTextureMaps('dirt', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('dirt', maps);
    this.dirtAlbedo = albedo;
    this.dirtNormal = normal;
    this.dirtOrm = orm;
  }

  private createAsphaltPBR(): void {
    const maps = generateSurfaceTextureMaps('asphalt', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('asphalt', maps);
    this.asphaltAlbedo = albedo;
    this.asphaltNormal = normal;
    this.asphaltOrm = orm;
  }

  private createConcretePBR(): void {
    const maps = generateSurfaceTextureMaps('concrete', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('concrete', maps);
    this.concreteAlbedo = albedo;
    this.concreteNormal = normal;
    this.concreteOrm = orm;
  }

  private createWoodPBR(): void {
    const maps = generateSurfaceTextureMaps('wood', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('wood', maps);
    this.woodAlbedo = albedo;
    this.woodNormal = normal;
    this.woodOrm = orm;
  }

  private createGravelPBR(): void {
    const maps = generateSurfaceTextureMaps('gravel', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('gravel', maps);
    this.gravelAlbedo = albedo;
    this.gravelNormal = normal;
    this.gravelOrm = orm;
  }

  private createMudPBR(): void {
    const maps = generateSurfaceTextureMaps('mud', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('mud', maps);
    this.mudAlbedo = albedo;
    this.mudNormal = normal;
    this.mudOrm = orm;
  }

  private createTerrainPBR(): void {
    const maps = generateSurfaceTextureMaps('forestFloor', this.surfaceResolution());
    const { albedo, normal, orm } = this.uploadSurfaceMaps('terrain', maps, 64, 64);
    this.terrainAlbedo = albedo;
    this.terrainNormal = normal;
    this.terrainOrm = orm;
  }

  private createBarkPBR(): void {
    const size = 256;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Multi-scale furrowed conifer/oak bark plates with deep fissures & subtle lichen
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

    this.barkAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.barkAlbedo.wrapU = this.barkAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.barkAlbedo.uScale = 2;
    this.barkAlbedo.vScale = 3;

    const { normal } = this.buildNormalAndOrmFromHeight('bark', size, height, 4.2, 0.92, 0.06);
    normal.uScale = 2;
    normal.vScale = 3;
    this.barkNormal = normal;
  }

  private createRockPBR(): void {
    const size = 256;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const strata = fbmPeriodic(u, v * 1.4, 6, 4, 521);
        const fracture = voronoiF1F2Periodic(u, v, 10, 773);
        const crack = 1 - smoothstep(0.01, 0.09, fracture.edge);
        const speck = valueNoisePeriodic(u, v, 48, 613);
        const h = clamp01(strata * 0.62 + speck * 0.24 + (1 - crack) * 0.14);
        height[y * size + x] = h;

        const mineralShift = (fracture.id - 0.5) * 26;
        const base = (86 + strata * 54 + speck * 20 + mineralShift) * (1 - crack * 0.36);
        const mossTint = strata > 0.68 ? (strata - 0.68) * 58 : 0;
        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(base + 3 - mossTint * 0.25);
        albedoBuf[idx + 1] = clampByte(base + mossTint * 0.42);
        albedoBuf[idx + 2] = clampByte(base - 4 - mossTint * 0.35);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.rockAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.rockAlbedo.wrapU = this.rockAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    const { normal } = this.buildNormalAndOrmFromHeight('rock', size, height, 4.2, 0.86, 0.1);
    this.rockNormal = normal;
  }

  private createTireTreadPBR(): void {
    const size = 256;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Center rib + angled off-road RC pin-spike lugs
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

    this.tireTreadAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.tireTreadAlbedo.wrapU = this.tireTreadAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    const { normal } = this.buildNormalAndOrmFromHeight('tire', size, height, 5.2, 0.86, 0.08);
    this.tireTreadNormal = normal;
  }

  private createWaterNormal(): void {
    const size = 256;
    const height = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const w1 = fbmPeriodic(u, v, 8, 3, 911);
        const w2 = Math.sin(u * Math.PI * 10 + w1 * 4) * 0.25 + 0.5;
        height[y * size + x] = w1 * 0.6 + w2 * 0.4;
      }
    }
    const { normal } = this.buildNormalAndOrmFromHeight('water', size, height, 2.5, 0.08, 0.04);
    normal.uScale = 5;
    normal.vScale = 2;
    this.waterNormalTex = normal;
  }

  private createFoliageCutouts(): void {
    // 1. Lush Pine / Spruce Needle Bough Cluster (alpha-cutout)
    const s = 256;
    const pineTex = this.reg(new DynamicTexture('pineBranchTex', s, this.scene, true));
    const pCtx = pineTex.getContext() as unknown as CanvasRenderingContext2D;
    pCtx.clearRect(0, 0, s, s);

    // Rich inner evergreen foliage silhouette so boughs read full & volumetric
    for (let layer = 0; layer < 48; layer++) {
      const t = layer / 48;
      const cy = s * (0.86 - t * 0.68);
      const halfSpan = (1 - t * 0.72) * 84 + 16;
      const jitter = Math.sin(layer * 7.3) * 10;
      const shade = layer % 3 === 0 ? '#18361c' : layer % 3 === 1 ? '#224a25' : '#2b592c';
      pCtx.fillStyle = shade;
      pCtx.beginPath();
      pCtx.ellipse(s * 0.5 + jitter, cy, halfSpan * 0.65, 16 + (1 - t) * 8, 0, 0, Math.PI * 2);
      pCtx.fill();
    }

    // Central woody branch stem
    pCtx.strokeStyle = '#472f20';
    pCtx.lineWidth = 7;
    pCtx.beginPath();
    pCtx.moveTo(s * 0.5, s * 0.96);
    pCtx.lineTo(s * 0.5, s * 0.16);
    pCtx.stroke();

    // Crisp outer sunlit pine needle tufts
    for (let i = 0; i < 240; i++) {
      const t = i / 240;
      const cy = s * (0.9 - t * 0.76);
      const spread = (1 - t * 0.68) * 106 + 10;
      const side = i % 2 === 0 ? -1 : 1;
      const len = spread * (0.58 + ((i * 37) % 10) / 22);
      const angle = side * (0.48 + ((i * 19) % 14) * 0.05);
      const tx = s * 0.5 + Math.sin(angle) * len;
      const ty = cy - Math.cos(angle) * len * 0.45;

      const shade = (i * 29) % 4;
      pCtx.strokeStyle =
        shade === 0
          ? '#1e4222'
          : shade === 1
            ? '#29582b'
            : shade === 2
              ? '#366b32'
              : '#457a39';
      pCtx.lineWidth = 4.2;
      pCtx.beginPath();
      pCtx.moveTo(s * 0.5, cy);
      pCtx.lineTo(tx, ty);
      pCtx.stroke();
    }
    pineTex.hasAlpha = true;
    pineTex.update();
    this.pineBranchTex = pineTex;

    // 2. Broadleaf cluster alpha texture
    const leafTex = this.reg(new DynamicTexture('leafClusterTex', s, this.scene, true));
    const lCtx = leafTex.getContext() as unknown as CanvasRenderingContext2D;
    lCtx.clearRect(0, 0, s, s);
    for (let i = 0; i < 58; i++) {
      const ang = (i * 2.39996); // golden angle spiral
      const rad = Math.sqrt(i / 58) * (s * 0.36);
      const lx = s * 0.5 + Math.cos(ang) * rad;
      const ly = s * 0.5 + Math.sin(ang) * rad;
      const rx = 18 + (i % 5) * 4;
      const ry = 12 + (i % 4) * 3;
      const g = 78 + (i % 6) * 14;
      lCtx.fillStyle = `rgb(${Math.round(g * 0.58)}, ${g}, ${Math.round(g * 0.42)})`;
      lCtx.beginPath();
      lCtx.ellipse(lx, ly, rx, ry, ang, 0, Math.PI * 2);
      lCtx.fill();
    }
    leafTex.hasAlpha = true;
    leafTex.update();
    this.leafClusterTex = leafTex;

    // 3. Fern Frond alpha texture
    const fernTex = this.reg(new DynamicTexture('fernFrondTex', s, this.scene, true));
    const fCtx = fernTex.getContext() as unknown as CanvasRenderingContext2D;
    fCtx.clearRect(0, 0, s, s);
    fCtx.strokeStyle = '#36682c';
    fCtx.lineWidth = 4;
    fCtx.beginPath();
    fCtx.moveTo(s * 0.5, s * 0.98);
    fCtx.quadraticCurveTo(s * 0.52, s * 0.45, s * 0.5, s * 0.05);
    fCtx.stroke();

    for (let p = 0; p < 22; p++) {
      const t = p / 22;
      const py = s * (0.92 - t * 0.82);
      const pinnaLen = Math.sin(t * Math.PI * 0.92) * 86 + 8;
      for (const side of [-1, 1]) {
        fCtx.fillStyle = p % 2 === 0 ? '#3e7731' : '#4f8c3a';
        fCtx.beginPath();
        fCtx.ellipse(
          s * 0.5 + side * pinnaLen * 0.52,
          py - 5,
          pinnaLen * 0.5,
          7,
          side * -0.25,
          0,
          Math.PI * 2,
        );
        fCtx.fill();
      }
    }
    fernTex.hasAlpha = true;
    fernTex.update();
    this.fernFrondTex = fernTex;

    // 4. Grass tuft alpha texture
    const grassTex = this.reg(new DynamicTexture('grassTuftTex', s, this.scene, true));
    const gCtx = grassTex.getContext() as unknown as CanvasRenderingContext2D;
    gCtx.clearRect(0, 0, s, s);
    for (let i = 0; i < 24; i++) {
      const bx = s * (0.18 + (i / 23) * 0.64);
      const lean = (i - 11.5) * 6.5;
      const topY = 18 + (i % 4) * 26;
      gCtx.fillStyle = i % 3 === 0 ? '#4a7a31' : i % 3 === 1 ? '#5d8e39' : '#739f42';
      gCtx.beginPath();
      gCtx.moveTo(bx - 5, s);
      gCtx.quadraticCurveTo(bx + lean * 0.4, s * 0.55, bx + lean, topY);
      gCtx.quadraticCurveTo(bx + lean * 0.4 + 4, s * 0.55, bx + 5, s);
      gCtx.closePath();
      gCtx.fill();
    }
    grassTex.hasAlpha = true;
    grassTex.update();
    this.grassTuftTex = grassTex;
  }

  private createGraphicTextures(): void {
    // Carbon fiber weave
    const cTex = this.reg(new DynamicTexture('carbonWeave', 128, this.scene, true));
    const cCtx = cTex.getContext() as unknown as CanvasRenderingContext2D;
    cCtx.fillStyle = '#14171c';
    cCtx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 8) {
      for (let x = 0; x < 128; x += 8) {
        cCtx.fillStyle = ((x / 8 + y / 8) % 2 === 0) ? '#262b34' : '#181c23';
        cCtx.fillRect(x, y, 7, 7);
      }
    }
    cTex.update();
    cTex.wrapU = cTex.wrapV = Texture.WRAP_ADDRESSMODE;
    cTex.uScale = 5;
    cTex.vScale = 5;
    this.carbonTex = cTex;

    // Checkered Start/Finish Line
    const chk = this.reg(new DynamicTexture('checkeredLine', 512, this.scene, true));
    const chkCtx = chk.getContext() as unknown as CanvasRenderingContext2D;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 16; c++) {
        chkCtx.fillStyle = (r + c) % 2 === 0 ? '#f1f5f9' : '#111827';
        chkCtx.fillRect(c * 32, r * 128, 32, 128);
      }
    }
    chk.update();
    this.checkeredTex = chk;

    // Overhead Start Gantry Banner (wide 8:1 aspect matching gantry truss header)
    const ban = this.reg(new DynamicTexture('raceBanner', { width: 1024, height: 128 }, this.scene, true));
    const bCtx = ban.getContext() as unknown as CanvasRenderingContext2D;
    bCtx.fillStyle = '#0f1712';
    bCtx.fillRect(0, 0, 1024, 128);
    bCtx.fillStyle = '#f59e0b';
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
    bCtx.fillText('RC RUSH  ·  FOREST PRO', 512, 66);
    ban.update();
    this.bannerTex = ban;

    // Trackside Sponsor Board
    const sp = this.reg(new DynamicTexture('sponsorBoard', { width: 512, height: 128 }, this.scene, true));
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
    this.sponsorTex = sp;

    // Corner Direction Chevron Sign
    const chv = this.reg(new DynamicTexture('chevronSign', { width: 256, height: 128 }, this.scene, true));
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
    this.chevronTex = chv;

    // Stream Water Albedo
    const wTex = this.reg(new DynamicTexture('waterStream', 256, this.scene, true));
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
    this.waterTex = wTex;

    // Organic Mud-Rimmed Road Puddle (radial feathered alpha)
    const pudTex = this.reg(new DynamicTexture('roadPuddleTex', 256, this.scene, true));
    const pudCtx = pudTex.getContext() as unknown as CanvasRenderingContext2D;
    pudCtx.clearRect(0, 0, 256, 256);
    const pudGrad = pudCtx.createRadialGradient(128, 128, 10, 128, 128, 118);
    pudGrad.addColorStop(0.0, 'rgba(38, 68, 68, 0.88)');
    pudGrad.addColorStop(0.54, 'rgba(44, 74, 70, 0.8)');
    pudGrad.addColorStop(0.76, 'rgba(62, 50, 36, 0.65)'); // wet dark mud rim
    pudGrad.addColorStop(1.0, 'rgba(62, 50, 36, 0.0)');
    pudCtx.fillStyle = pudGrad;
    pudCtx.beginPath();
    pudCtx.ellipse(128, 128, 118, 96, 0.25, 0, Math.PI * 2);
    pudCtx.fill();
    pudTex.hasAlpha = true;
    pudTex.update();
    this.puddleTex = pudTex;

    // Soft Particle Sprite (used for atmospheric motes/mist)
    const pTex = this.reg(new DynamicTexture('particleSoft', 128, this.scene, true));
    const pCtx = pTex.getContext() as unknown as CanvasRenderingContext2D;
    const pGrad = pCtx.createRadialGradient(64, 64, 2, 64, 64, 64);
    pGrad.addColorStop(0, 'rgba(255,255,255,1)');
    pGrad.addColorStop(0.45, 'rgba(255,255,255,0.6)');
    pGrad.addColorStop(1, 'rgba(255,255,255,0)');
    pCtx.fillStyle = pGrad;
    pCtx.fillRect(0, 0, 128, 128);
    pTex.hasAlpha = true;
    pTex.update();
    this.particleSoftTex = pTex;

    // 1. Billowy Feathered Dust Cloud Sprite (soft irregular multi-octave plume for dirt/sand)
    const dustTex = this.reg(new DynamicTexture('particleDust', 128, this.scene, true));
    const dCtx = dustTex.getContext() as unknown as CanvasRenderingContext2D;
    dCtx.clearRect(0, 0, 128, 128);
    const lobes: Array<[number, number, number, number]> = [
      [64, 64, 58, 0.48],
      [48, 60, 42, 0.34],
      [80, 58, 40, 0.32],
      [58, 76, 42, 0.30],
      [72, 46, 38, 0.28],
      [50, 46, 34, 0.24],
      [80, 76, 36, 0.25],
      [38, 68, 28, 0.18],
      [90, 66, 26, 0.18],
    ];
    for (const [lx, ly, lr, la] of lobes) {
      const g = dCtx.createRadialGradient(lx, ly, 0, lx, ly, lr);
      g.addColorStop(0.0, `rgba(255,252,248,${la})`);
      g.addColorStop(0.35, `rgba(248,242,235,${la * 0.56})`);
      g.addColorStop(0.72, `rgba(240,234,226,${la * 0.16})`);
      g.addColorStop(1.0, 'rgba(235,230,222,0)');
      dCtx.fillStyle = g;
      dCtx.beginPath();
      dCtx.arc(lx, ly, lr, 0, Math.PI * 2);
      dCtx.fill();
    }
    dustTex.hasAlpha = true;
    dustTex.update();
    this.particleDustTex = dustTex;

    // 2. Volumetric Swirling Tire Smoke Sprite (wispy multi-curl cloud)
    const smokeTex = this.reg(new DynamicTexture('particleSmoke', 128, this.scene, true));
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
    this.particleSmokeTex = smokeTex;

    // 3. Sharp Angular Gravel Stone Cluster Sprite
    const gravTex = this.reg(new DynamicTexture('particleGravel', 64, this.scene, true));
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
    this.particleGravelTex = gravTex;

    // 4. Irregular Heavy Mud Clump & Splatter Sprite
    const mudTex = this.reg(new DynamicTexture('particleMud', 64, this.scene, true));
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
    this.particleMudTex = mudTex;

    // 5. Elongated Grass Blade / Leaf Shred Sprite
    const leafPTex = this.reg(new DynamicTexture('particleLeaf', 64, this.scene, true));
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
    this.particleLeafTex = leafPTex;

    // 6. Crisp Glistening Water Droplet & Spray Mist Sprite
    const watPTex = this.reg(new DynamicTexture('particleWater', 64, this.scene, true));
    const wPCtx = watPTex.getContext() as unknown as CanvasRenderingContext2D;
    wPCtx.clearRect(0, 0, 64, 64);
    const wg = wPCtx.createRadialGradient(28, 24, 2, 32, 32, 28);
    wg.addColorStop(0, 'rgba(255,255,255,0.95)');
    wg.addColorStop(0.38, 'rgba(232,248,255,0.72)');
    wg.addColorStop(0.78, 'rgba(200,234,250,0.22)');
    wg.addColorStop(1, 'rgba(200,234,250,0)');
    wPCtx.fillStyle = wg;
    wPCtx.beginPath();
    wPCtx.ellipse(32, 32, 22, 28, -0.25, 0, Math.PI * 2);
    wPCtx.fill();
    watPTex.hasAlpha = true;
    watPTex.update();
    this.particleWaterTex = watPTex;

    // Contact Shadow Disc
    const sTex = this.reg(new DynamicTexture('contactShadow', 128, this.scene, true));
    const csCtx = sTex.getContext() as unknown as CanvasRenderingContext2D;
    const csGrad = csCtx.createRadialGradient(64, 64, 10, 64, 64, 64);
    csGrad.addColorStop(0, 'rgba(0,0,0,0.68)');
    csGrad.addColorStop(0.65, 'rgba(0,0,0,0.28)');
    csGrad.addColorStop(1, 'rgba(0,0,0,0)');
    csCtx.fillStyle = csGrad;
    csCtx.fillRect(0, 0, 128, 128);
    sTex.hasAlpha = true;
    sTex.update();
    this.contactShadowTex = sTex;
  }

  public createNumberDecalTexture(numText: string, bgHex: string, fgHex: string): DynamicTexture {
    const tex = this.reg(new DynamicTexture(`numDecal_${numText}`, 128, this.scene, true));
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

  public createPBRMaterial(
    name: string,
    opts: {
      color?: Color3;
      albedoTex?: BaseTexture;
      bumpTex?: BaseTexture;
      metallicTex?: BaseTexture;
      roughness?: number;
      metallic?: number;
      emissive?: Color3;
      alpha?: number;
      alphaCutout?: boolean;
      backFaceCulling?: boolean;
    },
  ): PBRMaterial {
    const mat = new PBRMaterial(name, this.scene);
    mat.albedoColor = opts.color ?? Color3.White();
    if (opts.albedoTex) mat.albedoTexture = opts.albedoTex;
    if (opts.bumpTex) {
      mat.bumpTexture = opts.bumpTex;
      mat.bumpTexture.level = 0.85;
    }
    if (opts.metallicTex) {
      mat.metallicTexture = opts.metallicTex;
      mat.useRoughnessFromMetallicTextureAlpha = false;
      mat.useRoughnessFromMetallicTextureGreen = true;
      mat.useAmbientOcclusionFromMetallicTextureRed = true;
    }
    mat.roughness = opts.roughness ?? 0.65;
    mat.metallic = opts.metallic ?? 0.04;
    if (opts.emissive) mat.emissiveColor = opts.emissive;
    if (opts.alphaCutout && opts.albedoTex) {
      mat.albedoTexture = opts.albedoTex;
      mat.useAlphaFromAlbedoTexture = true;
      mat.transparencyMode = PBRMaterial.MATERIAL_ALPHATEST;
      mat.alphaCutOff = 0.38;
      if (!this.isSoftwareGl) {
        mat.subSurface.isTranslucencyEnabled = true;
        mat.subSurface.translucencyIntensity = 0.35;
      } else {
        mat.maxSimultaneousLights = 2;
        mat.environmentIntensity = 0.55;
      }
    } else if (opts.alpha !== undefined && opts.alpha < 1) {
      mat.alpha = opts.alpha;
      mat.transparencyMode = PBRMaterial.MATERIAL_ALPHABLEND;
    }
    if (opts.backFaceCulling !== undefined) {
      mat.backFaceCulling = opts.backFaceCulling;
    }
    this.materials.push(mat);
    return mat;
  }

  public dispose(): void {
    this.textures.forEach((t) => t.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textures = [];
    this.materials = [];
  }
}
