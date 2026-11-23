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
} from '@babylonjs/core';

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

export class AssetManager {
  public readonly scene: Scene;
  private readonly isSoftwareGl: boolean;
  private textures: BaseTexture[] = [];
  private materials: PBRMaterial[] = [];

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

  private buildNormalAndOrmFromHeight(
    name: string,
    size: number,
    height: Float32Array,
    strength: number,
    roughBase: number,
    roughVar: number,
  ): { normal: RawTexture; orm: RawTexture } {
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

        const idx = (y * size + x) * 4;
        nBuf[idx] = clampByte((nx * 0.5 + 0.5) * 255);
        nBuf[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
        nBuf[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
        nBuf[idx + 3] = 255;

        const h = height[y * size + x];
        const ao = clampByte((0.68 + h * 0.32) * 255);
        const rough = clampByte((roughBase + (1 - h) * roughVar) * 255);
        ormBuf[idx] = ao; // R: AO
        ormBuf[idx + 1] = rough; // G: Roughness
        ormBuf[idx + 2] = 0; // B: Metallic
        ormBuf[idx + 3] = 255;
      }
    }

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
    // Procedural 6-face sky/sun/forest-ground IBL cubemap for realistic PBR reflections
    const s = 32;
    const sunDir = { x: 0.45, y: 0.78, z: 0.42 };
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

    for (let f = 0; f < 6; f++) {
      const buf = new Uint8Array(s * s * 4);
      for (let y = 0; y < s; y++) {
        const v = (y / (s - 1)) * 2 - 1;
        for (let x = 0; x < s; x++) {
          const u = (x / (s - 1)) * 2 - 1;
          const d = dirForFace(f, u, v);
          const len = Math.hypot(d.x, d.y, d.z) || 1;
          const dx = d.x / len;
          const dy = d.y / len;
          const dz = d.z / len;

          let r = 0;
          let g = 0;
          let b = 0;
          if (dy >= 0) {
            // Sky gradient (warm horizon haze -> rich sky blue zenith)
            const t = Math.pow(dy, 0.55);
            r = (1 - t) * 218 + t * 65;
            g = (1 - t) * 224 + t * 135;
            b = (1 - t) * 214 + t * 215;

            // Sun disc & corona glow
            const dotSun = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
            const sunBoost = Math.pow(dotSun, 26) * 140 + Math.pow(dotSun, 4) * 32;
            r += sunBoost * 1.05;
            g += sunBoost * 0.96;
            b += sunBoost * 0.78;
          } else {
            // Forest ground & canopy bounce below horizon
            const t = Math.min(1, -dy * 1.6);
            r = (1 - t) * 140 + t * 44;
            g = (1 - t) * 145 + t * 58;
            b = (1 - t) * 125 + t * 34;
          }

          const idx = (y * s + x) * 4;
          buf[idx] = clampByte(r);
          buf[idx + 1] = clampByte(g);
          buf[idx + 2] = clampByte(b);
          buf[idx + 3] = 255;
        }
      }
      faces.push(buf);
    }

    this.envCubeTex = this.reg(
      new RawCubeTexture(
        this.scene,
        faces,
        s,
        Engine.TEXTUREFORMAT_RGBA,
        Engine.TEXTURETYPE_UNSIGNED_BYTE,
        true,
      ),
    );
    this.envCubeTex.name = 'forestEnvCube';
    this.scene.environmentTexture = this.envCubeTex;
    this.scene.environmentIntensity = 0.85;
  }

  private createDirtPBR(): void {
    const size = this.isSoftwareGl ? 256 : 512;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;

        // Multi-scale soil grain + fine pebbles (zero oversized dots!)
        const coarse = fbmPeriodic(u, v, 4, 3, 11);
        const fine = fbmPeriodic(u, v, 16, 3, 37);
        const grit = valueNoisePeriodic(u, v, 96, 73);
        const micro = valueNoisePeriodic(u, v, 192, 91);

        // Longitudinal racing tire ruts along U (0.31 & 0.69) + subtle tire tread ripple
        const distRut1 = Math.abs(u - 0.31);
        const distRut2 = Math.abs(u - 0.69);
        const rut =
          Math.exp(-(distRut1 * distRut1) / 0.008) +
          Math.exp(-(distRut2 * distRut2) / 0.008);
        const shoulderDry = Math.pow(Math.abs(u - 0.5) * 2, 2.2);

        const pebble = grit > 0.86 ? (grit - 0.86) * 4.5 : 0;
        const h = Math.max(
          0,
          Math.min(1, coarse * 0.4 + fine * 0.35 + micro * 0.25 + pebble * 0.25 - rut * 0.14),
        );
        height[y * size + x] = h;

        // Natural earthy brown palette: compacted darker racing groove + warm dusty edges
        let r = 104 + coarse * 26 + fine * 14 + micro * 8;
        let g = 76 + coarse * 20 + fine * 11 + micro * 6;
        let b = 52 + coarse * 14 + fine * 8 + micro * 5;

        // Compacted damp groove shading
        r -= rut * 22;
        g -= rut * 17;
        b -= rut * 12;

        // Lighter dry outer shoulder soil
        r += shoulderDry * 20;
        g += shoulderDry * 16;
        b += shoulderDry * 11;

        // Tiny scattered granite flecks
        if (pebble > 0.15) {
          r += 24;
          g += 22;
          b += 19;
        }

        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(r);
        albedoBuf[idx + 1] = clampByte(g);
        albedoBuf[idx + 2] = clampByte(b);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.dirtAlbedo = this.reg(
      RawTexture.CreateRGBATexture(
        albedoBuf,
        size,
        size,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      ),
    );
    this.dirtAlbedo.wrapU = this.dirtAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.dirtAlbedo.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 8;

    const { normal, orm } = this.buildNormalAndOrmFromHeight('dirt', size, height, 3.2, 0.72, 0.24);
    this.dirtNormal = normal;
    this.dirtOrm = orm;
  }

