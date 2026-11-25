import { DynamicTexture, RawTexture, Scene, Texture } from '@babylonjs/core';

function fract(x: number): number {
  return x - Math.floor(x);
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function shadeHex(hex: string, factor: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgb(${clampByte(r * factor)}, ${clampByte(g * factor)}, ${clampByte(b * factor)})`;
}

export class VehicleProceduralTextures {
  private static sidewallCache = new Map<string, DynamicTexture>();
  private static rubberAlbedoCache = new Map<string, RawTexture>();
  private static rubberNormalCache = new Map<string, RawTexture>();
  private static rotorCache = new Map<string, DynamicTexture>();
  private static bodyLiveryCache = new Map<string, DynamicTexture>();
  private static bodyBumpCache = new Map<string, RawTexture>();
  private static wingLiveryCache = new Map<string, DynamicTexture>();
  private static headlightCache = new Map<string, DynamicTexture>();

  /**
   * Seamless pure molded rubber texture for tire carcasses and 3D tread lugs.
   * Deliberately contains zero lettering so UVs along tread circumference stay clean.
   */
  public static getTireRubberTextures(scene: Scene): {
    albedo: RawTexture;
    normal: RawTexture;
  } {
    const key = scene.uid;
    const cachedAlbedo = this.rubberAlbedoCache.get(key);
    const cachedNormal = this.rubberNormalCache.get(key);
    if (cachedAlbedo && cachedNormal) {
      return { albedo: cachedAlbedo, normal: cachedNormal };
    }

    const size = 256;
    const albedoBuf = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);

    const hash = (nx: number, ny: number) => {
      return fract(Math.sin(nx * 12.9898 + ny * 78.233) * 43758.5453);
    };

    const noise = (u: number, v: number) => {
      const x = u * 32;
      const y = v * 32;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = hash(ix, iy);
      const b = hash(ix + 1, iy);
      const c = hash(ix, iy + 1);
      const d = hash(ix + 1, iy + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n1 = noise(u, v);
        const n2 = noise(u * 3.5, v * 3.5);
        const macroGrain = noise(u * 8.0, v * 8.0);
        const rib = Math.sin(u * Math.PI * 24) * 0.5 + 0.5;
        const microSipe = Math.sin(v * Math.PI * 64) * 0.5 + 0.5;

        const h = Math.min(1, Math.max(0, 0.38 + n1 * 0.24 + n2 * 0.16 + macroGrain * 0.12 + rib * 0.12 + microSipe * 0.08));
        height[y * size + x] = h;

        const base = 22 + h * 24 + macroGrain * 8 + n1 * 6;
        const idx = (y * size + x) * 4;
        albedoBuf[idx] = clampByte(base);
        albedoBuf[idx + 1] = clampByte(base + 1);
        albedoBuf[idx + 2] = clampByte(base + 3);
        albedoBuf[idx + 3] = 255;
      }
    }

    const albedo = RawTexture.CreateRGBATexture(
      albedoBuf,
      size,
      size,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
    );
    albedo.name = 'tireRubberAlbedo';
    albedo.wrapU = albedo.wrapV = Texture.WRAP_ADDRESSMODE;

    const normalBuf = new Uint8Array(size * size * 4);
    const strength = 4.2;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
        const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const idx = (y * size + x) * 4;
        normalBuf[idx] = clampByte((-dx * inv * 0.5 + 0.5) * 255);
        normalBuf[idx + 1] = clampByte((-dy * inv * 0.5 + 0.5) * 255);
        normalBuf[idx + 2] = clampByte((inv * 0.5 + 0.5) * 255);
        normalBuf[idx + 3] = 255;
      }
    }

    const normal = RawTexture.CreateRGBATexture(
      normalBuf,
      size,
      size,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
    );
    normal.name = 'tireRubberNormal';
    normal.wrapU = normal.wrapV = Texture.WRAP_ADDRESSMODE;

    this.rubberAlbedoCache.set(key, albedo);
    this.rubberNormalCache.set(key, normal);
    return { albedo, normal };
  }

  /**
   * Generates a crisp planar-UV annular sidewall texture with bead rings,
   * shoulder protector ribs, and racing compound lettering.
   */
  public static getTireSidewallTexture(
    scene: Scene,
    brand = 'PRO-TRAX RC',
    specText = '1:10 COMP SPEC',
  ): DynamicTexture {
    const key = `${scene.uid}_${brand}_${specText}`;
    const cached = this.sidewallCache.get(key);
    if (cached) return cached;

    const size = 512;
    const tex = new DynamicTexture(`tireSidewall_${key}`, size, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const center = size / 2;

    // Dark molded sidewall rubber
    ctx.fillStyle = '#1b1e23';
    ctx.fillRect(0, 0, size, size);

    // Subtle rubber grain
    for (let i = 0; i < 3200; i++) {
      const rx = ((i * 73) % 509) * (size / 509);
      const ry = ((i * 197) % 503) * (size / 503);
      const shade = 22 + (i % 14);
      ctx.fillStyle = `rgba(${shade}, ${shade + 1}, ${shade + 3}, 0.3)`;
      ctx.fillRect(rx, ry, 2, 2);
    }

    // Concentric molded sidewall bead rings
    ctx.strokeStyle = '#2d333d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(center, center, center * 0.9, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#111418';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(center, center, center * 0.64, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#272c35';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(center, center, center * 0.69, 0, Math.PI * 2);
    ctx.stroke();

    // Ribbed shoulder notches
    ctx.strokeStyle = '#2c323b';
    ctx.lineWidth = 3;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 20) {
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(center + cosA * (center * 0.85), center + sinA * (center * 0.85));
      ctx.lineTo(center + cosA * (center * 0.94), center + sinA * (center * 0.94));
      ctx.stroke();
    }

    const drawCircularText = (
      text: string,
      radius: number,
      startAngle: number,
      endAngle: number,
      color: string,
      fontSize: number,
    ) => {
      ctx.save();
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const totalAngle = endAngle - startAngle;
      const step = totalAngle / Math.max(1, text.length - 1);
      for (let i = 0; i < text.length; i++) {
        const charAngle = startAngle + i * step;
        ctx.save();
        ctx.translate(center, center);
        ctx.rotate(charAngle);
        ctx.translate(0, -radius);
        ctx.fillText(text[i], 0, 0);
        ctx.restore();
      }
      ctx.restore();
    };

    drawCircularText(brand, center * 0.77, -Math.PI * 0.34, Math.PI * 0.34, '#f8fafc', 26);
    drawCircularText(specText, center * 0.77, Math.PI * 0.66, Math.PI * 1.34, '#fbbf24', 20);

    tex.update();
    tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.sidewallCache.set(key, tex);
    return tex;
  }

  /**
   * Generates a stainless steel cross-drilled & slotted brake rotor face.
   */
  public static getBrakeRotorTexture(scene: Scene): DynamicTexture {
    const key = `${scene.uid}_brakeRotor`;
    const cached = this.rotorCache.get(key);
    if (cached) return cached;

    const size = 256;
    const tex = new DynamicTexture('brakeRotorTex', size, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const center = size / 2;

    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, size, size);

    // Brushed lathe concentric rings
    for (let r = center * 0.42; r < center * 0.96; r += 2) {
      const alpha = 0.08 + ((r * 13) % 10) * 0.015;
      const shade = (Math.floor(r) % 2 === 0) ? 245 : 115;
      ctx.strokeStyle = `rgba(${shade}, ${shade}, ${shade}, ${alpha})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(center, center, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Angled cooling slots
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(center + Math.cos(ang) * center * 0.5, center + Math.sin(ang) * center * 0.5);
      ctx.lineTo(
        center + Math.cos(ang + 0.28) * center * 0.92,
        center + Math.sin(ang + 0.28) * center * 0.92,
      );
      ctx.stroke();
    }

    // Cross-drilled cooling holes
    const drawHoles = (radius: number, count: number, holeR: number) => {
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + 0.14;
        const hx = center + Math.cos(ang) * radius;
        const hy = center + Math.sin(ang) * radius;
        ctx.beginPath();
        ctx.arc(hx, hy, holeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    };
    drawHoles(center * 0.62, 12, 3.6);
    drawHoles(center * 0.8, 16, 4.0);

    // Dark anodized inner hat
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(center, center, center * 0.4, 0, Math.PI * 2);
    ctx.fill();

    tex.update();
    this.rotorCache.set(key, tex);
    return tex;
  }

  /**
   * Generates a full-body UV-aligned polycarbonate racing livery texture.
   * UV layout of createParametricBodyShell:
   *   u in [0..1]: 0.0 = left sill, 0.25 = left flank, 0.5 = hood/roof centerline, 0.75 = right flank, 1.0 = right sill
   *   v in [0..1]: 0.0 = rear deck (canvas y = H), 1.0 = front nose (canvas y = 0)
   */
  public static getBodyLiveryTexture(
    scene: Scene,
    archetype: string,
    raceNum: string,
    primaryHex: string,
    accentHex: string,
  ): DynamicTexture {
    const key = `${scene.uid}_${archetype}_${raceNum}_${primaryHex}_${accentHex}`;
    const cached = this.bodyLiveryCache.get(key);
    if (cached) return cached;

    const W = 1024;
    const H = 512;
    const tex = new DynamicTexture(`bodyLivery_${key}`, { width: W, height: H }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

    // 1. Metallic-flake primary base coat with subtle airbrushed longitudinal shading
    const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
    baseGrad.addColorStop(0.0, shadeHex(primaryHex, 1.06));
    baseGrad.addColorStop(0.48, primaryHex);
    baseGrad.addColorStop(1.0, shadeHex(primaryHex, 0.82));
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle metallic pearlescent sheen along upper centerline (u = 0.35..0.65)
    const pearl = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
    pearl.addColorStop(0.0, 'rgba(255,255,255,0)');
    pearl.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    pearl.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = pearl;
    ctx.fillRect(0, 0, W, H);

    // Dark carbon-kevlar lower rocker skirts along u = 0..0.11 and u = 0.89..1.0
    const drawSkirt = (x0: number, w: number) => {
      ctx.fillStyle = '#141820';
      ctx.fillRect(x0, 0, w, H);
      ctx.fillStyle = accentHex;
      ctx.fillRect(x0 === 0 ? w - 8 : x0, 0, 8, H);
    };
    drawSkirt(0, W * 0.11);
    drawSkirt(W * 0.89, W * 0.11);

    // 2. Archetype-tailored dynamic racing graphics
    if (archetype === 'buggy') {
      // Sweeping V-chevron nose stripes + aggressive side-pod slashes
      ctx.fillStyle = accentHex;
      ctx.beginPath();
      ctx.moveTo(W * 0.44, 0);
      ctx.lineTo(W * 0.56, 0);
      ctx.lineTo(W * 0.53, H * 0.92);
      ctx.lineTo(W * 0.47, H * 0.92);
      ctx.closePath();
      ctx.fill();

      // White crisp pin-stripes flanking center stripe
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(W * 0.432, 0, 5, H * 0.92);
      ctx.fillRect(W * 0.563, 0, 5, H * 0.92);

      // Symmetrical side-pod speed wedges
      for (const side of [-1, 1]) {
        const cx = W * 0.5;
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.16, H * 0.22);
        ctx.lineTo(cx + side * W * 0.36, H * 0.38);
        ctx.lineTo(cx + side * W * 0.36, H * 0.88);
        ctx.lineTo(cx + side * W * 0.18, H * 0.78);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = accentHex;
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.18, H * 0.25);
        ctx.lineTo(cx + side * W * 0.35, H * 0.4);
        ctx.lineTo(cx + side * W * 0.35, H * 0.47);
        ctx.lineTo(cx + side * W * 0.18, H * 0.33);
        ctx.closePath();
        ctx.fill();
      }
    } else if (archetype === 'truggy') {
      // Wide bold twin center stripes + angled desert-racer rear quarter wrap
      ctx.fillStyle = accentHex;
      ctx.fillRect(W * 0.43, 0, W * 0.055, H);
      ctx.fillRect(W * 0.515, 0, W * 0.055, H);

      for (const side of [-1, 1]) {
        const cx = W * 0.5;
        ctx.fillStyle = accentHex;
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.13, H * 0.52);
        ctx.lineTo(cx + side * W * 0.38, H * 0.34);
        ctx.lineTo(cx + side * W * 0.38, H * 0.95);
        ctx.lineTo(cx + side * W * 0.13, H * 0.95);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.13, H * 0.49);
        ctx.lineTo(cx + side * W * 0.38, H * 0.31);
        ctx.lineTo(cx + side * W * 0.38, H * 0.34);
        ctx.lineTo(cx + side * W * 0.13, H * 0.52);
        ctx.closePath();
        ctx.fill();
      }
    } else if (archetype === 'rally') {
      // Classic WRC tricolor diagonal factory livery + roof vent stripe
      ctx.fillStyle = accentHex;
      ctx.fillRect(W * 0.45, 0, W * 0.1, H * 0.28);

      for (const side of [-1, 1]) {
        const cx = W * 0.5;
        // Bold diagonal speed flash across doors & rear quarter
        ctx.fillStyle = accentHex;
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.14, H * 0.3);
        ctx.lineTo(cx + side * W * 0.38, H * 0.18);
        ctx.lineTo(cx + side * W * 0.38, H * 0.72);
        ctx.lineTo(cx + side * W * 0.14, H * 0.86);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.14, H * 0.58);
        ctx.lineTo(cx + side * W * 0.38, H * 0.46);
        ctx.lineTo(cx + side * W * 0.38, H * 0.54);
        ctx.lineTo(cx + side * W * 0.14, H * 0.66);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      // Monster Trophy Truck: Rugged geometric armor blocks + twin hood vents + bold racing stripes
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(W * 0.41, 0, W * 0.18, H * 0.34);
      ctx.fillStyle = accentHex;
      ctx.fillRect(W * 0.43, 0, W * 0.025, H);
      ctx.fillRect(W * 0.545, 0, W * 0.025, H);

      for (const side of [-1, 1]) {
        const cx = W * 0.5;
        ctx.fillStyle = accentHex;
        ctx.beginPath();
        ctx.moveTo(cx + side * W * 0.16, H * 0.28);
        ctx.lineTo(cx + side * W * 0.38, H * 0.2);
        ctx.lineTo(cx + side * W * 0.38, H * 0.82);
        ctx.lineTo(cx + side * W * 0.16, H * 0.68);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 3. Molded Panel Seam Lines, Hood Vents & Fastener Rivets
    ctx.strokeStyle = 'rgba(10, 14, 20, 0.72)';
    ctx.lineWidth = 3;

    // Hood shutlines
    ctx.beginPath();
    ctx.moveTo(W * 0.34, H * 0.06);
    ctx.lineTo(W * 0.36, H * 0.32);
    ctx.lineTo(W * 0.64, H * 0.32);
    ctx.lineTo(W * 0.66, H * 0.06);
    ctx.stroke();

    // Door / Side-pod vertical panel cuts
    for (const side of [-1, 1]) {
      const cx = W * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx + side * W * 0.15, H * 0.33);
      ctx.lineTo(cx + side * W * 0.37, H * 0.33);
      ctx.lineTo(cx + side * W * 0.37, H * 0.68);
      ctx.lineTo(cx + side * W * 0.15, H * 0.68);
      ctx.stroke();

      // Cooling vent louver slats on hood
      ctx.fillStyle = '#0f172a';
      for (let l = 0; l < 4; l++) {
        const lx = cx + side * W * 0.095 - (side > 0 ? 0 : 34);
        ctx.fillRect(lx, H * 0.12 + l * 13, 34, 6);
      }

      // Rivet dots along side skirt seam
      ctx.fillStyle = '#cbd5e1';
      for (let r = 0; r < 8; r++) {
        const rx = side < 0 ? W * 0.125 : W * 0.875;
        ctx.beginPath();
        ctx.arc(rx, H * 0.12 + r * (H * 0.11), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Crisp Integrated Racing Number Plates & Fictional RC Sponsor Logos
    const drawNumberPlate = (cx: number, cy: number, radius: number, rotRad = 0) => {
      ctx.save();
      ctx.translate(cx, cy);
      if (rotRad !== 0) ctx.rotate(rotRad);

      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let a = 0; a < 6; a++) {
        const ang = (a / 6) * Math.PI * 2;
        const px = Math.cos(ang) * radius;
        const py = Math.sin(ang) * (radius * 0.78);
        if (a === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = `900 ${Math.round(radius * 0.95)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(raceNum, 0, 2);
      ctx.restore();
    };

    // Hood / Roof number plate (centerline, upright when viewed along track)
    drawNumberPlate(W * 0.5, H * 0.17, 36, 0);

    // Left & Right side number plates + sponsor text
    const sponsorName =
      archetype === 'buggy'
        ? 'APEX BRUSHLESS'
        : archetype === 'truggy'
          ? 'TIMBERLAND PRO'
          : archetype === 'rally'
            ? 'FOREST RALLY RS'
            : 'TRAIL TORQUE 4S';

    // Left side flank (u ~ 0.24): +90 deg aligns text front-to-rear & upright
    drawNumberPlate(W * 0.25, H * 0.50, 34, Math.PI * 0.5);
    ctx.save();
    ctx.translate(W * 0.23, H * 0.74);
    ctx.rotate(Math.PI * 0.5);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-74, -18, 148, 34);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sponsorName, 0, 0);
    ctx.restore();

    // Right side flank (u ~ 0.76): -90 deg aligns text rear-to-front & upright
    drawNumberPlate(W * 0.75, H * 0.50, 34, -Math.PI * 0.5);
    ctx.save();
    ctx.translate(W * 0.77, H * 0.74);
    ctx.rotate(-Math.PI * 0.5);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-74, -18, 148, 34);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sponsorName, 0, 0);
    ctx.restore();

    tex.update();
    tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.bodyLiveryCache.set(key, tex);
    return tex;
  }

  /**
   * Matching normal map for polycarbonate body shell panel lines, louvers, and rivet creases.
   */
  public static getBodyBumpTexture(scene: Scene, archetype: string): RawTexture {
    const key = `${scene.uid}_${archetype}`;
    const cached = this.bodyBumpCache.get(key);
    if (cached) return cached;

    const W = 512;
    const H = 256;
    const height = new Float32Array(W * H);
    height.fill(0.5);

    const carveLine = (x0: number, y0: number, x1: number, y1: number, widthPx: number, depth: number) => {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = Math.round(x0 + (x1 - x0) * t);
        const cy = Math.round(y0 + (y1 - y0) * t);
        for (let dy = -widthPx; dy <= widthPx; dy++) {
          for (let dx = -widthPx; dx <= widthPx; dx++) {
            const px = cx + dx;
            const py = cy + dy;
            if (px >= 0 && px < W && py >= 0 && py < H) {
              const dist = Math.hypot(dx, dy) / Math.max(1, widthPx);
              if (dist <= 1) {
                height[py * W + px] = Math.max(0, Math.min(1, 0.5 - depth * (1 - dist)));
              }
            }
          }
        }
      }
    };

    // Hood seams (scaled to 512x256)
    carveLine(W * 0.34, H * 0.06, W * 0.36, H * 0.32, 2, 0.4);
    carveLine(W * 0.36, H * 0.32, W * 0.64, H * 0.32, 2, 0.4);
    carveLine(W * 0.64, H * 0.32, W * 0.66, H * 0.06, 2, 0.4);

    // Door / side-pod panel cuts
    for (const side of [-1, 1]) {
      const cx = W * 0.5;
      carveLine(cx + side * W * 0.15, H * 0.33, cx + side * W * 0.37, H * 0.33, 2, 0.38);
      carveLine(cx + side * W * 0.37, H * 0.33, cx + side * W * 0.37, H * 0.68, 2, 0.38);
      carveLine(cx + side * W * 0.37, H * 0.68, cx + side * W * 0.15, H * 0.68, 2, 0.38);
    }

    // Rocker sill crease
    carveLine(W * 0.11, 0, W * 0.11, H - 1, 2, 0.35);
    carveLine(W * 0.89, 0, W * 0.89, H - 1, 2, 0.35);

    const nBuf = new Uint8Array(W * H * 4);
    const strength = 3.2;
    for (let y = 0; y < H; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(H - 1, y + 1);
      for (let x = 0; x < W; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(W - 1, x + 1);
        const dx = (height[y * W + xp] - height[y * W + xm]) * strength;
        const dy = (height[yp * W + x] - height[ym * W + x]) * strength;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const idx = (y * W + x) * 4;
        nBuf[idx] = clampByte((-dx * inv * 0.5 + 0.5) * 255);
        nBuf[idx + 1] = clampByte((-dy * inv * 0.5 + 0.5) * 255);
        nBuf[idx + 2] = clampByte((inv * 0.5 + 0.5) * 255);
        nBuf[idx + 3] = 255;
      }
    }

    const normal = RawTexture.CreateRGBATexture(
      nBuf,
      W,
      H,
      scene,
      true,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
    );
    normal.name = `bodyBump_${archetype}`;
    normal.wrapU = normal.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.bodyBumpCache.set(key, normal);
    return normal;
  }

  /**
   * Sponsored carbon-accent rear racing wing texture.
   */
  public static getWingLiveryTexture(
    scene: Scene,
    archetype: string,
    accentHex: string,
  ): DynamicTexture {
    const key = `${scene.uid}_${archetype}_${accentHex}`;
    const cached = this.wingLiveryCache.get(key);
    if (cached) return cached;

    const W = 512;
    const H = 256;
    const tex = new DynamicTexture(`wingLivery_${key}`, { width: W, height: H }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

    // Carbon-weave dark backing
    ctx.fillStyle = '#14171c';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 8) {
      for (let x = 0; x < W; x += 8) {
        ctx.fillStyle = ((x / 8 + y / 8) % 2 === 0) ? '#20252f' : '#161a21';
        ctx.fillRect(x, y, 7, 7);
      }
    }

    // Accent racing border & tip slashes
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 28, H);
    ctx.fillRect(W - 28, 0, 28, H);
    ctx.fillRect(0, H - 22, W, 22);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 42px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = archetype === 'rally' ? 'FOREST RS' : archetype === 'truggy' ? 'TIMBERLAND' : 'APEX PRO';
    ctx.fillText(label, W * 0.5, H * 0.45);

    tex.update();
    this.wingLiveryCache.set(key, tex);
    return tex;
  }

  /**
   * Realistic LED projector optic lens texture for front headlights.
   */
  public static getHeadlightLensTexture(scene: Scene): DynamicTexture {
    const key = `${scene.uid}_headlight`;
    const cached = this.headlightCache.get(key);
    if (cached) return cached;

    const size = 128;
    const tex = new DynamicTexture('headlightLensTex', size, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const c = size / 2;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, size, size);

    // Chrome reflector cup
    const grad = ctx.createRadialGradient(c, c, 8, c, c, c * 0.92);
    grad.addColorStop(0.0, '#ffffff');
    grad.addColorStop(0.35, '#fef3c7');
    grad.addColorStop(0.68, '#94a3b8');
    grad.addColorStop(0.92, '#334155');
    grad.addColorStop(1.0, '#0f172a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.94, 0, Math.PI * 2);
    ctx.fill();

    // Outer DRL LED halo ring
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.76, 0, Math.PI * 2);
    ctx.stroke();

    // Inner projector lens dome
    ctx.fillStyle = '#fffbeb';
    ctx.beginPath();
    ctx.arc(c, c, c * 0.34, 0, Math.PI * 2);
    ctx.fill();

    tex.update();
    this.headlightCache.set(key, tex);
    return tex;
  }
}
