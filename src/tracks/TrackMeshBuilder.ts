import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from './TrackGenerator';
import { CloudShadowUniformState } from '../environments/CloudShadowPlugin';
import type { GraphicsQuality, SurfaceType, TrackSample } from '../types/game';

export interface BuiltTrackVisuals {
  root: TransformNode;
  startLights: PBRMaterial[];
  flagMeshes: Mesh[];
  bridgeMeshes: Mesh[];
  dispose: () => void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function buildSurfaceRibbon(
  name: string,
  samples: TrackSample[],
  startIdx: number,
  endIdx: number,
  closedWrap: boolean,
  scene: Scene,
  mat: PBRMaterial,
  widthScale = 1.0,
  yOffset = 0.04,
  vScale = 0.28,
  isShoulder = false,
  overlapStart = 4,
  overlapEnd = 4,
): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const uvs2: number[] = [];

  const actualStart = startIdx - overlapStart;
  const actualEnd = endIdx + overlapEnd;
  const count = actualEnd - actualStart + 1;
  const cols = 13;

  for (let row = 0; row < count; row++) {
    const rawIdx = actualStart + row;
    const sIdx = closedWrap ? ((rawIdx % samples.length) + samples.length) % samples.length : Math.max(0, Math.min(samples.length - 1, rawIdx));
    const s = samples[sIdx];
    const halfW = s.width * 0.5 * widthScale;
    const vCoord = s.distance * vScale;

    let weight = 1.0;
    if (overlapStart > 0 && rawIdx < startIdx) {
      weight = clamp01((rawIdx - actualStart) / overlapStart);
    } else if (overlapEnd > 0 && rawIdx > endIdx) {
      weight = clamp01((actualEnd - rawIdx) / overlapEnd);
    }

    for (let c = 0; c < cols; c++) {
      const uNorm = c / (cols - 1);
      const latFactor = (uNorm - 0.5) * 2;
      const absLat = Math.abs(latFactor);
      const edgeNoise = isShoulder
        ? 1.0 + Math.sin(s.distance * 0.72 + latFactor * 5.3) * 0.065
        : 1.0;
      const lat = latFactor * halfW * edgeNoise;
      const crown = s.isBridge ? 0 : Math.max(0, 1.0 - Math.pow(absLat, 2.2)) * 0.06;
      
      const isGravel = mat.name.includes('gravel') || s.surface === 'gravel';
      const gravelDisp = isGravel ? Math.sin(s.distance * 14.1 + latFactor * 21.3) * 0.015 : 0;

      const shoulderApronDrop =
        isShoulder && !s.isBridge && absLat > 0.76
          ? -Math.pow((absLat - 0.76) / 0.24, 1.5) * 0.085
          : 0;

      const px = s.position.x + s.right.x * lat + s.up.x * (yOffset + crown + shoulderApronDrop + gravelDisp);
      const py = s.position.y + s.right.y * lat + s.up.y * (yOffset + crown + shoulderApronDrop + gravelDisp);
      const pz = s.position.z + s.right.z * lat + s.up.z * (yOffset + crown + shoulderApronDrop + gravelDisp);

      positions.push(px, py, pz);
      uvs.push(lat * 0.26, vCoord);
      uvs2.push(uNorm, weight);
    }
  }

