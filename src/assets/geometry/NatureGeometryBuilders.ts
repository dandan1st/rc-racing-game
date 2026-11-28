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
  const cumLengths: number[] = [0];
  for (let r = 1; r < rings; r++) {
    cumLengths.push(cumLengths[r - 1] + Vector3.Distance(path[r - 1], path[r]));
  }
  const totalLen = Math.max(0.05, cumLengths[rings - 1]);
  let radSum = 0;
  for (let r = 0; r < rings; r++) radSum += radii[r];
  const meanRadius = radSum / Math.max(1, rings);
  // Tile physically every 1.15m longitudinally and round circumference wraps to an exact integer for a zero-seam wrap
  const tileMeters = 1.15;
  const uTiles = Math.max(1, Math.round((2 * Math.PI * meanRadius) / tileMeters));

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
    const vCoord = cumLengths[r] / tileMeters;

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
      uvs.push((c / tessellation) * uTiles, vCoord);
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
  uvs.push(uTiles * 0.5, totalLen / tileMeters);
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
    const midPt = new Vector3(
      forkOrigin.x + dx * reach * 0.48,
      forkOrigin.y + rise * 0.45,
      forkOrigin.z + dz * reach * 0.48,
    );
    const endPt = new Vector3(
      forkOrigin.x + dx * reach,
      forkOrigin.y + rise,
      forkOrigin.z + dz * reach,
    );
    const bPath = [
      new Vector3(forkOrigin.x, forkOrigin.y - 0.15, forkOrigin.z),
      midPt,
      endPt,
    ];
    parts.push(buildTaperedBarkBranch(`${name}_br_${b}`, bPath, [0.15, 0.1, 0.05], Math.max(5, tess - 2), scene));

    if (!lowDetail) {
      const subAng = ang + (b % 2 === 0 ? 0.72 : -0.72);
      const sReach = 0.68 + rand() * 0.28;
      const subPath = [
        midPt,
        new Vector3(midPt.x + Math.cos(subAng) * sReach * 0.5, midPt.y + 0.36, midPt.z + Math.sin(subAng) * sReach * 0.5),
        new Vector3(midPt.x + Math.cos(subAng) * sReach, midPt.y + 0.72, midPt.z + Math.sin(subAng) * sReach),
      ];
      parts.push(buildTaperedBarkBranch(`${name}_sbr_${b}`, subPath, [0.075, 0.05, 0.025], 5, scene));
    }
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

export interface AtlasSubRect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/**
 * Exact UV bounds for the 6 upright serrated deciduous leaves in LeafSet001 (2048x2048).
 * Petiole/stem base sits at v0; serrated leaf tip points to v1.
 */
export const LEAFSET001_LEAF_UVS: ReadonlyArray<AtlasSubRect> = [
  { u0: 0.062, u1: 0.243, v0: 0.540, v1: 0.967 }, // 0: broad serrated beech/oak leaf (top-left)
  { u0: 0.382, u1: 0.524, v0: 0.626, v1: 0.864 }, // 1: compact medium serrated leaf (top-mid)
  { u0: 0.687, u1: 0.856, v0: 0.538, v1: 0.907 }, // 2: asymmetric serrated leaf (top-right)
  { u0: 0.072, u1: 0.239, v0: 0.073, v1: 0.442 }, // 3: curved petiole leaf (bottom-left)
  { u0: 0.400, u1: 0.579, v0: 0.048, v1: 0.450 }, // 4: large symmetric serrated leaf (bottom-mid)
  { u0: 0.728, u1: 0.885, v0: 0.060, v1: 0.434 }, // 5: crisp lance-ovate serrated leaf (bottom-right)
];

/**
 * Exact UV bounds for the 10 horizontal pine-needle fascicle clusters in PineNeedles001 (2048x2048).
 * Sheath/stem base sits at LEFT (u0); fanned needle tips point RIGHT (u1).
 */
