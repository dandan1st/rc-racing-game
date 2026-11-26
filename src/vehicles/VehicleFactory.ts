import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import {
  BodyStation,
  buildCompetitionWheel,
  createAerodynamicWing,
  createHelicalSpringMesh,
  createParametricBodyShell,
  createSculptedWishboneArm,
  createSweptEndplate,
  createTubularBumper,
  makeAnodizedColor,
} from './VehicleGeometry';
import { VehicleProceduralTextures } from './VehicleProceduralTextures';
import type { PaintOption, VehiclePhysicsState } from '../types/game';

export interface VehicleRig {
  root: TransformNode;
  chassisPivot: TransformNode;
  wheelSteerPivots: [TransformNode, TransformNode];
  wheelSpinPivots: [TransformNode, TransformNode, TransformNode, TransformNode];
  wheelMounts: [TransformNode, TransformNode, TransformNode, TransformNode];
  suspensionArms: TransformNode[];
  camberLinks?: TransformNode[];
  shockBodies?: TransformNode[];
  shockShafts?: Mesh[];
  springCoils?: TransformNode[];
  armSpans?: number[];
  antennaTip: Mesh;
  bodyShellMat: PBRMaterial;
  brakeMat: PBRMaterial;
  tireMat: PBRMaterial;
  contactShadow: Mesh;
  dispose: () => void;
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

  // 1. High-Precision PBR Materials
  const primaryColor = Color3.FromHexString(paint.primaryHex);
  const accentColor = Color3.FromHexString(paint.accentHex);
  const rimColor = Color3.FromHexString(paint.rimHex);
  const anodizedColor = makeAnodizedColor(accentColor);

  const raceNum =
    state.isPlayer
      ? '07'
      : id.includes('1')
        ? '22'
        : id.includes('2')
          ? '14'
          : '88';

  // Full-Body UV-Aligned Polycarbonate Shell Material (Metallic Clearcoat + Panel Seams)
  const bodyLiveryTex = VehicleProceduralTextures.getBodyLiveryTexture(
    scene,
    spec.id,
    raceNum,
    paint.primaryHex,
    paint.accentHex,
  );
  const bodyBumpTex = VehicleProceduralTextures.getBodyBumpTexture(scene, spec.id);
  const bodyShellMat = new PBRMaterial(`bodyShell_${id}`, scene);
  bodyShellMat.albedoTexture = bodyLiveryTex;
  bodyShellMat.bumpTexture = bodyBumpTex;
  bodyShellMat.bumpTexture.level = 0.82;
  bodyShellMat.albedoColor = Color3.White();
  bodyShellMat.metallic = 0.15;
  bodyShellMat.roughness = 0.16;
  bodyShellMat.clearCoat.isEnabled = true;
  bodyShellMat.clearCoat.intensity = 1.0;
  bodyShellMat.clearCoat.roughness = 0.04;
  mats.push(bodyShellMat);

  // Solid Glossy Accent Paint (Endplates, Mirrors, Roll accents)
  const bodyPaintMat = new PBRMaterial(`bodyPaint_${id}`, scene);
  bodyPaintMat.albedoColor = primaryColor;
  bodyPaintMat.metallic = 0.38;
  bodyPaintMat.roughness = 0.16;
  bodyPaintMat.clearCoat.isEnabled = true;
  bodyPaintMat.clearCoat.intensity = 1.0;
  bodyPaintMat.clearCoat.roughness = 0.05;
  mats.push(bodyPaintMat);

  const accentPaintMat = new PBRMaterial(`accentPaint_${id}`, scene);
  accentPaintMat.albedoColor = accentColor;
  accentPaintMat.metallic = 0.28;
  accentPaintMat.roughness = 0.22;
  accentPaintMat.clearCoat.isEnabled = true;
  accentPaintMat.clearCoat.intensity = 0.85;
  mats.push(accentPaintMat);

  // Rear Wing Sponsored Carbon Material
  const wingTex = VehicleProceduralTextures.getWingLiveryTexture(
    scene,
    spec.id,
    paint.accentHex,
  );
  const wingMat = new PBRMaterial(`wingMat_${id}`, scene);
  wingMat.albedoTexture = wingTex;
  wingMat.albedoColor = Color3.White();
  wingMat.metallic = 0.25;
  wingMat.roughness = 0.26;
  wingMat.clearCoat.isEnabled = true;
  wingMat.clearCoat.intensity = 0.75;
  mats.push(wingMat);

  // Carbon-Fiber Weave (Chassis Tub, Shock Towers, Struts, Diffuser)
  const carbonMat = new PBRMaterial(`carbon_${id}`, scene);
  carbonMat.albedoTexture = assets.carbonTex;
  carbonMat.albedoColor = new Color3(0.92, 0.94, 0.98);
  carbonMat.metallic = 0.24;
  carbonMat.roughness = 0.3;
  carbonMat.clearCoat.isEnabled = true;
  carbonMat.clearCoat.intensity = 0.65;
  mats.push(carbonMat);

  // Tinted Polycarbonate Canopy Window
  const windowMat = new PBRMaterial(`window_${id}`, scene);
  windowMat.albedoColor = new Color3(0.03, 0.05, 0.09);
  windowMat.metallic = 0.66;
  windowMat.roughness = 0.03;
  windowMat.clearCoat.isEnabled = true;
  windowMat.clearCoat.intensity = 1.0;
  mats.push(windowMat);

  // Molded Nylon Composite (Suspension Arms, Roll Cages, Bumpers, Housings)
  const plasticMat = new PBRMaterial(`plastic_${id}`, scene);
  plasticMat.albedoColor = new Color3(0.11, 0.12, 0.14);
  plasticMat.metallic = 0.05;
  plasticMat.roughness = 0.62;
  mats.push(plasticMat);

  // Machined Chrome Steel (Shock Shafts, Turnbuckles, Bolts, Exhaust Tips, CVD Axles)
  const chromeMat = new PBRMaterial(`chrome_${id}`, scene);
  chromeMat.albedoColor = new Color3(0.93, 0.95, 0.98);
  chromeMat.metallic = 0.98;
  chromeMat.roughness = 0.09;
  mats.push(chromeMat);

  // Anodized Billet Aluminum (Shock Bodies, Beadlock Rings, Wheel Nuts, Motor Heatsink)
  const shockAnodizedMat = new PBRMaterial(`shock_${id}`, scene);
  shockAnodizedMat.albedoColor = anodizedColor;
  shockAnodizedMat.metallic = 0.9;
  shockAnodizedMat.roughness = 0.18;
  mats.push(shockAnodizedMat);

  // Pure Molded Rubber (Tire Carcass & 3D Tread Lugs — dynamically tinted by VehicleEffects!)
  const rubberTextures = VehicleProceduralTextures.getTireRubberTextures(scene);
  const tireMat = new PBRMaterial(`tire_${id}`, scene);
  tireMat.albedoTexture = rubberTextures.albedo;
  tireMat.bumpTexture = rubberTextures.normal;
  tireMat.bumpTexture.level = 0.9;
  tireMat.albedoColor = new Color3(0.92, 0.92, 0.92);
  tireMat.metallic = 0.02;
  tireMat.roughness = 0.84;
  mats.push(tireMat);

  // Crisp Branded Sidewall Material (Planar-mapped to sidewall rings only)
  const sidewallTex = VehicleProceduralTextures.getTireSidewallTexture(scene);
  const sidewallMat = new PBRMaterial(`sidewall_${id}`, scene);
  sidewallMat.albedoTexture = sidewallTex;
  sidewallMat.albedoColor = Color3.White();
  sidewallMat.metallic = 0.02;
  sidewallMat.roughness = 0.78;
  mats.push(sidewallMat);

  // Alloy Wheel Rims
  const rimMat = new PBRMaterial(`rim_${id}`, scene);
  rimMat.albedoColor = rimColor;
  rimMat.metallic = 0.85;
  rimMat.roughness = 0.17;
  mats.push(rimMat);