  for (let row = 0; row < count - 1; row++) {
    for (let c = 0; c < cols - 1; c++) {
      const i0 = row * cols + c;
      const i1 = i0 + 1;
      const i2 = i0 + cols;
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
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.uvs2 = uvs2;
  vd.applyToMesh(mesh);
  mat.needDepthPrePass = true;
  mesh.material = mat;
  mesh.receiveShadows = true;
  return mesh;
}

export function buildTrackVisuals(
  track: GeneratedTrack,
  scene: Scene,
  assets: AssetManager,
  shadowGenerator: ShadowGenerator | null,
  quality: GraphicsQuality,
  cloudShadow?: CloudShadowUniformState,
): BuiltTrackVisuals {
  const root = new TransformNode('trackVisuals', scene);
  const meshes: Mesh[] = [];
  const localMaterials: PBRMaterial[] = [];
  const startLights: PBRMaterial[] = [];
  const flagMeshes: Mesh[] = [];
  const bridgeMeshes: Mesh[] = [];
  const cs = cloudShadow ?? assets.sharedCloudShadow;

  const registerMesh = (m: Mesh, castShadow = false) => {
    m.parent = root;
    meshes.push(m);
    if (castShadow && shadowGenerator) {
      shadowGenerator.addShadowCaster(m, false);
    }
    return m;
  };

  // Shared PBR Surface Materials acquired from ProceduralMaterialLibrary (cached & shared across tracks)
  const dirtMat = assets.getMaterialPreset('dirt', {
    variant: 'track',
    quality,
    cloudShadow: cs,
  });
  const woodMat = assets.getMaterialPreset('wood', {
    variant: 'trackBridge',
    quality,
    cloudShadow: cs,
  });
  const gravelMat = assets.getMaterialPreset('gravel', {
    variant: 'track',
    quality,
    cloudShadow: cs,
  });
  const asphaltMat = assets.getMaterialPreset('asphalt', {
    variant: 'track',
    quality,
    cloudShadow: cs,
  });
  const concreteMat = assets.getMaterialPreset('concrete', {
    variant: 'track',
    quality,
    cloudShadow: cs,
  });

  const isPavedTrack = track.samples.some((s) => s.surface === 'asphalt' || s.surface === 'concrete');
  const shoulderMat = assets.createPBRMaterial('trackShoulderMat', {
    variant: isPavedTrack ? 'paved' : 'unpaved',
    quality,
    albedoTex: isPavedTrack ? assets.asphaltAlbedo : assets.dirtAlbedo,
    bumpTex: isPavedTrack ? assets.asphaltNormal : assets.dirtNormal,
    metallicTex: isPavedTrack ? assets.asphaltOrm : assets.dirtOrm,
    color: isPavedTrack ? new Color3(0.72, 0.74, 0.78) : new Color3(0.76, 0.71, 0.64),
    roughness: 1.0,
    metallic: 0.0,
    alpha: isPavedTrack ? 1.0 : 0.99,
    dirtMode: isPavedTrack ? 'concrete' : 'shoulder',
    cloudShadow: cs,
  });
  shoulderMat.needDepthPrePass = true;

  const timberDarkMat = assets.getMaterialPreset('wood', {
    variant: 'timberDark',
    quality,
    tint: new Color3(0.65, 0.56, 0.48),
    roughness: 0.92,
    metallic: 0.04,
    dirtMode: false,
    cloudShadow: cs,
  });

  const curbRedMat = assets.createPBRMaterial('curbRedMat', {
    color: new Color3(0.84, 0.16, 0.13),
    roughness: 0.58,
    metallic: 0.04,
    cloudShadow: cs,
  });
  const curbWhiteMat = assets.createPBRMaterial('curbWhiteMat', {
    color: new Color3(0.9, 0.88, 0.84),
    roughness: 0.58,
    metallic: 0.04,
    cloudShadow: cs,
  });
  const rampTrimMat = assets.createPBRMaterial('rampTrimMat', {
    albedoTex: assets.woodAlbedo,
    bumpTex: assets.woodNormal,
    color: new Color3(0.95, 0.68, 0.16),
    roughness: 0.62,
    metallic: 0.06,
    cloudShadow: cs,
  });
  const tireBarrierBlackMat = assets.createPBRMaterial('tireBarrierBlack', {
    albedoTex: assets.tireTreadAlbedo,
    bumpTex: assets.tireTreadNormal,
    color: new Color3(0.65, 0.65, 0.68),
    roughness: 0.88,
    metallic: 0.02,
    cloudShadow: cs,
  });
  const tireBarrierRedMat = assets.createPBRMaterial('tireBarrierRed', {
    color: new Color3(0.82, 0.16, 0.14),
    roughness: 0.72,
    metallic: 0.02,
    cloudShadow: cs,
  });
  const tireBarrierWhiteMat = assets.createPBRMaterial('tireBarrierWhite', {
    color: new Color3(0.9, 0.89, 0.86),
    roughness: 0.72,
    metallic: 0.02,
    cloudShadow: cs,
  });

  // 1. Track Shoulders & Road Surface Ribbons
  const samples = track.samples;
  registerMesh(
    buildSurfaceRibbon(
      'track_shoulder',
      samples,
      0,
      samples.length,
      true,
      scene,
      shoulderMat,
      1.42,
      0.011,
      0.26,
      true,
    ),
  );

  const getMatForSurface = (s: SurfaceType): PBRMaterial => {
    if (s === 'wood') return woodMat;
    if (s === 'gravel') return gravelMat;
    if (s === 'asphalt') return asphaltMat;
    if (s === 'concrete') return concreteMat;
    return dirtMat;
  };

  let runStart = 0;
  for (let i = 1; i <= samples.length; i++) {
    const prevSurf = samples[runStart].surface;
    const currSurf = i < samples.length ? samples[i].surface : '__END__';
    if (currSurf !== prevSurf) {
      const endIdx = Math.min(i, samples.length - 1);
      const wrap = i === samples.length && samples[0].surface === prevSurf;
      const ribbon = buildSurfaceRibbon(
        `road_${prevSurf}_${runStart}`,
        samples,
        runStart,
        wrap ? samples.length : Math.min(samples.length, endIdx + 1),
        wrap,
        scene,
        getMatForSurface(prevSurf),
        1.0,
        0.045,
        0.26,
        false,
        4,
        4,
      );
      registerMesh(ribbon);
      if (prevSurf === 'wood') {
        bridgeMeshes.push(ribbon);
      }
      runStart = i;
    }
  }

  // Helper to batch thin instances cleanly via ProceduralGeometryLibrary
  const emitThinBatch = (
    geomId: Parameters<AssetManager['getGeometry']>[0],
    batchName: string,
    mat: PBRMaterial,
    transforms: Matrix[],
    castShadow = false,
  ): Mesh | null => {
    if (transforms.length === 0) return null;
    const proto = assets.getGeometry(geomId, { quality });
    const batch = assets.geometryLibrary.createInstanceMesh(
      proto,
      batchName,
      mat,
      root,
      transforms,
      { castShadow, shadowGenerator },
    );
    if (batch) meshes.push(batch);
    return batch ?? null;
  };

  // 2. Elevated Wooden Bridge Deck Underside, Timber Guardrails & Support Pilings (Batched ThinInstances)
  const bPostMats: Matrix[] = [];
  const bPilingMats: Matrix[] = [];
  const bRailMats: Matrix[] = [];
  const bCrossMats: Matrix[] = [];
  const bDeckMats: Matrix[] = [];
  const bCurbMats: Matrix[] = [];
  const bSlatMats: Matrix[] = [];

  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (!s.isBridge) continue;
    const halfW = s.width * 0.5;
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    const qYaw = Quaternion.RotationYawPitchRoll(yaw, 0, 0);

    for (const side of [-1, 1]) {
      const rx = s.position.x + s.right.x * (side * (halfW + 0.18));
      const ry = s.position.y + s.right.y * (side * (halfW + 0.18));
      const rz = s.position.z + s.right.z * (side * (halfW + 0.18));

      if (i % 4 === 0) {
        bPostMats.push(Matrix.Compose(Vector3.One(), qYaw, new Vector3(rx, ry + 0.38, rz)));

        const pilingH = Math.max(1.8, ry + 1.6);
        bPilingMats.push(
          Matrix.Compose(
            new Vector3(1, pilingH, 1),
            Quaternion.Identity(),
            new Vector3(
              s.position.x + s.right.x * (side * (halfW - 0.55)),
              ry - pilingH * 0.5,
              s.position.z + s.right.z * (side * (halfW - 0.55)),
            ),
          ),
        );
      }

      bRailMats.push(Matrix.Compose(Vector3.One(), qYaw, new Vector3(rx, ry + 0.68, rz)));

      // Raised timber wheel-curbs along bridge sides
      bCurbMats.push(
        Matrix.Compose(
          new Vector3(0.18, 0.22, 1.05),
          qYaw,
          new Vector3(
            s.position.x + s.right.x * (side * (halfW - 0.22)),
            s.position.y + 0.11,
            s.position.z + s.right.z * (side * (halfW - 0.22)),
          ),
        ),
      );
    }

    if (i % 4 === 0) {
      bCrossMats.push(
        Matrix.Compose(
          new Vector3(s.width - 0.4, 1, 1),
          qYaw,
          new Vector3(s.position.x, s.position.y - 1.15, s.position.z),
        ),
      );
    }

    bDeckMats.push(
      Matrix.Compose(
        new Vector3(s.width + 0.6, 1, 1),
        qYaw,
        new Vector3(s.position.x, s.position.y - 0.2, s.position.z),
      ),
    );

    // Staggered 3D cross-plank slats on top of bridge deck
    if (i % 2 === 0) {
      bSlatMats.push(
        Matrix.Compose(
          new Vector3(s.width - 0.1, 0.04, 0.32),
          qYaw,
          new Vector3(s.position.x, s.position.y + 0.02, s.position.z),
        ),
      );
    }
  }

  const bPosts = emitThinBatch('struct:bridgePost', 'bridgePosts_batch', timberDarkMat, bPostMats, true);
  const bPilings = emitThinBatch('struct:bridgePiling', 'bridgePilings_batch', timberDarkMat, bPilingMats, true);
  const bRails = emitThinBatch('struct:bridgeRail', 'bridgeRails_batch', rampTrimMat, bRailMats, true);
  const bBraces = emitThinBatch('struct:bridgeCrossBrace', 'bridgeBraces_batch', timberDarkMat, bCrossMats, false);
  const bDecks = emitThinBatch('struct:bridgeDeck', 'bridgeDecks_batch', timberDarkMat, bDeckMats, true);
  const bCurbs = emitThinBatch('struct:bridgeRail', 'bridgeCurbs_batch', timberDarkMat, bCurbMats, true);
  const bSlats = emitThinBatch('struct:bridgeCrossBrace', 'bridgeSlats_batch', rampTrimMat, bSlatMats, true);
  for (const bm of [bPosts, bPilings, bRails, bBraces, bDecks, bCurbs, bSlats]) {
    if (bm) bridgeMeshes.push(bm);
  }

  // 3. Jump Ramp Timber Crib Support Walls & Safety Side Rails (Batched ThinInstances)
  const rSkirtMats: Matrix[] = [];
  const rCapMats: Matrix[] = [];
  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (!s.isRamp) continue;
    const halfW = s.width * 0.5;
    const rYaw = Math.atan2(s.tangent.x, s.tangent.z);
    const qYaw = Quaternion.RotationYawPitchRoll(rYaw, 0, 0);
    for (const side of [-1, 1]) {
      rSkirtMats.push(
        Matrix.Compose(
          new Vector3(0.34, 2.75 / 0.44, 2.15 / 2.08),
          qYaw,
          new Vector3(
            s.position.x + s.right.x * (side * (halfW + 0.14)),
            s.position.y - 1.32,
            s.position.z + s.right.z * (side * (halfW + 0.14)),
          ),
        ),
      );
      rCapMats.push(
        Matrix.Compose(
          new Vector3(0.38, 0.18 / 0.44, 2.18 / 2.08),
          qYaw,
          new Vector3(
            s.position.x + s.right.x * (side * (halfW + 0.14)),
            s.position.y + 0.1,
            s.position.z + s.right.z * (side * (halfW + 0.14)),
          ),
        ),
      );
    }
  }
  emitThinBatch('struct:bridgeDeck', 'rampSkirts_batch', timberDarkMat, rSkirtMats, true);
  emitThinBatch('struct:bridgeDeck', 'rampCaps_batch', rampTrimMat, rCapMats, false);