export const PINENEEDLES001_CLUSTER_UVS: ReadonlyArray<AtlasSubRect> = [
  { u0: 0.043, u1: 0.438, v0: 0.853, v1: 0.955 }, // 0: gracefully arched upper-left fascicle
  { u0: 0.510, u1: 0.938, v0: 0.845, v1: 0.918 }, // 1: straight fanning upper-right fascicle
  { u0: 0.023, u1: 0.549, v0: 0.590, v1: 0.760 }, // 2: sweeping drooping pine fascicle
  { u0: 0.590, u1: 0.918, v0: 0.691, v1: 0.779 }, // 3: compact forked fascicle
  { u0: 0.031, u1: 0.483, v0: 0.262, v1: 0.500 }, // 4: wide fanned 4-needle cluster
  { u0: 0.582, u1: 0.963, v0: 0.570, v1: 0.645 }, // 5: long drooping spray fascicle
  { u0: 0.549, u1: 0.977, v0: 0.314, v1: 0.356 }, // 6: tight upright needle bundle
  { u0: 0.566, u1: 0.979, v0: 0.371, v1: 0.484 }, // 7: flared needle spray
  { u0: 0.023, u1: 0.494, v0: 0.097, v1: 0.178 }, // 8: gently curved lower-left bundle
  { u0: 0.562, u1: 0.951, v0: 0.097, v1: 0.199 }, // 9: splayed lower-right needle fascicle
];