  // Cross-Drilled Stainless Steel Brake Rotors
  const rotorTex = VehicleProceduralTextures.getBrakeRotorTexture(scene);
  const brakeRotorMat = new PBRMaterial(`brakeRotor_${id}`, scene);
  brakeRotorMat.albedoTexture = rotorTex;
  brakeRotorMat.metallic = 0.88;
  brakeRotorMat.roughness = 0.22;
  mats.push(brakeRotorMat);

  // Multi-Element LED Projector Headlight Optics
  const headlightTex = VehicleProceduralTextures.getHeadlightLensTexture(scene);
  const headlightMat = new PBRMaterial(`headlight_${id}`, scene);
  headlightMat.albedoTexture = headlightTex;
  headlightMat.emissiveTexture = headlightTex;
  headlightMat.emissiveColor = new Color3(0.95, 0.92, 0.82);
  headlightMat.roughness = 0.06;
  headlightMat.metallic = 0.2;
  mats.push(headlightMat);

  // Red Brake Calipers & LED Tail Light Bar
  const brakeMat = new PBRMaterial(`brake_${id}`, scene);
  brakeMat.albedoColor = new Color3(0.84, 0.07, 0.07);
  brakeMat.emissiveColor = new Color3(0.55, 0.04, 0.04);
  brakeMat.roughness = 0.14;
  mats.push(brakeMat);

  // 2. Sculpted Carbon-Fiber Chassis Pan, Side Dirt Guards, Bulkheads & Brushless Motor
  const hw = spec.chassisWidth * 0.26;
  const hl = spec.chassisLength * 0.44;
  const tub = trackMesh(
    createParametricBodyShell(
      `tub_${id}`,
      [
        { z: -hl, yBot: -0.05, yLower: -0.02, yBelt: 0.01, yTop: 0.035, wBot: hw * 0.82, wLower: hw * 0.96, wBelt: hw * 0.92, wTop: hw * 0.72, crown: 0.01 },
        { z: -hl * 0.35, yBot: -0.055, yLower: -0.015, yBelt: 0.02, yTop: 0.045, wBot: hw * 0.98, wLower: hw * 1.15, wBelt: hw * 1.08, wTop: hw * 0.88, crown: 0.01 },
        { z: hl * 0.35, yBot: -0.055, yLower: -0.015, yBelt: 0.02, yTop: 0.045, wBot: hw * 0.95, wLower: hw * 1.12, wBelt: hw * 1.04, wTop: hw * 0.84, crown: 0.01 },
        { z: hl, yBot: -0.02, yLower: 0.005, yBelt: 0.035, yTop: 0.055, wBot: hw * 0.65, wLower: hw * 0.78, wBelt: hw * 0.72, wTop: hw * 0.56, crown: 0.01 },
      ],
      scene,
      2,
      25,
    ),
  );
  tub.parent = chassisPivot;
  tub.material = carbonMat;

  // Center Chassis Carbon Spine Top-Deck + Front/Rear Differential Bulkheads
  const spine = trackMesh(
    MeshBuilder.CreateBox(`spine_${id}`, { width: hw * 0.38, height: 0.024, depth: hl * 1.55 }, scene),
    false,
  );
  spine.parent = chassisPivot;
  spine.position.set(0, 0.06, 0);
  spine.material = carbonMat;

  for (const zSign of [-1, 1]) {
    const diffHousing = trackMesh(
      MeshBuilder.CreateCylinder(
        `diff_${id}_${zSign}`,
        { diameter: hw * 0.72, height: hw * 0.75, tessellation: 14 },
        scene,
      ),
      false,
    );
    diffHousing.parent = chassisPivot;
    diffHousing.rotation.z = Math.PI * 0.5;
    diffHousing.position.set(0, 0.01, zSign * spec.wheelbase * 0.48);
    diffHousing.material = plasticMat;
  }

  // Flanked Side Stone/Nerf Bars
  for (const side of [-1, 1]) {
    const nerfBar = trackMesh(
      createTubularBumper(
        `nerf_${id}_${side}`,
        [
          new Vector3(side * hw * 0.94, 0.01, -hl * 0.46),
          new Vector3(side * hw * 1.16, 0.02, -hl * 0.2),
          new Vector3(side * hw * 1.16, 0.02, hl * 0.22),
          new Vector3(side * hw * 0.92, 0.01, hl * 0.44),
        ],
        0.016,
        scene,
      ),
      false,
    );
    nerfBar.parent = chassisPivot;
    nerfBar.material = plasticMat;
  }

  // Anodized Brushless Motor Can & Machined Cooling Fins
  const motorParts: Mesh[] = [];
  const motorCan = MeshBuilder.CreateCylinder(
    `motorCan_${id}`,
    { diameter: 0.11, height: 0.18, tessellation: 18 },
    scene,
  );
  motorCan.rotation.z = Math.PI * 0.5;
  motorCan.position.set(0.05, 0.04, -hl * 0.68);
  motorParts.push(motorCan);

  for (let f = 0; f < 6; f++) {
    const fin = MeshBuilder.CreateTorus(
      `motorFin_${id}_${f}`,
      { diameter: 0.128, thickness: 0.009, tessellation: 18 },
      scene,
    );
    fin.rotation.z = Math.PI * 0.5;
    fin.position.set(-0.025 + f * 0.03, 0.04, -hl * 0.68);
    motorParts.push(fin);
  }
  const mergedMotor = Mesh.MergeMeshes(motorParts, true, true, undefined, false, false);
  if (mergedMotor) {
    mergedMotor.name = `motorHeatsink_${id}`;
    mergedMotor.parent = chassisPivot;
    mergedMotor.material = shockAnodizedMat;
    trackMesh(mergedMotor, false);
  }

  // Rear Underbody Venturi Diffuser with 3 Carbon Strakes
  const diffParts: Mesh[] = [];
  const diffuser = MeshBuilder.CreateBox(
    `diffPlate_${id}`,
    { width: spec.chassisWidth * 0.48, height: 0.025, depth: 0.22 },
    scene,
  );
  diffuser.position.set(0, -0.038, -spec.chassisLength * 0.44);
  diffuser.rotation.x = 0.24;
  diffParts.push(diffuser);
  for (const dx of [-0.14, 0, 0.14]) {
    const strake = MeshBuilder.CreateBox(`strake_${id}_${dx}`, { width: 0.018, height: 0.065, depth: 0.19 }, scene);
    strake.position.set(dx, -0.052, -spec.chassisLength * 0.44);
    strake.rotation.x = 0.24;
    diffParts.push(strake);
  }
  const mergedDiffuser = Mesh.MergeMeshes(diffParts, true, true, undefined, false, false);
  if (mergedDiffuser) {
    mergedDiffuser.name = `diffuser_${id}`;
    mergedDiffuser.parent = chassisPivot;
    mergedDiffuser.material = carbonMat;
    trackMesh(mergedDiffuser, false);
  }

  // Sculpted Tubular Composite Front & Rear Bumpers (replaces primitive squashed logs!)
  const fBumpW = spec.chassisWidth * (spec.id === 'monster' ? 0.38 : 0.32);
  const fBumpZ = spec.chassisLength * 0.48;
  const fBumper = trackMesh(
    createTubularBumper(
      `fBumper_${id}`,
      [
        new Vector3(-fBumpW * 0.85, 0.01, fBumpZ * 0.86),
        new Vector3(-fBumpW, 0.035, fBumpZ * 0.98),
        new Vector3(-fBumpW * 0.45, 0.048, fBumpZ * 1.04),
        new Vector3(0, 0.052, fBumpZ * 1.05),
        new Vector3(fBumpW * 0.45, 0.048, fBumpZ * 1.04),
        new Vector3(fBumpW, 0.035, fBumpZ * 0.98),
        new Vector3(fBumpW * 0.85, 0.01, fBumpZ * 0.86),
      ],
      spec.id === 'monster' ? 0.028 : 0.022,
      scene,
    ),
  );
  fBumper.parent = chassisPivot;
  fBumper.material = plasticMat;

  // Angled Front Skid Plate
  const fSkid = trackMesh(
    MeshBuilder.CreateBox(`fSkid_${id}`, { width: fBumpW * 1.1, height: 0.018, depth: 0.16 }, scene),
    false,
  );
  fSkid.parent = chassisPivot;
  fSkid.position.set(0, 0.005, fBumpZ * 0.93);
  fSkid.rotation.x = -0.32;
  fSkid.material = plasticMat;

