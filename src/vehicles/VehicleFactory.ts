import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import type { PaintOption, VehiclePhysicsState } from '../types/game';

export interface VehicleRig {
  root: TransformNode;
  chassisPivot: TransformNode;
  wheelSteerPivots: [TransformNode, TransformNode];
  wheelSpinPivots: [TransformNode, TransformNode, TransformNode, TransformNode];
  wheelMounts: [TransformNode, TransformNode, TransformNode, TransformNode];
  suspensionArms: TransformNode[];
  antennaTip: Mesh;
  brakeMat: PBRMaterial;
  tireMat: PBRMaterial;
  contactShadow: Mesh;
  dispose: () => void;
}

interface LoftStation {
  z: number;
  yBot: number;
  yMid: number;
  yTop: number;
  wBot: number;
  wMid: number;
  wTop: number;
  crown?: number;
}

/**
 * Generates a smooth, rounded, closed-section 3D shell using Babylon CreateRibbon.
 */
function createSculptedShell(
  name: string,
  stations: LoftStation[],
  scene: Scene,
): Mesh {
  const pathArray: Vector3[][] = [];

  const pushStationRing = (s: LoftStation, scale = 1) => {
    const crown = (s.crown ?? 0.035) * scale;
    const midY = (s.yBot + s.yTop) * 0.5;
    const yBot = midY + (s.yBot - midY) * scale;
    const yMid = midY + (s.yMid - midY) * scale;
    const yTop = midY + (s.yTop - midY) * scale;
    const wBot = s.wBot * scale;
    const wMid = s.wMid * scale;
    const wTop = s.wTop * scale;

    const ring: Vector3[] = [];
    const numPts = 24;
    for (let k = 0; k < numPts; k++) {
      const angle = (k / numPts) * Math.PI * 2;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const t = Math.abs(sinA);
      const smoothT = t * t * (3 - 2 * t);

      let px = 0;
      let py = 0;
      if (cosA >= 0) {
        px = Math.sign(sinA) * (wBot * (1 - smoothT) + wMid * smoothT);
        py = yBot * (1 - smoothT) + yMid * smoothT;
      } else {
        px = Math.sign(sinA) * (wTop * (1 - smoothT) + wMid * smoothT);
        const roofY = yTop + crown * (1 - smoothT * smoothT);
        py = roofY * (1 - smoothT) + yMid * smoothT;
      }
      ring.push(new Vector3(px, py, s.z));
    }
    pathArray.push(ring);
  };

  // Watertight closed-end loft: collapsed rear cap -> stations -> collapsed front cap
  pushStationRing(stations[0], 0.02);
  for (let i = 0; i < stations.length; i++) {
    pushStationRing(stations[i], 1);
  }
  pushStationRing(stations[stations.length - 1], 0.02);

  const mesh = MeshBuilder.CreateRibbon(
    name,
    {
      pathArray,
      closeArray: false,
      closePath: true,
      sideOrientation: Mesh.DOUBLESIDE,
      updatable: false,
    },
    scene,
  );
  return mesh;
}

function createCurvedWing(
  name: string,
  width: number,
  chord: number,
  arch: number,
  scene: Scene,
): Mesh {
  const cols = 9;
  const rows = 4;
  const paths: Vector3[][] = [];
  for (let r = 0; r < rows; r++) {
    const zNorm = r / (rows - 1); // 0..1
    const z = (0.5 - zNorm) * chord;
    const camber = Math.sin(zNorm * Math.PI) * 0.028 - zNorm * 0.06;
    const row: Vector3[] = [];
    for (let c = 0; c < cols; c++) {
      const xNorm = (c / (cols - 1)) * 2 - 1; // -1..1
      const x = xNorm * width * 0.5;
      const y = camber - xNorm * xNorm * arch;
      row.push(new Vector3(x, y, z));
    }
    paths.push(row);
  }
  return MeshBuilder.CreateRibbon(
    name,
    { pathArray: paths, sideOrientation: Mesh.DOUBLESIDE },
    scene,
  );
}

