import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { VehicleSpec } from '../types/game';

export interface BodyStation {
  z: number;
  yBot: number;
  yLower: number;
  yBelt: number;
  yTop: number;
  wBot: number;
  wLower: number;
  wBelt: number;
  wTop: number;
  crown?: number;
  sidePodNaca?: number; // 0..1 depth of side-pod air intake cinch
  archCutout?: number; // 0..1 lift on lower skirt for wheel-well clearance
  fenderFlare?: number; // extra lateral bulge over wheel arches
}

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

function interpolateStation(
  s0: BodyStation,
  s1: BodyStation,
  s2: BodyStation,
  s3: BodyStation,
  t: number,
): BodyStation {
  return {
    z: catmullRom(s0.z, s1.z, s2.z, s3.z, t),
    yBot: catmullRom(s0.yBot, s1.yBot, s2.yBot, s3.yBot, t),
    yLower: catmullRom(s0.yLower, s1.yLower, s2.yLower, s3.yLower, t),
    yBelt: catmullRom(s0.yBelt, s1.yBelt, s2.yBelt, s3.yBelt, t),
    yTop: catmullRom(s0.yTop, s1.yTop, s2.yTop, s3.yTop, t),
    wBot: Math.max(0.01, catmullRom(s0.wBot, s1.wBot, s2.wBot, s3.wBot, t)),
    wLower: Math.max(0.01, catmullRom(s0.wLower, s1.wLower, s2.wLower, s3.wLower, t)),
    wBelt: Math.max(0.01, catmullRom(s0.wBelt, s1.wBelt, s2.wBelt, s3.wBelt, t)),
    wTop: Math.max(0.005, catmullRom(s0.wTop, s1.wTop, s2.wTop, s3.wTop, t)),
    crown: Math.max(0, catmullRom(s0.crown ?? 0.03, s1.crown ?? 0.03, s2.crown ?? 0.03, s3.crown ?? 0.03, t)),
    sidePodNaca: Math.max(
      0,
      catmullRom(s0.sidePodNaca ?? 0, s1.sidePodNaca ?? 0, s2.sidePodNaca ?? 0, s3.sidePodNaca ?? 0, t),
    ),
    archCutout: Math.max(
      0,
      Math.min(1, catmullRom(s0.archCutout ?? 0, s1.archCutout ?? 0, s2.archCutout ?? 0, s3.archCutout ?? 0, t)),
    ),
    fenderFlare: Math.max(
      0,
      catmullRom(s0.fenderFlare ?? 0, s1.fenderFlare ?? 0, s2.fenderFlare ?? 0, s3.fenderFlare ?? 0, t),
    ),
  };
}

function sampleCrossSection(
  s: BodyStation,
  u: number,
  scale = 1,
): { x: number; y: number } {
  // u in [0..1]:
  //   0.00 = left bottom sill
  //   0.18 = left lower fender / rocker
  //   0.32 = left beltline shoulder
  //   0.50 = top centerline crown
  //   0.68 = right beltline shoulder
  //   0.82 = right lower fender / rocker
  //   1.00 = right bottom sill
  const sym = Math.abs(u - 0.5) * 2; // 0 at roof center, 1 at bottom sill
  const sideSign = u < 0.5 ? -1 : u > 0.5 ? 1 : 0;

  const crown = (s.crown ?? 0.035) * scale;
  const midY = (s.yBot + s.yTop) * 0.5;
  const yBot = midY + (s.yBot - midY) * scale;
  const yLower = midY + (s.yLower - midY) * scale;
  const yBelt = midY + (s.yBelt - midY) * scale;
  const yTop = midY + (s.yTop - midY) * scale;

  const archLift = (s.archCutout ?? 0) * 0.095 * scale;
  const flare = (s.fenderFlare ?? 0) * scale;
  const naca = (s.sidePodNaca ?? 0) * scale;

  const wBot = s.wBot * scale;
  const wLower = (s.wLower + flare) * scale;
  const wBelt = (s.wBelt + flare * 0.65) * scale;
  const wTop = s.wTop * scale;

  let xMag = 0;
  let py = 0;

  if (sym <= 0.36) {
    // Roof / Hood crown -> shoulder beltline (smooth cosine dome)
    const t = sym / 0.36;
    const st = t * t * (3 - 2 * t);
    xMag = st * (wTop * 0.85 + wBelt * 0.25);
    const topPeak = yTop + crown * (1 - t * t);
    const shoulderY = yTop * 0.58 + yBelt * 0.42;
    py = topPeak * (1 - st) + shoulderY * st;
  } else if (sym <= 0.68) {
    // Upper flank / greenhouse -> beltline waist
    const t = (sym - 0.36) / 0.32;
    const st = t * t * (3 - 2 * t);
    const xStart = wTop * 0.85 + wBelt * 0.25;
    let xEnd = wBelt;
    if (naca > 0.001) {
      xEnd *= 1 - naca * 0.16;
    }
    xMag = xStart * (1 - st) + xEnd * st;
    const yStart = yTop * 0.58 + yBelt * 0.42;
    py = yStart * (1 - st) + yBelt * st;
  } else {
    // Beltline -> flared lower fender -> rocker sill
    const t = (sym - 0.68) / 0.32;
    let xStart = wBelt;
    if (naca > 0.001) {
      xStart *= 1 - naca * 0.16;
    }
    if (t < 0.55) {
      const k = t / 0.55;
      const sk = k * k * (3 - 2 * k);
      xMag = xStart * (1 - sk) + wLower * sk;
      py = yBelt * (1 - sk) + (yLower + archLift * 0.7) * sk;
    } else {
      const k = (t - 0.55) / 0.45;
      const sk = k * k * (3 - 2 * k);
      xMag = wLower * (1 - sk) + wBot * sk;
      py = (yLower + archLift * 0.7) * (1 - sk) + (yBot + archLift) * sk;
    }
  }

  return { x: sideSign * xMag, y: py };
}