  const rBumpW = spec.chassisWidth * 0.28;
  const rBumpZ = -spec.chassisLength * 0.47;
  const rBumper = trackMesh(
    createTubularBumper(
      `rBumper_${id}`,
      [
        new Vector3(-rBumpW * 0.8, 0.02, rBumpZ * 0.92),
        new Vector3(-rBumpW, 0.03, rBumpZ * 1.02),
        new Vector3(0, 0.035, rBumpZ * 1.05),
        new Vector3(rBumpW, 0.03, rBumpZ * 1.02),
        new Vector3(rBumpW * 0.8, 0.02, rBumpZ * 0.92),
      ],
      0.02,
      scene,
    ),
  );
  rBumper.parent = chassisPivot;
  rBumper.material = plasticMat;

  // Exposed Carbon-Fiber Shock Towers (Open-wheel Buggy & Truggy)
  const isEnclosedBody = spec.id === 'rally' || spec.id === 'monster';
  if (!isEnclosedBody) {
    for (const zSign of [1, -1]) {
      const towerH = zSign > 0 ? 0.13 : 0.165;
      const towerShape = [
        new Vector3(-spec.trackWidth * 0.19, -towerH * 0.45, 0),
        new Vector3(-spec.trackWidth * 0.14, towerH * 0.5, 0),
        new Vector3(spec.trackWidth * 0.14, towerH * 0.5, 0),
        new Vector3(spec.trackWidth * 0.19, -towerH * 0.45, 0),
        new Vector3(-spec.trackWidth * 0.19, -towerH * 0.45, 0),
      ];
      const tower = trackMesh(
        MeshBuilder.ExtrudeShape(
          `tower_${id}_${zSign}`,
          {
            shape: towerShape,
            path: [new Vector3(0, 0, -0.018), new Vector3(0, 0, 0.018)],
            cap: Mesh.CAP_ALL,
            sideOrientation: Mesh.DOUBLESIDE,
          },
          scene,
        ),
      );
      tower.parent = chassisPivot;
      tower.position.set(0, zSign > 0 ? 0.08 : 0.1, zSign * spec.wheelbase * 0.46);
      tower.material = carbonMat;

      // Machined shock mount standoffs
      const boltParts: Mesh[] = [];
      for (const hSide of [-1, 1]) {
        for (let hol = 0; hol < 3; hol++) {
          const ring = MeshBuilder.CreateTorus(
            `tHole_${zSign}_${hSide}_${hol}`,
            { diameter: 0.02, thickness: 0.005, tessellation: 10 },
            scene,
          );
          ring.rotation.x = Math.PI * 0.5;
          ring.position.set(hSide * (spec.trackWidth * 0.1 + hol * 0.03), towerH * 0.3 - hol * 0.015, 0);
          boltParts.push(ring);
        }
      }
      const mergedRings = Mesh.MergeMeshes(boltParts, true, true, undefined, false, false);
      if (mergedRings) {
        mergedRings.name = `towerRings_${id}_${zSign}`;
        mergedRings.parent = tower;
        mergedRings.material = chromeMat;
        trackMesh(mergedRings, false);
      }
    }
  }

