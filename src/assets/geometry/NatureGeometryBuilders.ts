import {
  Mesh,
  MeshBuilder,
  Scene,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';

export function createSeededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2(x: number, z: number, octaves = 2): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2(x * freq, z * freq);
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

function rockNoise3(x: number, y: number, z: number, seed: number): number {
  const s1 = Math.sin(x * 2.7 + y * 3.1 + seed) * Math.cos(z * 2.9 - y * 1.8 + seed * 0.7);
  const s2 = Math.sin(x * 6.1 - z * 5.4 + seed * 1.3) * Math.cos(y * 5.7 + x * 2.3);
  const s3 = Math.cos(z * 11.3 + y * 9.8 - x * 8.1 + seed * 2.1);
  return s1 * 0.55 + s2 * 0.3 + s3 * 0.15;
}

export function buildTaperedBarkBranch(
  name: string,
  path: Vector3[],
  radii: number[],
  tessellation: number,
  scene: Scene,
  rootFlare = 0,
): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rings = path.length;
  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1);
    const p = path[r];
    const prev = path[Math.max(0, r - 1)];
    const next = path[Math.min(rings - 1, r + 1)];
    const tan = next.subtract(prev);
    if (tan.lengthSquared() < 1e-6) tan.set(0, 1, 0);
    tan.normalize();

    const ref = Math.abs(tan.y) < 0.92 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    const right = Vector3.Cross(ref, tan).normalize();
    const fwd = Vector3.Cross(tan, right).normalize();

    const baseRad = radii[r];
    const flareAmt = rootFlare * Math.pow(Math.max(0, 1 - t * 3.8), 1.8);
    const ao = 0.62 + Math.min(1, t * 2.4) * 0.38;

    for (let c = 0; c <= tessellation; c++) {
      const ang = (c / tessellation) * Math.PI * 2;
      const lobe = flareAmt > 0.001 ? 1 + Math.sin(ang * 4.0 + 0.6) * flareAmt : 1.0;
      const rad = baseRad * lobe;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      positions.push(
        p.x + (right.x * cosA + fwd.x * sinA) * rad,
        p.y + (right.y * cosA + fwd.y * sinA) * rad,
        p.z + (right.z * cosA + fwd.z * sinA) * rad,
      );
      uvs.push(c / tessellation, t * 2.2);
      colors.push(ao, ao * 0.98, ao * 0.95, 1.0);
    }
  }

  const stride = tessellation + 1;
  for (let r = 0; r < rings - 1; r++) {
    for (let c = 0; c < tessellation; c++) {
      const i0 = r * stride + c;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    }
  }

  const topCenter = positions.length / 3;
  const topP = path[rings - 1];
  positions.push(topP.x, topP.y + 0.04, topP.z);
  uvs.push(0.5, 2.2);
  colors.push(0.95, 0.95, 0.95, 1.0);
  const topRingStart = (rings - 1) * stride;
  for (let c = 0; c < tessellation; c++) {
    indices.push(topRingStart + c, topCenter, topRingStart + c + 1);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  return mesh;
}

