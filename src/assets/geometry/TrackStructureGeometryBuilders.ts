import {
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import {
  buildTaperedBarkBranch,
  createSeededRandom,
} from './NatureGeometryBuilders';

export function createFencePostPrototype(
  name: string,
  scene: Scene,
  tessellation = 8,
): Mesh {
  const mesh = MeshBuilder.CreateCylinder(
    name,
    { diameterTop: 0.2, diameterBottom: 0.24, height: 1.05, tessellation },
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createFenceRailPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(
    name,
    { width: 0.11, height: 0.15, depth: 3.85 },
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createGuardrailPrototype(
  name: string,
  scene: Scene,
  length = 4.0,
): Mesh {
  const postA = MeshBuilder.CreateBox(`${name}_pA`, { width: 0.14, height: 0.72, depth: 0.14 }, scene);
  postA.position.set(0, 0.36, -length * 0.42);
  const postB = MeshBuilder.CreateBox(`${name}_pB`, { width: 0.14, height: 0.72, depth: 0.14 }, scene);
  postB.position.set(0, 0.36, length * 0.42);
  const upperBeam = MeshBuilder.CreateBox(`${name}_up`, { width: 0.08, height: 0.16, depth: length }, scene);
  upperBeam.position.set(0.06, 0.62, 0);
  const lowerBeam = MeshBuilder.CreateBox(`${name}_low`, { width: 0.08, height: 0.12, depth: length }, scene);
  lowerBeam.position.set(0.06, 0.42, 0);

  const merged = Mesh.MergeMeshes([postA, postB, upperBeam, lowerBeam], true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createTireBarrierPrototype(
  name: string,
  scene: Scene,
  tessellation = 14,
): Mesh {
  const mesh = MeshBuilder.CreateTorus(
    name,
    { diameter: 0.95, thickness: 0.36, tessellation },
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createTrafficConePrototype(
  name: string,
  scene: Scene,
  tessellation = 10,
): Mesh {
  const base = MeshBuilder.CreateBox(`${name}_base`, { width: 0.44, height: 0.05, depth: 0.44 }, scene);
  base.position.y = 0.025;
  const body = MeshBuilder.CreateCylinder(
    `${name}_body`,
    { diameterTop: 0.09, diameterBottom: 0.32, height: 0.54, tessellation },
    scene,
  );
  body.position.y = 0.31;
  const merged = Mesh.MergeMeshes([base, body], true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createCurbPrototype(
  name: string,
  scene: Scene,
  width = 0.68,
  height = 0.15,
  depth = 2.02,
): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width, height, depth }, scene);
  // Subtle road-side bevel taper on upper edge
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i + 1] > 0) {
        pos[i] *= 0.86;
      }
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    mesh.createNormals(false);
  }
  mesh.isVisible = false;
  return mesh;
}

export function createChevronSignPrototype(name: string, scene: Scene): Mesh {
  const board = MeshBuilder.CreateBox(name, { width: 2.2, height: 1.05, depth: 0.1 }, scene);
  board.isVisible = false;
  return board;
}

export function createSponsorBoardPrototype(name: string, scene: Scene): Mesh {
  const board = MeshBuilder.CreateBox(name, { width: 4.8, height: 1.1, depth: 0.14 }, scene);
  board.isVisible = false;
  return board;
}

function buildTrussBar(
  name: string,
  a: Vector3,
  b: Vector3,
  thickness: number,
  scene: Scene,
): Mesh {
  const dir = b.subtract(a);
  const len = dir.length();
  const bar = MeshBuilder.CreateBox(name, { width: thickness, height: len, depth: thickness }, scene);
  bar.position.copyFrom(a).addInPlace(b).scaleInPlace(0.5);
  if (len > 1e-4) {
    dir.scaleInPlace(1 / len);
    const q = Quaternion.Identity();
    if (Vector3.Dot(Vector3.Up(), dir) < -0.9999) {
      Quaternion.RotationAxisToRef(Vector3.Right(), Math.PI, q);
    } else {
      Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, q);
    }
    bar.rotationQuaternion = q;
  }
  return bar;
}

export function createGantryPillarPrototype(
  name: string,
  scene: Scene,
  height = 4.7,
): Mesh {
  const parts: Mesh[] = [];
  const hw = 0.22;
  const hd = 0.22;
  const halfH = height * 0.5;
  const chordThick = 0.068;
  const braceThick = 0.036;

  // 4 vertical corner angle chords
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const chord = MeshBuilder.CreateBox(
        `${name}_c_${sx}_${sz}`,
        { width: chordThick, height, depth: chordThick },
        scene,
      );
      chord.position.set(sx * hw, 0, sz * hd);
      parts.push(chord);
    }
  }

  // Horizontal frames & diagonal X/Z bracing across 5 bays
  const bays = 5;
  for (let i = 0; i <= bays; i++) {
    const y = -halfH + (i / bays) * height;
    for (const sz of [-1, 1]) {
      const tieX = MeshBuilder.CreateBox(
        `${name}_tx_${i}_${sz}`,
        { width: hw * 2, height: braceThick, depth: braceThick },
        scene,
      );
      tieX.position.set(0, y, sz * hd);
      parts.push(tieX);
    }
    for (const sx of [-1, 1]) {
      const tieZ = MeshBuilder.CreateBox(
        `${name}_tz_${i}_${sx}`,
        { width: braceThick, height: braceThick, depth: hd * 2 },
        scene,
      );
      tieZ.position.set(sx * hw, y, 0);
      parts.push(tieZ);
    }

    if (i < bays) {
      const yNext = -halfH + ((i + 1) / bays) * height;
      const flip = i % 2 === 0;
      for (const sz of [-1, 1]) {
        const xA = flip ? -hw : hw;
        const xB = -xA;
        parts.push(buildTrussBar(`${name}_dx_${i}_${sz}`, new Vector3(xA, y, sz * hd), new Vector3(xB, yNext, sz * hd), braceThick, scene));
      }
      for (const sx of [-1, 1]) {
        const zA = flip ? -hd : hd;
        const zB = -zA;
        parts.push(buildTrussBar(`${name}_dz_${i}_${sx}`, new Vector3(sx * hw, y, zA), new Vector3(sx * hw, yNext, zB), braceThick, scene));
      }
    }
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createGantryHeaderPrototype(
  name: string,
  scene: Scene,
  width = 10.6,
): Mesh {
  const parts: Mesh[] = [];
  const hw = width * 0.5;
  const hh = 0.59;
  const hd = 0.2;
  const chordThick = 0.064;
  const braceThick = 0.036;

  // 4 longitudinal top/bottom chords
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const chord = MeshBuilder.CreateBox(
        `${name}_lc_${sy}_${sz}`,
        { width, height: chordThick, depth: chordThick },
        scene,
      );
      chord.position.set(0, sy * hh, sz * hd);
      parts.push(chord);
    }
  }

  // Warren truss vertical posts & diagonal bracing across span
  const bays = Math.max(8, Math.round(width / 1.15));
  for (let i = 0; i <= bays; i++) {
    const x = -hw + (i / bays) * width;
    for (const sz of [-1, 1]) {
      const post = MeshBuilder.CreateBox(
        `${name}_vp_${i}_${sz}`,
        { width: braceThick, height: hh * 2, depth: braceThick },
        scene,
      );
      post.position.set(x, 0, sz * hd);
      parts.push(post);
    }
    for (const sy of [-1, 1]) {
      const cross = MeshBuilder.CreateBox(
        `${name}_cz_${i}_${sy}`,
        { width: braceThick, height: braceThick, depth: hd * 2 },
        scene,
      );
      cross.position.set(x, sy * hh, 0);
      parts.push(cross);
    }

    if (i < bays) {
      const xNext = -hw + ((i + 1) / bays) * width;
      const yA = i % 2 === 0 ? -hh : hh;
      const yB = -yA;
      for (const sz of [-1, 1]) {
        parts.push(buildTrussBar(`${name}_wd_${i}_${sz}`, new Vector3(x, yA, sz * hd), new Vector3(xNext, yB, sz * hd), braceThick, scene));
      }
      const zA = i % 2 === 0 ? -hd : hd;
      const zB = -zA;
      parts.push(buildTrussBar(`${name}_wt_${i}`, new Vector3(x, hh, zA), new Vector3(xNext, hh, zB), braceThick, scene));
    }
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}

export function createGantryFootingPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 0.85, height: 0.35, depth: 0.85 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createFlagPolePrototype(
  name: string,
  scene: Scene,
  tessellation = 8,
  height = 3.1,
): Mesh {
  const mesh = MeshBuilder.CreateCylinder(
    name,
    { diameter: 0.12, height, tessellation },
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createFlagPennantPrototype(name: string, scene: Scene): Mesh {
  // Subdivided double-sided cloth ribbon anchored at x = 0 (pole) tapering to trailing tip at x = 0.90
  const cols = 10;
  const rows = 4;
  const length = 0.90;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const x = u * length;
      const halfH = 0.27 * (1.0 - u * 0.56);
      const sagY = -u * u * 0.04;
      const y = (v - 0.5) * 2.0 * halfH + sagY;
      const z = Math.sin(u * Math.PI * 2.4) * 0.028 * u;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i0 = r * stride + c;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  mesh.isVisible = false;
  return mesh;
}

export function createBridgeDeckPrototype(
  name: string,
  scene: Scene,
  width = 1.0,
  height = 0.44,
  depth = 2.08,
): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width, height, depth }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createBridgePostPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 0.28, height: 1.05, depth: 0.28 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createBridgeRailPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 0.22, height: 0.24, depth: 2.2 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createBridgePilingPrototype(
  name: string,
  scene: Scene,
  tessellation = 10,
): Mesh {
  // Unit height (1.0) cylinder scaled in Y per bridge water depth
  const mesh = MeshBuilder.CreateCylinder(
    name,
    { diameter: 0.42, height: 1.0, tessellation },
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createBridgeCrossBracePrototype(
  name: string,
  scene: Scene,
  width = 1.0,
): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width, height: 0.22, depth: 0.22 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createTunnelArchPrototype(
  name: string,
  scene: Scene,
  innerRadius = 5.4,
  wallThickness = 0.65,
  length = 6.0,
  archSegments = 12,
): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const halfLen = length * 0.5;
  const outerRadius = innerRadius + wallThickness;

  for (let i = 0; i <= archSegments; i++) {
    const t = i / archSegments;
    const ang = t * Math.PI;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    const ix = cosA * innerRadius;
    const iy = sinA * innerRadius;
    const ox = cosA * outerRadius;
    const oy = sinA * outerRadius;

    // 4 vertices per ring slice: inner-back, inner-front, outer-back, outer-front
    positions.push(
      ix, iy, -halfLen,
      ix, iy, halfLen,
      ox, oy, -halfLen,
      ox, oy, halfLen,
    );
    uvs.push(t, 0, t, 1, t, 0, t, 1);
  }

  for (let i = 0; i < archSegments; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Inner vault face
    indices.push(a, a + 1, b, a + 1, b + 1, b);
    // Outer shell face
    indices.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
    // Back rim cap
    indices.push(a, b, a + 2, a + 2, b, b + 2);
    // Front rim cap
    indices.push(a + 1, a + 3, b + 1, a + 3, b + 3, b + 1);
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  mesh.isVisible = false;
  return mesh;
}

export function createCityTowerPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 14, height: 42, depth: 14 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createCityCrownPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 9, height: 7, depth: 9 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createCityPodiumPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 17.5, height: 5.5, depth: 17.5 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createCityLampPolePrototype(
  name: string,
  scene: Scene,
  tessellation = 8,
): Mesh {
  const mesh = MeshBuilder.CreateCylinder(
    name,
    { diameter: 0.16, height: 5.2, tessellation },
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createCityLampBulbPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 0.8, height: 0.16, depth: 0.34 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createCampusHallPrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 18, height: 24, depth: 15 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createCampusCornicePrototype(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: 18.8, height: 0.9, depth: 15.8 }, scene);
  mesh.isVisible = false;
  return mesh;
}

export function createCampusHippedRoofPrototype(name: string, scene: Scene): Mesh {
  const ew = 9.3;
  const ed = 7.8;
  const rw = 4.2;
  const rh = 4.8;
  const rPos = [
    -ew, 0, -ed,   ew, 0, -ed,   ew, 0, ed,   -ew, 0, ed,
    -rw, rh, 0,    rw, rh, 0,
  ];
  const rIdx = [
    0, 1, 5,   0, 5, 4,
    2, 3, 4,   2, 4, 5,
    3, 0, 4,
    1, 2, 5,
  ];
  const rNorm: number[] = [];
  VertexData.ComputeNormals(rPos, rIdx, rNorm);
  const mesh = new Mesh(name, scene);
  const rvd = new VertexData();
  rvd.positions = rPos;
  rvd.indices = rIdx;
  rvd.normals = rNorm;
  rvd.applyToMesh(mesh);
  mesh.isVisible = false;
  return mesh;
}

export function createFallenLogPrototype(
  name: string,
  scene: Scene,
  seed = 19,
  tessellation = 8,
): Mesh {
  const rand = createSeededRandom(seed);
  const sx = (rand() - 0.5) * 0.08;
  const sz = (rand() - 0.5) * 0.08;
  const mesh = buildTaperedBarkBranch(
    name,
    [
      new Vector3(0, -2.5, 0),
      new Vector3(0.08 + sx, -0.8, 0.04 + sz),
      new Vector3(-0.04 - sx, 0.8, -0.05),
      new Vector3(0.05, 2.4, 0.02 + sz),
    ],
    [0.34, 0.3, 0.27, 0.22],
    tessellation,
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createExposedRootPrototype(
  name: string,
  scene: Scene,
  seed = 31,
  tessellation = 7,
): Mesh {
  const rand = createSeededRandom(seed);
  const sx = (rand() - 0.5) * 0.06;
  const mesh = buildTaperedBarkBranch(
    name,
    [
      new Vector3(0, 0, 0),
      new Vector3(0.12 + sx, 0.65, 0.06),
      new Vector3(0.02, 1.35, -0.08),
      new Vector3(-0.05 + sx, 1.95, 0.03),
    ],
    [0.19, 0.14, 0.09, 0.04],
    tessellation,
    scene,
  );
  mesh.isVisible = false;
  return mesh;
}

export function createBrokenBranchPrototype(
  name: string,
  scene: Scene,
  seed = 53,
  tessellation = 6,
): Mesh {
  const rand = createSeededRandom(seed);
  const main = buildTaperedBarkBranch(
    `${name}_main`,
    [
      new Vector3(0, -0.9, 0),
      new Vector3(0.05, -0.2, 0.04),
      new Vector3(-0.03, 0.5, -0.02),
      new Vector3(0.02, 1.15, 0.04),
    ],
    [0.11, 0.09, 0.07, 0.035],
    tessellation,
    scene,
  );
  const fork = buildTaperedBarkBranch(
    `${name}_fork`,
    [
      new Vector3(0.02, 0.1, 0),
      new Vector3(0.24 + (rand() - 0.5) * 0.08, 0.55, 0.14),
      new Vector3(0.42, 0.92, 0.22),
    ],
    [0.06, 0.045, 0.02],
    Math.max(5, tessellation - 1),
    scene,
  );
  const merged = Mesh.MergeMeshes([main, fork], true, true, undefined, false, false)!;
  merged.name = name;
  merged.isVisible = false;
  return merged;
}
