import {
  Color3,
  InstancedMesh,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { VegetationWindPlugin, WindUniformState } from './VegetationWindPlugin';
import { CloudShadowPlugin, CloudShadowUniformState } from './CloudShadowPlugin';
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

export interface VegetationResult {
  root: TransformNode;
  colliders: ObstacleCollider[];
  swayingFoliage: TransformNode[];
  dispose: () => void;
}

function createSeededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function rockNoise3(x: number, y: number, z: number, seed: number): number {
  const s1 = Math.sin(x * 2.7 + y * 3.1 + seed) * Math.cos(z * 2.9 - y * 1.8 + seed * 0.7);
  const s2 = Math.sin(x * 6.1 - z * 5.4 + seed * 1.3) * Math.cos(y * 5.7 + x * 2.3);
  const s3 = Math.cos(z * 11.3 + y * 9.8 - x * 8.1 + seed * 2.1);
  return s1 * 0.55 + s2 * 0.3 + s3 * 0.15;
}

/**
 * Builds an organic tapered 3D tube along a spine path with optional root-buttress flare,
 * bark-aligned UVs, and vertex-color ambient occlusion near ground contact.
 */
function buildTaperedBarkBranch(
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
    // Subtle dark AO near ground root flare & upper junction
    const ao = 0.62 + Math.min(1, t * 2.4) * 0.38;

    for (let c = 0; c <= tessellation; c++) {
      const ang = (c / tessellation) * Math.PI * 2;
      const lobe = flareAmt > 0.001 ? 1 + Math.sin(ang * 4.0 + 0.6) * flareAmt : 1.0;
      const rad = baseRad * lobe;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      const vx = p.x + (right.x * cosA + fwd.x * sinA) * rad;
      const vy = p.y + (right.y * cosA + fwd.y * sinA) * rad;
      const vz = p.z + (right.z * cosA + fwd.z * sinA) * rad;

      positions.push(vx, vy, vz);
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

  // Cap top tip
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

/**
 * Builds an articulated 3D broadleaf oak/birch trunk with flared root collar + 3 forked scaffold limbs.
 */
function createBroadleafTrunkPrototype(
  name: string,
  scene: Scene,
  mat: PBRMaterial,
  seed: number,
  isSoftwareGl: boolean,
): Mesh {
  const rand = createSeededRandom(seed);
  const tess = isSoftwareGl ? 7 : 9;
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
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

/**
 * Builds an organic tapered conifer trunk with subtle sweep + lower stub branches.
 */
function createConiferTrunkPrototype(
  name: string,
  height: number,
  baseRad: number,
  scene: Scene,
  mat: PBRMaterial,
  seed: number,
  isSoftwareGl: boolean,
): Mesh {
  const rand = createSeededRandom(seed);
  const tess = isSoftwareGl ? 6 : 8;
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
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Builds a true 3D volumetric conifer bough whorl from sculpted drooping 3D needle cushions
 * arranged radially around the trunk (never flat crossed cards).
 */
function createConiferVolumetricWhorlPrototype(
  name: string,
  radius: number,
  thickness: number,
  droop: number,
  armCount: number,
  scene: Scene,
  mat: PBRMaterial,
  seed: number,
  subdiv: number,
): Mesh {
  const rand = createSeededRandom(seed);
  const parts: Mesh[] = [];

  for (let a = 0; a < armCount; a++) {
    const ang = (a / armCount) * Math.PI * 2 + (rand() - 0.5) * 0.24;
    const armReach = radius * (0.86 + rand() * 0.26);
    const bough = MeshBuilder.CreateIcoSphere(
      `${name}_arm_${a}`,
      { radius: 0.5, subdivisions: subdiv },
      scene,
    );

    const pos = bough.getVerticesData(VertexBuffer.PositionKind)!;
    const colors = new Float32Array((pos.length / 3) * 4);
    for (let i = 0; i < pos.length; i += 3) {
      let lx = pos[i];
      let ly = pos[i + 1];
      let lz = pos[i + 2];

      // Elongate radially into tapered 3D spruce/pine bough frond with sculpted needle tufts
      const tipT = Math.max(0, Math.min(1, lz + 0.5));
      const widthTaper = 0.48 + (1 - tipT * 0.72) * 0.62;
      const tuft =
        Math.sin(lx * 13.0 + lz * 11.0 + a) * 0.08 +
        Math.cos(lz * 17.0 - ly * 12.0 + seed) * 0.06;

      lx *= radius * 0.52 * widthTaper * (1 + tuft);
      ly = ly * thickness * (1 - tipT * 0.35 + tuft * 0.6) - Math.pow(tipT, 1.5) * droop;
      lz = (lz + 0.42) * armReach * 0.92;

      pos[i] = lx;
      pos[i + 1] = ly;
      pos[i + 2] = lz;

      // Natural interior & underside AO + sunlit upper needle tips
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

  // Central inner needle core bridging bough base cleanly to trunk
  const core = MeshBuilder.CreateIcoSphere(
    `${name}_core`,
    { radius: radius * 0.48, subdivisions: Math.max(1, subdiv) },
    scene,
  );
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
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

/**
 * Builds a true 3D multi-lobed broadleaf foliage cluster with leaf-tuft silhouette perturbation
 * and baked interior/underside ambient occlusion (no flat crossed billboards).
 */
function createBroadleafVolumetricClusterPrototype(
  name: string,
  radius: number,
  scene: Scene,
  mat: PBRMaterial,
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
    const lobe = MeshBuilder.CreateIcoSphere(
      `${name}_lobe_${l}`,
      { radius: radius * lb.s * 0.62, subdivisions: subdiv },
      scene,
    );
    const pos = lobe.getVerticesData(VertexBuffer.PositionKind)!;
    const colors = new Float32Array((pos.length / 3) * 4);
    for (let i = 0; i < pos.length; i += 3) {
      const vx = pos[i];
      const vy = pos[i + 1];
      const vz = pos[i + 2];
      const tuft =
        1 +
        0.18 * Math.sin(vx * 5.2 + seed + l) * Math.cos(vz * 4.8 - vy * 4.1) +
        0.09 * (rand() - 0.5);

      const wx = vx * tuft + lb.x * radius * 0.72;
      const wy = vy * tuft * 0.84 + lb.y * radius * 0.68;
      const wz = vz * tuft + lb.z * radius * 0.72;
      pos[i] = wx;
      pos[i + 1] = wy;
      pos[i + 2] = wz;

      // Volumetric crown shading: deep shaded bottom/core -> crisp sunlit upper canopy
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
  merged.material = mat;
  merged.isVisible = false;
  return merged;
}

/**
 * Builds a 3D arching woodland fern rosette from curved, tapered, pinnate 3D fronds (no flat cards).
 */
function createFernPrototype(name: string, scene: Scene, mat: PBRMaterial): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const frondCount = 7;
  const segs = 5;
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

      // Left edge, mid-rib, right edge (V-shaped 3D leaf cross section)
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
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Angular Granite Boulder: subdivided icosahedron sculpted via Voronoi fracture cleavage planes
 * with crisp mineral facets, natural stone variation, and darker mossy base contact AO.
 */
function createAngularGranitePrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions: 2 }, scene);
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

    // Clip/flatten against cleavage planes to produce authentic angular fractured faces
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

    // Ground-contact dampness & subtle olive moss stain near base, lighter weathered granite crest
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
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Rounded River Stone: smooth water-worn asymmetrical cobble with flattened bed face and mineral tint.
 */
function createRiverStonePrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.62, subdivisions: 2 }, scene);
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
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Fractured Sedimentary Outcrop: multi-tiered horizontal strata with stepped ledges & vertical clefts.
 */
function createFracturedSedimentaryPrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 0.95, subdivisions: 3 }, scene);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i];
    let y = pos[i + 1];
    let z = pos[i + 2];

    // Quantize / step height into stratified sedimentary rock layers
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
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

/**
 * Weathered Mossy Woodland Boulder: craggy multi-octave monolith with mossy upper shoulder & embedded base.
 */
function createWeatheredBoulderPrototype(name: string, scene: Scene, mat: PBRMaterial, seed: number): Mesh {
  const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions: 3 }, scene);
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
  mesh.material = mat;
  mesh.isVisible = false;
  return mesh;
}