export function createBroadleafTrunkPrototype(
  name: string,
  scene: Scene,
  seed: number,
  lowDetail: boolean,
): Mesh {
  const rand = createSeededRandom(seed);
  const tess = lowDetail ? 6 : 9;
  const parts: Mesh[] = [];

  const leanX = (rand() - 0.5) * 0.35;
  const leanZ = (rand() - 0.5) * 0.35;
  const trunkPath = [
    new Vector3(0, -0.15, 0),
    new Vector3(leanX * 0.25, 0.75, leanZ * 0.25),
    new Vector3(leanX * 0.6, 1.75, leanZ * 0.6),
    new Vector3(leanX, 2.85, leanZ),
    new Vector3(leanX * 1.15, 3.7, leanZ * 1.15),
  ];
  parts.push(buildTaperedBarkBranch(`${name}_main`, trunkPath, [0.46, 0.31, 0.26, 0.21, 0.14], tess, scene, 0.28));

  const forkOrigin = trunkPath[3];
  const branchCount = 4;
  for (let b = 0; b < branchCount; b++) {
    const ang = (b / branchCount) * Math.PI * 2 + rand() * 0.55;
    const reach = 1.25 + rand() * 0.65;
    const rise = 1.35 + rand() * 0.6;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const bPath = [
      new Vector3(forkOrigin.x, forkOrigin.y - 0.15, forkOrigin.z),
      new Vector3(forkOrigin.x + dx * reach * 0.48, forkOrigin.y + rise * 0.45, forkOrigin.z + dz * reach * 0.48),
      new Vector3(forkOrigin.x + dx * reach, forkOrigin.y + rise, forkOrigin.z + dz * reach),
    ];
    parts.push(buildTaperedBarkBranch(`${name}_br_${b}`, bPath, [0.15, 0.1, 0.05], Math.max(5, tess - 2), scene));
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createConiferTrunkPrototype(
  name: string,
  height: number,
  baseRad: number,
  scene: Scene,
  seed: number,
  lowDetail: boolean,
): Mesh {
  const rand = createSeededRandom(seed);
  const tess = lowDetail ? 6 : 8;
  const leanX = (rand() - 0.5) * 0.22;
  const leanZ = (rand() - 0.5) * 0.22;
  const path: Vector3[] = [];
  const radii: number[] = [];
  const segs = 6;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = -0.2 + t * (height + 0.2);
    const bend = Math.sin(t * Math.PI) * 0.14;
    path.push(new Vector3(leanX * t + bend, y, leanZ * t));
    radii.push(baseRad * (1 - t * 0.84));
  }
  const mesh = buildTaperedBarkBranch(name, path, radii, tess, scene, 0.24);
  mesh.isVisible = false;
  return mesh;
}

export function createConiferVolumetricWhorlPrototype(
  name: string,
  radius: number,
  thickness: number,
  droop: number,
  armCount: number,
  scene: Scene,
  seed: number,
  subdiv: number,
): Mesh {
  const rand = createSeededRandom(seed);
  const parts: Mesh[] = [];

  for (let a = 0; a < armCount; a++) {
    const ang = (a / armCount) * Math.PI * 2 + (rand() - 0.5) * 0.24;
    const armReach = radius * (0.86 + rand() * 0.26);
    const bough = MeshBuilder.CreateIcoSphere(`${name}_arm_${a}`, { radius: 0.5, subdivisions: subdiv }, scene);
    const pos = bough.getVerticesData(VertexBuffer.PositionKind)!;
    const colors = new Float32Array((pos.length / 3) * 4);
    for (let i = 0; i < pos.length; i += 3) {
      let lx = pos[i];
      let ly = pos[i + 1];
      let lz = pos[i + 2];
      const tipT = Math.max(0, Math.min(1, lz + 0.5));
      const widthTaper = 0.48 + (1 - tipT * 0.72) * 0.62;
      const tuft = Math.sin(lx * 13.0 + lz * 11.0 + a) * 0.08 + Math.cos(lz * 17.0 - ly * 12.0 + seed) * 0.06;

      lx *= radius * 0.52 * widthTaper * (1 + tuft);
      ly = ly * thickness * (1 - tipT * 0.35 + tuft * 0.6) - Math.pow(tipT, 1.5) * droop;
      lz = (lz + 0.42) * armReach * 0.92;

      pos[i] = lx;
      pos[i + 1] = ly;
      pos[i + 2] = lz;

      const ci = (i / 3) * 4;
      const upShade = Math.max(0, Math.min(1, (ly + thickness * 0.5) / (thickness * 1.1)));
      const tipShade = 0.72 + tipT * 0.34;
      const shade = (0.46 + upShade * 0.54) * tipShade;
      colors[ci] = shade * 0.94;
      colors[ci + 1] = shade * 1.03;
      colors[ci + 2] = shade * 0.9;
      colors[ci + 3] = 1.0;
    }
    bough.updateVerticesData(VertexBuffer.PositionKind, pos);
    bough.setVerticesData(VertexBuffer.ColorKind, colors, false);
    bough.createNormals(false);
    bough.rotation.y = ang;
    parts.push(bough);
  }

  const core = MeshBuilder.CreateIcoSphere(`${name}_core`, { radius: radius * 0.48, subdivisions: Math.max(1, subdiv) }, scene);
  const cPos = core.getVerticesData(VertexBuffer.PositionKind)!;
  const cCols = new Float32Array((cPos.length / 3) * 4);
  for (let i = 0; i < cPos.length; i += 3) {
    cPos[i + 1] *= 0.82;
    const ci = (i / 3) * 4;
    const s = 0.52 + Math.max(0, cPos[i + 1] / (radius * 0.48)) * 0.32;
    cCols[ci] = s * 0.92;
    cCols[ci + 1] = s;
    cCols[ci + 2] = s * 0.88;
    cCols[ci + 3] = 1.0;
  }
  core.updateVerticesData(VertexBuffer.PositionKind, cPos);
  core.setVerticesData(VertexBuffer.ColorKind, cCols, false);
  core.createNormals(false);
  parts.push(core);

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createBroadleafVolumetricClusterPrototype(
  name: string,
  radius: number,
  scene: Scene,
  seed: number,
  subdiv: number,
): Mesh {
  const rand = createSeededRandom(seed);
  const parts: Mesh[] = [];
  const subLobes = [
    { x: 0, y: 0.15, z: 0, s: 1.0 },
    { x: 0.62, y: -0.05, z: 0.34, s: 0.78 },
    { x: -0.58, y: 0.04, z: 0.38, s: 0.74 },
    { x: 0.12, y: -0.1, z: -0.62, s: 0.76 },
    { x: -0.35, y: 0.42, z: -0.22, s: 0.68 },
  ];

  for (let l = 0; l < subLobes.length; l++) {
    const lb = subLobes[l];
    const lobe = MeshBuilder.CreateIcoSphere(`${name}_lobe_${l}`, { radius: radius * lb.s * 0.62, subdivisions: subdiv }, scene);
    const pos = lobe.getVerticesData(VertexBuffer.PositionKind)!;
    const colors = new Float32Array((pos.length / 3) * 4);
    for (let i = 0; i < pos.length; i += 3) {
      const vx = pos[i];
      const vy = pos[i + 1];
      const vz = pos[i + 2];
      const tuft = 1 + 0.18 * Math.sin(vx * 5.2 + seed + l) * Math.cos(vz * 4.8 - vy * 4.1) + 0.09 * (rand() - 0.5);
      const wx = vx * tuft + lb.x * radius * 0.72;
      const wy = vy * tuft * 0.84 + lb.y * radius * 0.68;
      const wz = vz * tuft + lb.z * radius * 0.72;
      pos[i] = wx;
      pos[i + 1] = wy;
      pos[i + 2] = wz;

      const radial = Math.min(1, Math.hypot(wx, wz) / (radius * 1.15));
      const upT = Math.max(0, Math.min(1, (wy + radius * 0.65) / (radius * 1.35)));
      const ao = 0.44 + upT * 0.44 + radial * 0.18;
      const ci = (i / 3) * 4;
      colors[ci] = ao * 0.96;
      colors[ci + 1] = ao * 1.04;
      colors[ci + 2] = ao * 0.86;
      colors[ci + 3] = 1.0;
    }
    lobe.updateVerticesData(VertexBuffer.PositionKind, pos);
    lobe.setVerticesData(VertexBuffer.ColorKind, colors, false);
    lobe.createNormals(false);
    parts.push(lobe);
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createFernPrototype(name: string, scene: Scene, segs = 5): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const frondCount = 7;
  let vertOffset = 0;

  for (let f = 0; f < frondCount; f++) {
    const ang = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.18;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const sideX = -sinA;
    const sideZ = cosA;
    const frondLen = 0.62 + (f % 3) * 0.12;
    const liftH = 0.34 + (f % 2) * 0.1;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * frondLen;
      const y = Math.sin(t * Math.PI * 0.78) * liftH + 0.04;
      const halfW = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.16 + 0.012 * (1 - t);
      const droop = halfW * 0.38;
      const cx = cosA * r;
      const cz = sinA * r;

      positions.push(cx - sideX * halfW, y - droop, cz - sideZ * halfW);
      positions.push(cx, y + 0.02, cz);
      positions.push(cx + sideX * halfW, y - droop, cz + sideZ * halfW);
      uvs.push(0, t, 0.5, t, 1, t);
      const shade = 0.56 + t * 0.44;
      colors.push(
        shade * 0.88, shade * 1.02, shade * 0.8, 1,
        shade * 0.94, shade * 1.06, shade * 0.84, 1,
        shade * 0.88, shade * 1.02, shade * 0.8, 1,
      );
    }

    for (let s = 0; s < segs; s++) {
      const i0 = vertOffset + s * 3;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const j0 = i0 + 3;
      const j1 = i0 + 4;
      const j2 = i0 + 5;
      indices.push(i0, j0, i1, i1, j0, j1);
      indices.push(i1, j1, i2, i2, j1, j2);
    }
    vertOffset += (segs + 1) * 3;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  mesh.isVisible = false;
  return mesh;
}

export function createGrassClusterGeometry(
  name: string,
  scene: Scene,
  variety: 0 | 1 | 2,
  segments = 3,
): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const isTall = variety === 1;
  const isSedge = variety === 2;
  // Multi-layered radial blades: inner upright core, mid arched canopy, outer ground-skirt
  const bladeCount = isTall ? 26 : isSedge ? 24 : 30;
  const rand = createSeededRandom(variety === 1 ? 3109 : variety === 2 ? 5207 : 1409);
  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    // 3 layered radial rings
    const ring = b < bladeCount * 0.28 ? 0 : b < bladeCount * 0.72 ? 1 : 2;
    const ringFraction = b / bladeCount;
    const az = ringFraction * Math.PI * 2 + (rand() - 0.5) * 0.45;

    // Radius from cluster center
    const baseRad = ring === 0
      ? 0.015 + rand() * 0.045
      : ring === 1
        ? 0.06 + rand() * 0.09
        : 0.12 + rand() * 0.14;
    const bx = Math.cos(az) * baseRad;
    const bz = Math.sin(az) * baseRad;

    // Height and width scaled by ring layer and variety
    const heightMult = ring === 0 ? 1.08 : ring === 1 ? 0.92 : 0.75;
    const bladeH = (isTall
      ? 0.62 + rand() * 0.38
      : isSedge
        ? 0.38 + rand() * 0.26
        : 0.42 + rand() * 0.32) * heightMult;

    const baseWidth = (isTall
      ? 0.042 + rand() * 0.02
      : isSedge
        ? 0.082 + rand() * 0.035
        : 0.058 + rand() * 0.026);

    // Outward lean and arch curvature
    const lean = (ring === 0
      ? 0.08 + rand() * 0.10
      : ring === 1
        ? 0.22 + rand() * 0.16
        : 0.38 + rand() * 0.22) * (isTall ? 0.85 : 1.15);

    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const sideX = -dirZ;
    const sideZ = dirX;
    const tone = 0.92 + rand() * 0.18;

    // Colors: rich root green -> vibrant chlorophyll body -> sunlit tips
    const r0 = isTall ? 0.19 : isSedge ? 0.16 : 0.18;
    const g0 = isTall ? 0.35 : isSedge ? 0.32 : 0.38;
    const b0 = isTall ? 0.12 : isSedge ? 0.11 : 0.13;

    const r1 = isTall ? 0.36 : isSedge ? 0.28 : 0.34;
    const g1 = isTall ? 0.64 : isSedge ? 0.62 : 0.68;
    const b1 = isTall ? 0.18 : isSedge ? 0.16 : 0.20;

    const r2 = isTall ? 0.74 : isSedge ? 0.58 : 0.56;
    const g2 = isTall ? 0.72 : isSedge ? 0.80 : 0.82;
    const b2 = isTall ? 0.26 : isSedge ? 0.24 : 0.24;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const isTip = s === segments;
      const widthCurve = isTip
        ? 0.0
        : isSedge
          ? Math.sin(Math.min(1, t * 1.12) * Math.PI * 0.85) * 1.05
          : Math.max(0.08, 1.0 - Math.pow(t, 1.4) * 0.92);
      const w = baseWidth * widthCurve;

      // Graceful parabolic arc
      const curve = Math.pow(t, 1.85) * lean;
      const cy = t * bladeH - curve * 0.18;
      const cx = bx + dirX * curve;
      const cz = bz + dirZ * curve;

      // Interpolated color with subtle noise tone
      const tCol = Math.pow(t, 0.85);
      const rCol = (tCol < 0.5 ? r0 + (r1 - r0) * (tCol * 2) : r1 + (r2 - r1) * ((tCol - 0.5) * 2)) * tone;
      const gCol = (tCol < 0.5 ? g0 + (g1 - g0) * (tCol * 2) : g1 + (g2 - g1) * ((tCol - 0.5) * 2)) * tone;
      const bCol = (tCol < 0.5 ? b0 + (b1 - b0) * (tCol * 2) : b1 + (b2 - b1) * ((tCol - 0.5) * 2)) * tone;

      // 3D creased blade cross-section (Left, Spine ridge, Right)
      const halfW = w * 0.5;
      const creaseFwd = isTip ? 0 : w * 0.22;

      // Left vertex
      positions.push(
        cx - sideX * halfW - dirX * (creaseFwd * 0.4),
        cy,
        cz - sideZ * halfW - dirZ * (creaseFwd * 0.4),
      );
      // Center spine vertex (creased forward/up)
      positions.push(
        cx + dirX * creaseFwd,
        cy + (isTip ? 0 : 0.003),
        cz + dirZ * creaseFwd,
      );
      // Right vertex
      positions.push(
        cx + sideX * halfW - dirX * (creaseFwd * 0.4),
        cy,
        cz + sideZ * halfW - dirZ * (creaseFwd * 0.4),
      );

      // Distinct 3D normals for spine and wings
      // Left normal: outward to left and slightly up/forward
      const lnx = -sideX * 0.65 + dirX * 0.35;
      const lny = 0.68;
      const lnz = -sideZ * 0.65 + dirZ * 0.35;
      const lLen = Math.sqrt(lnx * lnx + lny * lny + lnz * lnz);
      normals.push(lnx / lLen, lny / lLen, lnz / lLen);

      // Spine normal: forward and up
      const snx = dirX * 0.5;
      const sny = 0.86;
      const snz = dirZ * 0.5;
      const sLen = Math.sqrt(snx * snx + sny * sny + snz * snz);
      normals.push(snx / sLen, sny / sLen, snz / sLen);

      // Right normal: outward to right and slightly up/forward
      const rnx = sideX * 0.65 + dirX * 0.35;
      const rny = 0.68;
      const rnz = sideZ * 0.65 + dirZ * 0.35;
      const rLen = Math.sqrt(rnx * rnx + rny * rny + rnz * rnz);
      normals.push(rnx / rLen, rny / rLen, rnz / rLen);

      // UVs: u from 0.0 (left) to 0.5 (spine) to 1.0 (right); v is t
      uvs.push(0.0, t, 0.5, t, 1.0, t);

      // Vertex colors
      colors.push(
        rCol * 0.95, gCol * 0.95, bCol * 0.95, 1,
        rCol * 1.05, gCol * 1.05, bCol * 1.05, 1,
        rCol * 0.95, gCol * 0.95, bCol * 0.95, 1,
      );
    }

    // Connect segments with 2 quads per segment (left wing and right wing)
    for (let s = 0; s < segments; s++) {
      const i0 = vertOffset + s * 3;
      const i1 = i0 + 1; // spine
      const i2 = i0 + 2; // right
      const i3 = i0 + 3; // next left
      const i4 = i0 + 4; // next spine
      const i5 = i0 + 5; // next right

      // Left facet (i0, i1, i4) and (i0, i4, i3)
      indices.push(i0, i1, i4);
      indices.push(i0, i4, i3);

      // Right facet (i1, i2, i5) and (i1, i5, i4)
      indices.push(i1, i2, i5);
      indices.push(i1, i5, i4);
    }
    vertOffset += (segments + 1) * 3;
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  return mesh;
}

export function createAngularGranitePrototype(
  name: string,
  scene: Scene,
  seed: number,
  subdiv = 2,
): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions: subdiv }, scene);
  const rand = createSeededRandom(Math.round(seed * 1000) + 17);
  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
  for (let p = 0; p < 9; p++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    planes.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi),
      nz: Math.sin(phi) * Math.sin(theta),
      d: 0.64 + rand() * 0.24,
    });
  }

  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    for (const pl of planes) {
      const proj = x * pl.nx + y * pl.ny + z * pl.nz;
      if (proj > pl.d) {
        const push = (proj - pl.d) * 0.88;
        x -= pl.nx * push;
        y -= pl.ny * push;
        z -= pl.nz * push;
      }
    }
    const crag = rockNoise3(x, y, z, seed) * 0.12;
    x *= 1.04 + crag;
    y *= (y < 0 ? 0.52 : 0.92) + crag * 0.6;
    z *= 0.96 + crag;
    pos[i] = x;
    pos[i + 1] = y;
    pos[i + 2] = z;

    const baseT = Math.max(0, Math.min(1, (y + 0.5) / 1.35));
    const moss = Math.max(0, 1 - baseT * 2.1) * (0.5 + 0.5 * hash3(x, y, z, seed));
    const ci = (i / 3) * 4;
    colors[ci] = (0.52 + baseT * 0.46) * (1 - moss * 0.24);
    colors[ci + 1] = (0.52 + baseT * 0.45) * (1 + moss * 0.12);
    colors[ci + 2] = (0.5 + baseT * 0.44) * (1 - moss * 0.3);
    colors[ci + 3] = 1.0;
  }

  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
  mesh.createNormals(false);
  mesh.isVisible = false;
  return mesh;
}