function appendAtlasFoliageCard(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  indices: number[],
  origin: Vector3,
  dir: Vector3,
  right: Vector3,
  up: Vector3,
  length: number,
  width: number,
  archDrop: number,
  foldV: number,
  aoInner: number,
  aoOuter: number,
  uvRect: AtlasSubRect,
  orientation: 'vertical' | 'horizontal',
  flipSide: boolean,
  segs = 2,
): void {
  const vertBase = positions.length / 3;
  const halfW = width * 0.5;

  const uMid = (uvRect.u0 + uvRect.u1) * 0.5;
  const vMid = (uvRect.v0 + uvRect.v1) * 0.5;

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const along = t * length;
    const drop = Math.pow(t, 1.6) * archDrop;
    const cx = origin.x + dir.x * along + up.x * -drop;
    const cy = origin.y + dir.y * along + up.y * -drop;
    const cz = origin.z + dir.z * along + up.z * -drop;

    const shade = aoInner + (aoOuter - aoInner) * t;

    positions.push(
      cx - right.x * halfW,
      cy - right.y * halfW,
      cz - right.z * halfW,
    );
    positions.push(
      cx + up.x * foldV,
      cy + up.y * foldV,
      cz + up.z * foldV,
    );
    positions.push(
      cx + right.x * halfW,
      cy + right.y * halfW,
      cz + right.z * halfW,
    );

    normals.push(
      up.x * 0.86 - right.x * 0.35, up.y * 0.86 - right.y * 0.35, up.z * 0.86 - right.z * 0.35,
      up.x, up.y, up.z,
      up.x * 0.86 + right.x * 0.35, up.y * 0.86 + right.y * 0.35, up.z * 0.86 + right.z * 0.35,
    );

    if (orientation === 'vertical') {
      const vAlong = uvRect.v0 + t * (uvRect.v1 - uvRect.v0);
      const uL = flipSide ? uvRect.u1 : uvRect.u0;
      const uR = flipSide ? uvRect.u0 : uvRect.u1;
      uvs.push(uL, vAlong, uMid, vAlong, uR, vAlong);
    } else {
      const uAlong = uvRect.u0 + t * (uvRect.u1 - uvRect.u0);
      const vL = flipSide ? uvRect.v1 : uvRect.v0;
      const vR = flipSide ? uvRect.v0 : uvRect.v1;
      uvs.push(uAlong, vL, uAlong, vMid, uAlong, vR);
    }

    colors.push(
      shade, shade, shade, 1,
      shade * 1.04, shade * 1.04, shade * 1.02, 1,
      shade, shade, shade, 1,
    );
  }

  for (let s = 0; s < segs; s++) {
    const i0 = vertBase + s * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;
    const j0 = i0 + 3;
    const j1 = i0 + 4;
    const j2 = i0 + 5;
    indices.push(i0, j0, i1, i1, j0, j1);
    indices.push(i1, j1, i2, i2, j1, j2);
  }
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
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cardSegs = subdiv >= 2 ? 2 : 1;

  // Compact multi-needle fascicle clusters in PineNeedles001 avoid excessive blank card whitespace
  const needlePool = [0, 1, 3, 5, 6, 7, 8, 9];
  const nodeFracs = subdiv >= 2 ? [0.06, 0.24, 0.43, 0.62] : [0.08, 0.30, 0.54];

  for (let a = 0; a < armCount; a++) {
    const armAng = (a / armCount) * Math.PI * 2 + (rand() - 0.5) * 0.26;
    const armReach = radius * (0.90 + rand() * 0.20);
    const baseLift = thickness * (0.14 + (rand() - 0.5) * 0.22);
    const armDir = new Vector3(
      Math.cos(armAng),
      baseLift / Math.max(armReach, 0.5),
      Math.sin(armAng),
    ).normalize();
    const flatRight = new Vector3(-Math.sin(armAng), 0, Math.cos(armAng)).normalize();
    const armUp = Vector3.Cross(flatRight, armDir).normalize();

    // Dense 3D herringbone & bottle-brush pine needle fascicle sprays along each conifer bough arm
    for (let n = 0; n < nodeFracs.length; n++) {
      const f = nodeFracs[n];
      const dist = f * armReach;
      const arcDrop = Math.pow(f, 1.55) * droop;
      const nodeOrigin = new Vector3(
        armDir.x * dist - armUp.x * arcDrop,
        armDir.y * dist - armUp.y * arcDrop,
        armDir.z * dist - armUp.z * arcDrop,
      );

      const sprayAngles = n === nodeFracs.length - 1
        ? [-0.72, -0.28, 0.0, 0.28, 0.72]
        : [-0.88, -0.40, 0.0, 0.40, 0.88];
      for (let s = 0; s < sprayAngles.length; s++) {
        const yawOffset = sprayAngles[s] + (rand() - 0.5) * 0.16;
        const sYaw = armAng + yawOffset;
        const pitchTilt = (s === 2 ? 0.16 : s % 2 === 1 ? 0.09 : -0.04) + (rand() - 0.5) * 0.20;
        const sDir = new Vector3(
          Math.cos(sYaw) * Math.cos(pitchTilt),
          armDir.y * 0.52 + Math.sin(pitchTilt),
          Math.sin(sYaw) * Math.cos(pitchTilt),
        ).normalize();
        const sFlatR = new Vector3(-Math.sin(sYaw), 0, Math.cos(sYaw)).normalize();
        const sBaseUp = Vector3.Cross(sFlatR, sDir).normalize();
        const roll = (s % 2 === 0 ? -0.48 : 0.48) + (rand() - 0.5) * 0.42;
        const sRight = sFlatR.scale(Math.cos(roll)).add(sBaseUp.scale(Math.sin(roll))).normalize();
        const sUp = Vector3.Cross(sRight, sDir).normalize();

        const rectIdx = needlePool[(a * 7 + n * 5 + s) % needlePool.length];
        const uvRect = PINENEEDLES001_CLUSTER_UVS[rectIdx];
        const uvW = uvRect.u1 - uvRect.u0;
        const uvH = uvRect.v1 - uvRect.v0;

        const sprayLen = radius * (0.46 + (1 - f) * 0.14 + rand() * 0.10);
        const sprayWidth = sprayLen * Math.max(0.28, Math.min(0.48, (uvH / uvW) * 1.48));
        const shadeIn = 0.44 + f * 0.24;
        const shadeOut = 0.82 + f * 0.20;

        appendAtlasFoliageCard(
          positions, normals, uvs, colors, indices,
          nodeOrigin, sDir, sRight, sUp,
          sprayLen, sprayWidth, droop * 0.32, radius * 0.032,
          shadeIn, shadeOut,
          uvRect, 'horizontal', (a + s) % 2 === 0, cardSegs,
        );

        // Crossed orthogonal fascicle planes give true 3D thickness from both RC chase view and overhead angles
        if (s === 1 || s === 2 || (subdiv >= 2 && s === 3)) {
          const rollCross = roll + (s % 2 === 0 ? 1.18 : -1.18);
          const rightC = sFlatR.scale(Math.cos(rollCross)).add(sBaseUp.scale(Math.sin(rollCross))).normalize();
          const upC = Vector3.Cross(rightC, sDir).normalize();
          appendAtlasFoliageCard(
            positions, normals, uvs, colors, indices,
            nodeOrigin, sDir, rightC, upC,
            sprayLen * 0.94, sprayWidth * 0.94, droop * 0.24, radius * 0.024,
            shadeIn * 0.92, shadeOut * 0.95,
            PINENEEDLES001_CLUSTER_UVS[needlePool[(rectIdx + 3) % needlePool.length]],
            'horizontal', (a + n + s) % 2 === 1, cardSegs,
          );
        }
      }
    }
  }

  // Dense inner collar needle clusters around the trunk core so conifers never look hollow up close
  const coreCards = 8;
  for (let c = 0; c < coreCards; c++) {
    const ang = (c / coreCards) * Math.PI * 2 + 0.35;
    const dir = new Vector3(Math.cos(ang) * 0.82, 0.56, Math.sin(ang) * 0.82).normalize();
    const flatRight = new Vector3(-Math.sin(ang), 0, Math.cos(ang)).normalize();
    const baseUp = Vector3.Cross(flatRight, dir).normalize();
    const roll = c % 2 === 0 ? 0.68 : -0.68;
    const right = flatRight.scale(Math.cos(roll)).add(baseUp.scale(Math.sin(roll))).normalize();
    const up = Vector3.Cross(right, dir).normalize();
    const uvRect = PINENEEDLES001_CLUSTER_UVS[needlePool[c % needlePool.length]];

    appendAtlasFoliageCard(
      positions, normals, uvs, colors, indices,
      new Vector3(-dir.x * radius * 0.14, -thickness * 0.16, -dir.z * radius * 0.14),
      dir, right, up,
      radius * 0.58, radius * 0.30, droop * 0.26, 0.025,
      0.40, 0.82,
      uvRect, 'horizontal', c % 2 === 0, cardSegs,
    );
  }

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