export function createRCVehicleRig(
  id: string,
  state: VehiclePhysicsState,
  paint: PaintOption,
  scene: Scene,
  assets: AssetManager,
  shadowGenerator: ShadowGenerator | null,
): VehicleRig {
  const spec = state.spec;
  const meshes: Mesh[] = [];
  const mats: PBRMaterial[] = [];

  const trackMesh = (m: Mesh, castShadow = true) => {
    meshes.push(m);
    if (castShadow && shadowGenerator) {
      shadowGenerator.addShadowCaster(m, false);
    }
    return m;
  };

  const root = new TransformNode(`vehicle_root_${id}`, scene);
  const chassisPivot = new TransformNode(`vehicle_chassis_${id}`, scene);
  chassisPivot.parent = root;
  chassisPivot.position.y = spec.wheelRadius + 0.08;

  // PBR Materials calibrated with environment reflections
  const primaryColor = Color3.FromHexString(paint.primaryHex);
  const accentColor = Color3.FromHexString(paint.accentHex);
  const rimColor = Color3.FromHexString(paint.rimHex);

  const bodyPaintMat = new PBRMaterial(`bodyPaint_${id}`, scene);
  bodyPaintMat.albedoColor = primaryColor;
  bodyPaintMat.metallic = 0.35;
  bodyPaintMat.roughness = 0.2;
  bodyPaintMat.clearCoat.isEnabled = true;
  bodyPaintMat.clearCoat.intensity = 1.0;
  bodyPaintMat.clearCoat.roughness = 0.06;
  mats.push(bodyPaintMat);

  const accentPaintMat = new PBRMaterial(`accentPaint_${id}`, scene);
  accentPaintMat.albedoColor = accentColor;
  accentPaintMat.metallic = 0.24;
  accentPaintMat.roughness = 0.28;
  accentPaintMat.clearCoat.isEnabled = true;
  accentPaintMat.clearCoat.intensity = 0.7;
  mats.push(accentPaintMat);

  const carbonMat = new PBRMaterial(`carbon_${id}`, scene);
  carbonMat.albedoTexture = assets.carbonTex;
  carbonMat.albedoColor = new Color3(0.85, 0.86, 0.9);
  carbonMat.metallic = 0.2;
  carbonMat.roughness = 0.38;
  carbonMat.clearCoat.isEnabled = true;
  carbonMat.clearCoat.intensity = 0.45;
  mats.push(carbonMat);

  const windowMat = new PBRMaterial(`window_${id}`, scene);
  windowMat.albedoColor = new Color3(0.04, 0.06, 0.1);
  windowMat.metallic = 0.55;
  windowMat.roughness = 0.05;
  windowMat.clearCoat.isEnabled = true;
  windowMat.clearCoat.intensity = 1.0;
  mats.push(windowMat);

  const plasticMat = new PBRMaterial(`plastic_${id}`, scene);
  plasticMat.albedoColor = new Color3(0.11, 0.12, 0.14);
  plasticMat.metallic = 0.04;
  plasticMat.roughness = 0.68;
  mats.push(plasticMat);

  const chromeMat = new PBRMaterial(`chrome_${id}`, scene);
  chromeMat.albedoColor = new Color3(0.88, 0.9, 0.94);
  chromeMat.metallic = 0.95;
  chromeMat.roughness = 0.12;
  mats.push(chromeMat);

  const shockAnodizedMat = new PBRMaterial(`shock_${id}`, scene);
  shockAnodizedMat.albedoColor = new Color3(0.95, 0.48, 0.08);
  shockAnodizedMat.metallic = 0.86;
  shockAnodizedMat.roughness = 0.2;
  mats.push(shockAnodizedMat);

  const tireMat = new PBRMaterial(`tire_${id}`, scene);
  tireMat.albedoTexture = assets.tireTreadAlbedo;
  tireMat.bumpTexture = assets.tireTreadNormal;
  tireMat.bumpTexture.level = 0.95;
  tireMat.albedoColor = Color3.White();
  tireMat.metallic = 0.02;
  tireMat.roughness = 0.88;
  mats.push(tireMat);

  const rimMat = new PBRMaterial(`rim_${id}`, scene);
  rimMat.albedoColor = rimColor;
  rimMat.metallic = 0.78;
  rimMat.roughness = 0.22;
  mats.push(rimMat);

  const headlightMat = new PBRMaterial(`headlight_${id}`, scene);
  headlightMat.albedoColor = new Color3(1, 0.98, 0.92);
  headlightMat.emissiveColor = new Color3(1.15, 1.05, 0.85);
  headlightMat.roughness = 0.1;
  mats.push(headlightMat);

  const brakeMat = new PBRMaterial(`brake_${id}`, scene);
  brakeMat.albedoColor = new Color3(0.75, 0.06, 0.06);
  brakeMat.emissiveColor = new Color3(0.55, 0.04, 0.04);
  brakeMat.roughness = 0.18;
  mats.push(brakeMat);

  const raceNum = spec.id === 'buggy' ? '07' : spec.id === 'truggy' ? '22' : spec.id === 'rally' ? '14' : '88';
  const decalTex = assets.createNumberDecalTexture(raceNum, '#f8fafc', '#0f172a');
  const decalMat = new PBRMaterial(`decal_${id}`, scene);
  decalMat.albedoTexture = decalTex;
  decalMat.roughness = 0.3;
  decalMat.metallic = 0.05;
  mats.push(decalMat);

  // 1. Carbon-Fiber Chassis Pan + Front Kickup + Rear Diffuser with Strakes
  const hw = spec.chassisWidth * 0.26;
  const hl = spec.chassisLength * 0.44;
  const tub = trackMesh(
    createSculptedShell(
      `tub_${id}`,
      [
        { z: -hl, yBot: -0.05, yMid: -0.01, yTop: 0.04, wBot: hw * 0.85, wMid: hw * 1.05, wTop: hw * 0.95, crown: 0.01 },
        { z: -hl * 0.35, yBot: -0.06, yMid: -0.01, yTop: 0.05, wBot: hw * 1.0, wMid: hw * 1.2, wTop: hw * 1.08, crown: 0.01 },
        { z: hl * 0.35, yBot: -0.06, yMid: -0.01, yTop: 0.05, wBot: hw * 0.98, wMid: hw * 1.15, wTop: hw * 1.04, crown: 0.01 },
        { z: hl, yBot: -0.02, yMid: 0.02, yTop: 0.06, wBot: hw * 0.68, wMid: hw * 0.85, wTop: hw * 0.72, crown: 0.01 },
      ],
      scene,
    ),
  );
  tub.parent = chassisPivot;
  tub.material = carbonMat;

  // Rear Underbody Diffuser + 3 Vertical Aero Strakes
  const diffuser = trackMesh(
    MeshBuilder.CreateBox(
      `diffuser_${id}`,
      { width: spec.chassisWidth * 0.48, height: 0.04, depth: 0.2 },
      scene,
    ),
    false,
  );
  diffuser.parent = chassisPivot;
  diffuser.position.set(0, -0.04, -spec.chassisLength * 0.45);
  diffuser.rotation.x = 0.22;
  diffuser.material = plasticMat;

  for (const dx of [-0.14, 0, 0.14]) {
    const strake = trackMesh(
      MeshBuilder.CreateBox(`strake_${id}_${dx}`, { width: 0.02, height: 0.08, depth: 0.18 }, scene),
      false,
    );
    strake.parent = diffuser;
    strake.position.set(dx, -0.02, 0);
    strake.material = carbonMat;
  }

  // Sculpted Front & Rear Impact Bumpers with Skid Plates
  const fBumper = trackMesh(
    MeshBuilder.CreateCylinder(
      `fBumper_${id}`,
      { diameter: 0.11, height: spec.chassisWidth * 0.7, tessellation: 12 },
      scene,
    ),
  );
  fBumper.parent = chassisPivot;
  fBumper.rotation.z = Math.PI * 0.5;
  fBumper.scaling.set(0.75, 1.0, 1.35);
  fBumper.position.set(0, 0.01, spec.chassisLength * 0.48);
  fBumper.material = plasticMat;

  const rBumper = trackMesh(
    MeshBuilder.CreateCylinder(
      `rBumper_${id}`,
      { diameter: 0.1, height: spec.chassisWidth * 0.64, tessellation: 12 },
      scene,
    ),
  );
  rBumper.parent = chassisPivot;
  rBumper.rotation.z = Math.PI * 0.5;
  rBumper.scaling.set(0.75, 1.0, 1.25);
  rBumper.position.set(0, 0.02, -spec.chassisLength * 0.48);
  rBumper.material = plasticMat;

  // Front & Rear Shock Towers + Threaded Coilover Shocks (body + chrome shaft + helical coil rings)
  const isEnclosedBody = spec.id === 'rally' || spec.id === 'monster';
  for (const zSign of [1, -1]) {
    if (!isEnclosedBody) {
      const towerH = zSign > 0 ? 0.11 : 0.15;
      const tower = trackMesh(
        MeshBuilder.CreateBox(
          `tower_${id}_${zSign}`,
          { width: spec.trackWidth * 0.34, height: towerH, depth: 0.04 },
          scene,
        ),
      );
      tower.parent = chassisPivot;
      tower.position.set(0, zSign > 0 ? 0.045 : 0.08, zSign * spec.wheelbase * 0.46);
      tower.material = carbonMat;
    }

    for (const xSign of [-1, 1]) {
      const shockNode = new TransformNode(`shockNode_${id}_${zSign}_${xSign}`, scene);
      shockNode.parent = chassisPivot;
      shockNode.position.set(xSign * spec.trackWidth * 0.28, 0.045, zSign * spec.wheelbase * 0.46);
      shockNode.rotation.z = xSign * 0.46;

      const shockUpper = trackMesh(
        MeshBuilder.CreateCylinder(
          `sUp_${id}_${zSign}_${xSign}`,
          { diameter: 0.056, height: 0.11, tessellation: 10 },
          scene,
        ),
        false,
      );
      shockUpper.parent = shockNode;
      shockUpper.position.y = 0.05;
      shockUpper.material = shockAnodizedMat;

      const shockShaft = trackMesh(
        MeshBuilder.CreateCylinder(
          `sShaft_${id}_${zSign}_${xSign}`,
          { diameter: 0.022, height: 0.17, tessellation: 8 },
          scene,
        ),
        false,
      );
      shockShaft.parent = shockNode;
      shockShaft.position.y = -0.04;
      shockShaft.material = chromeMat;

      // 5 Spring Coils
      for (let c = 0; c < 5; c++) {
        const coil = trackMesh(
          MeshBuilder.CreateTorus(
            `coil_${id}_${zSign}_${xSign}_${c}`,
            { diameter: 0.064, thickness: 0.013, tessellation: 10 },
            scene,
          ),
          false,
        );
        coil.parent = shockNode;
        coil.position.y = -0.065 + c * 0.032;
        coil.rotation.x = 0.12;
        coil.material = accentPaintMat;
      }
    }
  }

  // 2. Sculpted, Aerodynamic Polycarbonate Body Shells (Zero blocky cubes!)
  if (spec.id === 'buggy') {
    const bw = spec.chassisWidth * 0.29;
    const bl = spec.chassisLength * 0.45;
    const body = trackMesh(
      createSculptedShell(
        `buggyShell_${id}`,
        [
          { z: -bl, yBot: 0.04, yMid: 0.12, yTop: 0.19, wBot: bw * 0.62, wMid: bw * 0.7, wTop: bw * 0.52, crown: 0.03 },
          { z: -bl * 0.45, yBot: 0.04, yMid: 0.15, yTop: 0.25, wBot: bw * 0.92, wMid: bw * 1.05, wTop: bw * 0.72, crown: 0.05 },
          { z: -bl * 0.05, yBot: 0.04, yMid: 0.18, yTop: 0.34, wBot: bw * 1.02, wMid: bw * 1.12, wTop: bw * 0.68, crown: 0.065 },
          { z: bl * 0.28, yBot: 0.04, yMid: 0.16, yTop: 0.3, wBot: bw * 0.85, wMid: bw * 0.92, wTop: bw * 0.58, crown: 0.055 },
          { z: bl * 0.68, yBot: 0.04, yMid: 0.11, yTop: 0.17, wBot: bw * 0.64, wMid: bw * 0.66, wTop: bw * 0.44, crown: 0.03 },
          { z: bl * 1.02, yBot: 0.02, yMid: 0.06, yTop: 0.09, wBot: bw * 0.38, wMid: bw * 0.36, wTop: bw * 0.22, crown: 0.015 },
        ],
        scene,
      ),
    );
    body.parent = chassisPivot;
    body.material = bodyPaintMat;

    // Conformal Tinted Polycarbonate Canopy Window (sits cleanly proud of shell contour)
    const canopy = trackMesh(
      createSculptedShell(
        `buggyGlass_${id}`,
        [
          { z: -bl * 0.04, yBot: 0.24, yMid: 0.295, yTop: 0.352, wBot: bw * 0.74, wMid: bw * 0.72, wTop: bw * 0.54, crown: 0.068 },
          { z: bl * 0.28, yBot: 0.22, yMid: 0.265, yTop: 0.312, wBot: bw * 0.68, wMid: bw * 0.64, wTop: bw * 0.48, crown: 0.058 },
          { z: bl * 0.48, yBot: 0.17, yMid: 0.205, yTop: 0.238, wBot: bw * 0.56, wMid: bw * 0.52, wTop: bw * 0.4, crown: 0.042 },
        ],
        scene,
      ),
    );
    canopy.parent = chassisPivot;
    canopy.material = windowMat;

    // Racing Number Plate on Nose Hood
    const numPlate = trackMesh(
      MeshBuilder.CreatePlane(`numPlate_${id}`, { width: 0.18, height: 0.18 }, scene),
      false,
    );
    numPlate.parent = chassisPivot;
    numPlate.rotation.x = Math.PI * 0.5 - 0.34;
    numPlate.position.set(0, 0.206, bl * 0.6);
    numPlate.material = decalMat;

    // Bi-level Curved Downforce Rear Wing + Sleek Endplates
    const wing = trackMesh(
      createCurvedWing(`wing_${id}`, spec.chassisWidth * 0.88, 0.3, 0.04, scene),
    );
    wing.parent = chassisPivot;
    wing.position.set(0, 0.38, -spec.chassisLength * 0.44);
    wing.material = accentPaintMat;

    for (const side of [-1, 1]) {
      const plate = trackMesh(
        MeshBuilder.CreateBox(`wPlate_${id}_${side}`, { width: 0.025, height: 0.11, depth: 0.29 }, scene),
        false,
      );
      plate.parent = wing;
      plate.position.set(side * spec.chassisWidth * 0.44, -0.015, 0);
      plate.material = bodyPaintMat;

      // Wing mount struts
      const strut = trackMesh(
        MeshBuilder.CreateBox(`wStrut_${id}_${side}`, { width: 0.03, height: 0.2, depth: 0.06 }, scene),
        false,
      );
      strut.parent = chassisPivot;
      strut.position.set(side * 0.14, 0.27, -spec.chassisLength * 0.42);
      strut.rotation.x = 0.25;
      strut.material = carbonMat;
    }
  } else if (spec.id === 'truggy') {
    const bw = spec.chassisWidth * 0.29;
    const bl = spec.chassisLength * 0.45;
    const body = trackMesh(
      createSculptedShell(
        `truggyShell_${id}`,
        [
          { z: -bl, yBot: 0.04, yMid: 0.13, yTop: 0.19, wBot: bw * 0.82, wMid: bw * 0.92, wTop: bw * 0.78, crown: 0.02 },
          { z: -bl * 0.32, yBot: 0.04, yMid: 0.16, yTop: 0.22, wBot: bw * 0.92, wMid: bw * 1.04, wTop: bw * 0.88, crown: 0.025 },
          { z: -bl * 0.05, yBot: 0.04, yMid: 0.2, yTop: 0.37, wBot: bw * 0.98, wMid: bw * 1.06, wTop: bw * 0.76, crown: 0.05 },
          { z: bl * 0.25, yBot: 0.04, yMid: 0.2, yTop: 0.36, wBot: bw * 0.96, wMid: bw * 1.04, wTop: bw * 0.74, crown: 0.05 },
          { z: bl * 0.56, yBot: 0.04, yMid: 0.15, yTop: 0.22, wBot: bw * 0.88, wMid: bw * 0.95, wTop: bw * 0.76, crown: 0.035 },
          { z: bl * 0.98, yBot: 0.03, yMid: 0.11, yTop: 0.16, wBot: bw * 0.68, wMid: bw * 0.74, wTop: bw * 0.58, crown: 0.025 },
        ],
        scene,
      ),
    );
    body.parent = chassisPivot;
    body.material = bodyPaintMat;

    const glass = trackMesh(
      createSculptedShell(
        `truggyGlass_${id}`,
        [
          { z: -bl * 0.02, yBot: 0.25, yMid: 0.31, yTop: 0.365, wBot: bw * 0.88, wMid: bw * 0.86, wTop: bw * 0.7, crown: 0.035 },
          { z: bl * 0.34, yBot: 0.22, yMid: 0.27, yTop: 0.32, wBot: bw * 0.86, wMid: bw * 0.82, wTop: bw * 0.66, crown: 0.03 },
        ],
        scene,
      ),
    );
    glass.parent = chassisPivot;
    glass.material = windowMat;

    // Rear Truggy Roll Hoop & Spare Shock/Fuel Cell
    const hoop = trackMesh(
      MeshBuilder.CreateTorus(
        `truggyHoop_${id}`,
        { diameter: spec.chassisWidth * 0.42, thickness: 0.04, tessellation: 14 },
        scene,
      ),
      false,
    );
    hoop.parent = chassisPivot;
    hoop.position.set(0, 0.24, -bl * 0.45);
    hoop.material = plasticMat;

    const wing = trackMesh(
      createCurvedWing(`tWing_${id}`, spec.chassisWidth * 0.84, 0.28, 0.035, scene),
    );
    wing.parent = chassisPivot;
    wing.position.set(0, 0.38, -spec.chassisLength * 0.45);
    wing.material = carbonMat;

    const numPlate = trackMesh(
      MeshBuilder.CreatePlane(`numPlate_${id}`, { width: 0.24, height: 0.24 }, scene),
      false,
    );
    numPlate.parent = chassisPivot;
    numPlate.rotation.x = Math.PI * 0.5;
    numPlate.position.set(0, 0.415, bl * 0.1);
    numPlate.material = decalMat;
  } else if (spec.id === 'rally') {
    const bw = spec.chassisWidth * 0.44;
    const bl = spec.chassisLength * 0.46;
    const body = trackMesh(
      createSculptedShell(
        `rallyShell_${id}`,
        [
          { z: -bl, yBot: 0.04, yMid: 0.18, yTop: 0.28, wBot: bw * 0.94, wMid: bw * 1.0, wTop: bw * 0.84, crown: 0.03 },
          { z: -bl * 0.45, yBot: 0.04, yMid: 0.2, yTop: 0.4, wBot: bw * 1.02, wMid: bw * 1.06, wTop: bw * 0.76, crown: 0.045 },
          { z: 0, yBot: 0.04, yMid: 0.2, yTop: 0.42, wBot: bw * 1.0, wMid: bw * 1.04, wTop: bw * 0.76, crown: 0.05 },
          { z: bl * 0.45, yBot: 0.04, yMid: 0.18, yTop: 0.26, wBot: bw * 1.02, wMid: bw * 1.04, wTop: bw * 0.86, crown: 0.035 },
          { z: bl * 0.98, yBot: 0.03, yMid: 0.13, yTop: 0.19, wBot: bw * 0.88, wMid: bw * 0.9, wTop: bw * 0.72, crown: 0.02 },
        ],
        scene,
      ),
    );
    body.parent = chassisPivot;
    body.material = bodyPaintMat;

    // Conformal Tinted Rally Greenhouse (sits proud of side windows & windshield, below painted roof crown)
    const glass = trackMesh(
      createSculptedShell(
        `rallyGlass_${id}`,
        [
          { z: -bl * 0.54, yBot: 0.26, yMid: 0.32, yTop: 0.368, wBot: bw * 0.96, wMid: bw * 0.92, wTop: bw * 0.82, crown: 0.025 },
          { z: -bl * 0.04, yBot: 0.28, yMid: 0.35, yTop: 0.4, wBot: bw * 0.98, wMid: bw * 0.92, wTop: bw * 0.82, crown: 0.022 },
          { z: bl * 0.36, yBot: 0.24, yMid: 0.28, yTop: 0.305, wBot: bw * 0.96, wMid: bw * 0.92, wTop: bw * 0.84, crown: 0.028 },
        ],
        scene,
      ),
    );
    glass.parent = chassisPivot;
    glass.material = windowMat;

    // Sleek Low-Profile Roof Air Scoop + WRC Rear Wing with Struts & Endplates + Side Mirrors
    const scoop = trackMesh(
      MeshBuilder.CreateBox(
        `rScoop_${id}`,
        { width: 0.16, height: 0.048, depth: 0.22 },
        scene,
      ),
      false,
    );
    scoop.parent = chassisPivot;
    scoop.position.set(0, 0.472, 0.06);
    scoop.rotation.x = -0.1;
    scoop.material = accentPaintMat;

    const wing = trackMesh(
      createCurvedWing(`rWing_${id}`, spec.chassisWidth * 0.84, 0.24, 0.025, scene),
    );
    wing.parent = chassisPivot;
    wing.position.set(0, 0.41, -spec.chassisLength * 0.43);
    wing.material = carbonMat;

    for (const side of [-1, 1]) {
      const wStrut = trackMesh(
        MeshBuilder.CreateBox(`rwStrut_${id}_${side}`, { width: 0.028, height: 0.14, depth: 0.07 }, scene),
        false,
      );
      wStrut.parent = chassisPivot;
      wStrut.position.set(side * 0.2, 0.34, -spec.chassisLength * 0.42);
      wStrut.material = bodyPaintMat;

      const wPlate = trackMesh(
        MeshBuilder.CreateBox(`rwPlate_${id}_${side}`, { width: 0.025, height: 0.1, depth: 0.24 }, scene),
        false,
      );
      wPlate.parent = wing;
      wPlate.position.set(side * spec.chassisWidth * 0.42, -0.015, 0);
      wPlate.material = accentPaintMat;

      const mirror = trackMesh(
        MeshBuilder.CreateBox(`mirror_${id}_${side}`, { width: 0.09, height: 0.05, depth: 0.07 }, scene),
        false,
      );
      mirror.parent = chassisPivot;
      mirror.position.set(side * bw * 1.0, 0.27, bl * 0.22);
      mirror.material = accentPaintMat;
    }

    const numPlate = trackMesh(
      MeshBuilder.CreatePlane(`numPlate_${id}`, { width: 0.22, height: 0.22 }, scene),
      false,
    );
    numPlate.parent = chassisPivot;
    numPlate.rotation.x = Math.PI * 0.5 - 0.14;
    numPlate.position.set(0, 0.262, bl * 0.72);
    numPlate.material = decalMat;
  } else {
    // Monster Trophy Truck
    const bw = spec.chassisWidth * 0.34;
    const bl = spec.chassisLength * 0.45;
    const body = trackMesh(
      createSculptedShell(
        `mtShell_${id}`,
        [
          { z: -bl, yBot: 0.08, yMid: 0.22, yTop: 0.33, wBot: bw * 0.9, wMid: bw * 0.96, wTop: bw * 0.86, crown: 0.02 },
          { z: -bl * 0.28, yBot: 0.08, yMid: 0.22, yTop: 0.34, wBot: bw * 0.95, wMid: bw * 1.02, wTop: bw * 0.9, crown: 0.02 },
          { z: -bl * 0.04, yBot: 0.08, yMid: 0.28, yTop: 0.54, wBot: bw * 0.98, wMid: bw * 1.02, wTop: bw * 0.78, crown: 0.045 },
          { z: bl * 0.38, yBot: 0.08, yMid: 0.28, yTop: 0.52, wBot: bw * 0.96, wMid: bw * 1.0, wTop: bw * 0.76, crown: 0.04 },
          { z: bl * 0.62, yBot: 0.08, yMid: 0.22, yTop: 0.33, wBot: bw * 0.94, wMid: bw * 0.98, wTop: bw * 0.86, crown: 0.03 },
          { z: bl * 0.98, yBot: 0.07, yMid: 0.18, yTop: 0.28, wBot: bw * 0.84, wMid: bw * 0.88, wTop: bw * 0.76, crown: 0.025 },
        ],
        scene,
      ),
    );
    body.parent = chassisPivot;
    body.material = bodyPaintMat;

    const glass = trackMesh(
      createSculptedShell(
        `mtGlass_${id}`,
        [
          { z: -bl * 0.02, yBot: 0.35, yMid: 0.44, yTop: 0.5, wBot: bw * 0.92, wMid: bw * 0.88, wTop: bw * 0.74, crown: 0.018 },
          { z: bl * 0.42, yBot: 0.34, yMid: 0.42, yTop: 0.48, wBot: bw * 0.92, wMid: bw * 0.86, wTop: bw * 0.74, crown: 0.018 },
        ],
        scene,
      ),
    );
    glass.parent = chassisPivot;
    glass.material = windowMat;

    // Tubular Steel Roll Cage & 4-Pod LED Roof Light Bar
    const lightBar = trackMesh(
      MeshBuilder.CreateBox(`lBar_${id}`, { width: bw * 1.4, height: 0.06, depth: 0.08 }, scene),
      false,
    );
    lightBar.parent = chassisPivot;
    lightBar.position.set(0, 0.59, bl * 0.2);
    lightBar.material = plasticMat;

    for (let p = 0; p < 4; p++) {
      const pod = trackMesh(
        MeshBuilder.CreateCylinder(`lPod_${id}_${p}`, { diameter: 0.075, height: 0.05, tessellation: 10 }, scene),
        false,
      );
      pod.parent = lightBar;
      pod.rotation.x = Math.PI * 0.5;
      pod.position.set((p - 1.5) * 0.12, 0, 0.03);
      pod.material = headlightMat;
    }

    const numPlate = trackMesh(
      MeshBuilder.CreatePlane(`numPlate_${id}`, { width: 0.26, height: 0.26 }, scene),
      false,
    );
    numPlate.parent = chassisPivot;
    numPlate.rotation.x = Math.PI * 0.5;
    numPlate.position.set(0, 0.585, bl * 0.08);
    numPlate.material = decalMat;
  }

  // 3. Front Grille, Body-Clip Pins, Headlights, Tail Lights & Dual Exhaust
  const grille = trackMesh(
    MeshBuilder.CreateBox(
      `grille_${id}`,
      { width: spec.chassisWidth * 0.34, height: 0.08, depth: 0.04 },
      scene,
    ),
    false,
  );
  grille.parent = chassisPivot;
  grille.position.set(0, 0.11, spec.chassisLength * 0.44);
  grille.material = plasticMat;

  for (const side of [-1, 1]) {
    // Headlights & Tail Lights
    const hl = trackMesh(
      MeshBuilder.CreateCylinder(
        `hl_${id}_${side}`,
        { diameter: 0.1, height: 0.045, tessellation: 10 },
        scene,
      ),
      false,
    );
    hl.parent = chassisPivot;
    hl.rotation.x = Math.PI * 0.5;
    hl.position.set(side * spec.chassisWidth * 0.19, 0.13, spec.chassisLength * 0.43);
    hl.material = headlightMat;

    const tl = trackMesh(
      MeshBuilder.CreateBox(`tl_${id}_${side}`, { width: 0.15, height: 0.065, depth: 0.04 }, scene),
      false,
    );
    tl.parent = chassisPivot;
    tl.position.set(side * spec.chassisWidth * 0.19, 0.14, -spec.chassisLength * 0.44);
    tl.material = brakeMat;

    // Chrome Exhaust Tips
    const pipe = trackMesh(
      MeshBuilder.CreateCylinder(
        `pipe_${id}_${side}`,
        { diameter: 0.048, height: 0.16, tessellation: 10 },
        scene,
      ),
      false,
    );
    pipe.parent = chassisPivot;
    pipe.rotation.x = Math.PI * 0.5;
    pipe.position.set(side * spec.chassisWidth * 0.13, 0.03, -spec.chassisLength * 0.48);
    pipe.material = chromeMat;

    // RC Body Clips on Hood
    const clip = trackMesh(
      MeshBuilder.CreateTorus(`clip_${id}_${side}`, { diameter: 0.04, thickness: 0.008, tessellation: 8 }, scene),
      false,
    );
    clip.parent = chassisPivot;
    clip.position.set(side * spec.chassisWidth * 0.12, 0.21, spec.chassisLength * 0.28);
    clip.material = chromeMat;
  }

  // 4. Flexible Whip Antenna + Anodized Tip
  const antennaMast = trackMesh(
    MeshBuilder.CreateCylinder(`ant_${id}`, { diameter: 0.02, height: 0.58, tessellation: 6 }, scene),
    false,
  );
  antennaMast.parent = chassisPivot;
  antennaMast.position.set(-spec.chassisWidth * 0.16, 0.42, -spec.chassisLength * 0.2);
  antennaMast.rotation.x = -0.14;
  antennaMast.material = plasticMat;

  const antennaTip = trackMesh(
    MeshBuilder.CreateSphere(`antTip_${id}`, { diameter: 0.06, segments: 8 }, scene),
    false,
  );
  antennaTip.parent = antennaMast;
  antennaTip.position.y = 0.3;
  antennaTip.material = bodyPaintMat;

  // 5. Detailed Lathe-Profiled Off-Road RC Tires, Deep-Dish 6-Spoke Rims, Brake Discs & Wishbone A-Arms
  const halfWb = spec.wheelbase * 0.5;
  const halfTw = spec.trackWidth * 0.5;
  const wheelCoords: Array<[number, number, boolean]> = [
    [-halfTw, halfWb, true],
    [halfTw, halfWb, true],
    [-halfTw, -halfWb, false],
    [halfTw, -halfWb, false],
  ];

  const r = spec.wheelRadius;
  const hwTire = spec.wheelWidth * 0.5;
  const tireProfile = [
    new Vector3(r * 0.56, -hwTire * 0.85, 0),
    new Vector3(r * 0.82, -hwTire * 0.98, 0),
    new Vector3(r * 0.98, -hwTire * 0.78, 0),
    new Vector3(r * 1.0, 0, 0),
    new Vector3(r * 0.98, hwTire * 0.78, 0),
    new Vector3(r * 0.82, hwTire * 0.98, 0),
    new Vector3(r * 0.56, hwTire * 0.85, 0),
  ];

  const wheelMounts: TransformNode[] = [];
  const wheelSpinPivots: TransformNode[] = [];
  const wheelSteerPivots: TransformNode[] = [];
  const suspensionArms: TransformNode[] = [];

  wheelCoords.forEach(([wx, wz, isFront], idx) => {
    const mount = new TransformNode(`wMount_${id}_${idx}`, scene);
    mount.parent = root;
    mount.position.set(wx, r, wz);
    wheelMounts.push(mount);

    const steerPivot = new TransformNode(`wSteer_${id}_${idx}`, scene);
    steerPivot.parent = mount;
    if (isFront) wheelSteerPivots.push(steerPivot);

    const spinPivot = new TransformNode(`wSpin_${id}_${idx}`, scene);
    spinPivot.parent = steerPivot;
    wheelSpinPivots.push(spinPivot);

    // Rounded Profiled Rubber Tire Carcass
    const tire = trackMesh(
      MeshBuilder.CreateLathe(
        `tire_${id}_${idx}`,
        { shape: tireProfile, tessellation: 24, sideOrientation: Mesh.DOUBLESIDE },
        scene,
      ),
    );
    tire.parent = spinPivot;
    tire.rotation.z = Math.PI * 0.5;
    tire.material = tireMat;

    // Open Hollow Deep-Dish Rim Barrel + Center Hub Boss + Beadlock Outer Ring
    const rimBarrel = trackMesh(
      MeshBuilder.CreateCylinder(
        `rimBarrel_${id}_${idx}`,
        {
          diameter: r * 1.18,
          height: spec.wheelWidth * 0.88,
          tessellation: 18,
          cap: Mesh.NO_CAP,
          sideOrientation: Mesh.DOUBLESIDE,
        },
        scene,
      ),
      false,
    );
    rimBarrel.parent = spinPivot;
    rimBarrel.rotation.z = Math.PI * 0.5;
    rimBarrel.material = rimMat;

    const sideSign = wx < 0 ? -1 : 1;
    const centerBoss = trackMesh(
      MeshBuilder.CreateCylinder(
        `rimBoss_${id}_${idx}`,
        { diameter: r * 0.42, height: spec.wheelWidth * 0.52, tessellation: 12 },
        scene,
      ),
      false,
    );
    centerBoss.parent = spinPivot;
    centerBoss.rotation.z = Math.PI * 0.5;
    centerBoss.position.x = sideSign * hwTire * 0.2;
    centerBoss.material = rimMat;

    const beadlock = trackMesh(
      MeshBuilder.CreateTorus(
        `bead_${id}_${idx}`,
        { diameter: r * 1.14, thickness: 0.036, tessellation: 18 },
        scene,
      ),
      false,
    );
    beadlock.parent = spinPivot;
    beadlock.rotation.z = Math.PI * 0.5;
    beadlock.position.x = sideSign * hwTire * 0.86;
    beadlock.material = shockAnodizedMat;

    // 6 Recessed Alloy Rim Spokes + Center Hex Hub Nut
    for (let s = 0; s < 3; s++) {
      const spoke = trackMesh(
        MeshBuilder.CreateBox(
          `spoke_${id}_${idx}_${s}`,
          { width: spec.wheelWidth * 0.22, height: r * 1.1, depth: 0.04 },
          scene,
        ),
        false,
      );
      spoke.parent = spinPivot;
      spoke.position.x = sideSign * hwTire * 0.48;
      spoke.rotation.x = (s * Math.PI) / 3;
      spoke.material = rimMat;
    }

    const hexHub = trackMesh(
      MeshBuilder.CreateCylinder(
        `hex_${id}_${idx}`,
        { diameter: r * 0.3, height: spec.wheelWidth * 0.72, tessellation: 6 },
        scene,
      ),
      false,
    );
    hexHub.parent = spinPivot;
    hexHub.rotation.z = Math.PI * 0.5;
    hexHub.position.x = sideSign * hwTire * 0.42;
    hexHub.material = shockAnodizedMat;

    // Ventilated Inner Brake Rotor + Multi-Piston Caliper
    const rotor = trackMesh(
      MeshBuilder.CreateCylinder(
        `rotor_${id}_${idx}`,
        { diameter: r * 0.88, height: 0.025, tessellation: 16 },
        scene,
      ),
      false,
    );
    rotor.parent = steerPivot;
    rotor.rotation.z = Math.PI * 0.5;
    rotor.position.x = -sideSign * hwTire * 0.72;
    rotor.material = chromeMat;

    const caliper = trackMesh(
      MeshBuilder.CreateBox(
        `caliper_${id}_${idx}`,
        { width: 0.038, height: 0.055, depth: 0.08 },
        scene,
      ),
      false,
    );
    caliper.parent = steerPivot;
    caliper.position.set(-sideSign * hwTire * 0.72, r * 0.35, 0);
    caliper.material = brakeMat;

    // Wishbone Suspension A-Arm Assembly (pivot arm + tie link)
    const armPivot = new TransformNode(`armPivot_${id}_${idx}`, scene);
    armPivot.parent = chassisPivot;
    armPivot.position.set(wx * 0.3, -0.02, wz);

    const armFrontLeg = trackMesh(
      MeshBuilder.CreateBox(
        `armF_${id}_${idx}`,
        { width: Math.abs(wx) * 0.62, height: 0.032, depth: 0.055 },
        scene,
      ),
      false,
    );
    armFrontLeg.parent = armPivot;
    armFrontLeg.position.set(wx * 0.32, 0, 0.045);
    armFrontLeg.rotation.y = sideSign * 0.14;
    armFrontLeg.material = plasticMat;

    const armRearLeg = trackMesh(
      MeshBuilder.CreateBox(
        `armR_${id}_${idx}`,
        { width: Math.abs(wx) * 0.62, height: 0.032, depth: 0.055 },
        scene,
      ),
      false,
    );
    armRearLeg.parent = armPivot;
    armRearLeg.position.set(wx * 0.32, 0, -0.045);
    armRearLeg.rotation.y = -sideSign * 0.14;
    armRearLeg.material = plasticMat;

    // Anodized aluminum coilover shock absorber with chrome spring
    const shockBody = trackMesh(
      MeshBuilder.CreateCylinder(
        `shockBody_${id}_${idx}`,
        { diameter: 0.036, height: 0.14, tessellation: 12 },
        scene,
      ),
      false,
    );
    shockBody.parent = chassisPivot;
    shockBody.position.set(wx * 0.48, 0.12, wz);
    shockBody.rotation.z = sideSign * 0.32;
    shockBody.material = shockAnodizedMat;

    for (let sp = 0; sp < 4; sp++) {
      const spring = trackMesh(
        MeshBuilder.CreateTorus(
          `spring_${id}_${idx}_${sp}`,
          { diameter: 0.044, thickness: 0.007, tessellation: 12 },
          scene,
        ),
        false,
      );
      spring.parent = shockBody;
      spring.position.y = -0.045 + sp * 0.028;
      spring.material = chromeMat;
    }

    suspensionArms.push(armPivot);
  });

  // 6. Soft Contact Shadow Disc under car
  const contactShadow = MeshBuilder.CreatePlane(
    `shadow_${id}`,
    { width: spec.chassisWidth * 1.38, height: spec.chassisLength * 1.28 },
    scene,
  );
  contactShadow.parent = root;
  contactShadow.rotation.x = Math.PI * 0.5;
  contactShadow.position.y = 0.088;
  const shadowMat = new StandardMaterial(`cShadowMat_${id}`, scene);
  shadowMat.diffuseTexture = assets.contactShadowTex;
  shadowMat.diffuseTexture.hasAlpha = true;
  shadowMat.useAlphaFromDiffuseTexture = true;
  shadowMat.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
  shadowMat.diffuseColor = Color3.Black();
  shadowMat.specularColor = Color3.Black();
  shadowMat.emissiveColor = Color3.Black();
  shadowMat.disableLighting = true;
  shadowMat.backFaceCulling = false;
  contactShadow.material = shadowMat;
  meshes.push(contactShadow);

  return {
    root,
    chassisPivot,
    wheelSteerPivots: [wheelSteerPivots[0], wheelSteerPivots[1]],
    wheelSpinPivots: [
      wheelSpinPivots[0],
      wheelSpinPivots[1],
      wheelSpinPivots[2],
      wheelSpinPivots[3],
    ],
    wheelMounts: [wheelMounts[0], wheelMounts[1], wheelMounts[2], wheelMounts[3]],
    suspensionArms,
    antennaTip,
    brakeMat,
    tireMat,
    contactShadow,
    dispose: () => {
      meshes.forEach((m) => m.dispose());
      mats.forEach((m) => m.dispose());
      shadowMat.dispose();
      root.dispose();
    },
  };
}