/**
 * Generates a Catmull-Rom subdivided, watertight 3D sculpted shell with explicit
 * symmetrical UVs (u=0 left sill, u=0.5 centerline, u=1 right sill; v=0 rear, v=1 nose)
 * and verified outward-facing normals.
 */
export function createParametricBodyShell(
  name: string,
  stations: BodyStation[],
  scene: Scene,
  subdivPerSegment = 6,
  ringPts = 65,
): Mesh {
  // 1. Subdivide stations with Catmull-Rom spline for silky aerodynamic contours
  const dense: BodyStation[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[Math.max(0, i - 1)];
    const s1 = stations[i];
    const s2 = stations[i + 1];
    const s3 = stations[Math.min(stations.length - 1, i + 2)];
    for (let step = 0; step < subdivPerSegment; step++) {
      dense.push(interpolateStation(s0, s1, s2, s3, step / subdivPerSegment));
    }
  }
  dense.push(stations[stations.length - 1]);

  const zMin = dense[0].z;
  const zMax = dense[dense.length - 1].z;
  const zSpan = Math.max(0.001, zMax - zMin);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Build ring helper
  const pushRing = (s: BodyStation, scale: number, zOffset = 0, vOverride?: number) => {
    const vCoord = vOverride ?? Math.max(0, Math.min(1, (s.z - zMin) / zSpan));
    const rz = s.z + zOffset;
    // Upper wrap (ringPts vertices from left sill u=0 to right sill u=1)
    for (let c = 0; c < ringPts; c++) {
      const u = c / (ringPts - 1);
      const pt = sampleCrossSection(s, u, scale);
      positions.push(pt.x, pt.y, rz);
      uvs.push(u, vCoord);
    }
    // Underside belly closure (3 intermediate points returning from right sill to left sill)
    const centerMidY = (s.yBot + s.yTop) * 0.5;
    const baseBellyY = s.yBot + (s.archCutout ?? 0) * 0.08;
    const bellyY = centerMidY + (baseBellyY - centerMidY) * scale;
    const bellyPoints = [0.5, 0, -0.5];
    for (const bx of bellyPoints) {
      positions.push(bx * s.wBot * scale, bellyY, rz);
      uvs.push(0.02, vCoord);
    }
  };

  // Longitudinal loft rings with smooth rear/front edge chamfers
  pushRing(dense[0], 0.92, -0.008, 0.005);
  for (let i = 0; i < dense.length; i++) {
    pushRing(dense[i], 1.0, 0);
  }
  pushRing(dense[dense.length - 1], 0.92, 0.008, 0.995);

  const stride = ringPts + 3;
  const totalRings = dense.length + 2;

  for (let r = 0; r < totalRings - 1; r++) {
    for (let c = 0; c < stride; c++) {
      const nextC = (c + 1) % stride;
      const i00 = r * stride + c;
      const i01 = r * stride + nextC;
      const i10 = (r + 1) * stride + c;
      const i11 = (r + 1) * stride + nextC;
      // Outward-facing winding in Babylon left-handed space (+Z forward, +X right, +Y up)
      indices.push(i00, i01, i10);
      indices.push(i01, i11, i10);
    }
  }

  // Isolated planar rear & front transom caps so normals don't fold across sharp end edges
  // and stripes flow cleanly vertically instead of pinwheeling into a center point.
  const appendPlanarCap = (ringStartIdx: number, s: BodyStation, isFront: boolean) => {
    const capVertStart = positions.length / 3;
    const zPos = positions[ringStartIdx * 3 + 2] + (isFront ? 0.004 : -0.004);
    const maxW = Math.max(0.05, s.wLower, s.wBelt);
    const vCap = isFront ? 0.985 : 0.015;
    let sumY = 0;
    for (let c = 0; c < stride; c++) {
      const px = positions[(ringStartIdx + c) * 3];
      const py = positions[(ringStartIdx + c) * 3 + 1];
      sumY += py;
      positions.push(px, py, zPos);
      // Map X horizontally across center paint/stripe zone (u in 0.36..0.64)
      const uHoriz = Math.max(0.36, Math.min(0.64, 0.5 + (px / maxW) * 0.14));
      uvs.push(uHoriz, vCap);
    }
    const centerIdx = positions.length / 3;
    positions.push(0, sumY / stride, zPos);
    uvs.push(0.5, vCap);

    // Check triangle z-normal orientation in Babylon VertexData.ComputeNormals convention
    for (let c = 0; c < stride; c++) {
      const a = capVertStart + c;
      const b = capVertStart + ((c + 1) % stride);
      if (isFront) {
        indices.push(centerIdx, a, b);
      } else {
        indices.push(centerIdx, b, a);
      }
    }
  };

  appendPlanarCap(0, dense[0], false);
  appendPlanarCap((totalRings - 1) * stride, dense[dense.length - 1], true);

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  // Verify outward-facing normals against approximate mesh centroid
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const vCount = positions.length / 3;
  for (let i = 0; i < positions.length; i += 3) {
    cx += positions[i];
    cy += positions[i + 1];
    cz += positions[i + 2];
  }
  cx /= vCount;
  cy /= vCount;
  cz /= vCount;

  let dotSum = 0;
  for (let i = 0; i < positions.length; i += 3) {
    dotSum +=
      (positions[i] - cx) * normals[i] +
      (positions[i + 1] - cy) * normals[i + 1] +
      (positions[i + 2] - cz) * normals[i + 2];
  }
  if (dotSum < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
    }
    VertexData.ComputeNormals(positions, indices, normals);
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.applyToMesh(mesh);
  return mesh;
}