export function createRiverStonePrototype(
  name: string,
  scene: Scene,
  seed: number,
  subdiv = 2,
): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.62, subdivisions: subdiv }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    const smooth = rockNoise3(x * 0.6, y * 0.6, z * 0.6, seed) * 0.14;
    x *= 1.24 + smooth;
    y *= (y < 0 ? 0.44 : 0.72) * (0.95 + smooth * 0.5);
    z *= 0.94 - smooth * 0.4;
    pos[i] = x;
    pos[i + 1] = y;
    pos[i + 2] = z;

    const ci = (i / 3) * 4;
    const damp = Math.max(0, Math.min(1, (y + 0.25) / 0.65));
    const tone = 0.54 + damp * 0.42;
    colors[ci] = tone * 0.98;
    colors[ci + 1] = tone * 0.96;
    colors[ci + 2] = tone * 0.92;
    colors[ci + 3] = 1.0;
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
  mesh.createNormals(false);
  mesh.isVisible = false;
  return mesh;
}

export function createFracturedSedimentaryPrototype(
  name: string,
  scene: Scene,
  seed: number,
  subdiv = 3,
): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.95, subdivisions: subdiv }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    const layer = Math.sin(y * 9.5 + x * 1.1 + seed) * 0.14 + Math.cos(y * 19.0 + seed) * 0.05;
    const cleft = Math.abs(Math.sin(x * 2.8 - z * 2.4 + seed)) < 0.16 ? -0.14 : 0.04;
    const radScale = 1.12 + layer + cleft + rockNoise3(x, y, z, seed) * 0.08;
    x *= radScale;
    y *= y < 0 ? 0.46 : 0.78;
    z *= radScale * 0.88;
    pos[i] = x;
    pos[i + 1] = y;
    pos[i + 2] = z;

    const ci = (i / 3) * 4;
    const band = 0.78 + Math.sin(y * 12.0 + seed) * 0.14;
    const baseAO = 0.56 + Math.max(0, Math.min(1, (y + 0.4) / 1.1)) * 0.42;
    colors[ci] = baseAO * band * 1.04;
    colors[ci + 1] = baseAO * band * 0.97;
    colors[ci + 2] = baseAO * band * 0.88;
    colors[ci + 3] = 1.0;
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
  mesh.createNormals(false);
  mesh.isVisible = false;
  return mesh;
}