export function syncVehicleRig(
  rig: VehicleRig,
  state: VehiclePhysicsState,
  braking: boolean,
  timeSec: number,
): void {
  rig.root.position.set(state.position.x, state.position.y, state.position.z);
  rig.root.rotation.set(0, state.yaw, 0);

  const avgComp =
    (state.wheelCompressions[0] +
      state.wheelCompressions[1] +
      state.wheelCompressions[2] +
      state.wheelCompressions[3]) *
    0.25;
  const spec = state.spec;
  const heaveOffset = (0.4 - avgComp) * spec.suspensionRestLength * 0.65;

  rig.chassisPivot.position.y = spec.wheelRadius + 0.07 + heaveOffset;
  rig.chassisPivot.rotation.set(-state.pitch, 0, -state.roll);

  rig.wheelSteerPivots[0].rotation.y = state.steerAngle;
  rig.wheelSteerPivots[1].rotation.y = state.steerAngle;

  for (let w = 0; w < 4; w++) {
    rig.wheelSpinPivots[w].rotation.x = state.wheelSpin;
    const comp = state.wheelCompressions[w];
    const wheelLift = (comp - 0.35) * spec.suspensionRestLength * 0.55;
    rig.wheelMounts[w].position.y = spec.wheelRadius + wheelLift;

    const armSide = w % 2 === 0 ? -1 : 1;
    rig.suspensionArms[w].rotation.z = armSide * (comp - 0.4) * 0.42;
  }

  if (rig.antennaTip.parent && rig.antennaTip.parent instanceof TransformNode) {
    const whipPitch = -0.1 - Math.min(0.45, state.speed * 0.012) + Math.sin(timeSec * 14) * 0.03;
    const whipRoll = -state.roll * 1.4;
    rig.antennaTip.parent.rotation.set(whipPitch, 0, whipRoll);
  }

  rig.brakeMat.emissiveColor.set(
    braking ? 1.9 : 0.52,
    braking ? 0.14 : 0.04,
    braking ? 0.14 : 0.04,
  );

  rig.contactShadow.isVisible = state.position.y >= -10;
  const shadowScale = state.grounded ? 1.0 : Math.max(0.55, 1.0 - state.airborneTime * 0.4);
  rig.contactShadow.scaling.set(shadowScale, shadowScale, 1);
}