  // 3. Sculpted Catmull-Rom Polycarbonate Body Shells with Integrated Liveries & Details
  if (spec.id === 'buggy') {
    const bw = spec.chassisWidth * 0.3;
    const bl = spec.chassisLength * 0.46;
    const buggyStations: BodyStation[] = [
      { z: -bl, yBot: 0.035, yLower: 0.085, yBelt: 0.14, yTop: 0.19, wBot: bw * 0.58, wLower: bw * 0.72, wBelt: bw * 0.66, wTop: bw * 0.46, crown: 0.026 },
      { z: -bl * 0.46, yBot: 0.035, yLower: 0.105, yBelt: 0.175, yTop: 0.255, wBot: bw * 0.88, wLower: bw * 1.06, wBelt: bw * 1.0, wTop: bw * 0.66, crown: 0.044, sidePodNaca: 0.75 },
      { z: -bl * 0.06, yBot: 0.035, yLower: 0.125, yBelt: 0.215, yTop: 0.345, wBot: bw * 0.98, wLower: bw * 1.15, wBelt: bw * 1.08, wTop: bw * 0.62, crown: 0.06, sidePodNaca: 0.5 },
      { z: bl * 0.28, yBot: 0.035, yLower: 0.115, yBelt: 0.195, yTop: 0.305, wBot: bw * 0.86, wLower: bw * 0.98, wBelt: bw * 0.92, wTop: bw * 0.54, crown: 0.05 },
      { z: bl * 0.66, yBot: 0.035, yLower: 0.08, yBelt: 0.135, yTop: 0.178, wBot: bw * 0.62, wLower: bw * 0.7, wBelt: bw * 0.64, wTop: bw * 0.42, crown: 0.028 },
      { z: bl * 1.02, yBot: 0.025, yLower: 0.048, yBelt: 0.078, yTop: 0.102, wBot: bw * 0.34, wLower: bw * 0.4, wBelt: bw * 0.34, wTop: bw * 0.2, crown: 0.015 },
    ];
    const body = trackMesh(createParametricBodyShell(`buggyShell_${id}`, buggyStations, scene, 3, 39));
    body.parent = chassisPivot;
    body.material = bodyShellMat;

    // Molded Black Window Gasket Trim Frame + Tinted Polycarbonate Canopy
    const bezel = trackMesh(
      createParametricBodyShell(
        `buggyBezel_${id}`,
        [
          { z: -bl * 0.08, yBot: 0.22, yLower: 0.255, yBelt: 0.295, yTop: 0.352, wBot: bw * 0.76, wLower: bw * 0.75, wBelt: bw * 0.68, wTop: bw * 0.54, crown: 0.062 },
          { z: bl * 0.28, yBot: 0.2, yLower: 0.235, yBelt: 0.272, yTop: 0.312, wBot: bw * 0.7, wLower: bw * 0.68, wBelt: bw * 0.62, wTop: bw * 0.48, crown: 0.054 },
          { z: bl * 0.5, yBot: 0.155, yLower: 0.18, yBelt: 0.21, yTop: 0.238, wBot: bw * 0.56, wLower: bw * 0.54, wBelt: bw * 0.48, wTop: bw * 0.38, crown: 0.036 },
        ],
        scene,
        2,
        29,
      ),
      false,
    );
    bezel.parent = chassisPivot;
    bezel.material = plasticMat;

    const canopy = trackMesh(
      createParametricBodyShell(
        `buggyGlass_${id}`,
        [
          { z: -bl * 0.05, yBot: 0.232, yLower: 0.265, yBelt: 0.305, yTop: 0.358, wBot: bw * 0.72, wLower: bw * 0.71, wBelt: bw * 0.64, wTop: bw * 0.5, crown: 0.064 },
          { z: bl * 0.28, yBot: 0.21, yLower: 0.244, yBelt: 0.28, yTop: 0.318, wBot: bw * 0.66, wLower: bw * 0.64, wBelt: bw * 0.58, wTop: bw * 0.44, crown: 0.056 },
          { z: bl * 0.47, yBot: 0.168, yLower: 0.192, yBelt: 0.218, yTop: 0.244, wBot: bw * 0.52, wLower: bw * 0.5, wBelt: bw * 0.44, wTop: bw * 0.34, crown: 0.038 },
        ],
        scene,
        2,
        29,
      ),
    );
    canopy.parent = chassisPivot;
    canopy.material = windowMat;

    // Front Nose Downforce Winglet (compact, flush at nose tip)
    const fWinglet = trackMesh(
      createAerodynamicWing(`fWinglet_${id}`, spec.chassisWidth * 0.24, 0.095, 0.01, 0.016, scene),
    );
    fWinglet.parent = chassisPivot;
    fWinglet.position.set(0, 0.068, bl * 0.96);
    fWinglet.rotation.x = -0.1;
    fWinglet.material = accentPaintMat;

    // High-Downforce Bi-Level Rear Wing with Closed Airfoil & Swept Endplates
    const wing = trackMesh(
      createAerodynamicWing(`wing_${id}`, spec.chassisWidth * 0.88, 0.32, 0.045, 0.036, scene),
    );
    wing.parent = chassisPivot;
    wing.position.set(0, 0.41, -spec.chassisLength * 0.44);
    wing.material = wingMat;

    for (const side of [-1, 1]) {
      const plate = trackMesh(
        createSweptEndplate(`wPlate_${id}_${side}`, 0.34, 0.145, 0.022, scene),
        false,
      );
      plate.parent = wing;
      plate.position.set(side * spec.chassisWidth * 0.445, -0.02, 0);
      plate.material = bodyPaintMat;

      const strut = trackMesh(
        MeshBuilder.CreateBox(`wStrut_${id}_${side}`, { width: 0.026, height: 0.23, depth: 0.065 }, scene),
        false,
      );
      strut.parent = chassisPivot;
      strut.position.set(side * 0.135, 0.29, -spec.chassisLength * 0.42);
      strut.rotation.x = 0.26;
      strut.material = carbonMat;
    }
  } else if (spec.id === 'truggy') {
    const bw = spec.chassisWidth * 0.31;
    const bl = spec.chassisLength * 0.46;
    const truggyStations: BodyStation[] = [
      { z: -bl, yBot: 0.04, yLower: 0.095, yBelt: 0.155, yTop: 0.195, wBot: bw * 0.82, wLower: bw * 0.92, wBelt: bw * 0.88, wTop: bw * 0.72, crown: 0.02, archCutout: 0.35, fenderFlare: 0.025 },
      { z: -bl * 0.36, yBot: 0.04, yLower: 0.11, yBelt: 0.18, yTop: 0.235, wBot: bw * 0.92, wLower: bw * 1.05, wBelt: bw * 0.98, wTop: bw * 0.82, crown: 0.026, sidePodNaca: 0.45 },
      { z: -bl * 0.05, yBot: 0.04, yLower: 0.135, yBelt: 0.235, yTop: 0.375, wBot: bw * 0.98, wLower: bw * 1.08, wBelt: bw * 1.02, wTop: bw * 0.74, crown: 0.048 },
      { z: bl * 0.26, yBot: 0.04, yLower: 0.13, yBelt: 0.225, yTop: 0.36, wBot: bw * 0.95, wLower: bw * 1.04, wBelt: bw * 0.98, wTop: bw * 0.72, crown: 0.046 },
      { z: bl * 0.58, yBot: 0.04, yLower: 0.11, yBelt: 0.175, yTop: 0.228, wBot: bw * 0.88, wLower: bw * 0.98, wBelt: bw * 0.92, wTop: bw * 0.72, crown: 0.032, archCutout: 0.45, fenderFlare: 0.028 },
      { z: bl * 0.98, yBot: 0.035, yLower: 0.08, yBelt: 0.135, yTop: 0.17, wBot: bw * 0.68, wLower: bw * 0.76, wBelt: bw * 0.7, wTop: bw * 0.56, crown: 0.022 },
    ];
    const body = trackMesh(createParametricBodyShell(`truggyShell_${id}`, truggyStations, scene, 3, 39));
    body.parent = chassisPivot;
    body.material = bodyShellMat;

    const bezel = trackMesh(
      createParametricBodyShell(
        `truggyBezel_${id}`,
        [
          { z: -bl * 0.04, yBot: 0.245, yLower: 0.29, yBelt: 0.33, yTop: 0.378, wBot: bw * 0.92, wLower: bw * 0.9, wBelt: bw * 0.84, wTop: bw * 0.7, crown: 0.034 },
          { z: bl * 0.36, yBot: 0.215, yLower: 0.25, yBelt: 0.285, yTop: 0.326, wBot: bw * 0.9, wLower: bw * 0.88, wBelt: bw * 0.8, wTop: bw * 0.66, crown: 0.028 },
        ],
        scene,
        2,
        29,
      ),
      false,
    );
    bezel.parent = chassisPivot;
    bezel.material = plasticMat;

    const glass = trackMesh(
      createParametricBodyShell(
        `truggyGlass_${id}`,
        [
          { z: -bl * 0.02, yBot: 0.255, yLower: 0.298, yBelt: 0.336, yTop: 0.382, wBot: bw * 0.88, wLower: bw * 0.86, wBelt: bw * 0.8, wTop: bw * 0.66, crown: 0.036 },
          { z: bl * 0.34, yBot: 0.225, yLower: 0.258, yBelt: 0.292, yTop: 0.332, wBot: bw * 0.86, wLower: bw * 0.84, wBelt: bw * 0.76, wTop: bw * 0.62, crown: 0.03 },
        ],
        scene,
        2,
        29,
      ),
    );
    glass.parent = chassisPivot;
    glass.material = windowMat;

    // Tubular Stadium-Truck Rear Roll Hoop + Diagonal Bed Struts (merged!)
    const cageParts: Mesh[] = [];
    const mainHoop = createTubularBumper(
      `truggyHoop_${id}`,
      [
        new Vector3(-bw * 0.72, 0.16, -bl * 0.18),
        new Vector3(-bw * 0.66, 0.37, -bl * 0.2),
        new Vector3(0, 0.4, -bl * 0.22),
        new Vector3(bw * 0.66, 0.37, -bl * 0.2),
        new Vector3(bw * 0.72, 0.16, -bl * 0.18),
      ],
      0.022,
      scene,
    );
    cageParts.push(mainHoop);
    for (const side of [-1, 1]) {
      const diag = createTubularBumper(
        `truggyDiag_${id}_${side}`,
        [
          new Vector3(side * bw * 0.54, 0.37, -bl * 0.21),
          new Vector3(side * bw * 0.62, 0.26, -bl * 0.56),
          new Vector3(side * bw * 0.64, 0.16, -bl * 0.84),
        ],
        0.018,
        scene,
      );
      cageParts.push(diag);
    }
    const mergedCage = Mesh.MergeMeshes(cageParts, true, true, undefined, false, false);
    if (mergedCage) {
      mergedCage.name = `truggyCage_${id}`;
      mergedCage.parent = chassisPivot;
      mergedCage.material = plasticMat;
      trackMesh(mergedCage, false);
    }

    // Dual Sculpted Hood Power Bulge Louvers
    for (const side of [-1, 1]) {
      const louver = trackMesh(
        MeshBuilder.CreateBox(`louver_${id}_${side}`, { width: 0.085, height: 0.022, depth: 0.19 }, scene),
        false,
      );
      louver.parent = chassisPivot;
      louver.position.set(side * 0.125, 0.235, bl * 0.58);
      louver.rotation.set(-0.16, 0, side * -0.08);
      louver.material = plasticMat;
    }

    // Truggy High-Rise Cambered Rear Wing + Swept Endplates
    const wing = trackMesh(
      createAerodynamicWing(`tWing_${id}`, spec.chassisWidth * 0.86, 0.3, 0.04, 0.034, scene),
    );
    wing.parent = chassisPivot;
    wing.position.set(0, 0.415, -spec.chassisLength * 0.45);
    wing.material = wingMat;

    for (const side of [-1, 1]) {
      const plate = trackMesh(
        createSweptEndplate(`twPlate_${id}_${side}`, 0.31, 0.135, 0.02, scene),
        false,
      );
      plate.parent = wing;
      plate.position.set(side * spec.chassisWidth * 0.435, -0.018, 0);
      plate.material = accentPaintMat;

      const strut = trackMesh(
        MeshBuilder.CreateBox(`twStrut_${id}_${side}`, { width: 0.026, height: 0.24, depth: 0.06 }, scene),
        false,
      );
      strut.parent = chassisPivot;
      strut.position.set(side * 0.15, 0.295, -spec.chassisLength * 0.43);
      strut.rotation.x = 0.22;
      strut.material = carbonMat;
    }
  } else if (spec.id === 'rally') {
    const bw = spec.chassisWidth * 0.44;
    const bl = spec.chassisLength * 0.47;
    const rallyStations: BodyStation[] = [
      { z: -bl, yBot: 0.055, yLower: 0.15, yBelt: 0.245, yTop: 0.275, wBot: bw * 0.94, wLower: bw * 0.98, wBelt: bw * 0.95, wTop: bw * 0.84, crown: 0.018 },
      { z: -bl * 0.64, yBot: 0.06, yLower: 0.16, yBelt: 0.25, yTop: 0.34, wBot: bw * 0.98, wLower: bw * 1.04, wBelt: bw * 1.0, wTop: bw * 0.8, crown: 0.032, archCutout: 0.82, fenderFlare: 0.055 },
      { z: -bl * 0.34, yBot: 0.045, yLower: 0.15, yBelt: 0.24, yTop: 0.415, wBot: bw * 1.0, wLower: bw * 1.05, wBelt: bw * 1.0, wTop: bw * 0.74, crown: 0.042 },
      { z: 0.02, yBot: 0.045, yLower: 0.15, yBelt: 0.24, yTop: 0.43, wBot: bw * 0.98, wLower: bw * 1.04, wBelt: bw * 0.98, wTop: bw * 0.74, crown: 0.045 },
      { z: bl * 0.38, yBot: 0.045, yLower: 0.14, yBelt: 0.215, yTop: 0.28, wBot: bw * 0.98, wLower: bw * 1.04, wBelt: bw * 1.0, wTop: bw * 0.82, crown: 0.03 },
      { z: bl * 0.66, yBot: 0.055, yLower: 0.14, yBelt: 0.195, yTop: 0.242, wBot: bw * 0.98, wLower: bw * 1.04, wBelt: bw * 0.98, wTop: bw * 0.8, crown: 0.025, archCutout: 0.82, fenderFlare: 0.055 },
      { z: bl * 0.98, yBot: 0.04, yLower: 0.095, yBelt: 0.155, yTop: 0.2, wBot: bw * 0.88, wLower: bw * 0.94, wBelt: bw * 0.88, wTop: bw * 0.7, crown: 0.018 },
    ];
    const body = trackMesh(createParametricBodyShell(`rallyShell_${id}`, rallyStations, scene, 3, 41));
    body.parent = chassisPivot;
    body.material = bodyShellMat;

    // Molded Black Window Frame + Conformal Greenhouse Glass (sits cleanly inside painted roof arch, protruding laterally & at windshield slope)
    const bezel = trackMesh(
      createParametricBodyShell(
        `rallyBezel_${id}`,
        [
          { z: -bl * 0.48, yBot: 0.26, yLower: 0.3, yBelt: 0.34, yTop: 0.372, wBot: bw * 1.02, wLower: bw * 0.98, wBelt: bw * 0.92, wTop: bw * 0.78, crown: 0.014 },
          { z: -bl * 0.02, yBot: 0.275, yLower: 0.315, yBelt: 0.36, yTop: 0.398, wBot: bw * 1.03, wLower: bw * 0.99, wBelt: bw * 0.92, wTop: bw * 0.78, crown: 0.014 },
          { z: bl * 0.41, yBot: 0.24, yLower: 0.27, yBelt: 0.295, yTop: 0.318, wBot: bw * 0.98, wLower: bw * 0.94, wBelt: bw * 0.88, wTop: bw * 0.78, crown: 0.016 },
        ],
        scene,
        2,
        31,
      ),
      false,
    );
    bezel.parent = chassisPivot;
    bezel.material = plasticMat;

    const glass = trackMesh(
      createParametricBodyShell(
        `rallyGlass_${id}`,
        [
          { z: -bl * 0.46, yBot: 0.27, yLower: 0.308, yBelt: 0.346, yTop: 0.378, wBot: bw * 1.03, wLower: bw * 0.99, wBelt: bw * 0.93, wTop: bw * 0.75, crown: 0.014 },
          { z: -bl * 0.02, yBot: 0.285, yLower: 0.324, yBelt: 0.366, yTop: 0.404, wBot: bw * 1.04, wLower: bw * 1.0, wBelt: bw * 0.93, wTop: bw * 0.75, crown: 0.014 },
          { z: bl * 0.4, yBot: 0.248, yLower: 0.276, yBelt: 0.302, yTop: 0.324, wBot: bw * 0.99, wLower: bw * 0.95, wBelt: bw * 0.89, wTop: bw * 0.76, crown: 0.016 },
        ],
        scene,
        2,
        31,
      ),
    );
    glass.parent = chassisPivot;
    glass.material = windowMat;

    // Aerodynamic WRC Roof Intake Scoop (sculpted tapered shell, not a box!)
    const scoop = trackMesh(
      createParametricBodyShell(
        `rScoop_${id}`,
        [
          { z: -0.06, yBot: 0.46, yLower: 0.475, yBelt: 0.49, yTop: 0.502, wBot: 0.085, wLower: 0.082, wBelt: 0.072, wTop: 0.055, crown: 0.008 },
          { z: 0.08, yBot: 0.46, yLower: 0.482, yBelt: 0.505, yTop: 0.525, wBot: 0.095, wLower: 0.092, wBelt: 0.082, wTop: 0.062, crown: 0.01 },
          { z: 0.16, yBot: 0.46, yLower: 0.475, yBelt: 0.492, yTop: 0.505, wBot: 0.088, wLower: 0.085, wBelt: 0.075, wTop: 0.058, crown: 0.008 },
        ],
        scene,
        2,
        19,
      ),
      false,
    );
    scoop.parent = chassisPivot;
    scoop.material = accentPaintMat;

    // WRC Wing + Swept Endplates + Side Mirrors + Rally Mudflaps
    const wing = trackMesh(
      createAerodynamicWing(`rWing_${id}`, spec.chassisWidth * 0.86, 0.26, 0.028, 0.03, scene),
    );
    wing.parent = chassisPivot;
    wing.position.set(0, 0.43, -spec.chassisLength * 0.44);
    wing.material = wingMat;

    for (const side of [-1, 1]) {
      const plate = trackMesh(
        createSweptEndplate(`rwPlate_${id}_${side}`, 0.27, 0.13, 0.02, scene),
        false,
      );
      plate.parent = wing;
      plate.position.set(side * spec.chassisWidth * 0.435, -0.015, 0);
      plate.material = bodyPaintMat;

      const wStrut = trackMesh(
        MeshBuilder.CreateBox(`rwStrut_${id}_${side}`, { width: 0.028, height: 0.15, depth: 0.08 }, scene),
        false,
      );
      wStrut.parent = chassisPivot;
      wStrut.position.set(side * 0.22, 0.355, -spec.chassisLength * 0.43);
      wStrut.material = bodyPaintMat;

      const mirror = trackMesh(
        MeshBuilder.CreateSphere(`mirror_${id}_${side}`, { diameterX: 0.095, diameterY: 0.055, diameterZ: 0.075, segments: 10 }, scene),
        false,
      );
      mirror.parent = chassisPivot;
      mirror.position.set(side * bw * 1.03, 0.29, bl * 0.22);
      mirror.material = accentPaintMat;

      const flap = trackMesh(
        MeshBuilder.CreateBox(`mudFlap_${id}_${side}`, { width: 0.14, height: 0.16, depth: 0.016 }, scene),
        false,
      );
      flap.parent = chassisPivot;
      flap.position.set(side * (spec.trackWidth * 0.48), 0.04, -spec.wheelbase * 0.58);
      flap.material = plasticMat;
    }
  } else {
    // Trail Crusher Monster Trophy Truck: Muscular Pickup + Flared Wheel Arches + Full Bed Rollbar + LED Light Bar
    const bw = spec.chassisWidth * 0.36;
    const bl = spec.chassisLength * 0.46;
    const mtStations: BodyStation[] = [
      { z: -bl, yBot: 0.085, yLower: 0.165, yBelt: 0.255, yTop: 0.335, wBot: bw * 0.9, wLower: bw * 0.98, wBelt: bw * 0.94, wTop: bw * 0.84, crown: 0.015 },
      { z: -bl * 0.56, yBot: 0.095, yLower: 0.18, yBelt: 0.26, yTop: 0.34, wBot: bw * 0.96, wLower: bw * 1.06, wBelt: bw * 1.02, wTop: bw * 0.88, crown: 0.016, archCutout: 0.9, fenderFlare: 0.06 },
      { z: -bl * 0.18, yBot: 0.08, yLower: 0.17, yBelt: 0.265, yTop: 0.355, wBot: bw * 0.96, wLower: bw * 1.04, wBelt: bw * 1.0, wTop: bw * 0.86, crown: 0.018 },
      { z: -bl * 0.02, yBot: 0.08, yLower: 0.205, yBelt: 0.345, yTop: 0.56, wBot: bw * 1.0, wLower: bw * 1.06, wBelt: bw * 1.0, wTop: bw * 0.84, crown: 0.016 },
      { z: bl * 0.36, yBot: 0.08, yLower: 0.205, yBelt: 0.335, yTop: 0.545, wBot: bw * 0.98, wLower: bw * 1.04, wBelt: bw * 0.98, wTop: bw * 0.82, crown: 0.016 },
      { z: bl * 0.58, yBot: 0.095, yLower: 0.18, yBelt: 0.265, yTop: 0.345, wBot: bw * 0.96, wLower: bw * 1.06, wBelt: bw * 1.0, wTop: bw * 0.84, crown: 0.018, archCutout: 0.9, fenderFlare: 0.06 },
      { z: bl * 0.98, yBot: 0.07, yLower: 0.145, yBelt: 0.22, yTop: 0.295, wBot: bw * 0.86, wLower: bw * 0.92, wBelt: bw * 0.88, wTop: bw * 0.76, crown: 0.014 },
    ];
    const body = trackMesh(createParametricBodyShell(`mtShell_${id}`, mtStations, scene, 3, 41));
    body.parent = chassisPivot;
    body.material = bodyShellMat;

    // Inset Dark Pickup Bed Liner & Hood Power Scoop
    const bedLiner = trackMesh(
      MeshBuilder.CreateBox(`mtBed_${id}`, { width: bw * 1.32, height: 0.02, depth: bl * 0.68 }, scene),
      false,
    );
    bedLiner.parent = chassisPivot;
    bedLiner.position.set(0, 0.336, -bl * 0.54);
    bedLiner.material = plasticMat;

    const hoodScoop = trackMesh(
      MeshBuilder.CreateBox(`mtScoop_${id}`, { width: bw * 0.65, height: 0.036, depth: bl * 0.26 }, scene),
      false,
    );
    hoodScoop.parent = chassisPivot;
    hoodScoop.position.set(0, 0.345, bl * 0.74);
    hoodScoop.rotation.x = -0.14;
    hoodScoop.material = plasticMat;

    // Raised Tubular Steel Front Bullbar Guard
    const bullbar = trackMesh(
      createTubularBumper(
        `mtBullbar_${id}`,
        [
          new Vector3(-bw * 0.68, 0.08, bl * 1.02),
          new Vector3(-bw * 0.58, 0.25, bl * 1.08),
          new Vector3(0, 0.27, bl * 1.1),
          new Vector3(bw * 0.58, 0.25, bl * 1.08),
          new Vector3(bw * 0.68, 0.08, bl * 1.02),
        ],
        0.022,
        scene,
      ),
      false,
    );
    bullbar.parent = chassisPivot;
    bullbar.material = plasticMat;

    const bezel = trackMesh(
      createParametricBodyShell(
        `mtBezel_${id}`,
        [
          { z: -bl * 0.03, yBot: 0.35, yLower: 0.4, yBelt: 0.46, yTop: 0.515, wBot: bw * 0.99, wLower: bw * 0.96, wBelt: bw * 0.9, wTop: bw * 0.78, crown: 0.012 },
          { z: bl * 0.45, yBot: 0.335, yLower: 0.38, yBelt: 0.43, yTop: 0.48, wBot: bw * 0.96, wLower: bw * 0.93, wBelt: bw * 0.87, wTop: bw * 0.76, crown: 0.012 },
        ],
        scene,
        2,
        29,
      ),
      false,
    );
    bezel.parent = chassisPivot;
    bezel.material = plasticMat;

    const glass = trackMesh(
      createParametricBodyShell(
        `mtGlass_${id}`,
        [
          { z: -bl * 0.01, yBot: 0.362, yLower: 0.41, yBelt: 0.466, yTop: 0.52, wBot: bw * 1.0, wLower: bw * 0.97, wBelt: bw * 0.91, wTop: bw * 0.74, crown: 0.012 },
          { z: bl * 0.44, yBot: 0.345, yLower: 0.39, yBelt: 0.44, yTop: 0.488, wBot: bw * 0.97, wLower: bw * 0.94, wBelt: bw * 0.88, wTop: bw * 0.72, crown: 0.012 },
        ],
        scene,
        2,
        29,
      ),
    );
    glass.parent = chassisPivot;
    glass.material = windowMat;

    // Tubular Rear Trophy Rollbar & Diagonal Bed Stays
    const rollParts: Mesh[] = [];
    const bar = createTubularBumper(
      `mtRoll_${id}`,
      [
        new Vector3(-bw * 0.74, 0.34, -bl * 0.14),
        new Vector3(-bw * 0.68, 0.55, -bl * 0.15),
        new Vector3(0, 0.58, -bl * 0.16),
        new Vector3(bw * 0.68, 0.55, -bl * 0.15),
        new Vector3(bw * 0.74, 0.34, -bl * 0.14),
      ],
      0.028,
      scene,
    );
    rollParts.push(bar);
    for (const side of [-1, 1]) {
      const stay = createTubularBumper(
        `mtStay_${id}_${side}`,
        [
          new Vector3(side * bw * 0.58, 0.55, -bl * 0.16),
          new Vector3(side * bw * 0.68, 0.35, -bl * 0.76),
        ],
        0.022,
        scene,
      );
      rollParts.push(stay);
    }
    const mergedRoll = Mesh.MergeMeshes(rollParts, true, true, undefined, false, false);
    if (mergedRoll) {
      mergedRoll.name = `mtCage_${id}`;
      mergedRoll.parent = chassisPivot;
      mergedRoll.material = plasticMat;
      trackMesh(mergedRoll, false);
    }

    // 4-Pod LED Roof Light Bar with Projector Lenses
    const lightBar = trackMesh(
      MeshBuilder.CreateBox(`lBar_${id}`, { width: bw * 1.44, height: 0.048, depth: 0.072 }, scene),
      false,
    );
    lightBar.parent = chassisPivot;
    lightBar.position.set(0, 0.59, bl * 0.22);
    lightBar.material = plasticMat;

    const podHousings: Mesh[] = [];
    const podLenses: Mesh[] = [];
    for (let p = 0; p < 4; p++) {
      const px = (p - 1.5) * 0.13;
      const housing = MeshBuilder.CreateCylinder(
        `lPodH_${p}`,
        { diameter: 0.088, height: 0.052, tessellation: 14 },
        scene,
      );
      housing.rotation.x = Math.PI * 0.5;
      housing.position.set(px, 0.015, 0.024);
      podHousings.push(housing);

      const lens = MeshBuilder.CreateCylinder(
        `lPodL_${p}`,
        { diameter: 0.068, height: 0.015, tessellation: 14 },
        scene,
      );
      lens.rotation.x = Math.PI * 0.5;
      lens.position.set(px, 0.015, 0.048);
      podLenses.push(lens);
    }
    const mergedPods = Mesh.MergeMeshes(podHousings, true, true, undefined, false, false);
    if (mergedPods) {
      mergedPods.name = `lBarPods_${id}`;
      mergedPods.parent = lightBar;
      mergedPods.material = plasticMat;
      trackMesh(mergedPods, false);
    }
    const mergedPodLenses = Mesh.MergeMeshes(podLenses, true, true, undefined, false, false);
    if (mergedPodLenses) {
      mergedPodLenses.name = `lBarLenses_${id}`;
      mergedPodLenses.parent = lightBar;
      mergedPodLenses.material = headlightMat;
      trackMesh(mergedPodLenses, false);
    }
  }

