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

export interface BarkBranchOrganicOptions {
  seed?: number;
  collarFlare?: number;
  fluteStrength?: number;
  twistRate?: number;
  aoBase?: number;
  aoTip?: number;
  bottomCap?: boolean;
}

export function buildTaperedBarkBranch(
  name: string,
  path: Vector3[],
  radii: number[],
  tessellation: number,
  scene: Scene,
  rootFlare = 0,
  branchWindTier = 0.16,
  organicOpts?: BarkBranchOrganicOptions,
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

  const seed = organicOpts?.seed ?? 17;
  const collarFlare = organicOpts?.collarFlare ?? 0;
  const fluteStrength = organicOpts?.fluteStrength ?? 0.075;
  const twistRate = organicOpts?.twistRate ?? 0.45;
  const aoBase = organicOpts?.aoBase ?? 0.56;
  const aoTip = organicOpts?.aoTip ?? 0.98;
  const phase1 = (seed * 1.73) % (Math.PI * 2);
  const phase2 = (seed * 2.91 + 1.1) % (Math.PI * 2);
  const eccAngle = (seed * 0.87) % Math.PI;
  const eccAmt = 0.055;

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
    const flareAmt = rootFlare * Math.pow(Math.max(0, 1 - t * 3.1), 1.85);
    const collarAmt = collarFlare > 0 ? collarFlare * Math.exp(-t * 7.5) : 0;
    const knotWave = 1 + Math.sin(t * Math.PI * 3.2 + phase1) * (fluteStrength * 0.35);
    const ao = aoBase + Math.min(1, Math.pow(t, 0.72) * 1.25) * (aoTip - aoBase);
    const vCoord = cumLengths[r] / tileMeters;
    const twist = vCoord * twistRate;

    for (let c = 0; c <= tessellation; c++) {
      const ang = (c / tessellation) * Math.PI * 2;
      // 5-lobe asymmetric root buttresses + organic cross-sectional bark ribs
      const rootLobe = flareAmt > 0.001
        ? 1 + flareAmt * (0.58 * Math.sin(ang * 5.0 + phase1) + 0.42 * Math.cos(ang * 3.0 + phase2) + 0.28)
        : 1.0;
      const flute = 1 + fluteStrength * (
        0.55 * Math.sin(ang * 3.0 + twist + phase1) +
        0.32 * Math.sin(ang * 5.0 - twist * 0.7 + phase2) +
        0.13 * Math.cos(ang * 7.0 + phase1)
      );
      const oval = 1 + eccAmt * Math.cos(2 * (ang - eccAngle));
      const rad = baseRad * (rootLobe + collarAmt) * flute * oval * knotWave;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      positions.push(
        p.x + (right.x * cosA + fwd.x * sinA) * rad,
        p.y + (right.y * cosA + fwd.y * sinA) * rad,
        p.z + (right.z * cosA + fwd.z * sinA) * rad,
      );
      uvs.push((c / tessellation) * uTiles, vCoord);
      const ribShade = ao * (0.94 + 0.06 * Math.sin(ang * 5.0 + phase2));
      colors.push(ribShade, ribShade * 0.98, ribShade * 0.95, branchWindTier);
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
  positions.push(topP.x, topP.y + 0.03, topP.z);
  uvs.push(uTiles * 0.5, totalLen / tileMeters);
  colors.push(aoTip, aoTip * 0.98, aoTip * 0.96, branchWindTier);
  const topRingStart = (rings - 1) * stride;
  for (let c = 0; c < tessellation; c++) {
    indices.push(topRingStart + c, topCenter, topRingStart + c + 1);
  }

  if (organicOpts?.bottomCap) {
    const botCenter = positions.length / 3;
    const botP = path[0];
    positions.push(botP.x, botP.y, botP.z);
    uvs.push(uTiles * 0.5, 0);
    colors.push(aoBase, aoBase * 0.98, aoBase * 0.95, branchWindTier);
    for (let c = 0; c < tessellation; c++) {
      indices.push(botCenter, c, c + 1);
    }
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
  lodLevel: 0 | 1 | 2 = 0,
): Mesh {
  const rand = createSeededRandom(seed);
  const parts: Mesh[] = [];

  const leanX = (rand() - 0.5) * 0.44;
  const leanZ = (rand() - 0.5) * 0.44;
  const curveX = (rand() - 0.5) * 0.36;
  const curveZ = (rand() - 0.5) * 0.36;

  if (lodLevel >= 2) {
    const trunkPath = [
      new Vector3(0, -0.15, 0),
      new Vector3(leanX * 0.55 + curveX * 0.3, 1.75, leanZ * 0.55 + curveZ * 0.3),
      new Vector3(leanX * 1.1, 3.65, leanZ * 1.1),
    ];
    parts.push(
      buildTaperedBarkBranch(`${name}_main`, trunkPath, [0.48, 0.28, 0.14], 4, scene, 0.18, 0.14, {
        seed,
        fluteStrength: 0.04,
      }),
    );
    const forkOrigin = trunkPath[2];
    for (let b = 0; b < 3; b++) {
      const ang = (b / 3) * Math.PI * 2 + 0.4 + (rand() - 0.5) * 0.35;
      const endPt = new Vector3(
        forkOrigin.x + Math.cos(ang) * 1.4,
        forkOrigin.y + 1.25,
        forkOrigin.z + Math.sin(ang) * 1.4,
      );
      parts.push(
        buildTaperedBarkBranch(
          `${name}_l2br_${b}`,
          [new Vector3(forkOrigin.x, forkOrigin.y - 0.25, forkOrigin.z), endPt],
          [0.14, 0.05],
          3,
          scene,
          0,
          0.35,
          { seed: seed + b * 11, fluteStrength: 0.02 },
        ),
      );
    }
    const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
    merged.name = name;
    merged.isVisible = false;
    return merged;
  }

  const tess = lodLevel === 1 ? 5 : lowDetail ? 6 : 9;
  const trunkPath =
    lodLevel === 1
      ? [
          new Vector3(0, -0.18, 0),
          new Vector3(leanX * 0.36 + curveX * 0.32, 1.28, leanZ * 0.36 + curveZ * 0.32),
          new Vector3(leanX * 0.85 - curveX * 0.16, 2.75, leanZ * 0.85 - curveZ * 0.16),
          new Vector3(leanX * 1.18, 3.72, leanZ * 1.18),
        ]
      : [
          new Vector3(0, -0.22, 0),
          new Vector3(leanX * 0.18 + curveX * 0.18, 0.58, leanZ * 0.18 + curveZ * 0.18),
          new Vector3(leanX * 0.46 + curveX * 0.36, 1.45, leanZ * 0.46 + curveZ * 0.36),
          new Vector3(leanX * 0.78 + curveX * 0.12, 2.38, leanZ * 0.78 + curveZ * 0.12),
          new Vector3(leanX * 1.04 - curveX * 0.12, 3.18, leanZ * 1.04 - curveZ * 0.12),
          new Vector3(leanX * 1.18, 3.85, leanZ * 1.18),
        ];
  const trunkRadii = lodLevel === 1
    ? [0.50, 0.31, 0.22, 0.14]
    : [0.54, 0.36, 0.29, 0.24, 0.19, 0.13];

  parts.push(
    buildTaperedBarkBranch(`${name}_main`, trunkPath, trunkRadii, tess, scene, 0.40, 0.16, {
      seed,
      fluteStrength: 0.11,
      twistRate: 0.55,
      aoBase: 0.48,
    }),
  );

  // Sample smoothed attachment points along upper trunk (staggered heights, not uniform radial whorl)
  const sampleTrunk = (u: number): Vector3 => {
    const f = Math.max(0, Math.min(1, u)) * (trunkPath.length - 1);
    const i0 = Math.min(trunkPath.length - 2, Math.floor(f));
    return Vector3.Lerp(trunkPath[i0], trunkPath[i0 + 1], f - i0);
  };

  // Ground-hugging buttress root spurs on LOD 0
  if (lodLevel === 0) {
    const rootCount = lowDetail ? 3 : 4;
    for (let r = 0; r < rootCount; r++) {
      const rAng = (r / rootCount) * Math.PI * 2 + (rand() - 0.5) * 0.65;
      const rLen = 0.78 + rand() * 0.48;
      const cosR = Math.cos(rAng);
      const sinR = Math.sin(rAng);
      const rPath = [
        new Vector3(cosR * 0.18, 0.42 + rand() * 0.12, sinR * 0.18),
        new Vector3(cosR * (rLen * 0.52), 0.12, sinR * (rLen * 0.52)),
        new Vector3(cosR * rLen, -0.10, sinR * rLen),
      ];
      parts.push(
        buildTaperedBarkBranch(`${name}_root_${r}`, rPath, [0.18, 0.11, 0.04], 5, scene, 0, 0.08, {
          seed: seed + 300 + r * 17,
          collarFlare: 0.25,
          fluteStrength: 0.12,
          aoBase: 0.46,
          aoTip: 0.64,
        }),
      );
    }
  }

  // Central / upper crown leader fork supporting the main canopy dome
  const crownTopBase = sampleTrunk(0.92);
  const leadYaw = rand() * Math.PI * 2;
  parts.push(
    buildTaperedBarkBranch(
      `${name}_leader`,
      [
        new Vector3(crownTopBase.x, crownTopBase.y - 0.12, crownTopBase.z),
        new Vector3(crownTopBase.x + Math.cos(leadYaw) * 0.22, crownTopBase.y + 0.75, crownTopBase.z + Math.sin(leadYaw) * 0.22),
        new Vector3(crownTopBase.x + Math.cos(leadYaw + 0.5) * 0.35, crownTopBase.y + 1.52, crownTopBase.z + Math.sin(leadYaw + 0.5) * 0.35),
      ],
      [0.13, 0.085, 0.04],
      Math.max(4, tess - 3),
      scene,
      0,
      0.42,
      { seed: seed + 77, collarFlare: 0.26, fluteStrength: 0.07, aoBase: 0.62 },
    ),
  );

  // Staggered asymmetric primary scaffold limbs with curved paths and collar flares
  const branchCount = lodLevel === 1 ? 4 : 5;
  let accumYaw = rand() * Math.PI * 2;
  for (let b = 0; b < branchCount; b++) {
    accumYaw += (Math.PI * 2) / branchCount + (rand() - 0.5) * 0.52;
    const attachU = 0.56 + (b / Math.max(1, branchCount - 1)) * 0.36;
    const attachPt = sampleTrunk(attachU);
    const reach = 1.38 + rand() * 0.75;
    const rise = 1.18 + rand() * 0.72;
    const dx = Math.cos(accumYaw);
    const dz = Math.sin(accumYaw);
    const perpX = -dz;
    const perpZ = dx;
    const sweep = (b % 2 === 0 ? 1 : -1) * (0.14 + rand() * 0.22);

    const p0 = new Vector3(attachPt.x - dx * 0.04, attachPt.y - 0.08, attachPt.z - dz * 0.04);
    const p1 = new Vector3(
      attachPt.x + dx * reach * 0.30 + perpX * sweep * 0.4,
      attachPt.y + rise * 0.16,
      attachPt.z + dz * reach * 0.30 + perpZ * sweep * 0.4,
    );
    const p2 = new Vector3(
      attachPt.x + dx * reach * 0.68 + perpX * sweep,
      attachPt.y + rise * 0.52,
      attachPt.z + dz * reach * 0.68 + perpZ * sweep,
    );
    const p3 = new Vector3(
      attachPt.x + dx * reach + perpX * sweep * 0.55,
      attachPt.y + rise,
      attachPt.z + dz * reach + perpZ * sweep * 0.55,
    );

    const bPath = lodLevel === 1 ? [p0, p2, p3] : [p0, p1, p2, p3];
    const bRad = lodLevel === 1 ? [0.16, 0.095, 0.045] : [0.175, 0.125, 0.082, 0.042];
    parts.push(
      buildTaperedBarkBranch(
        `${name}_br_${b}`,
        bPath,
        bRad,
        Math.max(4, tess - 2),
        scene,
        0,
        0.48,
        { seed: seed + b * 29, collarFlare: 0.36, fluteStrength: 0.08, aoBase: 0.54 },
      ),
    );

    if (lodLevel === 0) {
      // Secondary curved fork springing mid-limb outward
      const subAng = accumYaw + (b % 2 === 0 ? 0.68 : -0.68) + (rand() - 0.5) * 0.26;
      const sReach = 0.78 + rand() * 0.34;
      const sCos = Math.cos(subAng);
      const sSin = Math.sin(subAng);
      const sMid = new Vector3(
        p2.x + sCos * sReach * 0.48,
        p2.y + 0.32 + rand() * 0.14,
        p2.z + sSin * sReach * 0.48,
      );
      const sEnd = new Vector3(
        p2.x + sCos * sReach,
        p2.y + 0.78 + rand() * 0.22,
        p2.z + sSin * sReach,
      );
      parts.push(
        buildTaperedBarkBranch(
          `${name}_sbr_${b}`,
          [p2, sMid, sEnd],
          [0.078, 0.052, 0.024],
          lowDetail ? 4 : 5,
          scene,
          0,
          0.78,
          { seed: seed + 120 + b * 19, collarFlare: 0.28, fluteStrength: 0.05, aoBase: 0.62 },
        ),
      );

      // Opposite upper secondary fork + fine tertiary twig tips for high-detail close trees
      if (!lowDetail) {
        const upAng = accumYaw + (b % 2 === 0 ? -0.56 : 0.56);
        const uReach = 0.62 + rand() * 0.26;
        const uEnd = new Vector3(
          p1.x + Math.cos(upAng) * uReach,
          p1.y + 0.86 + rand() * 0.24,
          p1.z + Math.sin(upAng) * uReach,
        );
        parts.push(
          buildTaperedBarkBranch(
            `${name}_ubr_${b}`,
            [
              p1,
              new Vector3((p1.x + uEnd.x) * 0.5, p1.y + 0.34, (p1.z + uEnd.z) * 0.5),
              uEnd,
            ],
            [0.072, 0.045, 0.02],
            4,
            scene,
            0,
            0.84,
            { seed: seed + 220 + b * 23, collarFlare: 0.24, fluteStrength: 0.04 },
          ),
        );

        const twigAng = subAng + (rand() - 0.5) * 0.7;
        parts.push(
          buildTaperedBarkBranch(
            `${name}_twig_${b}`,
            [
              sMid,
              new Vector3(sMid.x + Math.cos(twigAng) * 0.42, sMid.y + 0.36, sMid.z + Math.sin(twigAng) * 0.42),
            ],
            [0.036, 0.015],
            3,
            scene,
            0,
            0.94,
            { seed: seed + 400 + b * 13, collarFlare: 0.18, fluteStrength: 0.02 },
          ),
        );
      }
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
  lodLevel: 0 | 1 | 2 = 0,
  species: 'pine' | 'spruce' = 'pine',
): Mesh {
  const rand = createSeededRandom(seed);
  const tess = lodLevel >= 2 ? 4 : lodLevel === 1 ? 5 : lowDetail ? 6 : 8;
  const segs = lodLevel >= 2 ? 2 : lodLevel === 1 ? 4 : 7;
  const isPine = species === 'pine';
  const leanX = (rand() - 0.5) * (isPine ? 0.36 : 0.16);
  const leanZ = (rand() - 0.5) * (isPine ? 0.36 : 0.16);
  const sweepDir = rand() * Math.PI * 2;
  const parts: Mesh[] = [];

  const path: Vector3[] = [];
  const radii: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = -0.22 + t * (height + 0.22);
    // Scots pine has subtle organic S-bend in upper bole; spruce stays a straighter spire
    const sCurve = isPine
      ? Math.sin(t * Math.PI * 1.45) * 0.22
      : Math.sin(t * Math.PI) * 0.08;
    path.push(
      new Vector3(
        leanX * t + Math.cos(sweepDir) * sCurve,
        y,
        leanZ * t + Math.sin(sweepDir) * sCurve,
      ),
    );
    const taperExp = isPine ? 0.88 : 0.96;
    radii.push(baseRad * Math.max(0.08, 1 - Math.pow(t, taperExp) * 0.88));
  }

  const trunkMesh = buildTaperedBarkBranch(
    `${name}_bole`,
    path,
    radii,
    tess,
    scene,
    lodLevel >= 2 ? 0.0 : isPine ? 0.34 : 0.30,
    0.16,
    {
      seed,
      fluteStrength: lodLevel >= 2 ? 0.02 : isPine ? 0.095 : 0.07,
      twistRate: isPine ? 0.52 : 0.32,
      aoBase: 0.48,
    },
  );

  if (lodLevel >= 2) {
    trunkMesh.name = name;
    trunkMesh.isVisible = false;
    return trunkMesh;
  }
  parts.push(trunkMesh);

  const sampleBole = (u: number): Vector3 => {
    const f = Math.max(0, Math.min(1, u)) * (path.length - 1);
    const i0 = Math.min(path.length - 2, Math.floor(f));
    return Vector3.Lerp(path[i0], path[i0 + 1], f - i0);
  };

  if (lodLevel === 0) {
    // Low spreading root buttress spurs anchored at soil line
    if (!lowDetail) {
      for (let r = 0; r < 3; r++) {
        const ang = (r / 3) * Math.PI * 2 + (rand() - 0.5) * 0.55;
        const rLen = 0.62 + rand() * 0.32;
        parts.push(
          buildTaperedBarkBranch(
            `${name}_root_${r}`,
            [
              new Vector3(Math.cos(ang) * 0.14, 0.34, Math.sin(ang) * 0.14),
              new Vector3(Math.cos(ang) * rLen * 0.55, 0.08, Math.sin(ang) * rLen * 0.55),
              new Vector3(Math.cos(ang) * rLen, -0.10, Math.sin(ang) * rLen),
            ],
            [0.14, 0.085, 0.032],
            4,
            scene,
            0,
            0.08,
            { seed: seed + 17 + r * 13, collarFlare: 0.22, aoBase: 0.45 },
          ),
        );
      }
    }

    if (isPine) {
      // Scots pine: short dead lower snags + gnarled upper scaffold boughs supporting flat umbrella crown
      const deadStubCount = lowDetail ? 2 : 3;
      for (let d = 0; d < deadStubCount; d++) {
        const u = 0.19 + d * 0.075 + rand() * 0.03;
        const p = sampleBole(u);
        const ang = rand() * Math.PI * 2;
        const len = 0.42 + rand() * 0.34;
        parts.push(
          buildTaperedBarkBranch(
            `${name}_snag_${d}`,
            [
              p,
              new Vector3(p.x + Math.cos(ang) * len * 0.6, p.y - 0.08, p.z + Math.sin(ang) * len * 0.6),
              new Vector3(p.x + Math.cos(ang) * len, p.y - 0.22, p.z + Math.sin(ang) * len),
            ],
            [0.068, 0.042, 0.018],
            4,
            scene,
            0,
            0.26,
            { seed: seed + 80 + d * 19, collarFlare: 0.32, aoBase: 0.50 },
          ),
        );
      }

      const crownLimbCount = lowDetail ? 4 : 6;
      let yaw = rand() * Math.PI * 2;
      for (let b = 0; b < crownLimbCount; b++) {
        yaw += (Math.PI * 2) / crownLimbCount + (rand() - 0.5) * 0.48;
        const u = 0.34 + (b / Math.max(1, crownLimbCount - 1)) * 0.50;
        const p = sampleBole(u);
        const reach = (1.65 - u * 0.65) + rand() * 0.38;
        const dx = Math.cos(yaw);
        const dz = Math.sin(yaw);
        const sweep = (b % 2 === 0 ? 0.18 : -0.18);
        parts.push(
          buildTaperedBarkBranch(
            `${name}_limb_${b}`,
            [
              p,
              new Vector3(p.x + dx * reach * 0.48 - dz * sweep * 0.5, p.y + 0.08, p.z + dz * reach * 0.48 + dx * sweep * 0.5),
              new Vector3(p.x + dx * reach - dz * sweep, p.y + 0.34 + rand() * 0.18, p.z + dz * reach + dx * sweep),
            ],
            [0.105, 0.062, 0.025],
            4,
            scene,
            0,
            0.52,
            { seed: seed + 150 + b * 23, collarFlare: 0.30, fluteStrength: 0.06, aoBase: 0.54 },
          ),
        );
      }
    } else {
      // Norway spruce: staggered drooping lateral bough ribs whose tips sweep subtly upward
      const limbCount = lowDetail ? 4 : 7;
      let yaw = rand() * Math.PI * 2;
      for (let b = 0; b < limbCount; b++) {
        yaw += 2.39996 + (rand() - 0.5) * 0.35; // golden angle break-up
        const u = 0.20 + (b / Math.max(1, limbCount - 1)) * 0.58;
        const p = sampleBole(u);
        const reach = (1.55 - u * 0.82) + rand() * 0.24;
        const dx = Math.cos(yaw);
        const dz = Math.sin(yaw);
        parts.push(
          buildTaperedBarkBranch(
            `${name}_spruceBr_${b}`,
            [
              p,
              new Vector3(p.x + dx * reach * 0.52, p.y - 0.22, p.z + dz * reach * 0.52),
              new Vector3(p.x + dx * reach, p.y - 0.16, p.z + dz * reach),
            ],
            [0.088 * (1 - u * 0.4), 0.052 * (1 - u * 0.4), 0.02],
            4,
            scene,
            0,
            0.48,
            { seed: seed + 210 + b * 17, collarFlare: 0.28, fluteStrength: 0.05, aoBase: 0.52 },
          ),
        );
      }
    }
  } else {
    // LOD 1: 2 simple upper branch ribs so silhouettes read naturally at mid-range without LOD 0 cost
    const stubCount = 2;
    for (let b = 0; b < stubCount; b++) {
      const u = isPine ? 0.44 + b * 0.26 : 0.32 + b * 0.28;
      const p = sampleBole(u);
      const ang = rand() * Math.PI * 2 + b * 2.4;
      const reach = isPine ? 1.25 : 1.15;
      parts.push(
        buildTaperedBarkBranch(
          `${name}_l1br_${b}`,
          [
            p,
            new Vector3(p.x + Math.cos(ang) * reach, p.y + (isPine ? 0.22 : -0.18), p.z + Math.sin(ang) * reach),
          ],
          [0.09, 0.025],
          3,
          scene,
          0,
          0.35,
          { seed: seed + b * 19, fluteStrength: 0.03 },
        ),
      );
    }
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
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
  const nodeFracs = subdiv >= 2 ? [0.06, 0.24, 0.43, 0.62] : subdiv === 1 ? [0.08, 0.30, 0.54] : [0.16, 0.48];
  const isLod1 = subdiv === 0;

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

      const sprayAngles = isLod1
        ? [-0.66, 0.0, 0.66]
        : n === nodeFracs.length - 1
          ? [-0.72, -0.28, 0.0, 0.28, 0.72]
          : [-0.88, -0.40, 0.0, 0.40, 0.88];
      for (let s = 0; s < sprayAngles.length; s++) {
        const yawOffset = sprayAngles[s] + (rand() - 0.5) * 0.16;
        const sYaw = armAng + yawOffset;
        const pitchTilt = (s === (isLod1 ? 1 : 2) ? 0.16 : s % 2 === 1 ? 0.09 : -0.04) + (rand() - 0.5) * 0.20;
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

        const sprayLen = radius * (0.46 + (1 - f) * 0.14 + rand() * 0.10) * (isLod1 ? 1.18 : 1.0);
        const sprayWidth = sprayLen * Math.max(0.28, Math.min(0.48, (uvH / uvW) * 1.48)) * (isLod1 ? 1.24 : 1.0);
        const shadeIn = 0.38 + f * 0.26;
        const shadeOut = 0.86 + f * 0.18;

        appendAtlasFoliageCard(
          positions, normals, uvs, colors, indices,
          nodeOrigin, sDir, sRight, sUp,
          sprayLen, sprayWidth, droop * 0.32, radius * 0.032,
          shadeIn, shadeOut,
          uvRect, 'horizontal', (a + s) % 2 === 0, cardSegs,
        );

        // Crossed orthogonal fascicle planes give true 3D thickness from both RC chase view and overhead angles
        if (!isLod1 && (s === 1 || s === 2 || (subdiv >= 2 && s === 3))) {
          const rollCross = roll + (s % 2 === 0 ? 1.18 : -1.18);
          const rightC = sFlatR.scale(Math.cos(rollCross)).add(sBaseUp.scale(Math.sin(rollCross))).normalize();
          const upC = Vector3.Cross(rightC, sDir).normalize();
          appendAtlasFoliageCard(
            positions, normals, uvs, colors, indices,
            nodeOrigin, sDir, rightC, upC,
            sprayLen * 0.94, sprayWidth * 0.94, droop * 0.24, radius * 0.024,
            shadeIn * 0.90, shadeOut * 0.95,
            PINENEEDLES001_CLUSTER_UVS[needlePool[(rectIdx + 3) % needlePool.length]],
            'horizontal', (a + n + s) % 2 === 1, cardSegs,
          );
        }
      }
    }
  }

  // Dense inner collar needle clusters around the trunk core so conifers never look hollow up close
  const coreCards = isLod1 ? 5 : 8;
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
      0.36, 0.84,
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

  const isLod1 = subdiv === 0;
  const rosetteCount = subdiv >= 2 ? 34 : subdiv === 1 ? 26 : 15;
  const leavesPerRosette = subdiv >= 2 ? 5 : subdiv === 1 ? 4 : 3;

  // Sub-lobe crown anchors break the sphere into natural bough clumps with interior branch glimpses
  const lobeCenters = [
    new Vector3(0.32, 0.10, 0.18),
    new Vector3(-0.30, 0.14, 0.24),
    new Vector3(0.08, -0.04, -0.34),
    new Vector3(0.0, 0.36, 0.04),
  ];

  for (let c = 0; c < rosetteCount; c++) {
    const yNorm = 1 - (c / Math.max(1, rosetteCount - 1)) * 1.54;
    const yClamped = Math.max(-0.56, Math.min(0.96, yNorm));
    const rHoriz = Math.sqrt(Math.max(0.05, 1 - yClamped * yClamped));
    const theta = c * 2.399963 + rand() * 0.42;
    const radDist = radius * (0.24 + rand() * 0.44);
    const lobe = lobeCenters[c % lobeCenters.length];

    const twigX = Math.cos(theta) * rHoriz * radDist + lobe.x * radius * 0.28;
    const twigY = yClamped * radius * 0.50 + lobe.y * radius * 0.26 + (rand() - 0.5) * radius * 0.12;
    const twigZ = Math.sin(theta) * rHoriz * radDist + lobe.z * radius * 0.28;
    const twigOrigin = new Vector3(twigX, twigY, twigZ);
    const radialNorm = Math.min(1, Math.hypot(twigX, twigY, twigZ) / Math.max(0.4, radius));
    const upShade = Math.max(0.48, Math.min(1.06, 0.64 + yClamped * 0.26 + radialNorm * 0.18));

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

      const leafLen = radius * (0.48 + rand() * 0.22) * (isLod1 ? 1.22 : 1.0);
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
        upShade * 0.66, upShade,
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

/**
 * LOD 2 far-distance conifer canopy proxy (~36-48 triangles total).
 * Uses layered PineNeedles001 spray cards so distant forests retain feathery conifer silhouettes
 * with minimal triangle count and zero branch-level shader overhead.
 */
export function createConiferLod2CanopyPrototype(
  name: string,
  species: 'pine' | 'spruce',
  scene: Scene,
  seed: number,
): Mesh {
  const rand = createSeededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Broadest, densest PineNeedles001 clusters keep solid green volume at long distance
  const widePool = [4, 2, 0, 7, 9, 3];
  const tiers = species === 'pine'
    ? [
        { y: 2.85, r: 3.75, cards: 4, tilt: -0.44, rollBase: 0.82 },
        { y: 5.15, r: 2.95, cards: 4, tilt: -0.34, rollBase: -0.82 },
        { y: 7.35, r: 2.15, cards: 3, tilt: 0.18, rollBase: 1.15 },
      ]
    : [
        { y: 1.85, r: 3.35, cards: 4, tilt: -0.48, rollBase: 0.86 },
        { y: 4.05, r: 2.55, cards: 4, tilt: -0.36, rollBase: -0.86 },
        { y: 6.35, r: 1.80, cards: 3, tilt: 0.20, rollBase: 1.18 },
      ];

  for (let t = 0; t < tiers.length; t++) {
    const tier = tiers[t];
    for (let c = 0; c < tier.cards; c++) {
      const ang = (c / tier.cards) * Math.PI * 2 + t * 0.72 + (rand() - 0.5) * 0.22;
      const dir = new Vector3(
        Math.cos(ang) * Math.cos(tier.tilt),
        Math.sin(tier.tilt),
        Math.sin(ang) * Math.cos(tier.tilt),
      ).normalize();
      const flatR = new Vector3(-Math.sin(ang), 0, Math.cos(ang)).normalize();
      const baseUp = Vector3.Cross(flatR, dir).normalize();
      const roll = c % 2 === 0 ? tier.rollBase : -tier.rollBase;
      const right = flatR.scale(Math.cos(roll)).add(baseUp.scale(Math.sin(roll))).normalize();
      const up = Vector3.Cross(right, dir).normalize();
      const uvRect = PINENEEDLES001_CLUSTER_UVS[widePool[(t * 4 + c) % widePool.length]];

      appendAtlasFoliageCard(
        positions,
        normals,
        uvs,
        colors,
        indices,
        new Vector3(-dir.x * 0.45, tier.y, -dir.z * 0.45),
        dir,
        right,
        up,
        tier.r,
        tier.r * 0.86,
        tier.r * 0.14,
        tier.r * 0.08,
        0.58 + t * 0.10,
        0.94 + t * 0.04,
        uvRect,
        'horizontal',
        (t + c) % 2 === 0,
        1,
      );
    }
  }

  // Two crossed vertical crown silhouette cards prevent conifers from collapsing edge-on at ground camera height
  for (let v = 0; v < 2; v++) {
    const ang = v * (Math.PI * 0.5) + 0.42;
    const dir = new Vector3(0, 1, 0);
    const right = new Vector3(Math.cos(ang), 0, Math.sin(ang));
    const up = new Vector3(-Math.sin(ang), 0, Math.cos(ang));
    const baseY = species === 'pine' ? 2.2 : 1.4;
    const crownH = species === 'pine' ? 6.4 : 5.9;
    const crownW = species === 'pine' ? 4.3 : 3.9;
    appendAtlasFoliageCard(
      positions,
      normals,
      uvs,
      colors,
      indices,
      new Vector3(0, baseY, 0),
      dir,
      right,
      up,
      crownH,
      crownW,
      0,
      0.06,
      0.56,
      0.92,
      PINENEEDLES001_CLUSTER_UVS[4],
      'vertical',
      v === 1,
      1,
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

/**
 * LOD 2 far-distance broadleaf canopy proxy (56 triangles total).
 * Uses 14 overlapping wide LeafSet001 cards forming a lush rounded oak crown silhouette.
 */
export function createBroadleafLod2CanopyPrototype(
  name: string,
  scene: Scene,
  seed: number,
): Mesh {
  const rand = createSeededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const broadPool = [0, 4, 2, 5, 0, 4, 2];
  const cardSpecs = [
    // Lower/mid outward volumetric perimeter cards (faced obliquely for horizontal thickness)
    { ang: 0.0, pitch: 0.16, y: 4.10, len: 3.9, roll: 0.65 },
    { ang: 1.05, pitch: -0.08, y: 4.35, len: 3.85, roll: -0.72 },
    { ang: 2.1, pitch: 0.22, y: 4.55, len: 3.75, roll: 0.78 },
    { ang: 3.15, pitch: 0.04, y: 4.20, len: 3.9, roll: -0.62 },
    { ang: 4.2, pitch: 0.26, y: 4.65, len: 3.7, roll: 0.72 },
    { ang: 5.25, pitch: -0.06, y: 4.35, len: 3.85, roll: -0.76 },
    // Crossed upright interior core blades so silhouette never thins out from low camera angles
    { ang: 0.45, pitch: 0.42, y: 4.50, len: 3.6, roll: 1.28 },
    { ang: 2.02, pitch: 0.44, y: 4.55, len: 3.6, roll: -1.28 },
    { ang: 3.59, pitch: 0.40, y: 4.50, len: 3.6, roll: 1.24 },
    { ang: 5.16, pitch: 0.45, y: 4.55, len: 3.6, roll: -1.24 },
    // Upper crown dome & top cap
    { ang: 0.85, pitch: 0.66, y: 5.25, len: 3.3, roll: 0.35 },
    { ang: 2.95, pitch: 0.68, y: 5.30, len: 3.3, roll: -0.40 },
    { ang: 5.05, pitch: 0.64, y: 5.25, len: 3.3, roll: 0.30 },
    { ang: 1.85, pitch: 0.82, y: 5.65, len: 3.1, roll: 0.15 },
  ];

  for (let i = 0; i < cardSpecs.length; i++) {
    const sp = cardSpecs[i];
    const ang = sp.ang + (rand() - 0.5) * 0.18;
    const dir = new Vector3(
      Math.cos(ang) * Math.cos(sp.pitch),
      Math.sin(sp.pitch),
      Math.sin(ang) * Math.cos(sp.pitch),
    ).normalize();
    const flatR = new Vector3(-Math.sin(ang), 0, Math.cos(ang)).normalize();
    const baseUp = Vector3.Cross(flatR, dir).normalize();
    const right = flatR.scale(Math.cos(sp.roll)).add(baseUp.scale(Math.sin(sp.roll))).normalize();
    const up = Vector3.Cross(right, dir).normalize();
    const uvRect = LEAFSET001_LEAF_UVS[broadPool[i % broadPool.length]];

    appendAtlasFoliageCard(
      positions,
      normals,
      uvs,
      colors,
      indices,
      new Vector3(-dir.x * 1.15, sp.y - dir.y * 0.65, -dir.z * 1.15),
      dir,
      right,
      up,
      sp.len,
      sp.len * 1.12,
      sp.len * 0.12,
      sp.len * 0.10,
      0.66,
      0.98,
      uvRect,
      'vertical',
      i % 2 === 0,
      1,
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

/**
 * Grounded multi-stemmed woodland shrub using LeafSet001 atlas sprays arranged in irregular
 * low arching shoots from soil level (y = 0) up to ~0.95m, with deep inner stem AO.
 */
export function createShrubPrototype(
  name: string,
  scene: Scene,
  seed: number,
  subdiv = 1,
): Mesh {
  const rand = createSeededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cardSegs = subdiv >= 2 ? 2 : 1;

  const shootCount = subdiv >= 2 ? 9 : 7;
  const leavesPerShoot = subdiv >= 2 ? 5 : 4;

  for (let s = 0; s < shootCount; s++) {
    const isInner = s < 3;
    const ang = (s / shootCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const shootReach = isInner ? 0.16 + rand() * 0.16 : 0.36 + rand() * 0.32;
    const shootTop = isInner ? 0.56 + rand() * 0.24 : 0.32 + rand() * 0.28;
    const baseOff = isInner ? 0.06 : 0.14;

    for (let l = 0; l < leavesPerShoot; l++) {
      const f = (l + 0.5) / leavesPerShoot;
      const sx = Math.cos(ang) * (baseOff + f * shootReach);
      const sy = 0.04 + f * shootTop;
      const sz = Math.sin(ang) * (baseOff + f * shootReach);

      const leafYaw = ang + (l % 2 === 0 ? 0.52 : -0.52) + (rand() - 0.5) * 0.42;
      const pitch = isInner ? 0.45 + rand() * 0.35 : 0.12 + (1 - f) * 0.28 + (rand() - 0.5) * 0.32;
      const dir = new Vector3(
        Math.cos(leafYaw) * Math.cos(pitch),
        Math.sin(pitch),
        Math.sin(leafYaw) * Math.cos(pitch),
      ).normalize();
      const flatR = new Vector3(-Math.sin(leafYaw), 0, Math.cos(leafYaw)).normalize();
      const baseUp = Vector3.Cross(flatR, dir).normalize();
      const roll = (rand() - 0.5) * 1.15;
      const right = flatR.scale(Math.cos(roll)).add(baseUp.scale(Math.sin(roll))).normalize();
      const up = Vector3.Cross(right, dir).normalize();

      const uvRect = LEAFSET001_LEAF_UVS[(s * 5 + l) % LEAFSET001_LEAF_UVS.length];
      const uvW = uvRect.u1 - uvRect.u0;
      const uvH = uvRect.v1 - uvRect.v0;
      const leafLen = 0.38 + rand() * 0.22;
      const leafW = leafLen * Math.max(0.58, (uvW / Math.max(0.1, uvH)) * 1.38);
      const shadeIn = 0.42 + f * 0.22;
      const shadeOut = 0.78 + f * 0.22;

      appendAtlasFoliageCard(
        positions, normals, uvs, colors, indices,
        new Vector3(sx, sy, sz), dir, right, up,
        leafLen, leafW, leafLen * 0.24, leafLen * 0.08,
        shadeIn, shadeOut,
        uvRect, 'vertical', (s + l) % 2 === 0, cardSegs,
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

/**
 * Weathered forest tree stump with fluted asymmetric root buttresses, jagged splintered top,
 * and pale exposed heartwood cut face contrast. Anchored cleanly at y = 0.
 */
export function createTreeStumpPrototype(
  name: string,
  scene: Scene,
  seed = 71,
  lowDetail = false,
): Mesh {
  const rand = createSeededRandom(seed);
  const parts: Mesh[] = [];
  const tess = lowDetail ? 7 : 10;
  const height = 0.72 + rand() * 0.34;
  const baseRad = 0.44 + rand() * 0.12;
  const leanX = (rand() - 0.5) * 0.08;
  const leanZ = (rand() - 0.5) * 0.08;

  // Main fluted barked stump cylinder
  const stumpBody = buildTaperedBarkBranch(
    `${name}_body`,
    [
      new Vector3(0, -0.14, 0),
      new Vector3(leanX * 0.3, height * 0.28, leanZ * 0.3),
      new Vector3(leanX * 0.7, height * 0.65, leanZ * 0.7),
      new Vector3(leanX, height, leanZ),
    ],
    [baseRad, baseRad * 0.72, baseRad * 0.60, baseRad * 0.54],
    tess,
    scene,
    0.46,
    0.04,
    {
      seed,
      fluteStrength: 0.14,
      twistRate: 0.42,
      aoBase: 0.44,
      aoTip: 0.84,
    },
  );

  // Recolor top cut-cap ring & splinter peak to warm pale heartwood for crisp cut-wood contrast
  const pos = stumpBody.getVerticesData(VertexBuffer.PositionKind)!;
  const col = stumpBody.getVerticesData(VertexBuffer.ColorKind)!;
  const cutY = height - 0.04;
  const jaggedDir = rand() * Math.PI * 2;
  for (let i = 0; i < pos.length; i += 3) {
    const vy = pos[i + 1];
    if (vy >= cutY) {
      const vx = pos[i] - leanX;
      const vz = pos[i + 2] - leanZ;
      const distR = Math.hypot(vx, vz);
      const ang = Math.atan2(vz, vx);
      // Splintered bevel slant + one jagged break peak
      const splinter = Math.max(0, Math.cos(ang - jaggedDir)) * 0.11 + Math.sin(ang * 3 + seed) * 0.028;
      pos[i + 1] = vy + splinter * (distR < 0.06 ? 1.35 : 0.75);
      const ci = (i / 3) * 4;
      const heartT = Math.max(0, 1 - distR / Math.max(0.15, baseRad * 0.58));
      const ring = 0.92 + 0.08 * Math.sin(distR * 44.0);
      col[ci] = (0.86 + heartT * 0.48) * ring;
      col[ci + 1] = (0.76 + heartT * 0.40) * ring;
      col[ci + 2] = (0.58 + heartT * 0.28) * ring;
    }
  }
  stumpBody.updateVerticesData(VertexBuffer.PositionKind, pos);
  stumpBody.updateVerticesData(VertexBuffer.ColorKind, col);
  stumpBody.createNormals(false);
  parts.push(stumpBody);

  // 3–4 spreading mossy surface roots anchoring stump to forest soil
  const rootCount = lowDetail ? 3 : 4;
  for (let r = 0; r < rootCount; r++) {
    const rAng = (r / rootCount) * Math.PI * 2 + (rand() - 0.5) * 0.65;
    const rLen = 0.72 + rand() * 0.42;
    const cosR = Math.cos(rAng);
    const sinR = Math.sin(rAng);
    parts.push(
      buildTaperedBarkBranch(
        `${name}_root_${r}`,
        [
          new Vector3(cosR * (baseRad * 0.45), 0.30, sinR * (baseRad * 0.45)),
          new Vector3(cosR * (rLen * 0.56), 0.08, sinR * (rLen * 0.56)),
          new Vector3(cosR * rLen, -0.09, sinR * rLen),
        ],
        [0.15, 0.09, 0.03],
        4,
        scene,
        0,
        0.04,
        { seed: seed + 55 + r * 17, collarFlare: 0.24, fluteStrength: 0.11, aoBase: 0.42, aoTip: 0.62 },
      ),
    );
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createFernPrototype(name: string, scene: Scene, segs = 5, seed = 101): Mesh {
  const rand = createSeededRandom(seed);
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const outerCount = 7;
  const innerCount = segs >= 4 ? 3 : 2;
  const totalFronds = outerCount + innerCount;
  let vertOffset = 0;

  for (let f = 0; f < totalFronds; f++) {
    const isInner = f >= outerCount;
    const tierIdx = isInner ? f - outerCount : f;
    const tierN = isInner ? innerCount : outerCount;
    const ang = (tierIdx / tierN) * Math.PI * 2 + (isInner ? 0.52 : 0) + (rand() - 0.5) * 0.28;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const sideX = -sinA;
    const sideZ = cosA;
    const frondLen = isInner
      ? 0.38 + rand() * 0.16
      : 0.60 + rand() * 0.30;
    const liftH = isInner
      ? 0.42 + rand() * 0.14
      : 0.28 + rand() * 0.16;
    const tiltRoll = (rand() - 0.5) * 0.22;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * frondLen;
      const y = isInner
        ? Math.sin(t * Math.PI * 0.58) * liftH + 0.04
        : Math.sin(t * Math.PI * 0.80) * liftH + 0.03;
      // Subtle pinna undulation along margin silhouette
      const pinnaWave = 1 + Math.sin(t * Math.PI * 7.0) * 0.09;
      const halfW = (Math.sin(Math.pow(t, 0.70) * Math.PI) * 0.175 + 0.012 * (1 - t)) * pinnaWave;
      const droop = halfW * 0.40;
      const cx = cosA * r;
      const cz = sinA * r;

      positions.push(cx - sideX * halfW, y - droop - tiltRoll * halfW, cz - sideZ * halfW);
      positions.push(cx, y + 0.022, cz);
      positions.push(cx + sideX * halfW, y - droop + tiltRoll * halfW, cz + sideZ * halfW);
      uvs.push(0, t, 0.5, t, 1, t);
      const shade = (isInner ? 0.52 : 0.42) + Math.pow(t, 0.82) * 0.58;
      colors.push(
        shade * 0.86, shade * 1.02, shade * 0.76, 1,
        shade * 0.94, shade * 1.06, shade * 0.82, 1,
        shade * 0.86, shade * 1.02, shade * 0.76, 1,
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

/**
 * Rebuilds deformed rock VertexData with clean box/triplanar-projected UVs (no icosphere polar pinch
 * or stretching seams) and optional crisp faceted face normals for chiseled granite/sedimentary strata.
 */
function finalizeRockGeometryWithTriplanarUVs(
  mesh: Mesh,
  pos: Float32Array | number[],
  colors: Float32Array,
  uvScale: number,
  flatFaceted: boolean,
): void {
  const idxData = mesh.getIndices()!;
  if (!flatFaceted) {
    // Smooth rock: compute vertex normals and project triplanar-blended continuous UVs per vertex
    const normals = new Float32Array(pos.length);
    VertexData.ComputeNormals(pos, idxData, normals);
    const uvs = new Float32Array((pos.length / 3) * 2);
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      const nx = Math.abs(normals[i]);
      const ny = Math.abs(normals[i + 1]);
      const nz = Math.abs(normals[i + 2]);
      const ui = (i / 3) * 2;
      if (ny >= nx && ny >= nz) {
        uvs[ui] = x * uvScale + 0.5;
        uvs[ui + 1] = z * uvScale + 0.5;
      } else if (nx >= nz) {
        uvs[ui] = z * uvScale + 0.5;
        uvs[ui + 1] = y * uvScale + 0.5;
      } else {
        uvs[ui] = x * uvScale + 0.5;
        uvs[ui + 1] = y * uvScale + 0.5;
      }
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals, false);
    mesh.setVerticesData(VertexBuffer.UVKind, uvs, false);
    mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
    return;
  }

  // Faceted granite/sedimentary rock: split per-triangle for sharp dihedral ridges + distortion-free box UVs
  const triCount = Math.floor(idxData.length / 3);
  const fPos = new Float32Array(triCount * 9);
  const fNorm = new Float32Array(triCount * 9);
  const fUv = new Float32Array(triCount * 6);
  const fCol = new Float32Array(triCount * 12);
  const fIdx = new Uint32Array(triCount * 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = idxData[t * 3];
    const i1 = idxData[t * 3 + 1];
    const i2 = idxData[t * 3 + 2];

    const ax = pos[i0 * 3];
    const ay = pos[i0 * 3 + 1];
    const az = pos[i0 * 3 + 2];
    const bx = pos[i1 * 3];
    const by = pos[i1 * 3 + 1];
    const bz = pos[i1 * 3 + 2];
    const cx = pos[i2 * 3];
    const cy = pos[i2 * 3 + 1];
    const cz = pos[i2 * 3 + 2];

    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    const anx = Math.abs(nx);
    const any = Math.abs(ny);
    const anz = Math.abs(nz);

    const triVerts = [i0, i1, i2];
    for (let k = 0; k < 3; k++) {
      const vi = triVerts[k];
      const dst = t * 3 + k;
      const px = pos[vi * 3];
      const py = pos[vi * 3 + 1];
      const pz = pos[vi * 3 + 2];

      fPos[dst * 3] = px;
      fPos[dst * 3 + 1] = py;
      fPos[dst * 3 + 2] = pz;

      fNorm[dst * 3] = nx;
      fNorm[dst * 3 + 1] = ny;
      fNorm[dst * 3 + 2] = nz;

      if (any >= anx && any >= anz) {
        fUv[dst * 2] = px * uvScale + 0.5;
        fUv[dst * 2 + 1] = pz * uvScale + 0.5;
      } else if (anx >= anz) {
        fUv[dst * 2] = pz * uvScale + 0.5;
        fUv[dst * 2 + 1] = py * uvScale + 0.5;
      } else {
        fUv[dst * 2] = px * uvScale + 0.5;
        fUv[dst * 2 + 1] = py * uvScale + 0.5;
      }

      fCol[dst * 4] = colors[vi * 4];
      fCol[dst * 4 + 1] = colors[vi * 4 + 1];
      fCol[dst * 4 + 2] = colors[vi * 4 + 2];
      fCol[dst * 4 + 3] = colors[vi * 4 + 3];
      fIdx[dst] = dst;
    }
  }

  const vd = new VertexData();
  vd.positions = fPos;
  vd.normals = fNorm;
  vd.uvs = fUv;
  vd.colors = fCol;
  vd.indices = fIdx;
  vd.applyToMesh(mesh, false);
}

export function createAngularGranitePrototype(
  name: string,
  scene: Scene,
  seed: number,
  subdiv = 2,
): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions: Math.max(2, subdiv) }, scene);
  const rand = createSeededRandom(Math.round(seed * 1000) + 17);
  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
  for (let p = 0; p < 12; p++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    planes.push({
      nx: Math.sin(phi) * Math.cos(theta),
      ny: Math.cos(phi),
      nz: Math.sin(phi) * Math.sin(theta),
      d: 0.56 + rand() * 0.28,
    });
  }

  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    let minMargin = 1.0;
    for (const pl of planes) {
      const proj = x * pl.nx + y * pl.ny + z * pl.nz;
      if (proj > pl.d) {
        const push = (proj - pl.d) * 0.94;
        x -= pl.nx * push;
        y -= pl.ny * push;
        z -= pl.nz * push;
        minMargin = Math.min(minMargin, Math.abs(proj - pl.d));
      }
    }
    const crag = rockNoise3(x, y, z, seed) * 0.14;
    x *= 1.08 + crag;
    y *= (y < -0.08 ? 0.44 : 0.92) + crag * 0.55;
    z *= 0.94 + crag * 0.8;
    pos[i] = x;
    pos[i + 1] = y;
    pos[i + 2] = z;

    const baseT = Math.max(0, Math.min(1, (y + 0.45) / 1.35));
    const moss = Math.max(0, 1 - baseT * 1.9) * (0.55 + 0.45 * hash3(x, y, z, seed));
    const ridgeBoost = Math.min(0.14, minMargin * 0.18);
    const ci = (i / 3) * 4;
    colors[ci] = (0.50 + baseT * 0.46 + ridgeBoost) * (1 - moss * 0.26);
    colors[ci + 1] = (0.50 + baseT * 0.45 + ridgeBoost) * (1 + moss * 0.14);
    colors[ci + 2] = (0.48 + baseT * 0.44 + ridgeBoost) * (1 - moss * 0.34);
    colors[ci + 3] = 1.0;
  }

  finalizeRockGeometryWithTriplanarUVs(mesh, pos, colors, 0.55, true);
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
  const rand = createSeededRandom(Math.round(seed * 913) + 7);
  const stretchX = 1.18 + rand() * 0.28;
  const stretchZ = 0.84 + rand() * 0.24;
  const skew = (rand() - 0.5) * 0.24;

  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];
    const smooth = rockNoise3(x * 0.75, y * 0.75, z * 0.75, seed) * 0.16;
    x = x * (stretchX + smooth) + y * skew;
    y *= (y < 0 ? 0.36 : 0.68) * (0.94 + smooth * 0.45);
    z *= stretchZ - smooth * 0.38;
    pos[i] = x;
    pos[i + 1] = y;
    pos[i + 2] = z;

    const ci = (i / 3) * 4;
    const damp = Math.max(0, Math.min(1, (y + 0.22) / 0.58));
    const tone = 0.50 + damp * 0.46;
    colors[ci] = tone * 0.98;
    colors[ci + 1] = tone * 0.96;
    colors[ci + 2] = tone * 0.92;
    colors[ci + 3] = 1.0;
  }
  finalizeRockGeometryWithTriplanarUVs(mesh, pos, colors, 0.72, false);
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
    // Stepped geological strata shelves + vertical joint cleavage
    const strataQuant = Math.round(y * 5.0) / 5.0;
    const shelfLedge = Math.sin(strataQuant * 12.0 + seed) * 0.16 + Math.cos(y * 19.0 + seed) * 0.05;
    const cleft = Math.abs(Math.sin(x * 2.8 - z * 2.4 + seed)) < 0.18 ? -0.18 : 0.05;
    const radScale = 1.14 + shelfLedge + cleft + rockNoise3(x, y, z, seed) * 0.09;
    x *= radScale;
    y = (y * 0.72 + strataQuant * 0.28) * (y < 0 ? 0.44 : 0.78);
    z *= radScale * 0.86;
    pos[i] = x;
    pos[i + 1] = y;
    pos[i + 2] = z;

    const ci = (i / 3) * 4;
    const band = 0.74 + Math.sin(y * 13.0 + seed) * 0.18;
    const baseAO = 0.50 + Math.max(0, Math.min(1, (y + 0.4) / 1.1)) * 0.46;
    colors[ci] = baseAO * band * 1.04;
    colors[ci + 1] = baseAO * band * 0.96;
    colors[ci + 2] = baseAO * band * 0.86;
    colors[ci + 3] = 1.0;
  }
  finalizeRockGeometryWithTriplanarUVs(mesh, pos, colors, 0.58, true);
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
    const fissure = Math.abs(Math.sin(x * 3.6 - z * 3.1 + seed)) * 0.19;
    const scale = 0.92 + n1 * 0.26 - fissure;
    const nx = x * scale * 1.12;
    const ny = y * scale * (y < -0.05 ? 0.44 : 0.90);
    const nz = z * scale * 0.92;
    pos[i] = nx;
    pos[i + 1] = ny;
    pos[i + 2] = nz;

    const ci = (i / 3) * 4;
    const upMoss = Math.max(0, Math.min(1, ny * 1.45 + n1 * 0.75 - fissure * 0.8));
    const creviceAO = Math.max(0.72, 1.0 - fissure * 1.15);
    const baseAO = (0.46 + Math.max(0, Math.min(1, (ny + 0.45) / 1.3)) * 0.50) * creviceAO;
    colors[ci] = baseAO * (1 - upMoss * 0.30);
    colors[ci + 1] = baseAO * (1 + upMoss * 0.15);
    colors[ci + 2] = baseAO * (1 - upMoss * 0.38);
    colors[ci + 3] = 1.0;
  }
  finalizeRockGeometryWithTriplanarUVs(mesh, pos, colors, 0.52, false);
  mesh.isVisible = false;
  return mesh;
}

export function createCobblePrototype(name: string, scene: Scene, seed: number, subdiv = 2): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.36, subdivisions: subdiv }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    const n = (fbm2(x * 2.5 + seed, z * 2.5 - y * 1.8, 2) - 0.5) * 0.38;
    pos[i] = x * (1.22 + n);
    pos[i + 1] = y * (y < 0 ? 0.38 : 0.64);
    pos[i + 2] = z * (0.94 - n * 0.5);
    const ci = (i / 3) * 4;
    const shade = 0.62 + Math.max(0, Math.min(1, (pos[i + 1] + 0.15) / 0.38)) * 0.36;
    colors[ci] = shade * 0.98;
    colors[ci + 1] = shade * 0.96;
    colors[ci + 2] = shade * 0.92;
    colors[ci + 3] = 1.0;
  }
  finalizeRockGeometryWithTriplanarUVs(mesh, pos, colors, 1.35, false);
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