  private createAsphaltPBR(): void {
    const size = this.isSoftwareGl ? 256 : 512;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;

        // Multi-frequency aggregate stone chips + bitumen binder
        const stoneNoise = voronoi2Periodic(u, v, 36, 17);
        const microGrain = valueNoisePeriodic(u, v, 128, 43);
        const finePebble = fbmPeriodic(u, v, 24, 3, 59);

        // Stone chips sit slightly proud of bitumen binder
        const stoneChip = stoneNoise.dist < 0.65 ? (0.65 - stoneNoise.dist) * 1.5 : 0;
        const h = Math.min(1, Math.max(0, 0.35 + stoneChip * 0.45 + microGrain * 0.15 + finePebble * 0.12));
        height[y * size + x] = h;

        // Rich dark asphalt palette with varying stone tones (basalt, limestone, flint)
        let baseTone = 38 + microGrain * 18 + finePebble * 12;
        if (stoneChip > 0.1) {
          const chipTint = (stoneNoise.id * 100) % 24;
          baseTone += 20 + chipTint;
        }

        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(baseTone);
        albedoBuf[idx + 1] = clampByte(baseTone + 1);
        albedoBuf[idx + 2] = clampByte(baseTone + 3);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.asphaltAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.asphaltAlbedo.wrapU = this.asphaltAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.asphaltAlbedo.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 16;

    const { normal, orm } = this.buildNormalAndOrmFromHeight('asphalt', size, height, 4.2, 0.78, 0.16);
    this.asphaltNormal = normal;
    this.asphaltOrm = orm;
  }

  private createConcretePBR(): void {
    const size = this.isSoftwareGl ? 256 : 512;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;

        // Brushed cement surface texture + micro pits + aggregate specks
        const cementGrain = fbmPeriodic(u * 2.0, v * 0.5, 32, 3, 83);
        const microPit = valueNoisePeriodic(u, v, 96, 97);
        const aggregate = voronoi2Periodic(u, v, 28, 103);

        const pit = microPit < 0.12 ? (0.12 - microPit) * 5.0 : 0;
        const aggSpeck = aggregate.dist < 0.2 ? (0.2 - aggregate.dist) * 2.0 : 0;

        const h = Math.min(1, Math.max(0, 0.5 + cementGrain * 0.3 - pit * 0.4 + aggSpeck * 0.2));
        height[y * size + x] = h;

        // Architectural concrete neutral light grey
        let tone = 158 + cementGrain * 28 - pit * 45;
        if (aggSpeck > 0.1) {
          tone -= 25;
        }

        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(tone);
        albedoBuf[idx + 1] = clampByte(tone - 1);
        albedoBuf[idx + 2] = clampByte(tone - 4);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.concreteAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.concreteAlbedo.wrapU = this.concreteAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.concreteAlbedo.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 16;

    const { normal, orm } = this.buildNormalAndOrmFromHeight('concrete', size, height, 3.8, 0.68, 0.22);
    this.concreteNormal = normal;
    this.concreteOrm = orm;
  }

  private createWoodPBR(): void {
    const size = this.isSoftwareGl ? 256 : 512;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);
    const planks = 8;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const plankIdx = Math.floor(v * planks);
      const localV = fract(v * planks);
      const seam = localV < 0.045 || localV > 0.955;
      const plankTone = 0.86 + hash2Periodic(plankIdx, 3, 32, 55) * 0.28;

      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Stretched wood grain along U
        const grain = fbmPeriodic(u * 0.35 + plankIdx * 0.21, v * 4.5, 16, 3, 41);
        const knot = Math.exp(-(((u - 0.35 - (plankIdx % 3) * 0.2) * 8) ** 2 + ((localV - 0.5) * 3.5) ** 2));

        let h = seam ? 0.08 : 0.48 + grain * 0.42 - knot * 0.15;
        // Nail heads near plank ends
        const nail1 = Math.hypot((u - 0.06) * 20, (localV - 0.5) * 3) < 0.35;
        const nail2 = Math.hypot((u - 0.94) * 20, (localV - 0.5) * 3) < 0.35;
        if (nail1 || nail2) h = 0.92;

        height[y * size + x] = h;