  // 4. Recessed Front Grille, Projector Headlight Buckets, LED Tail Bar, Exhaust & Body R-Clips
  const grilleY = spec.id === 'monster' ? 0.165 : spec.id === 'buggy' ? 0.078 : 0.12;
  const grilleZ = spec.id === 'buggy' ? spec.chassisLength * 0.41 : spec.chassisLength * 0.455;
  const grille = trackMesh(
    MeshBuilder.CreateBox(
      `grille_${id}`,
      { width: spec.chassisWidth * 0.3, height: spec.id === 'monster' ? 0.085 : 0.055, depth: 0.026 },
      scene,
    ),
    false,
  );
  grille.parent = chassisPivot;
  grille.position.set(0, grilleY, grilleZ);
  grille.material = plasticMat;

  const hlBezels: Mesh[] = [];
  const hlLenses: Mesh[] = [];
  const tlLenses: Mesh[] = [];
  const pipeParts: Mesh[] = [];
  const clipPosts: Mesh[] = [];
  const clipRings: Mesh[] = [];

  for (const side of [-1, 1]) {
    const hlX = side * spec.chassisWidth * (spec.id === 'buggy' ? 0.12 : 0.21);
    const hlY = spec.id === 'monster' ? 0.195 : spec.id === 'buggy' ? 0.088 : 0.135;
    const hlZ = spec.id === 'buggy' ? spec.chassisLength * 0.385 : spec.chassisLength * 0.445;

    // Dark recessed projector bezel
    const bezel = MeshBuilder.CreateCylinder(
      `hlB_${side}`,
      { diameter: spec.id === 'buggy' ? 0.072 : 0.092, height: 0.028, tessellation: 16 },
      scene,
    );
    bezel.rotation.x = Math.PI * 0.5;
    bezel.position.set(hlX, hlY, hlZ);
    hlBezels.push(bezel);

    // Flush textured LED projector lens
    const lens = MeshBuilder.CreateCylinder(
      `hlL_${side}`,
      { diameter: spec.id === 'buggy' ? 0.056 : 0.074, height: 0.012, tessellation: 16 },
      scene,
    );
    lens.rotation.x = Math.PI * 0.5;
    lens.position.set(hlX, hlY, hlZ + 0.012);
    hlLenses.push(lens);

    // Recessed Tail Light Cluster (housing + red LED lens)
    const tlZ = -spec.chassisLength * 0.458;
    const tlY = spec.id === 'monster' ? 0.21 : 0.135;
    const tlBox = MeshBuilder.CreateBox(`tlB_${side}`, { width: 0.145, height: 0.052, depth: 0.024 }, scene);
    tlBox.position.set(side * spec.chassisWidth * 0.18, tlY, tlZ);
    hlBezels.push(tlBox);

    const tlLens = MeshBuilder.CreateBox(`tlL_${side}`, { width: 0.122, height: 0.036, depth: 0.012 }, scene);
    tlLens.position.set(side * spec.chassisWidth * 0.18, tlY, tlZ - 0.01);
    tlLenses.push(tlLens);

    // Chrome Twin Exhaust Tips
    const pipe = MeshBuilder.CreateCylinder(
      `pipe_${side}`,
      { diameter: 0.044, height: 0.14, tessellation: 12 },
      scene,
    );
    pipe.rotation.x = Math.PI * 0.5;
    pipe.position.set(side * spec.chassisWidth * 0.12, 0.028, -spec.chassisLength * 0.48);
    pipeParts.push(pipe);

    // Body-Mount Posts & Chrome R-Clips (front & rear)
    const postF = MeshBuilder.CreateCylinder(
      `bPostF_${side}`,
      { diameter: 0.016, height: 0.065, tessellation: 8 },
      scene,
    );
    postF.position.set(side * spec.chassisWidth * 0.11, spec.id === 'monster' ? 0.27 : 0.195, spec.chassisLength * 0.28);
    clipPosts.push(postF);

    const clipF = MeshBuilder.CreateTorus(
      `clipF_${side}`,
      { diameter: 0.032, thickness: 0.0055, tessellation: 10 },
      scene,
    );
    clipF.position.set(side * spec.chassisWidth * 0.11, spec.id === 'monster' ? 0.295 : 0.218, spec.chassisLength * 0.28);
    clipRings.push(clipF);
  }

