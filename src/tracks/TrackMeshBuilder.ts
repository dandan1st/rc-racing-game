import {
  Color3,
  InstancedMesh,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  TransformNode,
  VertexData,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from './TrackGenerator';
import { DirtShaderPlugin } from './DirtShaderPlugin';
import { CloudShadowPlugin, CloudShadowUniformState } from '../environments/CloudShadowPlugin';
import type { GraphicsQuality, SurfaceType, TrackSample } from '../types/game';

export interface BuiltTrackVisuals {
  root: TransformNode;
  startLights: PBRMaterial[];
  flagMeshes: Mesh[];
  dispose: () => void;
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
): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];

  const count = endIdx - startIdx + 1;
  const cols = 13;

  for (let row = 0; row < count; row++) {
    const sIdx = closedWrap && row === count - 1 ? 0 : startIdx + row;
    const s = samples[sIdx % samples.length];
    const halfW = s.width * 0.5 * widthScale;
    const vCoord = s.distance * vScale;

    for (let c = 0; c < cols; c++) {
      const uNorm = c / (cols - 1);
      const latFactor = (uNorm - 0.5) * 2;
      const absLat = Math.abs(latFactor);
      const edgeNoise = isShoulder
        ? 1.0 + Math.sin(s.distance * 0.72 + latFactor * 5.3) * 0.065
        : 1.0;
      const lat = latFactor * halfW * edgeNoise;
      const crown = s.isBridge ? 0 : Math.max(0, 1.0 - Math.pow(absLat, 2.2)) * 0.075;
      const shoulderApronDrop =
        isShoulder && !s.isBridge && absLat > 0.76
          ? -Math.pow((absLat - 0.76) / 0.24, 1.5) * 0.085
          : 0;

      const px = s.position.x + s.right.x * lat + s.up.x * (yOffset + crown + shoulderApronDrop);
      const py = s.position.y + s.right.y * lat + s.up.y * (yOffset + crown + shoulderApronDrop);
      const pz = s.position.z + s.right.z * lat + s.up.z * (yOffset + crown + shoulderApronDrop);

      positions.push(px, py, pz);
      uvs.push(uNorm, vCoord);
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
  vd.applyToMesh(mesh);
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
  const instances: InstancedMesh[] = [];
  const materials: PBRMaterial[] = [];
  const startLights: PBRMaterial[] = [];
  const flagMeshes: Mesh[] = [];

  const registerMesh = (m: Mesh, castShadow = false) => {
    m.parent = root;
    meshes.push(m);
    if (castShadow && shadowGenerator) {
      shadowGenerator.addShadowCaster(m, false);
    }
    return m;
  };

  // Full PBR Surface Materials with Procedural Multi-Layer Soil/Gravel/Tire-Rut Detail
  const dirtMat = assets.createPBRMaterial('trackDirtMat', {
    albedoTex: assets.dirtAlbedo,
    bumpTex: assets.dirtNormal,
    metallicTex: assets.dirtOrm,
    color: Color3.White(),
    roughness: 1.0,
    metallic: 0.0,
  });
  new DirtShaderPlugin(dirtMat, 'dirt');

  const woodMat = assets.createPBRMaterial('trackWoodMat', {
    albedoTex: assets.woodAlbedo,
    bumpTex: assets.woodNormal,
    metallicTex: assets.woodOrm,
    color: Color3.White(),
    roughness: 1.0,
    metallic: 0.08,
  });
  new DirtShaderPlugin(woodMat, 'wood');

  const gravelMat = assets.createPBRMaterial('trackGravelMat', {
    albedoTex: assets.gravelAlbedo,
    bumpTex: assets.gravelNormal,
    metallicTex: assets.gravelOrm,
    color: Color3.White(),
    roughness: 1.0,
    metallic: 0.02,
  });
  new DirtShaderPlugin(gravelMat, 'gravel');

  const isPavedTrack = track.samples.some((s) => s.surface === 'asphalt' || s.surface === 'concrete');
  const shoulderMat = assets.createPBRMaterial('trackShoulderMat', {
    albedoTex: isPavedTrack ? assets.asphaltAlbedo : assets.dirtAlbedo,
    bumpTex: isPavedTrack ? assets.asphaltNormal : assets.dirtNormal,
    metallicTex: isPavedTrack ? assets.asphaltOrm : assets.dirtOrm,
    color: isPavedTrack ? new Color3(0.72, 0.74, 0.78) : new Color3(0.76, 0.71, 0.64),
    roughness: 1.0,
    metallic: 0.0,
    alpha: isPavedTrack ? 1.0 : 0.99,
  });
  if (!isPavedTrack) {
    shoulderMat.needDepthPrePass = false;
  }
  new DirtShaderPlugin(shoulderMat, isPavedTrack ? 'concrete' : 'shoulder');

  const timberDarkMat = assets.createPBRMaterial('timberDarkMat', {
    albedoTex: assets.woodAlbedo,
    bumpTex: assets.woodNormal,
    metallicTex: assets.woodOrm,
    color: new Color3(0.65, 0.56, 0.48),
    roughness: 0.92,
    metallic: 0.04,
  });

  const curbRedMat = assets.createPBRMaterial('curbRedMat', {
    color: new Color3(0.84, 0.16, 0.13),
    roughness: 0.58,
    metallic: 0.04,
  });
  const curbWhiteMat = assets.createPBRMaterial('curbWhiteMat', {
    color: new Color3(0.9, 0.88, 0.84),
    roughness: 0.58,
    metallic: 0.04,
  });
  const rampTrimMat = assets.createPBRMaterial('rampTrimMat', {
    albedoTex: assets.woodAlbedo,
    bumpTex: assets.woodNormal,
    color: new Color3(0.95, 0.68, 0.16),
    roughness: 0.62,
    metallic: 0.06,
  });
  const tireBarrierBlackMat = assets.createPBRMaterial('tireBarrierBlack', {
    albedoTex: assets.tireTreadAlbedo,
    bumpTex: assets.tireTreadNormal,
    color: new Color3(0.65, 0.65, 0.68),
    roughness: 0.88,
    metallic: 0.02,
  });
  const tireBarrierRedMat = assets.createPBRMaterial('tireBarrierRed', {
    color: new Color3(0.82, 0.16, 0.14),
    roughness: 0.72,
    metallic: 0.02,
  });
  const tireBarrierWhiteMat = assets.createPBRMaterial('tireBarrierWhite', {
    color: new Color3(0.9, 0.89, 0.86),
    roughness: 0.72,
    metallic: 0.02,
  });

  const asphaltMat = assets.createPBRMaterial('trackAsphaltMat', {
    albedoTex: assets.asphaltAlbedo,
    bumpTex: assets.asphaltNormal,
    metallicTex: assets.asphaltOrm,
    color: Color3.White(),
    roughness: 1.0,
    metallic: 0.03,
  });
  new DirtShaderPlugin(asphaltMat, 'asphalt');

  const concreteMat = assets.createPBRMaterial('trackConcreteMat', {
    albedoTex: assets.concreteAlbedo,
    bumpTex: assets.concreteNormal,
    metallicTex: assets.concreteOrm,
    color: Color3.White(),
    roughness: 1.0,
    metallic: 0.03,
  });
  new DirtShaderPlugin(concreteMat, 'concrete');

  materials.push(
    dirtMat,
    woodMat,
    gravelMat,
    asphaltMat,
    concreteMat,
    shoulderMat,
    timberDarkMat,
    curbRedMat,
    curbWhiteMat,
    rampTrimMat,
    tireBarrierBlackMat,
    tireBarrierRedMat,
    tireBarrierWhiteMat,
  );

  if (cloudShadow) {
    for (const mat of materials) {
      new CloudShadowPlugin(mat, cloudShadow, 1.0);
    }
  }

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
      0.24,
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
      );
      registerMesh(ribbon);
      runStart = i;
    }
  }

  // 2. Elevated Wooden Bridge Deck Underside, Timber Guardrails & Support Pilings
  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (!s.isBridge) continue;
    const halfW = s.width * 0.5;
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);

    for (const side of [-1, 1]) {
      const rx = s.position.x + s.right.x * (side * (halfW + 0.18));
      const ry = s.position.y + s.right.y * (side * (halfW + 0.18));
      const rz = s.position.z + s.right.z * (side * (halfW + 0.18));

      if (i % 4 === 0) {
        const post = registerMesh(
          MeshBuilder.CreateBox(`bPost_${i}_${side}`, { width: 0.28, height: 1.05, depth: 0.28 }, scene),
          true,
        );
        post.position.set(rx, ry + 0.38, rz);
        post.rotation.y = yaw;
        post.material = timberDarkMat;

        const pilingH = Math.max(1.8, ry + 1.6);
        const piling = registerMesh(
          MeshBuilder.CreateCylinder(
            `bPiling_${i}_${side}`,
            { diameter: 0.42, height: pilingH, tessellation: 10 },
            scene,
          ),
          true,
        );
        piling.position.set(
          s.position.x + s.right.x * (side * (halfW - 0.55)),
          ry - pilingH * 0.5,
          s.position.z + s.right.z * (side * (halfW - 0.55)),
        );
        piling.material = timberDarkMat;
      }

      const rail = registerMesh(
        MeshBuilder.CreateBox(`bRail_${i}_${side}`, { width: 0.22, height: 0.24, depth: 2.2 }, scene),
        true,
      );
      rail.position.set(rx, ry + 0.68, rz);
      rail.rotation.y = yaw;
      rail.material = rampTrimMat;
    }

    if (i % 4 === 0) {
      const crossBrace = registerMesh(
        MeshBuilder.CreateBox(`bCross_${i}`, { width: s.width - 0.4, height: 0.22, depth: 0.22 }, scene),
        false,
      );
      crossBrace.position.set(s.position.x, s.position.y - 1.15, s.position.z);
      crossBrace.rotation.y = yaw;
      crossBrace.material = timberDarkMat;
    }

    const beam = registerMesh(
      MeshBuilder.CreateBox(`bDeck_${i}`, { width: s.width + 0.6, height: 0.44, depth: 2.08 }, scene),
      true,
    );
    beam.position.set(s.position.x, s.position.y - 0.2, s.position.z);
    beam.rotation.y = yaw;
    beam.material = timberDarkMat;
  }

  // 3. Jump Ramp Timber Crib Support Walls & Safety Side Rails
  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (!s.isRamp) continue;
    const halfW = s.width * 0.5;
    const rYaw = Math.atan2(s.tangent.x, s.tangent.z);
    for (const side of [-1, 1]) {
      const skirt = registerMesh(
        MeshBuilder.CreateBox(`rSkirt_${i}_${side}`, { width: 0.34, height: 2.75, depth: 2.15 }, scene),
        true,
      );
      skirt.position.set(
        s.position.x + s.right.x * (side * (halfW + 0.14)),
        s.position.y - 1.32,
        s.position.z + s.right.z * (side * (halfW + 0.14)),
      );
      skirt.rotation.y = rYaw;
      skirt.material = timberDarkMat;

      const capRail = registerMesh(
        MeshBuilder.CreateBox(`rCap_${i}_${side}`, { width: 0.38, height: 0.18, depth: 2.18 }, scene),
        false,
      );
      capRail.position.set(
        s.position.x + s.right.x * (side * (halfW + 0.14)),
        s.position.y + 0.1,
        s.position.z + s.right.z * (side * (halfW + 0.14)),
      );
      capRail.rotation.y = rYaw;
      capRail.material = rampTrimMat;
    }
  }

  // 4. Instanced Corner Curbs & Stacked Tire Barriers
  const curbProto = MeshBuilder.CreateBox('proto_curb', { width: 0.68, height: 0.15, depth: 2.02 }, scene);
  curbProto.isVisible = false;
  curbProto.material = curbRedMat;
  meshes.push(curbProto);

  const curbWProto = MeshBuilder.CreateBox('proto_curbW', { width: 0.68, height: 0.15, depth: 2.02 }, scene);
  curbWProto.isVisible = false;
  curbWProto.material = curbWhiteMat;
  meshes.push(curbWProto);

  const tireProtoBlack = MeshBuilder.CreateTorus(
    'proto_tBarB',
    { diameter: 0.95, thickness: 0.36, tessellation: 14 },
    scene,
  );
  tireProtoBlack.isVisible = false;
  tireProtoBlack.material = tireBarrierBlackMat;
  meshes.push(tireProtoBlack);

  const tireProtoRed = MeshBuilder.CreateTorus(
    'proto_tBarR',
    { diameter: 0.95, thickness: 0.36, tessellation: 14 },
    scene,
  );
  tireProtoRed.isVisible = false;
  tireProtoRed.material = tireBarrierRedMat;
  meshes.push(tireProtoRed);

  const tireProtoWhite = MeshBuilder.CreateTorus(
    'proto_tBarW',
    { diameter: 0.95, thickness: 0.36, tessellation: 14 },
    scene,
  );
  tireProtoWhite.isVisible = false;
  tireProtoWhite.material = tireBarrierWhiteMat;
  meshes.push(tireProtoWhite);

  const showBarriers = quality !== 'low';

  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    if (s.isBridge || s.isRamp) continue;
    const curv = Math.abs(s.curvature);
    if (curv > 0.021) {
      const outerSide = s.curvature > 0 ? -1 : 1;
      const halfW = s.width * 0.5;
      const proto = Math.floor(i / 2) % 2 === 0 ? curbProto : curbWProto;
      const inst = proto.createInstance(`curb_${i}`);
      inst.parent = root;
      inst.position.set(
        s.position.x + s.right.x * (outerSide * (halfW + 0.18)),
        s.position.y + s.right.y * (outerSide * (halfW + 0.18)) + 0.04,
        s.position.z + s.right.z * (outerSide * (halfW + 0.18)),
      );
      inst.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
      instances.push(inst);

      // Stacked tire barriers on tight hairpins & fast outside corners
      if (showBarriers && curv > 0.032 && i % 4 === 0) {
        const tProto =
          Math.floor(i / 4) % 3 === 0
            ? tireProtoRed
            : Math.floor(i / 4) % 3 === 1
              ? tireProtoWhite
              : tireProtoBlack;
        for (let stack = 0; stack < 2; stack++) {
          const tInst = tProto.createInstance(`tireBar_${i}_${stack}`);
          tInst.parent = root;
          tInst.position.set(
            s.position.x + s.flatRight.x * (outerSide * (halfW + 1.05)),
            s.position.y + 0.18 + stack * 0.34,
            s.position.z + s.flatRight.z * (outerSide * (halfW + 1.05)),
          );
          instances.push(tInst);
        }
      }
    }
  }

  // 4b. Non-colliding 1:10 scale angular pebbles & soil clods along dirt/gravel track shoulders
  if (quality !== 'low') {
    const pebbleProto = MeshBuilder.CreateIcoSphere('protoShoulderPebble', { radius: 0.11, subdivisions: 1 }, scene);
    pebbleProto.scaling.set(1.25, 0.52, 0.95);
    pebbleProto.material = gravelMat;
    pebbleProto.isVisible = false;
    pebbleProto.isPickable = false;
    meshes.push(pebbleProto);

    const clodProto = MeshBuilder.CreateIcoSphere('protoShoulderClod', { radius: 0.12, subdivisions: 1 }, scene);
    clodProto.scaling.set(1.15, 0.45, 1.05);
    clodProto.material = dirtMat;
    clodProto.isVisible = false;
    clodProto.isPickable = false;
    meshes.push(clodProto);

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

      const proto = s.surface === 'gravel' || hash > 0.42 ? pebbleProto : clodProto;
      const pInst = proto.createInstance(`shStone_${pebbleCount++}`);
      pInst.parent = root;
      pInst.position.set(px, py, pz);
      pInst.rotation.set(0.08, hash * Math.PI * 2, 0.06);
      const sc = 0.65 + (hash * 7.3 % 0.85);
      pInst.scaling.scaleInPlace(sc);
      pInst.isPickable = false;
      instances.push(pInst);
    }
  }

  // 5. Road Puddles are constructed & animated by WaterSystem

  // 6. Start / Finish Line + Steel Truss Gantry + Countdown Lights
  const startSample = track.sampleAtDistance(0);
  const startYaw = Math.atan2(startSample.tangent.x, startSample.tangent.z);

  const finishLine = registerMesh(
    MeshBuilder.CreateGround('finishLine', { width: startSample.width, height: 2.6 }, scene),
  );
  finishLine.position.set(
    startSample.position.x,
    startSample.position.y + 0.12,
    startSample.position.z,
  );
  finishLine.rotation.y = startYaw;
  const checkMat = assets.createPBRMaterial('checkLineMat', {
    albedoTex: assets.checkeredTex,
    roughness: 0.7,
    metallic: 0.02,
  });
  materials.push(checkMat);
  finishLine.material = checkMat;

  const gridMat = assets.createPBRMaterial('gridBoxMat', {
    color: new Color3(0.92, 0.85, 0.66),
    roughness: 0.72,
    metallic: 0.0,
  });
  materials.push(gridMat);
  if (cloudShadow) {
    new CloudShadowPlugin(checkMat, cloudShadow, 1.0);
    new CloudShadowPlugin(gridMat, cloudShadow, 1.0);
  }
  for (let g = 0; g < 4; g++) {
    const rowDist = track.wrapDistance(-4.5 - Math.floor(g / 2) * 3.8);
    const lat = (g % 2 === 0 ? -1 : 1) * 2.2;
    const gs = track.sampleAtDistance(rowDist);
    const box = registerMesh(
      MeshBuilder.CreatePlane(`gridSlot_${g}`, { width: 1.5, height: 2.2 }, scene),
    );
    box.rotation.x = Math.PI * 0.5;
    box.rotation.z = -Math.atan2(gs.tangent.x, gs.tangent.z);
    box.position.set(
      gs.position.x + gs.flatRight.x * lat,
      gs.position.y + 0.09,
      gs.position.z + gs.flatRight.z * lat,
    );
    box.material = gridMat;
  }

  // Gantry Truss Structure
  const gantryWidth = startSample.width + 2.0;
  const gantryHeight = 4.7;
  const gantryNode = new TransformNode('startGantry', scene);
  gantryNode.parent = root;
  gantryNode.position.set(startSample.position.x, startSample.position.y, startSample.position.z);
  gantryNode.rotation.y = startYaw;

  const steelMat = assets.createPBRMaterial('gantrySteel', {
    color: new Color3(0.18, 0.21, 0.25),
    roughness: 0.36,
    metallic: 0.78,
  });
  const bannerMat = assets.createPBRMaterial('gantryBannerMat', {
    albedoTex: assets.bannerTex,
    roughness: 0.4,
    metallic: 0.08,
    emissive: new Color3(0.14, 0.11, 0.04),
  });
  materials.push(steelMat, bannerMat);

  for (const side of [-1, 1]) {
    const pillar = MeshBuilder.CreateBox(
      `gPillar_${side}`,
      { width: 0.5, height: gantryHeight, depth: 0.5 },
      scene,
    );
    pillar.parent = gantryNode;
    pillar.position.set(side * (gantryWidth * 0.5), gantryHeight * 0.5, 0);
    pillar.material = steelMat;
    meshes.push(pillar);
    if (shadowGenerator) shadowGenerator.addShadowCaster(pillar, false);

    // Concrete footing pad
    const foot = MeshBuilder.CreateBox(
      `gFoot_${side}`,
      { width: 0.85, height: 0.35, depth: 0.85 },
      scene,
    );
    foot.parent = gantryNode;
    foot.position.set(side * (gantryWidth * 0.5), 0.17, 0);
    foot.material = curbWhiteMat;
    meshes.push(foot);
  }

  const headerBoard = MeshBuilder.CreateBox(
    'gHeader',
    { width: gantryWidth + 0.6, height: 1.25, depth: 0.45 },
    scene,
  );
  headerBoard.parent = gantryNode;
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

  // Starting Lights Housing & 4 Lights (facing -Z toward the starting grid)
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
    const lightMat = new PBRMaterial(`startLightMat_${l}`, scene);
    lightMat.albedoColor = new Color3(0.15, 0.15, 0.15);
    lightMat.emissiveColor = new Color3(0.1, 0.1, 0.1);
    lightMat.roughness = 0.15;
    materials.push(lightMat);
    startLights.push(lightMat);

    const bulb = MeshBuilder.CreateSphere(`startBulb_${l}`, { diameter: 0.38, segments: 12 }, scene);
    bulb.parent = gantryNode;
    bulb.position.set((l - 1.5) * 1.15, gantryHeight - 1.38, -0.32);
    bulb.material = lightMat;
    meshes.push(bulb);
  }

  // 7. Miniature RC Paddock: Marshal Stand, Benches & Equipment Boxes near Start Straight
  const paddockMat = assets.createPBRMaterial('paddockMetal', {
    color: new Color3(0.24, 0.27, 0.3),
    roughness: 0.45,
    metallic: 0.6,
  });
  const sponsorMat = assets.createPBRMaterial('sponsorMat', {
    albedoTex: assets.sponsorTex,
    roughness: 0.48,
    metallic: 0.05,
  });
  const chevronMat = assets.createPBRMaterial('chevronMat', {
    albedoTex: assets.chevronTex,
    roughness: 0.5,
    metallic: 0.05,
  });
  materials.push(paddockMat, sponsorMat, chevronMat);

  // Track Marshal Driver Stand on left of start straight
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

  // Sponsor Boards along opening straight & key sections (grounded on steel posts, upright dual faces)
  for (const dist of [24, 185, 360, 645]) {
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

    const board = registerMesh(
      MeshBuilder.CreateBox(`spBoard_${dist}`, { width: 4.8, height: 1.1, depth: 0.14 }, scene),
      true,
    );
    board.parent = bPos;
    board.position.y = 0.85;
    board.material = paddockMat;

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

  // Pit Equipment Tool Cases & Bench on right side of start grid (grounded cleanly on slope)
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

  // Directional Chevron Signs before Chicane, Big Jump, and Tight Hairpin
  for (const dist of [135, 395, 560]) {
    const cs = track.sampleAtDistance(dist);
    const outerSide = cs.curvature >= 0 ? -1 : 1;
    const sign = registerMesh(
      MeshBuilder.CreateBox(`chevSign_${dist}`, { width: 2.2, height: 1.05, depth: 0.1 }, scene),
      true,
    );
    sign.position.set(
      cs.position.x + cs.flatRight.x * (outerSide * (cs.width * 0.5 + 1.8)),
      cs.position.y + 1.35,
      cs.position.z + cs.flatRight.z * (outerSide * (cs.width * 0.5 + 1.8)),
    );
    sign.rotation.y = Math.atan2(cs.tangent.x, cs.tangent.z);
    sign.material = paddockMat;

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
    post.position.set(sign.position.x, cs.position.y + 0.7, sign.position.z);
    post.material = paddockMat;
  }

  // 8. Trackside Racing Flags & Checkpoint Markers
  const flagMat = assets.createPBRMaterial('raceFlagMat', {
    color: new Color3(0.95, 0.46, 0.08),
    roughness: 0.62,
    metallic: 0.02,
  });
  const poleMat = assets.createPBRMaterial('flagPoleMat', {
    color: new Color3(0.84, 0.86, 0.9),
    roughness: 0.3,
    metallic: 0.8,
  });
  materials.push(flagMat, poleMat);

  track.checkpoints.forEach((cp, idx) => {
    if (idx === 0) return;
    const halfW = cp.width * 0.5;
    for (const side of [-1, 1]) {
      const pole = registerMesh(
        MeshBuilder.CreateCylinder(
          `cpPole_${idx}_${side}`,
          { diameter: 0.12, height: 3.1, tessellation: 8 },
          scene,
        ),
        true,
      );
      pole.position.set(
        cp.position.x + cp.flatRight.x * (side * (halfW + 0.95)),
        cp.position.y + 1.5,
        cp.position.z + cp.flatRight.z * (side * (halfW + 0.95)),
      );
      pole.material = poleMat;

      const pennant = registerMesh(
        MeshBuilder.CreateBox(`cpFlag_${idx}_${side}`, { width: 0.85, height: 0.52, depth: 0.04 }, scene),
      );
      pennant.position.set(
        pole.position.x - cp.flatRight.x * side * 0.45,
        pole.position.y + 1.15,
        pole.position.z - cp.flatRight.z * side * 0.45,
      );
      pennant.rotation.y = Math.atan2(cp.tangent.x, cp.tangent.z);
      pennant.material = idx % 2 === 0 ? flagMat : curbRedMat;
      flagMeshes.push(pennant);
    }
  });

  return {
    root,
    startLights,
    flagMeshes,
    dispose: () => {
      instances.forEach((i) => i.dispose());
      meshes.forEach((m) => m.dispose());
      materials.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