/**
 * Creates a closed-volume 3D cambered aerodynamic rear wing with upper/lower airfoil skins,
 * rounded leading edge, and kicked-up trailing gurney flap.
 */
export function createAerodynamicWing(
  name: string,
  width: number,
  chord: number,
  arch: number,
  thickness: number,
  scene: Scene,
): Mesh {
  const cols = 17;
  const profileSteps = 10; // upper surface rear->front, then lower surface front->rear
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const getAirfoilPt = (zNorm: number, isUpper: boolean) => {
    const z = (0.5 - zNorm) * chord; // zNorm=0 trailing edge (-chord/2), zNorm=1 leading edge (+chord/2)
    // Camber spine + gurney kick at trailing edge
    const camber = Math.sin(zNorm * Math.PI) * 0.036 - (1 - zNorm) * 0.035 + (zNorm < 0.14 ? 0.022 * (1 - zNorm / 0.14) : 0);
    // NACA-style thickness distribution
    const tDist =
      thickness *
      (1.45 * Math.sqrt(Math.max(0, 1 - zNorm)) * zNorm + 0.18 * (1 - zNorm));
    return {
      y: camber + (isUpper ? tDist * 0.62 : -tDist * 0.38),
      z,
    };
  };

  // Closed loop around airfoil chord (2 * profileSteps points)
  const loopPts: Array<{ y: number; z: number; uV: number }> = [];
  for (let i = 0; i < profileSteps; i++) {
    const zNorm = i / (profileSteps - 1);
    const p = getAirfoilPt(zNorm, true);
    loopPts.push({ ...p, uV: zNorm });
  }
  for (let i = profileSteps - 2; i >= 1; i--) {
    const zNorm = i / (profileSteps - 1);
    const p = getAirfoilPt(zNorm, false);
    loopPts.push({ ...p, uV: zNorm });
  }

  const loopLen = loopPts.length;
  for (let c = 0; c < cols; c++) {
    const xNorm = (c / (cols - 1)) * 2 - 1;
    const x = xNorm * width * 0.5;
    const yArch = -xNorm * xNorm * arch;
    const u = c / (cols - 1);

    for (let k = 0; k < loopLen; k++) {
      const lp = loopPts[k];
      positions.push(x, lp.y + yArch, lp.z);
      uvs.push(u, lp.uV);
    }
  }

  for (let c = 0; c < cols - 1; c++) {
    for (let k = 0; k < loopLen; k++) {
      const nextK = (k + 1) % loopLen;
      const i00 = c * loopLen + k;
      const i01 = (c + 1) * loopLen + k;
      const i10 = c * loopLen + nextK;
      const i11 = (c + 1) * loopLen + nextK;
      indices.push(i00, i10, i01);
      indices.push(i01, i10, i11);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.applyToMesh(mesh);
  return mesh;
}

/**
 * Creates a swept, chamfered racing wing endplate instead of a flat rectangular box.
 */
export function createSweptEndplate(
  name: string,
  chord: number,
  height: number,
  thickness: number,
  scene: Scene,
): Mesh {
  const halfC = chord * 0.5;
  const halfH = height * 0.5;
  const path = [new Vector3(-thickness * 0.5, 0, 0), new Vector3(thickness * 0.5, 0, 0)];
  const shape2D = [
    new Vector3(-halfC * 0.9, -halfH * 0.85, 0),
    new Vector3(halfC * 0.82, -halfH * 0.5, 0),
    new Vector3(halfC * 1.02, halfH * 0.48, 0),
    new Vector3(halfC * 0.62, halfH * 0.95, 0),
    new Vector3(-halfC * 0.98, halfH * 1.0, 0),
    new Vector3(-halfC * 0.9, -halfH * 0.85, 0),
  ];
  return MeshBuilder.ExtrudeShape(
    name,
    {
      shape: shape2D,
      path,
      cap: Mesh.CAP_ALL,
      sideOrientation: Mesh.DOUBLESIDE,
    },
    scene,
  );
}

/**
 * True continuous 3D helical coilover spring generated with CreateTube along a spiral curve.
 */
export function createHelicalSpringMesh(
  name: string,
  coilRadius: number,
  wireRadius: number,
  height: number,
  turns: number,
  scene: Scene,
): Mesh {
  const steps = 56;
  const path: Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * turns * Math.PI * 2;
    // Smoothly flatten top & bottom 0.4 turns to form realistic ground spring seats
    const flatT = t < 0.08 ? (t / 0.08) * 0.03 : t > 0.92 ? 0.97 + ((t - 0.92) / 0.08) * 0.03 : 0.03 + ((t - 0.08) / 0.84) * 0.94;
    const y = (flatT - 0.5) * height;
    path.push(new Vector3(Math.cos(angle) * coilRadius, y, Math.sin(angle) * coilRadius));
  }
  return MeshBuilder.CreateTube(
    name,
    {
      path,
      radius: wireRadius,
      tessellation: 8,
      cap: Mesh.CAP_ALL,
    },
    scene,
  );
}

/**
 * Creates a tubular steel/composite push-bar or bullbar along a smooth 3D spline.
 */
export function createTubularBumper(
  name: string,
  path: Vector3[],
  radius: number,
  scene: Scene,
): Mesh {
  return MeshBuilder.CreateTube(
    name,
    {
      path,
      radius,
      tessellation: 10,
      cap: Mesh.CAP_ALL,
    },
    scene,
  );
}

/**
 * Creates a sculpted triangular composite lower wishbone A-arm merged cleanly into one mesh.
 */
export function createSculptedWishboneArm(
  name: string,
  spanX: number,
  spreadZ: number,
  thicknessY: number,
  sideSign: number,
  mat: PBRMaterial,
  scene: Scene,
): Mesh {
  const parts: Mesh[] = [];
  const xDir = sideSign;

  // Front & rear swept A-arm struts meeting at the outer hub clevis
  const frontStrut = MeshBuilder.CreateTube(
    `${name}_f`,
    {
      path: [
        new Vector3(0, 0, spreadZ * 0.55),
        new Vector3(xDir * spanX * 0.52, 0, spreadZ * 0.34),
        new Vector3(xDir * spanX, 0, spreadZ * 0.14),
      ],
      radius: thicknessY * 0.58,
      tessellation: 8,
      cap: Mesh.CAP_ALL,
    },
    scene,
  );
  parts.push(frontStrut);

  const rearStrut = MeshBuilder.CreateTube(
    `${name}_r`,
    {
      path: [
        new Vector3(0, 0, -spreadZ * 0.55),
        new Vector3(xDir * spanX * 0.52, 0, -spreadZ * 0.34),
        new Vector3(xDir * spanX, 0, -spreadZ * 0.14),
      ],
      radius: thicknessY * 0.58,
      tessellation: 8,
      cap: Mesh.CAP_ALL,
    },
    scene,
  );
  parts.push(rearStrut);

  // Outer hub clevis bridge & inner hinge cross-brace
  const outerClevis = MeshBuilder.CreateBox(
    `${name}_outer`,
    { width: thicknessY * 1.4, height: thicknessY * 1.1, depth: spreadZ * 0.42 },
    scene,
  );
  outerClevis.position.set(xDir * spanX, 0, 0);
  parts.push(outerClevis);

  const midRib = MeshBuilder.CreateBox(
    `${name}_rib`,
    { width: thicknessY * 0.9, height: thicknessY * 0.85, depth: spreadZ * 0.62 },
    scene,
  );
  midRib.position.set(xDir * spanX * 0.55, 0, 0);
  parts.push(midRib);

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (merged) {
    merged.name = name;
    merged.material = mat;
    return merged;
  }
  frontStrut.material = mat;
  return frontStrut;
}

/**
 * Creates a flat annular sidewall ring disc with centered planar UVs [0..1]
 * so circular sidewall lettering renders razor-sharp with zero UV distortion.
 */
function createSidewallRing(
  name: string,
  innerR: number,
  outerR: number,
  xOffset: number,
  faceSign: number,
  scene: Scene,
): Mesh {
  const segs = 32;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);

    // Inner vertex
    positions.push(xOffset, sinA * innerR, cosA * innerR);
    uvs.push(0.5 + cosA * 0.3, 0.5 + sinA * 0.3);

    // Outer vertex
    positions.push(xOffset, sinA * outerR, cosA * outerR);
    uvs.push(0.5 + cosA * 0.47, 0.5 + sinA * 0.47);
  }

  for (let i = 0; i < segs; i++) {
    const i0 = i * 2;
    const i1 = i0 + 1;
    const i2 = i0 + 2;
    const i3 = i0 + 3;
    if (faceSign > 0) {
      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    } else {
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.applyToMesh(mesh);
  return mesh;
}

export interface CompetitionWheelMaterials {
  tireMat: PBRMaterial;
  sidewallMat: PBRMaterial;
  rimMat: PBRMaterial;
  anodizedMat: PBRMaterial;
  chromeMat: PBRMaterial;
  rotorMat: PBRMaterial;
  caliperMat: PBRMaterial;
}

/**
 * Builds a complete competition RC wheel assembly:
 * - Rounded rubber tire carcass + merged archetype-specific 3D tread lugs
 * - Crisp planar-UV outer & inner sidewall rings
 * - Multi-spoke concave split-Y alloy rim + deep-dish stepped barrel
 * - Anodized beadlock clamp ring + 12 hex bolts + center lock nut
 * - Cross-drilled stainless brake rotor & multi-piston caliper
 */
export function buildCompetitionWheel(
  id: string,
  idx: number,
  spec: VehicleSpec,
  sideSign: number,
  steerPivot: TransformNode,
  spinPivot: TransformNode,
  mats: CompetitionWheelMaterials,
  scene: Scene,
  trackMesh: (m: Mesh, castShadow?: boolean) => Mesh,
): void {
  const r = spec.wheelRadius;
  const hwTire = spec.wheelWidth * 0.5;
  const rimR = r * 0.6;

  // 1. Rounded Profiled Molded Rubber Tire Carcass
  const tireProfile = [
    new Vector3(rimR * 0.96, -hwTire * 0.84, 0),
    new Vector3(r * 0.74, -hwTire * 0.96, 0),
    new Vector3(r * 0.93, -hwTire * 0.88, 0),
    new Vector3(r * 0.985, -hwTire * 0.52, 0),
    new Vector3(r * 0.995, 0, 0),
    new Vector3(r * 0.985, hwTire * 0.52, 0),
    new Vector3(r * 0.93, hwTire * 0.88, 0),
    new Vector3(r * 0.74, hwTire * 0.96, 0),
    new Vector3(rimR * 0.96, hwTire * 0.84, 0),
  ];

  const tire = trackMesh(
    MeshBuilder.CreateLathe(
      `tire_${id}_${idx}`,
      { shape: tireProfile, tessellation: 32, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    ),
    true,
  );
  tire.parent = spinPivot;
  tire.rotation.z = Math.PI * 0.5;
  tire.material = mats.tireMat;

  // 2. Planar-UV Sidewall Rings (outer + inner, slightly proud of shoulder rubber so lettering reads crisply)
  const outerSw = createSidewallRing(
    `tireSwOut_${id}_${idx}`,
    rimR * 0.99,
    r * 0.89,
    sideSign * hwTire * 0.985,
    sideSign,
    scene,
  );
  outerSw.parent = spinPivot;
  outerSw.material = mats.sidewallMat;
  trackMesh(outerSw, false);

  const innerSw = createSidewallRing(
    `tireSwIn_${id}_${idx}`,
    rimR * 0.99,
    r * 0.89,
    -sideSign * hwTire * 0.985,
    -sideSign,
    scene,
  );
  innerSw.parent = spinPivot;
  innerSw.material = mats.sidewallMat;
  trackMesh(innerSw, false);

  // 3. Archetype-Distinct 3D Physical Tread Lugs (merged into 1 mesh for fast rendering)
  const lugMeshes: Mesh[] = [];
  if (spec.id === 'buggy') {
    const nLugs = 22;
    const lugDepth = (2 * Math.PI * r) / (nLugs * 2.5);
    for (let lg = 0; lg < nLugs; lg++) {
      const theta = (lg / nLugs) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Angled chevron shoulder lugs + center micro-pin bar
      for (const sSide of [-1, 1]) {
        const lug = MeshBuilder.CreateBox(
          `bLug_${lg}_${sSide}`,
          { width: hwTire * 0.56, height: r * 0.055, depth: lugDepth },
          scene,
        );
        lug.position.set(sSide * hwTire * 0.44, sinT * (r * 0.99), cosT * (r * 0.99));
        lug.rotation.set(-theta, sSide * 0.28, 0);
        lugMeshes.push(lug);
      }
      const centerPin = MeshBuilder.CreateBox(
        `bPin_${lg}`,
        { width: hwTire * 0.24, height: r * 0.048, depth: lugDepth * 0.82 },
        scene,
      );
      const thetaOff = theta + Math.PI / nLugs;
      centerPin.position.set(0, Math.sin(thetaOff) * (r * 0.995), Math.cos(thetaOff) * (r * 0.995));
      centerPin.rotation.x = -thetaOff;
      lugMeshes.push(centerPin);
    }
  } else if (spec.id === 'truggy') {
    const nLugs = 18;
    const lugDepth = (2 * Math.PI * r) / (nLugs * 2.2);
    for (let lg = 0; lg < nLugs; lg++) {
      const theta = (lg / nLugs) * Math.PI * 2;
      for (const sSide of [-1, 1]) {
        const th = theta + (sSide > 0 ? Math.PI / nLugs : 0);
        const lug = MeshBuilder.CreateBox(
          `tLug_${lg}_${sSide}`,
          { width: hwTire * 0.72, height: r * 0.072, depth: lugDepth },
          scene,
        );
        lug.position.set(sSide * hwTire * 0.42, Math.sin(th) * (r * 0.995), Math.cos(th) * (r * 0.995));
        lug.rotation.set(-th, sSide * 0.34, 0);
        lugMeshes.push(lug);
      }
    }
  } else if (spec.id === 'rally') {
    const nLugs = 24;
    const lugDepth = (2 * Math.PI * r) / (nLugs * 1.7);
    for (let lg = 0; lg < nLugs; lg++) {
      const theta = (lg / nLugs) * Math.PI * 2;
      for (const sSide of [-1, 1]) {
        const lug = MeshBuilder.CreateBox(
          `rLug_${lg}_${sSide}`,
          { width: hwTire * 0.5, height: r * 0.036, depth: lugDepth },
          scene,
        );
        lug.position.set(sSide * hwTire * 0.46, Math.sin(theta) * (r * 0.992), Math.cos(theta) * (r * 0.992));
        lug.rotation.set(-theta, sSide * 0.22, 0);
        lugMeshes.push(lug);
      }
    }
  } else {
    // Monster truck deep V-chevron tractor paddles + sidewall bite lugs
    const nLugs = 14;
    const lugDepth = (2 * Math.PI * r) / (nLugs * 2.35);
    for (let lg = 0; lg < nLugs; lg++) {
      const theta = (lg / nLugs) * Math.PI * 2;
      for (const sSide of [-1, 1]) {
        const lug = MeshBuilder.CreateBox(
          `mLug_${lg}_${sSide}`,
          { width: hwTire * 0.85, height: r * 0.095, depth: lugDepth },
          scene,
        );
        lug.position.set(sSide * hwTire * 0.42, Math.sin(theta) * (r * 0.99), Math.cos(theta) * (r * 0.99));
        lug.rotation.set(-theta, sSide * 0.42, 0);
        lugMeshes.push(lug);

        // Sidewall traction shoulder tooth
        const bite = MeshBuilder.CreateBox(
          `mBite_${lg}_${sSide}`,
          { width: hwTire * 0.14, height: r * 0.09, depth: lugDepth * 0.72 },
          scene,
        );
        bite.position.set(sSide * hwTire * 0.87, Math.sin(theta) * (r * 0.89), Math.cos(theta) * (r * 0.89));
        bite.rotation.x = -theta;
        lugMeshes.push(bite);
      }
    }
  }

  const mergedLugs = Mesh.MergeMeshes(lugMeshes, true, true, undefined, false, false);
  if (mergedLugs) {
    mergedLugs.name = `tireLugs_${id}_${idx}`;
    mergedLugs.parent = spinPivot;
    mergedLugs.material = mats.tireMat;
    trackMesh(mergedLugs, false);
  }

  // 4. Multi-Piece Concave 6-Spoke Split-Y Alloy Rim (merged into 1 mesh)
  const rimParts: Mesh[] = [];
  const barrelOuter = MeshBuilder.CreateCylinder(
    `rimBarrel_${idx}`,
    {
      diameter: rimR * 2.02,
      height: spec.wheelWidth * 0.86,
      tessellation: 24,
      cap: Mesh.NO_CAP,
      sideOrientation: Mesh.DOUBLESIDE,
    },
    scene,
  );
  barrelOuter.rotation.z = Math.PI * 0.5;
  rimParts.push(barrelOuter);

  // Recessed inner hub bowl
  const centerBowl = MeshBuilder.CreateCylinder(
    `rimBowl_${idx}`,
    { diameter: rimR * 0.68, height: hwTire * 0.52, tessellation: 18 },
    scene,
  );
  centerBowl.rotation.z = Math.PI * 0.5;
  centerBowl.position.x = sideSign * hwTire * 0.44;
  rimParts.push(centerBowl);

  // 6 Sculpted Concave Split-Y Spokes radiating symmetrically from hub bowl to outer lip
  const xRoot = sideSign * hwTire * 0.48;
  const xMid = sideSign * hwTire * 0.62;
  const xOuter = sideSign * hwTire * 0.8;
  for (let s = 0; s < 6; s++) {
    const baseAng = (s / 6) * Math.PI * 2;
    for (const fork of [-0.17, 0.17]) {
      const midAng = baseAng + fork * 0.45;
      const tipAng = baseAng + fork;
      const spoke = MeshBuilder.CreateTube(
        `rimSpoke_${idx}_${s}_${fork}`,
        {
          path: [
            new Vector3(xRoot, Math.sin(baseAng) * rimR * 0.24, Math.cos(baseAng) * rimR * 0.24),
            new Vector3(xMid, Math.sin(midAng) * rimR * 0.56, Math.cos(midAng) * rimR * 0.56),
            new Vector3(xOuter, Math.sin(tipAng) * rimR * 0.96, Math.cos(tipAng) * rimR * 0.96),
          ],
          radius: r * 0.036,
          tessellation: 6,
          cap: Mesh.CAP_ALL,
        },
        scene,
      );
      rimParts.push(spoke);
    }
  }

  // Stepped inner alloy lip ring
  const lipRing = MeshBuilder.CreateTorus(
    `rimLip_${idx}`,
    { diameter: rimR * 1.98, thickness: r * 0.065, tessellation: 24 },
    scene,
  );
  lipRing.rotation.z = Math.PI * 0.5;
  lipRing.position.x = sideSign * hwTire * 0.78;
  rimParts.push(lipRing);

  const mergedRim = Mesh.MergeMeshes(rimParts, true, true, undefined, false, false);
  if (mergedRim) {
    mergedRim.name = `rim_${id}_${idx}`;
    mergedRim.parent = spinPivot;
    mergedRim.material = mats.rimMat;
    trackMesh(mergedRim, false);
  }

  // 5. Anodized Beadlock Clamp Ring + Center Locking Hex Nut (merged)
  const anoParts: Mesh[] = [];
  const beadlock = MeshBuilder.CreateTorus(
    `bead_${idx}`,
    { diameter: rimR * 1.94, thickness: r * 0.085, tessellation: 24 },
    scene,
  );
  beadlock.rotation.z = Math.PI * 0.5;
  beadlock.position.x = sideSign * hwTire * 0.85;
  anoParts.push(beadlock);

  const hexNut = MeshBuilder.CreateCylinder(
    `hexNut_${idx}`,
    { diameter: rimR * 0.42, height: hwTire * 0.34, tessellation: 6 },
    scene,
  );
  hexNut.rotation.z = Math.PI * 0.5;
  hexNut.position.x = sideSign * hwTire * 0.62;
  anoParts.push(hexNut);

  const mergedAno = Mesh.MergeMeshes(anoParts, true, true, undefined, false, false);
  if (mergedAno) {
    mergedAno.name = `wheelAno_${id}_${idx}`;
    mergedAno.parent = spinPivot;
    mergedAno.material = mats.anodizedMat;
    trackMesh(mergedAno, false);
  }

  // 6. 12 Miniature Chrome Beadlock Bolts + Center Axle Pin (merged)
  const boltParts: Mesh[] = [];
  for (let b = 0; b < 12; b++) {
    const bAng = (b / 12) * Math.PI * 2;
    const bolt = MeshBuilder.CreateCylinder(
      `bBolt_${idx}_${b}`,
      { diameter: r * 0.055, height: hwTire * 0.09, tessellation: 6 },
      scene,
    );
    bolt.rotation.z = Math.PI * 0.5;
    bolt.position.set(
      sideSign * hwTire * 0.9,
      Math.sin(bAng) * (rimR * 0.96),
      Math.cos(bAng) * (rimR * 0.96),
    );
    boltParts.push(bolt);
  }
  const axleStub = MeshBuilder.CreateCylinder(
    `axleStub_${idx}`,
    { diameter: rimR * 0.16, height: hwTire * 0.42, tessellation: 10 },
    scene,
  );
  axleStub.rotation.z = Math.PI * 0.5;
  axleStub.position.x = sideSign * hwTire * 0.68;
  boltParts.push(axleStub);

  const mergedBolts = Mesh.MergeMeshes(boltParts, true, true, undefined, false, false);
  if (mergedBolts) {
    mergedBolts.name = `wheelBolts_${id}_${idx}`;
    mergedBolts.parent = spinPivot;
    mergedBolts.material = mats.chromeMat;
    trackMesh(mergedBolts, false);
  }

  // 7. Cross-Drilled Stainless Brake Rotor + Multi-Piston Caliper
  const rotor = trackMesh(
    MeshBuilder.CreateCylinder(
      `rotor_${id}_${idx}`,
      { diameter: rimR * 1.48, height: hwTire * 0.14, tessellation: 22 },
      scene,
    ),
    false,
  );
  rotor.parent = steerPivot;
  rotor.rotation.z = Math.PI * 0.5;
  rotor.position.x = -sideSign * hwTire * 0.58;
  rotor.material = mats.rotorMat;

  const calParts: Mesh[] = [];
  const calMain = MeshBuilder.CreateBox(
    `calMain_${idx}`,
    { width: hwTire * 0.34, height: r * 0.24, depth: r * 0.38 },
    scene,
  );
  calMain.position.set(-sideSign * hwTire * 0.58, r * 0.26, -r * 0.12);
  calMain.rotation.x = 0.35;
  calParts.push(calMain);
  const mergedCal = Mesh.MergeMeshes(calParts, true, true, undefined, false, false);
  if (mergedCal) {
    mergedCal.name = `caliper_${id}_${idx}`;
    mergedCal.parent = steerPivot;
    mergedCal.material = mats.caliperMat;
    trackMesh(mergedCal, false);
  }
}

/**
 * Helper to create an anodized metallic color variant safely.
 */
export function makeAnodizedColor(accent: Color3): Color3 {
  return accent.scale(1.15).add(new Color3(0.08, 0.05, 0.02));
}