  const mHlBezel = Mesh.MergeMeshes(hlBezels, true, true, undefined, false, false);
  if (mHlBezel) {
    mHlBezel.name = `lightBezels_${id}`;
    mHlBezel.parent = chassisPivot;
    mHlBezel.material = plasticMat;
    trackMesh(mHlBezel, false);
  }
  const mHlLens = Mesh.MergeMeshes(hlLenses, true, true, undefined, false, false);
  if (mHlLens) {
    mHlLens.name = `headlights_${id}`;
    mHlLens.parent = chassisPivot;
    mHlLens.material = headlightMat;
    trackMesh(mHlLens, false);
  }
  const mTlLens = Mesh.MergeMeshes(tlLenses, true, true, undefined, false, false);
  if (mTlLens) {
    mTlLens.name = `taillights_${id}`;
    mTlLens.parent = chassisPivot;
    mTlLens.material = brakeMat;
    trackMesh(mTlLens, false);
  }
  const mPipes = Mesh.MergeMeshes(pipeParts, true, true, undefined, false, false);
  if (mPipes) {
    mPipes.name = `exhaust_${id}`;
    mPipes.parent = chassisPivot;
    mPipes.material = chromeMat;
    trackMesh(mPipes, false);
  }
  const mPosts = Mesh.MergeMeshes(clipPosts, true, true, undefined, false, false);
  if (mPosts) {
    mPosts.name = `bodyPosts_${id}`;
    mPosts.parent = chassisPivot;
    mPosts.material = plasticMat;
    trackMesh(mPosts, false);
  }
  const mClips = Mesh.MergeMeshes(clipRings, true, true, undefined, false, false);
  if (mClips) {
    mClips.name = `bodyClips_${id}`;
    mClips.parent = chassisPivot;
    mClips.material = chromeMat;
    trackMesh(mClips, false);
  }