        let r = (118 + grain * 42) * plankTone;
        let g = (84 + grain * 30) * plankTone;
        let b = (56 + grain * 20) * plankTone;

        if (seam) {
          r *= 0.28;
          g *= 0.28;
          b *= 0.28;
        } else if (nail1 || nail2) {
          r = 72;
          g = 76;
          b = 82;
        }

        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(r);
        albedoBuf[idx + 1] = clampByte(g);
        albedoBuf[idx + 2] = clampByte(b);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.woodAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.woodAlbedo.wrapU = this.woodAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.woodAlbedo.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 8;

    const { normal, orm } = this.buildNormalAndOrmFromHeight('wood', size, height, 3.6, 0.7, 0.2);
    this.woodNormal = normal;
    this.woodOrm = orm;
  }

  private createGravelPBR(): void {
    const size = 512;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const cell = fbmPeriodic(u, v, 24, 3, 67);
        const chip = valueNoisePeriodic(u, v, 64, 88);
        const h = Math.min(1, Math.max(0, cell * 0.55 + chip * 0.45));
        height[y * size + x] = h;

        const tone = 92 + cell * 52 + chip * 38;
        const warm = chip > 0.65 ? 12 : 0;
        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(tone + warm);
        albedoBuf[idx + 1] = clampByte(tone + warm * 0.6);
        albedoBuf[idx + 2] = clampByte(tone - 6);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.gravelAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.gravelAlbedo.wrapU = this.gravelAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.gravelAlbedo.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 8;
    const { normal } = this.buildNormalAndOrmFromHeight('gravel', size, height, 4.5, 0.88, 0.1);
    this.gravelNormal = normal;
  }

  private createTerrainPBR(): void {
    const size = this.isSoftwareGl ? 256 : 512;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const moss = fbmPeriodic(u, v, 6, 4, 123);
        const blades = valueNoisePeriodic(u, v, 48, 211);
        const needle = valueNoisePeriodic(u * 1.4, v * 0.8, 72, 309);
        const h = Math.min(1, Math.max(0, moss * 0.5 + blades * 0.35 + needle * 0.15));
        height[y * size + x] = h;

        // Rich woodland palette: mossy olive grass + pine needle humus patches
        const humus = Math.max(0, 0.44 - moss) * 2.1;
        let r = 56 + moss * 44 + blades * 18 + humus * 38;
        let g = 86 + moss * 52 + blades * 24 - humus * 18;
        let b = 38 + moss * 22 + blades * 10 - humus * 6;

        if (needle > 0.82) {
          r += 22;
          g += 10;
        }

        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(r);
        albedoBuf[idx + 1] = clampByte(g);
        albedoBuf[idx + 2] = clampByte(b);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.terrainAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.terrainAlbedo.wrapU = this.terrainAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    this.terrainAlbedo.uScale = 64;
    this.terrainAlbedo.vScale = 64;
    this.terrainAlbedo.anisotropicFilteringLevel = this.isSoftwareGl ? 1 : 8;

    const { normal, orm } = this.buildNormalAndOrmFromHeight('terrain', size, height, 3.6, 0.85, 0.12);
    normal.uScale = 64;
    normal.vScale = 64;
    orm.uScale = 64;
    orm.vScale = 64;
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
        // Vertical furrowed pine/oak bark ridges
        const furrow = fbmPeriodic(u * 3.0, v * 0.45, 8, 4, 419);
        const ridge = Math.sin(u * Math.PI * 18 + furrow * 5.0) * 0.5 + 0.5;
        const h = Math.min(1, Math.max(0, ridge * 0.65 + furrow * 0.35));
        height[y * size + x] = h;

        const r = 64 + h * 48;
        const g = 46 + h * 34;
        const b = 32 + h * 22;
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

    const { normal } = this.buildNormalAndOrmFromHeight('bark', size, height, 4.8, 0.9, 0.08);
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
        const strata = fbmPeriodic(u, v * 1.6, 6, 4, 521);
        const speck = valueNoisePeriodic(u, v, 40, 613);
        const h = Math.min(1, Math.max(0, strata * 0.72 + speck * 0.28));
        height[y * size + x] = h;

        const base = 95 + strata * 68 + speck * 24;
        const mossTint = strata > 0.66 ? (strata - 0.66) * 80 : 0;
        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(base - mossTint * 0.3);
        albedoBuf[idx + 1] = clampByte(base + mossTint * 0.45);
        albedoBuf[idx + 2] = clampByte(base - 4 - mossTint * 0.4);
        albedoBuf[idx + 3] = 255;
      }
    }

    this.rockAlbedo = this.reg(
      RawTexture.CreateRGBATexture(albedoBuf, size, size, this.scene, true, false, Texture.TRILINEAR_SAMPLINGMODE),
    );
    this.rockAlbedo.wrapU = this.rockAlbedo.wrapV = Texture.WRAP_ADDRESSMODE;
    const { normal } = this.buildNormalAndOrmFromHeight('rock', size, height, 4.6, 0.85, 0.12);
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

    // Soft Particle Sprite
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