export function createWeatheredBoulderPrototype(
  name: string,
  scene: Scene,
  seed: number,
  subdiv = 3,
): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions: subdiv }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const n1 = rockNoise3(x, y, z, seed);
    const ridge = Math.abs(Math.sin(x * 3.4 - z * 2.9 + seed)) * 0.16;
    const scale = 0.9 + n1 * 0.24 - ridge;
    const nx = x * scale * 1.08;
    const ny = y * scale * (y < 0 ? 0.48 : 0.92);
    const nz = z * scale * 0.94;
    pos[i] = nx;
    pos[i + 1] = ny;
    pos[i + 2] = nz;

    const ci = (i / 3) * 4;
    const upMoss = Math.max(0, Math.min(1, ny * 1.4 + n1 * 0.8));
    const baseAO = 0.5 + Math.max(0, Math.min(1, (ny + 0.45) / 1.3)) * 0.48;
    colors[ci] = baseAO * (1 - upMoss * 0.28);
    colors[ci + 1] = baseAO * (1 + upMoss * 0.14);
    colors[ci + 2] = baseAO * (1 - upMoss * 0.36);
    colors[ci + 3] = 1.0;
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
  mesh.createNormals(false);
  mesh.isVisible = false;
  return mesh;
}

export function createCobblePrototype(name: string, scene: Scene, seed: number, subdiv = 2): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.36, subdivisions: subdiv }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const n = (fbm2(x * 2.5 + seed, z * 2.5 - y * 1.8, 2) - 0.5) * 0.35;
    pos[i] = x * (1.2 + n);
    pos[i + 1] = y * (y < 0 ? 0.42 : 0.65);
    pos[i + 2] = z * (0.95 - n * 0.5);
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.createNormals(false);
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  return mesh;
}

