import {
  Color3,
  InstancedMesh,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { createSeededRandom } from '../assets/geometry/NatureGeometryBuilders';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import { WindUniformState } from './VegetationWindPlugin';
import { CloudShadowUniformState } from './CloudShadowPlugin';
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

export interface VegetationResult {
  root: TransformNode;
  colliders: ObstacleCollider[];
  swayingFoliage: TransformNode[];
  dispose: () => void;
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
  const ownedMeshes: Mesh[] = [];
  const instances: InstancedMesh[] = [];
  const colliders: ObstacleCollider[] = [];
  const swayingFoliage: TransformNode[] = [];
  const rand = createSeededRandom(7731);
  const cs = cloudShadow ?? assets.sharedCloudShadow;

  const densityScale = isSoftwareGl
    ? 0.68
    : quality === 'low'
      ? 0.62
      : quality === 'medium'
        ? 0.88
        : quality === 'ultra'
          ? 1.28
          : 1.0;

  // Shared PBR Materials cached via AssetManager & ProceduralMaterialLibrary
  const barkMat = assets.createPBRMaterial('barkMat', {
    quality,
    albedoTex: assets.barkAlbedo,
    bumpTex: assets.barkNormal,
    color: new Color3(0.95, 0.92, 0.88),
    roughness: 0.92,
    metallic: 0.0,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.048, heightOrigin: 0.0, flutterFreq: 1.4 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const foliageBounce = new Color3(0.035, 0.055, 0.025);

  const pineNeedleMat = assets.createPBRMaterial('pineNeedleVolMat', {
    quality,
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.26, 0.42, 0.24),
    emissive: foliageBounce,
    roughness: 0.82,
    metallic: 0.0,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.2, heightOrigin: -0.6, flutterFreq: 3.4 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const spruceNeedleMat = assets.createPBRMaterial('spruceNeedleVolMat', {
    quality,
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.22, 0.37, 0.26),
    emissive: foliageBounce,
    roughness: 0.84,
    metallic: 0.0,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.22, heightOrigin: -0.6, flutterFreq: 3.8 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafMat = assets.createPBRMaterial('broadleafVolMat', {
    quality,
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.36, 0.52, 0.25),
    emissive: foliageBounce,
    roughness: 0.78,
    metallic: 0.0,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.24, heightOrigin: -0.8, flutterFreq: 4.5 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const broadleafWarmMat = assets.createPBRMaterial('broadleafWarmVolMat', {
    quality,
    albedoTex: assets.terrainAlbedo,
    bumpTex: assets.terrainNormal,
    color: new Color3(0.48, 0.52, 0.24),
    emissive: foliageBounce,
    roughness: 0.78,
    metallic: 0.0,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.24, heightOrigin: -0.8, flutterFreq: 4.5 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const fernMat = assets.createPBRMaterial('fern3DMat', {
    quality,
    albedoTex: assets.terrainAlbedo,
    color: new Color3(0.18, 0.30, 0.12),
    emissive: new Color3(0, 0, 0),
    roughness: 0.88,
    metallic: 0.0,
    backFaceCulling: false,
    wind: sharedWind,
    windConfig: { swayAmplitude: 0.3, heightOrigin: 0.0, flutterFreq: 5.0 },
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const rockMat = assets.getMaterialPreset('rock', {
    variant: 'forestBoulder',
    quality: 'low',
    tint: new Color3(0.92, 0.9, 0.87),
    roughness: 0.88,
    metallic: 0.03,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  const flowerMat = assets.createPBRMaterial('wildflowerMat', {
    color: new Color3(0.88, 0.78, 0.36),
    roughness: 0.65,
    metallic: 0.0,
  });

  const fenceWoodMat = assets.getMaterialPreset('wood', {
    variant: 'fenceWood',
    quality,
    tint: new Color3(0.72, 0.66, 0.58),
    roughness: 0.86,
    metallic: 0.02,
    dirtMode: false,
    cloudShadow: cs,
    cloudShadowIntensity: 0.85,
  });

  // --- Clone shared Geometry Prototypes locally for per-material instancing (keeps AssetRegistry prototypes clean) ---
  const bindLocalProto = (
    geomId: Parameters<AssetManager['getGeometry']>[0],
    seed: number,
    mat: PBRMaterial,
    localName: string,
  ): Mesh => {
    const sharedProto = assets.getGeometry(geomId, { quality, seed });
    const clone = sharedProto.clone(localName, root, true)!;
    clone.material = mat;
    clone.isVisible = false;
    ownedMeshes.push(clone);
    return clone;
  };

  // Tree prototypes (instanced individually for per-tree shadow casting & hierarchical foliage)
  const pineTrunkProto = bindLocalProto('tree:pineTrunk', 101, barkMat, 'veg_pineTrunkProto');
  const spruceTrunkProto = bindLocalProto('tree:spruceTrunk', 202, barkMat, 'veg_spruceTrunkProto');
  const pineBoughLower = bindLocalProto('tree:pineBoughLow', 303, pineNeedleMat, 'veg_pineBLowProto');
  const pineBoughMid = bindLocalProto('tree:pineBoughMid', 404, pineNeedleMat, 'veg_pineBMidProto');
  const pineBoughTop = bindLocalProto('tree:pineBoughTop', 505, pineNeedleMat, 'veg_pineBTopProto');
  const spruceBough = bindLocalProto('tree:spruceBough', 606, spruceNeedleMat, 'veg_spruceBProto');
  const oakTrunkProtoA = bindLocalProto('tree:broadleafTrunk', 707, barkMat, 'veg_oakTrunkAProto');
  const oakTrunkProtoB = bindLocalProto('tree:broadleafTrunk', 808, barkMat, 'veg_oakTrunkBProto');
  const oakCrownProto = bindLocalProto('tree:broadleafCrown', 909, broadleafMat, 'veg_oakCrownProto');
  const oakCrownWarmProto = bindLocalProto('tree:broadleafCrownWarm', 919, broadleafWarmMat, 'veg_oakCrownWarmProto');

  // Shadow-casting main boulders prototype
  const graniteInstProto = bindLocalProto('rock:angularGranite', 17, rockMat, 'veg_graniteCastProto');
  const sedimentaryInstProto = bindLocalProto('rock:sedimentary', 48, rockMat, 'veg_sedimentaryCastProto');
  const boulderInstProto = bindLocalProto('rock:weatheredBoulder', 53, rockMat, 'veg_boulderCastProto');
  const riverInstProto = bindLocalProto('rock:riverStone', 31, rockMat, 'veg_riverCastProto');

  const addInst = (proto: Mesh, name: string, castShadow = false): InstancedMesh => {
    const inst = proto.createInstance(name);
    inst.parent = root;
    instances.push(inst);
    if (castShadow && shadowGenerator && !isSoftwareGl && quality !== 'low') {
      shadowGenerator.addShadowCaster(inst, false);
    }
    return inst;
  };

  // ThinInstance accumulation buffers for static scatter (cuts hundreds of scene nodes -> 1 draw call per geometry)
  const fernMats: Matrix[] = [];
  const shrubMats: Matrix[] = [];
  const flowerMats: Matrix[] = [];
  const rootMats: Matrix[] = [];
  const logMats: Matrix[] = [];
  const satGraniteMats: Matrix[] = [];
  const satRiverMats: Matrix[] = [];
  const fencePostMats: Matrix[] = [];
  const fenceRailMats: Matrix[] = [];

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

  // --- 1. Organic Tree Groves ---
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

    if (rand() < 0.72) {
      const fx = x + (rand() - 0.5) * 3.8;
      const fz = z + (rand() - 0.5) * 3.8;
      const fc = track.findClosestSample(fx, fz);
      if (Math.abs(fc.lateralOffset) > fc.sample.width * 0.5 + 2.3) {
        const fy = track.getSurroundingTerrainHeight(fx, fz);
        const fs = 0.8 + rand() * 0.75;
        fernMats.push(
          Matrix.Compose(
            new Vector3(fs, fs, fs),
            Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
            new Vector3(fx, fy - 0.02, fz),
          ),
        );
      }
    }

    if (rand() < 0.42) {
      const rAng = rand() * Math.PI * 2;
      rootMats.push(
        Matrix.Compose(
          Vector3.One(),
          Quaternion.RotationYawPitchRoll(-rAng, 0, 1.32),
          new Vector3(x + Math.cos(rAng) * 0.35, y + 0.06, z + Math.sin(rAng) * 0.35),
        ),
      );
    }

    treeIdx++;
  }

  // --- 2. Dense 3D Understory Cover (Batched ThinInstances) ---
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

    const ss = 0.65 + rand() * 0.85;
    shrubMats.push(
      Matrix.Compose(
        new Vector3(ss, ss * 0.75, ss),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(sx, sy + 0.25 * ss, sz),
      ),
    );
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

    const gs = 0.78 + rand() * 0.85;
    fernMats.push(
      Matrix.Compose(
        new Vector3(gs, gs, gs),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, 0, 0),
        new Vector3(gx, gy - 0.02, gz),
      ),
    );

    if (rand() < 0.22) {
      flowerMats.push(
        Matrix.Translation(gx + (rand() - 0.5) * 0.45, gy + 0.22 * gs, gz + (rand() - 0.5) * 0.45),
      );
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
    const sx = isSmallStone ? 0.24 + rand() * 0.44 : 0.85 + rand() * 1.55;
    const sy = isSmallStone ? 0.16 + rand() * 0.28 : 0.55 + rand() * 1.05;
    const sz = isSmallStone ? 0.24 + rand() * 0.44 : 0.8 + rand() * 1.45;

    if (!isSmallStone && nearRocky) {
      // Shadow-casting hero rocky outcrops use InstancedMesh
      const proto =
        i % 4 === 0
          ? graniteInstProto
          : i % 4 === 1
            ? sedimentaryInstProto
            : i % 4 === 2
              ? boulderInstProto
              : riverInstProto;
      const rInst = addInst(proto, `rock_${i}`, true);
      rInst.position.set(rx, ry - sy * 0.18, rz);
      rInst.scaling.set(sx, sy, sz);
      rInst.rotation.set((rand() - 0.5) * 0.26, rand() * Math.PI * 2, (rand() - 0.5) * 0.26);
    } else {
      // Non-shadow boulders & creek cobbles batched into ThinInstances
      const m = Matrix.Compose(
        new Vector3(sx, sy, sz),
        Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.26, (rand() - 0.5) * 0.26),
        new Vector3(rx, ry - sy * 0.18, rz),
      );
      if (nearCreek || i % 2 === 0) satRiverMats.push(m);
      else satGraniteMats.push(m);
    }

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

    if (!isSmallStone && rand() < 0.72) {
      const satCount = 2 + (i % 2);
      for (let c = 0; c < satCount; c++) {
        const ang = rand() * Math.PI * 2;
        const dist = 0.85 + rand() * 1.25;
        const cx = rx + Math.cos(ang) * dist;
        const cz = rz + Math.sin(ang) * dist;
        const cy = track.getSurroundingTerrainHeight(cx, cz);
        const csScale = 0.26 + rand() * 0.42;
        const m = Matrix.Compose(
          new Vector3(csScale, csScale * 0.72, csScale * 0.92),
          Quaternion.RotationYawPitchRoll(rand() * Math.PI * 2, (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3),
          new Vector3(cx, cy - csScale * 0.14, cz),
        );
        if (c % 2 === 0) satRiverMats.push(m);
        else satGraniteMats.push(m);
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

    logMats.push(
      Matrix.Compose(
        Vector3.One(),
        Quaternion.RotationYawPitchRoll(
          Math.atan2(s.tangent.x, s.tangent.z) + (rand() - 0.5) * 0.55,
          0,
          Math.PI * 0.5,
        ),
        new Vector3(lx, ly + 0.08, lz),
      ),
    );
  }

  // --- 5. Trackside Timber Corner Fencing (Batched ThinInstances + Preserved Colliders) ---
  for (let i = 0; i < track.samples.length; i += 4) {
    const s = track.samples[i];
    if (s.isBridge || s.isRamp) continue;
    if (Math.abs(s.curvature) < 0.018) continue;

    const outerSide = s.curvature > 0 ? -1 : 1;
    const lat = outerSide * (s.width * 0.5 + 1.9);
    const px = s.position.x + s.flatRight.x * lat;
    const pz = s.position.z + s.flatRight.z * lat;
    const py = track.getSurroundingTerrainHeight(px, pz, s, Math.abs(lat), s.width * 0.5);
    const yaw = Math.atan2(s.tangent.x, s.tangent.z);
    const qYaw = Quaternion.RotationYawPitchRoll(yaw, 0, 0);

    fencePostMats.push(Matrix.Compose(Vector3.One(), qYaw, new Vector3(px, py + 0.45, pz)));
    fenceRailMats.push(Matrix.Compose(Vector3.One(), qYaw, new Vector3(px, py + 0.72, pz)));

    colliders.push({ x: px, y: py, z: pz, radius: 0.3, height: 1.1, kind: 'post' });
  }

  // Upload ThinInstance batches through ProceduralGeometryLibrary
  const pushBatch = (
    geomId: Parameters<AssetManager['getGeometry']>[0],
    seed: number,
    name: string,
    mat: PBRMaterial,
    matrices: Matrix[],
  ) => {
    if (matrices.length === 0) return;
    const proto = assets.getGeometry(geomId, { quality, seed });
    const mesh = assets.geometryLibrary.createInstanceMesh(proto, name, mat, root, matrices);
    if (mesh) ownedMeshes.push(mesh);
  };

  pushBatch('veg:fern', 101, 'veg_ferns_batch', fernMat, fernMats);
  pushBatch('veg:shrub', 1010, 'veg_shrubs_batch', broadleafMat, shrubMats);
  pushBatch('veg:groundPlant', 41, 'veg_flowers_batch', flowerMat, flowerMats);
  pushBatch('detail:exposedRoot', 31, 'veg_roots_batch', barkMat, rootMats);
  pushBatch('detail:fallenLog', 19, 'veg_logs_batch', barkMat, logMats);
  pushBatch('rock:angularGranite', 17, 'veg_granite_batch', rockMat, satGraniteMats);
  pushBatch('rock:riverStone', 31, 'veg_riverStones_batch', rockMat, satRiverMats);
  pushBatch('infra:fencePost', 101, 'veg_fencePosts_batch', fenceWoodMat, fencePostMats);
  pushBatch('infra:fenceRail', 101, 'veg_fenceRails_batch', fenceWoodMat, fenceRailMats);

  return {
    root,
    colliders,
    swayingFoliage,
    dispose: () => {
      instances.forEach((inst) => inst.dispose());
      ownedMeshes.forEach((m) => m.dispose());
      root.dispose();
    },
  };
}