export function buildForestVegetation(
  track: GeneratedTrack,
  scene: Scene,
  assets: AssetManager,
  shadowGenerator: ShadowGenerator | null,
  quality: GraphicsQuality,
  isSoftwareGl: boolean,
  sharedWind: WindUniformState,
  cloudShadow?: CloudShadowUniformState,
): VegetationResult {
  const root = new TransformNode('forestVegetation', scene);
  const baseMeshes: Mesh[] = [];
  const instances: InstancedMesh[] = [];
  const mats: PBRMaterial[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(7731);

  const densityScale = isSoftwareGl
    ? 0.68
    : quality === 'low'
      ? 0.62
      : quality === 'medium'
        ? 0.88
        : quality === 'ultra'
          ? 1.28
          : 1.0;
  const clusterSubdiv = isSoftwareGl || quality === 'low' ? 1 : 2;
  const boughArms = isSoftwareGl ? 5 : 6;

  // PBR Materials with GPU Wind Sway & Leaf Flutter
  const barkMat = assets.createPBRMaterial('barkMat', {
    albedoTex: assets.barkAlbedo,
    bumpTex: assets.barkNormal,
    color: new Color3(0.95, 0.92, 0.88),
    roughness: 0.92,
    metallic: 0.0,
  });
  new VegetationWindPlugin(barkMat, sharedWind, {
    swayAmplitude: 0.048,
    heightOrigin: 0.0,
    flutterFreq: 1.4,
  });

  const foliageBounce = new Color3(0.035, 0.055, 0.025);

  // Volumetric 3D needle & leaf materials shaded with baked vertex AO + natural chlorophyll tones
  const pineNeedleMat = assets.createPBRMaterial('pineNeedleVolMat', {
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.26, 0.42, 0.24),
    emissive: foliageBounce,
    roughness: 0.82,
    metallic: 0.0,
  });
  new VegetationWindPlugin(pineNeedleMat, sharedWind, {
    swayAmplitude: 0.2,
    heightOrigin: -0.6,
    flutterFreq: 3.4,
  });

  const spruceNeedleMat = assets.createPBRMaterial('spruceNeedleVolMat', {
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.22, 0.37, 0.26),
    emissive: foliageBounce,
    roughness: 0.84,
    metallic: 0.0,
  });
  new VegetationWindPlugin(spruceNeedleMat, sharedWind, {
    swayAmplitude: 0.22,
    heightOrigin: -0.6,
    flutterFreq: 3.8,
  });

  const broadleafMat = assets.createPBRMaterial('broadleafVolMat', {
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.36, 0.52, 0.25),
    emissive: foliageBounce,
    roughness: 0.78,
    metallic: 0.0,
  });
  new VegetationWindPlugin(broadleafMat, sharedWind, {
    swayAmplitude: 0.24,
    heightOrigin: -0.8,
    flutterFreq: 4.5,
  });

  const broadleafWarmMat = assets.createPBRMaterial('broadleafWarmVolMat', {
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.48, 0.52, 0.24),
    emissive: foliageBounce,
    roughness: 0.78,
    metallic: 0.0,
  });
  new VegetationWindPlugin(broadleafWarmMat, sharedWind, {
    swayAmplitude: 0.24,
    heightOrigin: -0.8,
    flutterFreq: 4.5,
  });

  const fernMat = assets.createPBRMaterial('fern3DMat', {
    albedoTex: assets.terrainAlbedo,
    color: new Color3(0.18, 0.30, 0.12),
    emissive: new Color3(0.0, 0.0, 0.0),
    roughness: 0.88,
    metallic: 0.0,
    backFaceCulling: false,
  });
  new VegetationWindPlugin(fernMat, sharedWind, {
    swayAmplitude: 0.3,
    heightOrigin: 0.0,
    flutterFreq: 5.0,
  });

  const rockMat = assets.createPBRMaterial('rockPBRMat', {
    albedoTex: assets.rockAlbedo,
    bumpTex: assets.rockNormal,
    color: new Color3(0.92, 0.9, 0.87),
    roughness: 0.88,
    metallic: 0.03,
  });

  const flowerMat = assets.createPBRMaterial('wildflowerMat', {
    color: new Color3(0.88, 0.78, 0.36),
    roughness: 0.65,
    metallic: 0.0,
  });

  const fenceWoodMat = assets.createPBRMaterial('fenceWoodPBRMat', {
    albedoTex: assets.woodAlbedo,
    bumpTex: assets.woodNormal,
    color: new Color3(0.72, 0.66, 0.58),
    roughness: 0.86,
    metallic: 0.02,
  });

  mats.push(
    barkMat,
    pineNeedleMat,
    spruceNeedleMat,
    broadleafMat,
    broadleafWarmMat,
    fernMat,
    rockMat,
    flowerMat,
    fenceWoodMat,
  );

  if (cloudShadow) {
    for (const mat of [
      barkMat,
      pineNeedleMat,
      spruceNeedleMat,
      broadleafMat,
      broadleafWarmMat,
      fernMat,
      rockMat,
      fenceWoodMat,
    ]) {
      new CloudShadowPlugin(mat, cloudShadow, 0.85);
    }
  }

  // --- Master 3D Geometry Prototypes ---
  const pineTrunkProto = createConiferTrunkPrototype('proto_pineTrunk', 8.8, 0.42, scene, barkMat, 101, isSoftwareGl);
  const spruceTrunkProto = createConiferTrunkPrototype('proto_spruceTrunk', 7.4, 0.36, scene, barkMat, 202, isSoftwareGl);
  baseMeshes.push(pineTrunkProto, spruceTrunkProto);

  const pineBoughLower = createConiferVolumetricWhorlPrototype(
    'proto_pineBLow',
    3.2,
    1.05,
    0.48,
    boughArms + 1,
    scene,
    pineNeedleMat,
    303,
    clusterSubdiv,
  );
  const pineBoughMid = createConiferVolumetricWhorlPrototype(
    'proto_pineBMid',
    2.45,
    0.92,
    0.38,
    boughArms,
    scene,
    pineNeedleMat,
    404,
    clusterSubdiv,
  );
  const pineBoughTop = createConiferVolumetricWhorlPrototype(
    'proto_pineBTop',
    1.55,
    0.85,
    0.26,
    5,
    scene,
    pineNeedleMat,
    505,
    1,
  );
  const spruceBough = createConiferVolumetricWhorlPrototype(
    'proto_spruceB',
    2.75,
    1.0,
    0.58,
    boughArms + 1,
    scene,
    spruceNeedleMat,
    606,
    clusterSubdiv,
  );
  baseMeshes.push(pineBoughLower, pineBoughMid, pineBoughTop, spruceBough);

  const oakTrunkProtoA = createBroadleafTrunkPrototype('proto_oakTrunkA', scene, barkMat, 707, isSoftwareGl);
  const oakTrunkProtoB = createBroadleafTrunkPrototype('proto_oakTrunkB', scene, barkMat, 808, isSoftwareGl);
  const oakCrownProto = createBroadleafVolumetricClusterPrototype(
    'proto_oakCrown',
    2.15,
    scene,
    broadleafMat,
    909,
    clusterSubdiv,
  );
  const oakCrownWarmProto = createBroadleafVolumetricClusterPrototype(
    'proto_oakCrownWarm',
    2.05,
    scene,
    broadleafWarmMat,
    919,
    clusterSubdiv,
  );
  const shrubProto = createBroadleafVolumetricClusterPrototype(
    'proto_shrub',
    0.85,
    scene,
    broadleafMat,
    1010,
    1,
  );
  baseMeshes.push(oakTrunkProtoA, oakTrunkProtoB, oakCrownProto, oakCrownWarmProto, shrubProto);

  const fernProto = createFernPrototype('proto_fern', scene, fernMat);
  const flowerProto = MeshBuilder.CreatePolyhedron('proto_flower', { type: 1, size: 0.1 }, scene);
  flowerProto.material = flowerMat;
  flowerProto.isVisible = false;
  baseMeshes.push(fernProto, flowerProto);

  const graniteProto = createAngularGranitePrototype('proto_granite', scene, rockMat, 1.7);
  const riverStoneProto = createRiverStonePrototype('proto_riverStone', scene, rockMat, 3.1);
  const sedimentaryProto = createFracturedSedimentaryPrototype('proto_sedimentary', scene, rockMat, 4.8);
  const boulderProto = createWeatheredBoulderPrototype('proto_boulder', scene, rockMat, 5.3);
  baseMeshes.push(graniteProto, riverStoneProto, sedimentaryProto, boulderProto);

  // Curved organic fallen log & gnarled exposed roots
  const logProto = buildTaperedBarkBranch(
    'proto_log',
    [
      new Vector3(0, -2.5, 0),
      new Vector3(0.08, -0.8, 0.04),
      new Vector3(-0.04, 0.8, -0.05),
      new Vector3(0.05, 2.4, 0.02),
    ],
    [0.34, 0.3, 0.27, 0.22],
    8,
    scene,
  );
  logProto.material = barkMat;
  logProto.isVisible = false;

  const rootProto = buildTaperedBarkBranch(
    'proto_root',
    [
      new Vector3(0, 0, 0),
      new Vector3(0.12, 0.65, 0.06),
      new Vector3(0.02, 1.35, -0.08),
      new Vector3(-0.05, 1.95, 0.03),
    ],
    [0.19, 0.14, 0.09, 0.04],
    7,
    scene,
  );
  rootProto.material = barkMat;
  rootProto.isVisible = false;

  const postProto = MeshBuilder.CreateCylinder(
    'proto_fencePost',
    { diameterTop: 0.2, diameterBottom: 0.24, height: 1.05, tessellation: 8 },
    scene,
  );
  postProto.material = fenceWoodMat;
  postProto.isVisible = false;

  const railProto = MeshBuilder.CreateBox(
    'proto_fenceRail',
    { width: 0.11, height: 0.15, depth: 3.85 },
    scene,
  );
  railProto.material = fenceWoodMat;
  railProto.isVisible = false;

  baseMeshes.push(logProto, rootProto, postProto, railProto);

  const addInst = (proto: Mesh, name: string, castShadow = false): InstancedMesh => {
    const inst = proto.createInstance(name);
    inst.parent = root;
    instances.push(inst);
    if (castShadow && shadowGenerator && !isSoftwareGl && quality !== 'low') {
      shadowGenerator.addShadowCaster(inst, false);
    }
    return inst;
  };

  const spawnTallPine = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(pineTrunkProto, `pineT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;

    const heights = [2.45, 3.4, 4.3, 5.2, 6.1, 7.0, 7.9, 8.6];
    const protos = [
      pineBoughLower,
      pineBoughLower,
      pineBoughLower,
      pineBoughMid,
      pineBoughMid,
      pineBoughMid,
      pineBoughTop,
      pineBoughTop,
    ];
    const scales = [1.08, 0.96, 0.85, 0.92, 0.78, 0.65, 0.72, 0.45];
    for (let t = 0; t < heights.length; t++) {
      const b = addInst(protos[t], `pineB_${idx}_${t}`, t < 3);
      b.position.set(x, y + heights[t] * scale, z);
      b.scaling.set(scale * scales[t], scale * scales[t] * 1.15, scale * scales[t]);
      b.rotation.y = rotY + t * 0.92;
    }
  };

  const spawnSpruce = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunk = addInst(spruceTrunkProto, `spruceT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;

    for (let t = 0; t < 7; t++) {
      const b = addInst(t >= 5 ? pineBoughTop : spruceBough, `spruceB_${idx}_${t}`, t < 3);
      const s = (1.12 - t * 0.13) * scale;
      b.position.set(x, y + (1.55 + t * 0.95) * scale, z);
      b.scaling.set(s, s * 1.15, s);
      b.rotation.y = rotY + t * 1.08;
    }
  };

  const spawnBroadleaf = (x: number, y: number, z: number, scale: number, rotY: number, idx: number) => {
    const trunkProto = idx % 2 === 0 ? oakTrunkProtoA : oakTrunkProtoB;
    const crownProto = idx % 5 === 0 ? oakCrownWarmProto : oakCrownProto;

    const trunk = addInst(trunkProto, `oakT_${idx}`, true);
    trunk.position.set(x, y, z);
    trunk.scaling.set(scale, scale, scale);
    trunk.rotation.y = rotY;

    const mainCrown = addInst(crownProto, `oakC_${idx}`, true);
    mainCrown.position.set(x, y + 4.95 * scale, z);
    mainCrown.scaling.set(scale * 1.08, scale * 0.96, scale * 1.08);
    mainCrown.rotation.y = rotY;

    for (let c = 0; c < 3; c++) {
      const sub = addInst(crownProto, `oakSub_${idx}_${c}`, false);
      const ang = rotY + c * 2.1 + 0.4;
      sub.position.set(
        x + Math.cos(ang) * 1.45 * scale,
        y + (4.15 + (c % 2) * 0.55) * scale,
        z + Math.sin(ang) * 1.45 * scale,
      );
      sub.scaling.set(scale * 0.72, scale * 0.68, scale * 0.72);
      sub.rotation.y = ang;
    }
  };

  // --- 1. Organic Tree Groves (Pine, Spruce, Broadleaf, Saplings) ---
  const placedTreeCoords: Array<{ x: number; z: number }> = [];
  const totalTrees = Math.round(205 * densityScale);
  let treeIdx = 0;

  for (let attempt = 0; attempt < totalTrees * 6 && treeIdx < totalTrees; attempt++) {
    let x: number;
    let z: number;
    if (treeIdx < totalTrees * 0.68) {
      const s = track.sampleAtDistance(rand() * track.totalLength);
      const side = rand() < 0.5 ? -1 : 1;
      const lat = side * (s.width * 0.5 + 5.2 + rand() * 34);
      x = s.position.x + s.flatRight.x * lat;
      z = s.position.z + s.flatRight.z * lat;
    } else {
      x = -168 + rand() * 370;
      z = -148 + rand() * 385;
    }

    if (z > 113 && z < 137 && x > 95 && x < 185) continue;

    const closest = track.findClosestSample(x, z);
    const absLat = Math.abs(closest.lateralOffset);
    const minClearance = closest.sample.width * 0.5 + 4.8;
    if (absLat < minClearance) continue;

    let tooClose = false;
    for (let k = 0; k < placedTreeCoords.length; k++) {
      const dx = x - placedTreeCoords[k].x;
      const dz = z - placedTreeCoords[k].z;
      if (dx * dx + dz * dz < 30) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const y = track.getSurroundingTerrainHeight(x, z, closest.sample, absLat, closest.sample.width * 0.5);
    if (y < 0.55) continue;

    placedTreeCoords.push({ x, z });
    const scale = 0.74 + rand() * 0.66;
    const rotY = rand() * Math.PI * 2;
    const roll = rand();

    if (roll < 0.44) {
      spawnTallPine(x, y, z, scale, rotY, treeIdx);
    } else if (roll < 0.7) {
      spawnSpruce(x, y, z, scale, rotY, treeIdx);
    } else {
      spawnBroadleaf(x, y, z, scale, rotY, treeIdx);
    }

    if (absLat < closest.sample.width * 0.5 + 16) {
      colliders.push({ x, y, z, radius: 0.58 * scale, height: 5.0, kind: 'tree' });
    }

    // Organic understory cluster around tree base (ferns, exposed flared roots)
    if (rand() < 0.72) {
      const fx = x + (rand() - 0.5) * 3.8;
      const fz = z + (rand() - 0.5) * 3.8;
      const fc = track.findClosestSample(fx, fz);
      if (Math.abs(fc.lateralOffset) > fc.sample.width * 0.5 + 2.3) {
        const fy = track.getSurroundingTerrainHeight(fx, fz);
        const fern = addInst(fernProto, `fern_t_${treeIdx}`, false);
        const fs = 0.8 + rand() * 0.75;
        fern.position.set(fx, fy - 0.02, fz);
        fern.scaling.set(fs, fs, fs);
        fern.rotation.y = rand() * Math.PI * 2;
      }
    }

    if (rand() < 0.42) {
      const rAng = rand() * Math.PI * 2;
      const exposedRoot = addInst(rootProto, `root_${treeIdx}`, false);
      exposedRoot.position.set(x + Math.cos(rAng) * 0.35, y + 0.06, z + Math.sin(rAng) * 0.35);
      exposedRoot.rotation.y = -rAng;
      exposedRoot.rotation.z = 1.32;
    }

    treeIdx++;
  }

  // --- 2. Dense 3D Understory Cover: Volumetric Shrubs, Arched Ferns & Wildflowers ---
  const shrubCount = Math.round(145 * densityScale);
  for (let i = 0; i < shrubCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 2.3 + rand() * 9.5);
    const sx = s.position.x + s.flatRight.x * lat;
    const sz = s.position.z + s.flatRight.z * lat;
    const sy = track.getSurroundingTerrainHeight(sx, sz);
    if (sy < 0.45) continue;

    const sh = addInst(shrubProto, `shrub_${i}`, false);
    const ss = 0.65 + rand() * 0.85;
    sh.position.set(sx, sy + 0.25 * ss, sz);
    sh.scaling.set(ss, ss * 0.75, ss);
    sh.rotation.y = rand() * Math.PI * 2;
  }

  const fernCoverCount = Math.round(220 * densityScale);
  for (let i = 0; i < fernCoverCount; i++) {
    const s = track.sampleAtDistance(rand() * track.totalLength);
    if (s.isBridge) continue;
    const side = rand() > 0.5 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 1.55 + rand() * 11.5);
    const gx = s.position.x + s.flatRight.x * lat;
    const gz = s.position.z + s.flatRight.z * lat;
    const gy = track.getSurroundingTerrainHeight(gx, gz);
    if (gy < 0.45) continue;

    const inst = addInst(fernProto, `fernCover_${i}`, false);
    const gs = 0.78 + rand() * 0.85;
    inst.position.set(gx, gy - 0.02, gz);
    inst.scaling.set(gs, gs, gs);
    inst.rotation.y = rand() * Math.PI * 2;

    if (rand() < 0.22) {
      const fl = addInst(flowerProto, `flower_${i}`, false);
      fl.position.set(gx + (rand() - 0.5) * 0.45, gy + 0.34 * gs, gz + (rand() - 0.5) * 0.45);
    }
  }

  // --- 3. Geological Rocks, Boulders, River Stones & Embedded Gravel Clusters ---
  const rockCount = Math.round(185 * densityScale);
  for (let i = 0; i < rockCount; i++) {
    const nearRocky = i < rockCount * 0.4;
    const nearCreek = i >= rockCount * 0.4 && i < rockCount * 0.56;
    let rx: number;
    let rz: number;
    let ry: number;
    let lat = 10;
    let halfW = 5;

    if (nearCreek) {
      rx = 100 + rand() * 78;
      const bankSide = rand() < 0.5 ? -1 : 1;
      rz = 125 + Math.sin((rx - 140) * 0.06) * 2.5 + bankSide * (4.8 + rand() * 5.2);
      ry = track.getSurroundingTerrainHeight(rx, rz);
    } else {
      const dist = nearRocky ? 452 + rand() * 118 : rand() * track.totalLength;
      const s = track.sampleAtDistance(dist);
      if (s.isBridge) continue;
      halfW = s.width * 0.5;
      const side = rand() > 0.5 ? 1 : -1;
      lat = side * (halfW + 1.5 + rand() * (nearRocky ? 7.5 : 13.5));
      rx = s.position.x + s.flatRight.x * lat;
      rz = s.position.z + s.flatRight.z * lat;
      ry = track.getSurroundingTerrainHeight(rx, rz, s, Math.abs(lat), halfW);
    }

    const isSmallStone = nearCreek || rand() < 0.45;
    const proto = nearCreek
      ? riverStoneProto
      : i % 4 === 0
        ? graniteProto
        : i % 4 === 1
          ? sedimentaryProto
          : i % 4 === 2
            ? boulderProto
            : riverStoneProto;

    const sx = isSmallStone ? 0.24 + rand() * 0.44 : 0.85 + rand() * 1.55;
    const sy = isSmallStone ? 0.16 + rand() * 0.28 : 0.55 + rand() * 1.05;
    const sz = isSmallStone ? 0.24 + rand() * 0.44 : 0.8 + rand() * 1.45;

    // Embed base deep enough into sloped terrain so boulders look anchored, never floating
    const rInst = addInst(proto, `rock_${i}`, !isSmallStone && nearRocky);
    rInst.position.set(rx, ry - sy * 0.18, rz);
    rInst.scaling.set(sx, sy, sz);
    rInst.rotation.set((rand() - 0.5) * 0.26, rand() * Math.PI * 2, (rand() - 0.5) * 0.26);

    if (!isSmallStone && !nearCreek && Math.abs(lat) < halfW + 10) {
      colliders.push({
        x: rx,
        y: ry,
        z: rz,
        radius: Math.max(sx, sz) * 0.78,
        height: sy * 1.25,
        kind: 'rock',
      });
    }

    // Natural clustering: 2-3 embedded satellite stones around major boulders
    if (!isSmallStone && rand() < 0.72) {
      const satCount = 2 + (i % 2);
      for (let c = 0; c < satCount; c++) {
        const ang = rand() * Math.PI * 2;
        const dist = 0.85 + rand() * 1.25;
        const cx = rx + Math.cos(ang) * dist;
        const cz = rz + Math.sin(ang) * dist;
        const cy = track.getSurroundingTerrainHeight(cx, cz);
        const cs = 0.26 + rand() * 0.42;
        const sat = addInst(c % 2 === 0 ? riverStoneProto : graniteProto, `satRock_${i}_${c}`, false);
        sat.position.set(cx, cy - cs * 0.14, cz);
        sat.scaling.set(cs, cs * 0.72, cs * 0.92);
        sat.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
      }
    }
  }

  // --- 4. Fallen Curved Barked Logs ---
  for (let i = 0; i < 18; i++) {
    const s = track.sampleAtDistance((i / 18) * track.totalLength + 10);
    if (s.isBridge || s.isRamp) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (s.width * 0.5 + 4.4 + rand() * 3.8);
    const lx = s.position.x + s.flatRight.x * lat;
    const lz = s.position.z + s.flatRight.z * lat;
    const ly = track.getSurroundingTerrainHeight(lx, lz);
    if (ly < 0.4) continue;

    const log = addInst(logProto, `log_${i}`, false);
    log.position.set(lx, ly + 0.08, lz);
    log.rotation.z = Math.PI * 0.5;
    log.rotation.y = Math.atan2(s.tangent.x, s.tangent.z) + (rand() - 0.5) * 0.55;
  }

  // --- 5. Trackside Timber Corner Fencing ---
  for (let i = 0; i < track.samples.length; i += 4) {
    const s = track.samples[i];
    if (s.isBridge || s.isRamp) continue;
    if (Math.abs(s.curvature) < 0.018) continue;

    const outerSide = s.curvature > 0 ? -1 : 1;
    const lat = outerSide * (s.width * 0.5 + 1.9);
    const px = s.position.x + s.flatRight.x * lat;
    const pz = s.position.z + s.flatRight.z * lat;
    const py = track.getSurroundingTerrainHeight(px, pz, s, Math.abs(lat), s.width * 0.5);

    const post = addInst(postProto, `fPost_${i}`, false);
    post.position.set(px, py + 0.45, pz);
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    post.rotation.y = yaw;

    const rail = addInst(railProto, `fRail_${i}`, false);
    rail.position.set(px, py + 0.72, pz);
    rail.rotation.y = yaw;

    colliders.push({ x: px, y: py, z: pz, radius: 0.3, height: 1.1, kind: 'post' });
  }

  return {
    root,
    colliders,
    swayingFoliage,
    dispose: () => {
      instances.forEach((inst) => inst.dispose());
      baseMeshes.forEach((m) => m.dispose());
      mats.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