export function createBroadleafVolumetricClusterPrototype(
  name: string,
  radius: number,
  scene: Scene,
  seed: number,
  subdiv: number,
): Mesh {
  const rand = createSeededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cardSegs = subdiv >= 2 ? 2 : 1;

  const rosetteCount = subdiv >= 2 ? 34 : 26;
  const leavesPerRosette = subdiv >= 2 ? 5 : 4;

  for (let c = 0; c < rosetteCount; c++) {
    // Fibonacci sphere distribution for natural full rounded oak & shrub crown volume
    const yNorm = 1 - (c / Math.max(1, rosetteCount - 1)) * 1.54;
    const yClamped = Math.max(-0.56, Math.min(0.96, yNorm));
    const rHoriz = Math.sqrt(Math.max(0.05, 1 - yClamped * yClamped));
    const theta = c * 2.399963 + rand() * 0.36;
    const radDist = radius * (0.20 + rand() * 0.44);

    const twigX = Math.cos(theta) * rHoriz * radDist;
    const twigY = yClamped * radius * 0.50 + (rand() - 0.5) * radius * 0.12;
    const twigZ = Math.sin(theta) * rHoriz * radDist;
    const twigOrigin = new Vector3(twigX, twigY, twigZ);
    const upShade = Math.max(0.56, Math.min(1.06, 0.72 + yClamped * 0.34));

    for (let l = 0; l < leavesPerRosette; l++) {
      const leafYaw = theta + (l / leavesPerRosette) * Math.PI * 2 + (rand() - 0.5) * 0.48;
      const pitch = 0.06 + (yClamped > 0.25 ? 0.34 : -0.14) + (rand() - 0.5) * 0.44;
      const dir = new Vector3(
        Math.cos(leafYaw) * Math.cos(pitch),
        Math.sin(pitch),
        Math.sin(leafYaw) * Math.cos(pitch),
      ).normalize();
      const flatRight = new Vector3(-Math.sin(leafYaw), 0, Math.cos(leafYaw)).normalize();
      const baseUp = Vector3.Cross(flatRight, dir).normalize();
      const roll = (rand() - 0.5) * 1.25;
      const right = flatRight.scale(Math.cos(roll)).add(baseUp.scale(Math.sin(roll))).normalize();
      const up = Vector3.Cross(right, dir).normalize();

      const uvRect = LEAFSET001_LEAF_UVS[(c * 3 + l + Math.floor(rand() * 2)) % LEAFSET001_LEAF_UVS.length];
      const uvW = uvRect.u1 - uvRect.u0;
      const uvH = uvRect.v1 - uvRect.v0;

      const leafLen = radius * (0.48 + rand() * 0.22);
      const leafWidth = leafLen * Math.max(0.56, (uvW / Math.max(0.1, uvH)) * 1.38);
      const origin = new Vector3(
        twigOrigin.x - dir.x * leafLen * 0.14,
        twigOrigin.y - dir.y * leafLen * 0.14,
        twigOrigin.z - dir.z * leafLen * 0.14,
      );

      appendAtlasFoliageCard(
        positions, normals, uvs, colors, indices,
        origin, dir, right, up,
        leafLen, leafWidth, leafLen * 0.18, leafLen * 0.08,
        upShade * 0.74, upShade,
        uvRect, 'vertical', (c + l) % 2 === 0, cardSegs,
      );
    }
  }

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
  // Rich 1:10 RC-scale radial meadow tufts (30-36 blades, lush overlapping silhouette)
  const bladeCount = isTall ? 32 : isSedge ? 30 : 36;
  const rand = createSeededRandom(variety === 1 ? 3109 : variety === 2 ? 5207 : 1409);
  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    // 3 layered radial rings
    const ring = b < bladeCount * 0.28 ? 0 : b < bladeCount * 0.72 ? 1 : 2;
    const ringFraction = b / bladeCount;
    const az = ringFraction * Math.PI * 2 + (rand() - 0.5) * 0.52;

    // Fuller tuft footprint so clusters weave into continuous grassy verges
    const baseRad = ring === 0
      ? 0.015 + rand() * 0.045
      : ring === 1
        ? 0.070 + rand() * 0.115
        : 0.155 + rand() * 0.175;
    const bx = Math.cos(az) * baseRad;
    const bz = Math.sin(az) * baseRad;

    // 1:10 RC scale: 0.34-0.52 standard blades, up to 0.74 tall wild rye
    const heightMult = ring === 0 ? 1.10 : ring === 1 ? 0.98 : 0.82;
    const bladeH = (isTall
      ? 0.50 + rand() * 0.24
      : isSedge
        ? 0.31 + rand() * 0.16
        : 0.34 + rand() * 0.18) * heightMult;

    const baseWidth = isTall
      ? 0.032 + rand() * 0.012
      : isSedge
        ? 0.038 + rand() * 0.013
        : 0.033 + rand() * 0.012;

    // Outward lean and arch curvature proportional to blade height
    const lean = (ring === 0
      ? 0.07 + rand() * 0.08
      : ring === 1
        ? 0.16 + rand() * 0.12
        : 0.25 + rand() * 0.15) * (isTall ? 0.94 : 1.14);

    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const sideX = -dirZ;
    const sideZ = dirX;
    const tone = 0.92 + rand() * 0.16;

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

export interface FoliageBladeUVRect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/**
 * Exact pixel-calibrated UV subregions for the 9 individual grass/foliage blades in Foliage001 (2048x2048).
 */
export const FOLIAGE001_BLADE_UVS: ReadonlyArray<FoliageBladeUVRect> = [
  { u0: 0.034, u1: 0.094, v0: 0.039, v1: 0.910 }, // 0: tall gently-curved narrow blade
  { u0: 0.147, u1: 0.185, v0: 0.091, v1: 0.945 }, // 1: tall straight pointed blade
  { u0: 0.202, u1: 0.294, v0: 0.092, v1: 0.932 }, // 2: angled arching reed blade
  { u0: 0.337, u1: 0.379, v0: 0.096, v1: 0.908 }, // 3: upright slender blade
  { u0: 0.411, u1: 0.492, v0: 0.093, v1: 0.903 }, // 4: leaning notched blade
  { u0: 0.537, u1: 0.577, v0: 0.087, v1: 0.889 }, // 5: clipped-tip upright stalk
  { u0: 0.629, u1: 0.702, v0: 0.012, v1: 0.860 }, // 6: sweeping arched blade
  { u0: 0.727, u1: 0.783, v0: 0.090, v1: 0.892 }, // 7: slender upright blade
  { u0: 0.813, u1: 0.958, v0: 0.091, v1: 0.879 }, // 8: curled S-curve wild sedge blade
];

/**
 * Builds a volumetric radial tuft of arched multi-segment blade cards mapped onto Foliage001 atlas UVs,
 * with normalized [0..1] blade height stored in UV2.y for accurate vertex wind & car-push bending.
 */
export function createFoliage001TuftGeometry(
  name: string,
  scene: Scene,
  variety: 0 | 1 | 2,
  segments = 3,
): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const uvs2: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const isTall = variety === 1;
  const isSedge = variety === 2;
  const cardCount = isTall ? 20 : isSedge ? 16 : 22;
  const rand = createSeededRandom(variety === 1 ? 4301 : variety === 2 ? 6403 : 2107);

  // Assign curved/wide blades heavily to sedge (variety 2) and tall upright blades to rye (variety 1)
  const bladePool = isSedge
    ? [0, 2, 4, 6, 8, 2, 6, 8]
    : isTall
      ? [0, 1, 2, 3, 5, 7, 1, 4]
      : [0, 1, 3, 5, 6, 7, 2, 4];

  let vertOffset = 0;

  for (let b = 0; b < cardCount; b++) {
    const ring = b < cardCount * 0.35 ? 0 : 1;
    const az = (b / cardCount) * Math.PI * 2 + (rand() - 0.5) * 0.48;
    const baseRad = ring === 0 ? 0.02 + rand() * 0.08 : 0.10 + rand() * 0.18;
    const bx = Math.cos(az) * baseRad;
    const bz = Math.sin(az) * baseRad;

    const bladeIdx = bladePool[(b + Math.floor(rand() * bladePool.length)) % bladePool.length];
    const uvRect = FOLIAGE001_BLADE_UVS[bladeIdx];
    const uvW = uvRect.u1 - uvRect.u0;
    const uvH = uvRect.v1 - uvRect.v0;

    const heightMult = ring === 0 ? 1.12 : 0.88;
    const bladeH = (isTall
      ? 0.58 + rand() * 0.28
      : isSedge
        ? 0.44 + rand() * 0.22
        : 0.40 + rand() * 0.20) * heightMult;

    // Preserve blade silhouette while ensuring card width stays above sub-pixel threshold at mid-distance
    const aspectW = bladeH * (uvW / Math.max(0.1, uvH));
    const cardWidth = bladeIdx === 8
      ? Math.max(bladeH * 0.16, aspectW * 1.35)
      : Math.max(bladeH * 0.095, aspectW * 2.15);
    const lean = (ring === 0 ? 0.08 + rand() * 0.10 : 0.18 + rand() * 0.14) * (isTall ? 0.95 : 1.15);

    // Randomize card azimuth twist slightly around outward direction so blades face diverse angles
    const faceAng = az + (rand() - 0.5) * 1.15;
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const sideX = -Math.sin(faceAng);
    const sideZ = Math.cos(faceAng);
    const normX = Math.cos(faceAng);
    const normZ = Math.sin(faceAng);

    const flipU = rand() < 0.5;
    const uLeft = flipU ? uvRect.u1 : uvRect.u0;
    const uRight = flipU ? uvRect.u0 : uvRect.u1;
    const tone = 0.92 + rand() * 0.16;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const curve = Math.pow(t, 1.8) * lean;
      const cy = t * bladeH - curve * 0.16;
      const cx = bx + dirX * curve;
      const cz = bz + dirZ * curve;
      const halfW = cardWidth * 0.5;

      positions.push(
        cx - sideX * halfW,
        cy,
        cz - sideZ * halfW,
        cx + sideX * halfW,
        cy,
        cz + sideZ * halfW,
      );

      const ny = 0.38 + t * 0.25;
      const nLen = Math.hypot(normX, ny, normZ) || 1;
      normals.push(
        normX / nLen, ny / nLen, normZ / nLen,
        normX / nLen, ny / nLen, normZ / nLen,
      );

      const vCoord = uvRect.v0 + t * uvH;
      uvs.push(uLeft, vCoord, uRight, vCoord);
      uvs2.push(0, t, 1, t);

      const shade = (0.86 + t * 0.18) * tone;
      colors.push(
        shade, shade, shade, 1,
        shade, shade, shade, 1,
      );
    }

    for (let s = 0; s < segments; s++) {
      const i0 = vertOffset + s * 2;
      const i1 = i0 + 1;
      const j0 = i0 + 2;
      const j1 = i0 + 3;
      indices.push(i0, i1, j1, i0, j1, j0);
    }
    vertOffset += (segments + 1) * 2;
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.uvs2 = uvs2;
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