  // Flexible Whip Antenna with Anodized Cap
  const antennaMast = trackMesh(
    MeshBuilder.CreateCylinder(`ant_${id}`, { diameter: 0.014, height: 0.56, tessellation: 6 }, scene),
    false,
  );
  antennaMast.parent = chassisPivot;
  antennaMast.position.set(-spec.chassisWidth * 0.16, 0.42, -spec.chassisLength * 0.2);
  antennaMast.rotation.x = -0.14;
  antennaMast.material = plasticMat;

  const antennaTip = trackMesh(
    MeshBuilder.CreateSphere(`antTip_${id}`, { diameter: 0.052, segments: 10 }, scene),
    false,
  );
  antennaTip.parent = antennaMast;
  antennaTip.position.y = 0.29;
  antennaTip.material = shockAnodizedMat;

  // 5. Competition Beadlock Wheels, 3D Helical Coilovers & Articulated Wishbone Suspension
  const halfWb = spec.wheelbase * 0.5;
  const halfTw = spec.trackWidth * 0.5;
  const wheelCoords: Array<[number, number, boolean]> = [
    [-halfTw, halfWb, true],
    [halfTw, halfWb, true],
    [-halfTw, -halfWb, false],
    [halfTw, -halfWb, false],
  ];

  const r = spec.wheelRadius;
  const wheelMounts: TransformNode[] = [];
  const wheelSpinPivots: TransformNode[] = [];
  const wheelSteerPivots: TransformNode[] = [];
  const suspensionArms: TransformNode[] = [];
  const camberLinks: TransformNode[] = [];
  const shockBodies: TransformNode[] = [];
  const shockShafts: Mesh[] = [];
  const springCoils: TransformNode[] = [];
  const armSpans: number[] = [];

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

    const sideSign = wx < 0 ? -1 : 1;

    buildCompetitionWheel(
      id,
      idx,
      spec,
      sideSign,
      steerPivot,
      spinPivot,
      {
        tireMat,
        sidewallMat,
        rimMat,
        anodizedMat: shockAnodizedMat,
        chromeMat,
        rotorMat: brakeRotorMat,
        caliperMat: brakeMat,
      },
      scene,
      trackMesh,
    );