export function createGroundPlantPrototype(name: string, scene: Scene, seed = 41): Mesh {
  // Multi-petal low ground plant/wildflower clump
  const parts: Mesh[] = [];
  const rand = createSeededRandom(seed);
  const stem = MeshBuilder.CreateCylinder(`${name}_stem`, { diameterTop: 0.015, diameterBottom: 0.025, height: 0.22, tessellation: 5 }, scene);
  stem.position.y = 0.11;
  parts.push(stem);
  for (let p = 0; p < 4; p++) {
    const ang = (p / 4) * Math.PI * 2 + rand() * 0.4;
    const petal = MeshBuilder.CreateDisc(`${name}_p_${p}`, { radius: 0.08, tessellation: 5 }, scene);
    petal.rotation.x = Math.PI * 0.36;
    petal.rotation.y = ang;
    petal.position.set(Math.cos(ang) * 0.04, 0.21, Math.sin(ang) * 0.04);
    parts.push(petal);
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createSculptedClodOrPebble(
  name: string,
  scene: Scene,
  radius: number,
  flattenY: number,
  seed: number,
  subdiv = 1,
): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius, subdivisions: subdiv }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const n = rockNoise3(x * 4, y * 4, z * 4, seed) * 0.2;
    pos[i] = x * (1.2 + n);
    pos[i + 1] = y * flattenY;
    pos[i + 2] = z * (0.95 - n * 0.4);
  }
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
  mesh.createNormals(false);
  mesh.isVisible = false;
  mesh.isPickable = false;
  return mesh;
}