  // 4. Batched Corner Curbs & Stacked Tire Barriers (ThinInstances via ProceduralGeometryLibrary)
  const showBarriers = quality !== 'low';
  const curbRedMats: Matrix[] = [];
  const curbWhiteMats: Matrix[] = [];
  const tireBlackMats: Matrix[] = [];
  const tireRedMats: Matrix[] = [];
  const tireWhiteMats: Matrix[] = [];

  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (s.isBridge || s.isRamp) continue;
    const curv = Math.abs(s.curvature);
    if (curv > 0.021) {
      const outerSide = s.curvature > 0 ? -1 : 1;
      const halfW = s.width * 0.5;
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      const qYaw = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
      const curbM = Matrix.Compose(
        Vector3.One(),
        qYaw,
        new Vector3(
          s.position.x + s.right.x * (outerSide * (halfW + 0.18)),
          s.position.y + s.right.y * (outerSide * (halfW + 0.18)) + 0.04,
          s.position.z + s.right.z * (outerSide * (halfW + 0.18)),
        ),
      );
      if (Math.floor(i / 2) % 2 === 0) curbRedMats.push(curbM);
      else curbWhiteMats.push(curbM);

      if (showBarriers && curv > 0.032 && i % 4 === 0) {
        const bucket = Math.floor(i / 4) % 3;
        const targetArr =
          bucket === 0 ? tireRedMats : bucket === 1 ? tireWhiteMats : tireBlackMats;
        for (let stack = 0; stack < 2; stack++) {
          targetArr.push(
            Matrix.Translation(
              s.position.x + s.flatRight.x * (outerSide * (halfW + 1.05)),
              s.position.y + 0.18 + stack * 0.34,
              s.position.z + s.flatRight.z * (outerSide * (halfW + 1.05)),
            ),
          );
        }
      }
    }
  }

  emitThinBatch('infra:curb', 'curbsRed_batch', curbRedMat, curbRedMats);
  emitThinBatch('infra:curb', 'curbsWhite_batch', curbWhiteMat, curbWhiteMats);
  emitThinBatch('infra:tireBarrier', 'tireBarrierBlack_batch', tireBarrierBlackMat, tireBlackMats);
  emitThinBatch('infra:tireBarrier', 'tireBarrierRed_batch', tireBarrierRedMat, tireRedMats);
  emitThinBatch('infra:tireBarrier', 'tireBarrierWhite_batch', tireBarrierWhiteMat, tireWhiteMats);

  // 4b. Non-colliding 1:10 scale angular pebbles & soil clods along dirt/gravel track shoulders
  if (quality !== 'low') {
    const pebbleMats: Matrix[] = [];
    const clodMats: Matrix[] = [];
    let pebbleCount = 0;
    const step = quality === 'ultra' ? 2 : 3;
    for (let i = 0; i < samples.length && pebbleCount < 240; i += step) {
      const s = samples[i];
      if (s.isBridge || s.isRamp) continue;
      if (s.surface !== 'dirt' && s.surface !== 'gravel') continue;
      const halfW = s.width * 0.5;
      const hash = Math.abs(Math.sin(i * 12.9898 + 4.1414) * 43758.5453) % 1;
      const side = i % 2 === 0 ? 1 : -1;
      const lat = side * (halfW + 0.34 + hash * 0.88);
      const px = s.position.x + s.right.x * lat;
      const pz = s.position.z + s.right.z * lat;
      const py = s.position.y + s.right.y * lat - 0.03;
      const sc = 0.65 + ((hash * 7.3) % 0.85);

      const m = Matrix.Compose(
        new Vector3(sc, sc, sc),
        Quaternion.RotationYawPitchRoll(hash * Math.PI * 2, 0.08, 0.06),
        new Vector3(px, py, pz),
      );
      if (s.surface === 'gravel' || hash > 0.42) pebbleMats.push(m);
      else clodMats.push(m);
      pebbleCount++;
    }
    emitThinBatch('detail:pebble', 'shoulderPebbles_batch', gravelMat, pebbleMats);
    emitThinBatch('detail:soilClod', 'shoulderClods_batch', dirtMat, clodMats);

    const gravelPebbleMats: Matrix[] = [];
    let gravelPebbleCount = 0;
    for (let i = 0; i < samples.length && gravelPebbleCount < 320; i++) {
      const s = samples[i];
      if (s.surface !== 'gravel' || s.isBridge || s.isRamp) continue;
      const halfW = s.width * 0.5;
      for (const side of [-1, 1]) {
        const hash = Math.abs(Math.sin(i * 17.18 + side * 43.12) * 43758.5453) % 1;
        if (hash > 0.65) continue;
        const lat = side * (hash * (halfW - 0.4));
        const px = s.position.x + s.right.x * lat;
        const pz = s.position.z + s.right.z * lat;
        const py = s.position.y + s.right.y * lat - 0.02;
        const sc = 0.35 + hash * 0.4;
        const scaleY = 0.25 + hash * 0.17;
        gravelPebbleMats.push(
          Matrix.Compose(
            new Vector3(sc, scaleY, sc),
            Quaternion.RotationYawPitchRoll(hash * Math.PI * 2, hash * 0.2, hash * 0.2),
            new Vector3(px, py, pz),
          ),
        );
        gravelPebbleCount++;
        if (gravelPebbleCount >= 320) break;
      }
    }
    emitThinBatch('detail:pebble', 'gravelRoadPebbles_batch', gravelMat, gravelPebbleMats);
  }

  // 5. Road Puddles are constructed & animated by WaterSystem

  // 6. Start / Finish Line + Steel Truss Gantry + Countdown Lights
  const startSample = track.sampleAtDistance(0);
  const startYaw = Math.atan2(startSample.tangent.x, startSample.tangent.z);

  const finishLine = registerMesh(
    MeshBuilder.CreateGround(
      'finishLine',
      { width: startSample.width, height: 2.6, subdivisions: 12, updatable: true },
      scene,
    ),
  );
  // Conform finishLine vertices directly to the crowned road profile so edges never hover
  const finishPos = finishLine.getVerticesData('position');
  if (finishPos) {
    const startHalfW = startSample.width * 0.5;
    for (let i = 0; i < finishPos.length; i += 3) {
      const lx = finishPos[i];
      const absLatNorm = Math.min(1, Math.abs(lx) / Math.max(0.01, startHalfW));
      const crownY = startSample.isBridge ? 0 : Math.max(0, 1.0 - Math.pow(absLatNorm, 2.2)) * 0.06;
      finishPos[i + 1] = 0.047 + crownY;
    }
    finishLine.updateVerticesData('position', finishPos);
    finishLine.createNormals(false);
  }
  finishLine.position.set(
    startSample.position.x,
    startSample.position.y,
    startSample.position.z,
  );
  finishLine.rotation.y = startYaw;
  finishLine.receiveShadows = true;
  const checkMat = assets.createPBRMaterial('checkLineMat', {
    albedoTex: assets.checkeredTex,
    roughness: 0.7,
    metallic: 0.02,
    cloudShadow: cs,
  });
  checkMat.zOffset = -2;
  finishLine.material = checkMat;

  const gridMat = assets.createPBRMaterial('gridBoxMat', {
    color: new Color3(0.92, 0.85, 0.66),
    roughness: 0.72,
    metallic: 0.0,
    cloudShadow: cs,
  });
  gridMat.zOffset = -2;
  for (let g = 0; g < 4; g++) {
    const rowDist = track.wrapDistance(-4.5 - Math.floor(g / 2) * 3.8);
    const lat = (g % 2 === 0 ? -1 : 1) * 2.2;
    const gs = track.sampleAtDistance(rowDist);
    const gsHalfW = gs.width * 0.5;
    const absLatNorm = Math.min(1, Math.abs(lat) / Math.max(0.01, gsHalfW));
    const crownY = gs.isBridge ? 0 : Math.max(0, 1.0 - Math.pow(absLatNorm, 2.2)) * 0.06;
    const box = registerMesh(
      MeshBuilder.CreatePlane(`gridSlot_${g}`, { width: 1.5, height: 2.2 }, scene),
    );
    box.rotation.x = Math.PI * 0.5;
    box.rotation.z = -Math.atan2(gs.tangent.x, gs.tangent.z);
    box.position.set(
      gs.position.x + gs.right.x * lat + gs.up.x * (0.047 + crownY),
      gs.position.y + gs.right.y * lat + gs.up.y * (0.047 + crownY),
      gs.position.z + gs.right.z * lat + gs.up.z * (0.047 + crownY),
    );
    box.receiveShadows = true;
    box.material = gridMat;
  }

  // Gantry Truss Structure using ProceduralGeometryLibrary prototypes
  const gantryWidth = startSample.width + 2.0;
  const gantryHeight = 4.7;
  const gantryNode = new TransformNode('startGantry', scene);
  gantryNode.parent = root;
  gantryNode.position.set(startSample.position.x, startSample.position.y, startSample.position.z);
  gantryNode.rotation.y = startYaw;

  const steelMat = assets.getMaterialPreset('metal', {
    variant: 'gantrySteel',
    quality,
    tint: new Color3(0.18, 0.21, 0.25),
    roughness: 0.36,
    metallic: 0.78,
  });
  const bannerMat = assets.createPBRMaterial('gantryBannerMat', {
    albedoTex: assets.bannerTex,
    roughness: 0.4,
    metallic: 0.08,
    emissive: new Color3(0.14, 0.11, 0.04),
  });

  const pillarProto = assets.getGeometry('infra:gantryPillar', { quality, params: { height: gantryHeight } });
  const footingProto = assets.getGeometry('infra:gantryFooting', { quality });
  for (const side of [-1, 1]) {
    const pillar = pillarProto.clone(`gPillar_${side}`, gantryNode, true)!;
    pillar.isVisible = true;
    pillar.position.set(side * (gantryWidth * 0.5), gantryHeight * 0.5, 0);
    pillar.material = steelMat;
    meshes.push(pillar);
    if (shadowGenerator) shadowGenerator.addShadowCaster(pillar, false);

    const foot = footingProto.clone(`gFoot_${side}`, gantryNode, true)!;
    foot.isVisible = true;
    foot.position.set(side * (gantryWidth * 0.5), 0.17, 0);
    foot.material = curbWhiteMat;
    meshes.push(foot);
  }

  const headerProto = assets.getGeometry('infra:gantryHeader', { quality, params: { width: gantryWidth + 0.6 } });
  const headerBoard = headerProto.clone('gHeader', gantryNode, true)!;
  headerBoard.isVisible = true;
  headerBoard.position.set(0, gantryHeight - 0.5, 0);
  headerBoard.material = steelMat;
  meshes.push(headerBoard);
  if (shadowGenerator) shadowGenerator.addShadowCaster(headerBoard, false);

  for (const faceDir of [-1, 1]) {
    const bannerFace = registerMesh(
      MeshBuilder.CreatePlane(
        `gBannerFace_${faceDir}`,
        { width: gantryWidth + 0.48, height: 1.15 },
        scene,
      ),
    );
    bannerFace.parent = headerBoard;
    bannerFace.position.z = faceDir * 0.235;
    if (faceDir > 0) bannerFace.rotation.y = Math.PI;
    bannerFace.material = bannerMat;
  }

  // Starting Lights Housing & 4 Lights
  const lightPodBar = MeshBuilder.CreateBox(
    'lightPodBar',
    { width: 5.2, height: 0.55, depth: 0.34 },
    scene,
  );
  lightPodBar.parent = gantryNode;
  lightPodBar.position.set(0, gantryHeight - 1.38, -0.18);
  lightPodBar.material = steelMat;
  meshes.push(lightPodBar);

  for (let l = 0; l < 4; l++) {
    // Per-race mutable light materials are intentionally local to this track build
    const lightMat = new PBRMaterial(`startLightMat_${l}`, scene);
    lightMat.albedoColor = new Color3(0.15, 0.15, 0.15);
    lightMat.emissiveColor = new Color3(0.1, 0.1, 0.1);
    lightMat.roughness = 0.15;
    localMaterials.push(lightMat);
    startLights.push(lightMat);

    const bulb = MeshBuilder.CreateSphere(`startBulb_${l}`, { diameter: 0.38, segments: 12 }, scene);
    bulb.parent = gantryNode;
    bulb.position.set((l - 1.5) * 1.15, gantryHeight - 1.38, -0.32);
    bulb.material = lightMat;
    meshes.push(bulb);
  }

  // 7. Miniature RC Paddock: Marshal Stand, Benches & Equipment Boxes
  const paddockMat = assets.getMaterialPreset('metal', {
    variant: 'paddockMetal',
    quality,
    tint: new Color3(0.24, 0.27, 0.3),
    roughness: 0.45,
    metallic: 0.6,
    cloudShadow: cs,
  });
  const sponsorMat = assets.createPBRMaterial('sponsorMat', {
    albedoTex: assets.sponsorTex,
    roughness: 0.48,
    metallic: 0.05,
    cloudShadow: cs,
  });
  const chevronMat = assets.createPBRMaterial('chevronMat', {
    albedoTex: assets.chevronTex,
    roughness: 0.5,
    metallic: 0.05,
    cloudShadow: cs,
  });

  const standSample = track.sampleAtDistance(16);
  const standNode = new TransformNode('marshalStand', scene);
  standNode.parent = root;
  standNode.position.set(
    standSample.position.x - standSample.flatRight.x * (standSample.width * 0.5 + 3.2),
    standSample.position.y,
    standSample.position.z - standSample.flatRight.z * (standSample.width * 0.5 + 3.2),
  );
  standNode.rotation.y = Math.atan2(standSample.tangent.x, standSample.tangent.z);

  const standDeck = registerMesh(
    MeshBuilder.CreateBox('standDeck', { width: 2.8, height: 0.22, depth: 7.5 }, scene),
    true,
  );
  standDeck.parent = standNode;
  standDeck.position.set(0, 2.2, 0);
  standDeck.material = timberDarkMat;

  const standRoof = registerMesh(
    MeshBuilder.CreateBox('standRoof', { width: 3.1, height: 0.14, depth: 7.8 }, scene),
    true,
  );
  standRoof.parent = standNode;
  standRoof.position.set(0, 4.3, 0);
  standRoof.material = sponsorMat;

  for (const lz of [-3.4, 3.4]) {
    for (const lx of [-1.2, 1.2]) {
      const leg = registerMesh(
        MeshBuilder.CreateBox(`sLeg_${lx}_${lz}`, { width: 0.2, height: 4.9, depth: 0.2 }, scene),
        true,
      );
      leg.parent = standNode;
      leg.position.set(lx, 1.85, lz);
      leg.material = paddockMat;
    }
  }

  const isNearTrackFeature = (dist: number): boolean => {
    const wrapped = track.wrapDistance(dist);
    const s = track.sampleAtDistance(wrapped);
    if (s.isBridge || s.isRamp) return true;
    for (const p of track.puddles) {
      let dd = Math.abs(wrapped - p.distance);
      if (dd > track.totalLength * 0.5) dd = track.totalLength - dd;
      if (dd < p.radius + 8.5) return true;
    }
    return false;
  };

  // Sponsor Boards using shared prototype
  const sponsorBoardProto = assets.getGeometry('infra:sponsorBoard', { quality });
  const sponsorDistances =
    track.definition.environmentId === 'cascade' ? [24, 195, 415, 600] : [24, 185, 360, 645];
  for (const dist of sponsorDistances) {
    if (isNearTrackFeature(dist)) continue;
    const bs = track.sampleAtDistance(dist);
    const side = dist === 24 ? 1 : -1;
    const bPos = new TransformNode(`sponsorNode_${dist}`, scene);
    bPos.parent = root;
    bPos.position.set(
      bs.position.x + bs.flatRight.x * (side * (bs.width * 0.5 + 2.1)),
      bs.position.y,
      bs.position.z + bs.flatRight.z * (side * (bs.width * 0.5 + 2.1)),
    );
    bPos.rotation.y = Math.atan2(bs.tangent.x, bs.tangent.z) + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);

    const board = sponsorBoardProto.clone(`spBoard_${dist}`, bPos, true)!;
    board.isVisible = true;
    board.position.y = 0.85;
    board.material = paddockMat;
    meshes.push(board);
    if (shadowGenerator) shadowGenerator.addShadowCaster(board, false);

    for (const faceDir of [-1, 1]) {
      const face = registerMesh(
        MeshBuilder.CreatePlane(`spFace_${dist}_${faceDir}`, { width: 4.72, height: 1.04 }, scene),
      );
      face.parent = board;
      face.position.z = faceDir * 0.08;
      if (faceDir > 0) face.rotation.y = Math.PI;
      face.material = sponsorMat;
    }

    for (const legX of [-1.8, 1.8]) {
      const leg = registerMesh(
        MeshBuilder.CreateBox(`spLeg_${dist}_${legX}`, { width: 0.14, height: 0.42, depth: 0.14 }, scene),
      );
      leg.parent = bPos;
      leg.position.set(legX, 0.21, 0);
      leg.material = paddockMat;
    }
  }

  // Pit Equipment Bench
  const pitSample = track.sampleAtDistance(track.wrapDistance(-6));
  const pitLat = pitSample.width * 0.5 + 2.8;
  const pitX = pitSample.position.x + pitSample.flatRight.x * pitLat;
  const pitZ = pitSample.position.z + pitSample.flatRight.z * pitLat;
  const pitY = track.getSurroundingTerrainHeight(pitX, pitZ, pitSample, Math.abs(pitLat), pitSample.width * 0.5);
  const pitYaw = Math.atan2(pitSample.tangent.x, pitSample.tangent.z);

  const pitBench = registerMesh(
    MeshBuilder.CreateBox('pitBench', { width: 1.2, height: 0.16, depth: 3.6 }, scene),
    true,
  );
  pitBench.position.set(pitX, pitY + 0.62, pitZ);
  pitBench.rotation.y = pitYaw;
  pitBench.material = timberDarkMat;

  for (const lz of [-1.5, 1.5]) {
    for (const lx of [-0.46, 0.46]) {
      const pLeg = registerMesh(
        MeshBuilder.CreateBox(`pitLeg_${lx}_${lz}`, { width: 0.12, height: 1.1, depth: 0.12 }, scene),
      );
      pLeg.parent = pitBench;
      pLeg.position.set(lx, -0.52, lz);
      pLeg.material = paddockMat;
    }
  }

  const toolBox = registerMesh(
    MeshBuilder.CreateBox('pitToolBox', { width: 0.65, height: 0.42, depth: 0.95 }, scene),
    true,
  );
  toolBox.position.set(pitX, pitY + 0.91, pitZ);
  toolBox.rotation.y = pitYaw + 0.15;
  toolBox.material = curbRedMat;

  // Directional Chevron Signs using shared prototype
  const chevSignProto = assets.getGeometry('infra:chevronSign', { quality });
  const chevronDistances =
    track.definition.environmentId === 'cascade' ? [112, 232, 488] : [135, 395, 560];
  for (const dist of chevronDistances) {
    if (isNearTrackFeature(dist)) continue;
    const csSample = track.sampleAtDistance(dist);
    const outerSide = csSample.curvature >= 0 ? -1 : 1;
    const sign = chevSignProto.clone(`chevSign_${dist}`, root, true)!;
    sign.isVisible = true;
    sign.position.set(
      csSample.position.x + csSample.flatRight.x * (outerSide * (csSample.width * 0.5 + 1.8)),
      csSample.position.y + 1.35,
      csSample.position.z + csSample.flatRight.z * (outerSide * (csSample.width * 0.5 + 1.8)),
    );
    sign.rotation.y = Math.atan2(csSample.tangent.x, csSample.tangent.z);
    sign.material = paddockMat;
    meshes.push(sign);
    if (shadowGenerator) shadowGenerator.addShadowCaster(sign, false);

    for (const faceDir of [-1, 1]) {
      const cFace = registerMesh(
        MeshBuilder.CreatePlane(`chevFace_${dist}_${faceDir}`, { width: 2.14, height: 0.98 }, scene),
      );
      cFace.parent = sign;
      cFace.position.z = faceDir * 0.06;
      if (faceDir > 0) cFace.rotation.y = Math.PI;
      cFace.material = chevronMat;
    }

    const post = registerMesh(
      MeshBuilder.CreateCylinder(`chevPost_${dist}`, { diameter: 0.12, height: 1.4, tessellation: 8 }, scene),
      false,
    );
    post.position.set(sign.position.x, csSample.position.y + 0.7, sign.position.z);
    post.material = paddockMat;
  }

  // 8. Trackside Racing Flags & Checkpoint Markers (poles batched via ThinInstances, wind-fluttering cloth pennants)
  const flagMat = assets.createPBRMaterial('raceFlagMat', {
    color: new Color3(0.95, 0.46, 0.08),
    roughness: 0.62,
    metallic: 0.02,
    backFaceCulling: false,
    cloudShadow: cs,
    wind: assets.sharedWind,
    windConfig: { swayAmplitude: 0.42, heightOrigin: -0.35, flutterFreq: 7.4 },
  });
  const flagRedMat = assets.createPBRMaterial('raceFlagRedMat', {
    color: new Color3(0.86, 0.16, 0.13),
    roughness: 0.62,
    metallic: 0.02,
    backFaceCulling: false,
    cloudShadow: cs,
    wind: assets.sharedWind,
    windConfig: { swayAmplitude: 0.42, heightOrigin: -0.35, flutterFreq: 7.4 },
  });
  const poleMat = assets.getMaterialPreset('metal', {
    variant: 'flagPole',
    quality,
    tint: new Color3(0.84, 0.86, 0.9),
    roughness: 0.3,
    metallic: 0.8,
  });

  const cpPoleMats: Matrix[] = [];
  const pennantProto = assets.getGeometry('infra:flagPennant', { quality });
  track.checkpoints.forEach((cp, idx) => {
    if (idx === 0) return;
    const halfW = cp.width * 0.5;
    for (const side of [-1, 1]) {
      const px = cp.position.x + cp.flatRight.x * (side * (halfW + 0.95));
      const py = cp.position.y + 1.5;
      const pz = cp.position.z + cp.flatRight.z * (side * (halfW + 0.95));
      cpPoleMats.push(Matrix.Translation(px, py, pz));

      const pennant = pennantProto.clone(`cpFlag_${idx}_${side}`, root, true)!;
      pennant.isVisible = true;
      pennant.position.set(px, py + 1.18, pz);
      pennant.rotation.y = Math.atan2(cp.tangent.x, cp.tangent.z) + (side > 0 ? Math.PI : 0);
      pennant.material = idx % 2 === 0 ? flagMat : flagRedMat;
      meshes.push(pennant);
      flagMeshes.push(pennant);
    }
  });
  emitThinBatch('infra:flagPole', 'cpPoles_batch', poleMat, cpPoleMats, true);

  return {
    root,
    startLights,
    flagMeshes,
    bridgeMeshes,
    dispose: () => {
      meshes.forEach((m) => m.dispose());
      localMaterials.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