    // Steel CVD Axle Drive Shaft
    const shaft = trackMesh(
      MeshBuilder.CreateCylinder(
        `cvd_${id}_${idx}`,
        { diameter: 0.017, height: Math.abs(wx) * 0.72, tessellation: 8 },
        scene,
      ),
      false,
    );
    shaft.parent = chassisPivot;
    shaft.position.set(wx * 0.5, -0.005, wz);
    shaft.rotation.z = sideSign * Math.PI * 0.5;
    shaft.material = chromeMat;

    // Sculpted Tapered Lower Wishbone A-Arm
    const armPivot = new TransformNode(`armPivot_${id}_${idx}`, scene);
    armPivot.parent = chassisPivot;
    armPivot.position.set(wx * 0.25, -0.025, wz);
    const armSpan = Math.abs(wx) * 0.68;
    armSpans.push(armSpan);

    const wishbone = trackMesh(
      createSculptedWishboneArm(
        `wishbone_${id}_${idx}`,
        armSpan,
        0.13,
        0.024,
        sideSign,
        plasticMat,
        scene,
      ),
      false,
    );
    wishbone.parent = armPivot;
    suspensionArms.push(armPivot);

    // Upper Adjustable Steel Turnbuckle Camber Link
    const camberPivot = new TransformNode(`camberPivot_${id}_${idx}`, scene);
    camberPivot.parent = chassisPivot;
    camberPivot.position.set(wx * 0.26, 0.115, wz);
    camberLinks.push(camberPivot);

    const turnbuckleRod = trackMesh(
      MeshBuilder.CreateCylinder(
        `tBuckle_${id}_${idx}`,
        { diameter: 0.015, height: Math.abs(wx) * 0.62, tessellation: 8 },
        scene,
      ),
      false,
    );
    turnbuckleRod.parent = camberPivot;
    turnbuckleRod.position.set(wx * 0.31, 0, 0);
    turnbuckleRod.rotation.z = sideSign * Math.PI * 0.5;
    turnbuckleRod.material = chromeMat;

    const turnbuckleNut = trackMesh(
      MeshBuilder.CreateCylinder(
        `tNut_${id}_${idx}`,
        { diameter: 0.03, height: 0.038, tessellation: 6 },
        scene,
      ),
      false,
    );
    turnbuckleNut.parent = turnbuckleRod;
    turnbuckleNut.material = shockAnodizedMat;

    // Threaded Coilover Shock Absorber + True 3D Helical Spiral Spring
    const shockMount = new TransformNode(`shockMount_${id}_${idx}`, scene);
    shockMount.parent = chassisPivot;
    shockMount.position.set(wx * 0.42, 0.16, wz);
    shockMount.rotation.z = sideSign * 0.36;
    shockBodies.push(shockMount);

    const shockBody = trackMesh(
      MeshBuilder.CreateCylinder(
        `shockBody_${id}_${idx}`,
        { diameter: 0.04, height: 0.15, tessellation: 14 },
        scene,
      ),
      false,
    );
    shockBody.parent = shockMount;
    shockBody.position.y = 0.022;
    shockBody.material = shockAnodizedMat;

    const collar = trackMesh(
      MeshBuilder.CreateTorus(
        `collar_${id}_${idx}`,
        { diameter: 0.052, thickness: 0.011, tessellation: 12 },
        scene,
      ),
      false,
    );
    collar.parent = shockBody;
    collar.position.y = 0.045;
    collar.material = shockAnodizedMat;

    const shockShaft = trackMesh(
      MeshBuilder.CreateCylinder(
        `shockShaft_${id}_${idx}`,
        { diameter: 0.017, height: 0.15, tessellation: 10 },
        scene,
      ),
      false,
    );
    shockShaft.parent = shockMount;
    shockShaft.position.y = -0.07;
    shockShaft.material = chromeMat;
    shockShafts.push(shockShaft);

    const springNode = new TransformNode(`springNode_${id}_${idx}`, scene);
    springNode.parent = shockMount;
    springNode.position.y = 0.005;
    springCoils.push(springNode);

    const helicalSpring = trackMesh(
      createHelicalSpringMesh(`helix_${id}_${idx}`, 0.029, 0.0055, 0.145, 6.5, scene),
      false,
    );
    helicalSpring.parent = springNode;
    helicalSpring.material = accentPaintMat;
  });

  // 6. Ground Contact Shadow Disc (elevated above track crown so it never clips under road surface)
  const contactShadow = MeshBuilder.CreatePlane(
    `shadow_${id}`,
    { width: spec.chassisWidth * 1.56, height: spec.chassisLength * 1.42 },
    scene,
  );
  contactShadow.parent = root;
  contactShadow.rotation.x = Math.PI * 0.5;
  contactShadow.position.y = 0.068;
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
  shadowMat.zOffset = -3;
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
    camberLinks,
    shockBodies,
    shockShafts,
    springCoils,
    armSpans,
    antennaTip,
    bodyShellMat,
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

/**
 * Synchronizes the vehicle rig with the physical state, articulating steering,
 * wheel rotation, suspension compression, chassis pitch/roll, and whip antenna flex.
 */
export function syncVehicleRig(
  rig: VehicleRig,
  state: VehiclePhysicsState,
  braking: boolean,
  timeSec: number,
): void {
  // 1. Position and Heading + Slope/Bank Alignment
  rig.root.position.set(state.position.x, state.position.y, state.position.z);
  if (!rig.root.rotationQuaternion) {
    rig.root.rotationQuaternion = Quaternion.Identity();
  }
  Quaternion.RotationYawPitchRollToRef(
    state.yaw,
    -state.terrainPitch,
    -state.terrainRoll,
    rig.root.rotationQuaternion,
  );

  // 2. Chassis dynamic heave & tilt (pitch for accel squat/brake dive, roll for cornering)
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

  // 3. Front Wheel Steering
  rig.wheelSteerPivots[0].rotation.y = state.steerAngle;
  rig.wheelSteerPivots[1].rotation.y = state.steerAngle;

  // 4. Wheels & Suspension Articulation
  for (let w = 0; w < 4; w++) {
    rig.wheelSpinPivots[w].rotation.x = state.wheelSpin;

    const comp = state.wheelCompressions[w];
    const wheelLift = (comp - 0.35) * spec.suspensionRestLength * 0.55;
    rig.wheelMounts[w].position.y = spec.wheelRadius + wheelLift;

    const armSide = w % 2 === 0 ? -1 : 1;
    const span = rig.armSpans?.[w] ?? spec.trackWidth * 0.34;
    const armAngle = Math.atan2(wheelLift - heaveOffset, span);
    rig.suspensionArms[w].rotation.z = armSide * armAngle;

    if (rig.camberLinks && rig.camberLinks[w]) {
      rig.camberLinks[w].rotation.z = armSide * armAngle * 0.85;
    }

    if (rig.shockShafts && rig.shockShafts[w]) {
      rig.shockShafts[w].position.y = -0.07 - (comp - 0.35) * 0.08;
    }
    if (rig.springCoils && rig.springCoils[w]) {
      const springScale = Math.max(0.68, Math.min(1.32, 1.0 - (comp - 0.35) * 0.58));
      rig.springCoils[w].scaling.y = springScale;
    }
  }

  // 5. Dynamic Whip Antenna flex
  if (rig.antennaTip.parent && rig.antennaTip.parent instanceof TransformNode) {
    const whipPitch = -0.1 - Math.min(0.45, state.speed * 0.012) + Math.sin(timeSec * 16) * 0.035;
    const whipRoll = -state.roll * 1.5 + Math.cos(timeSec * 14) * 0.02;
    rig.antennaTip.parent.rotation.set(whipPitch, 0, whipRoll);
  }

  // 6. Dynamic Brake Light Emissive Intensity
  rig.brakeMat.emissiveColor.set(
    braking ? 2.1 : 0.55,
    braking ? 0.16 : 0.04,
    braking ? 0.16 : 0.04,
  );

  // 7. Ground Contact Shadow Scaling
  rig.contactShadow.isVisible = state.position.y >= -10;
  const shadowScale = state.grounded ? 1.0 : Math.max(0.55, 1.0 - state.airborneTime * 0.4);
  rig.contactShadow.scaling.set(shadowScale, shadowScale, 1);
}
