import {
  Color4,
  Matrix,
  Mesh,
  PBRMaterial,
  ParticleSystem,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import type { WindSample } from '../environments/WindSystem';
import type { GraphicsQuality, VehiclePhysicsState } from '../types/game';

export interface ActiveParticleRates {
  dirt: number;
  gravel: number;
  water: number;
  mud: number;
  grass: number;
  road: number;
  smoke: number;
}

/**
 * Pure calculation of per-system emission rates based on vehicle physics state,
 * current terrain surface, slip/drift, and graphics quality tier.
 */
export function computeVehicleParticleRates(
  state: VehiclePhysicsState,
  quality: GraphicsQuality,
  isSoftwareGl: boolean,
): ActiveParticleRates {
  const rates: ActiveParticleRates = {
    dirt: 0,
    gravel: 0,
    water: 0,
    mud: 0,
    grass: 0,
    road: 0,
    smoke: 0,
  };

  if (!state.grounded) {
    return rates;
  }

  const scale = isSoftwareGl
    ? 0.52
    : quality === 'low'
      ? 0.62
      : quality === 'medium'
        ? 0.9
        : quality === 'ultra'
          ? 1.35
          : 1.0;

  const speedNorm = Math.min(1, state.speed / 22);
  const accelBoost = state.forwardSpeed > 0.4 ? 1.3 : 0.9;
  const slipBoost = state.slipRatio > 0.14 ? 1.0 + state.slipRatio * 0.95 : 1.0;

  if (state.currentSurface === 'puddle') {
    if (state.speed > 0.9) {
      rates.water = Math.round(145 * Math.max(0.28, speedNorm) * scale);
      rates.mud = state.speed > 1.6 ? Math.round(58 * speedNorm * scale) : 0;
    }
  } else if (state.currentSurface === 'mud') {
    if (state.speed > 1.0) {
      rates.mud = Math.round(105 * Math.max(0.28, speedNorm) * slipBoost * scale);
      rates.dirt = Math.round(62 * Math.max(0.22, speedNorm) * scale);
    }
  } else if (state.currentSurface === 'grass') {
    if (state.speed > 1.0) {
      rates.grass = Math.round(105 * Math.max(0.26, speedNorm) * slipBoost * scale);
      rates.dirt = Math.round(68 * Math.max(0.24, speedNorm) * scale);
    }
  } else if (state.currentSurface === 'asphalt' || state.currentSurface === 'concrete') {
    if (state.speed > 2.2) {
      const wearFactor = speedNorm * 0.72 + (state.slipRatio > 0.1 ? state.slipRatio * 1.25 : 0);
      rates.road = Math.round(68 * wearFactor * scale);
    }
  } else if (state.currentSurface === 'wood') {
    if (state.speed > 3.5) {
      rates.dirt = Math.round(36 * speedNorm * scale);
    }
  } else {
    // Dirt, gravel, sand — primary rally dust & gravel chip spray
    const isGravel = state.currentSurface === 'gravel';
    const surfBoost = isGravel ? 1.35 : 1.0;
    if (state.speed > 1.1) {
      rates.dirt = Math.round(
        118 * Math.max(0.25, speedNorm) * surfBoost * accelBoost * slipBoost * scale,
      );
    }
    if (state.speed > 2.4) {
      const gravelActivity =
        (isGravel ? 1.25 : 0.5) *
        (state.slipRatio > 0.14 ? 0.85 + state.slipRatio : Math.max(0.35, speedNorm * 0.76));
      rates.gravel = Math.round(74 * gravelActivity * scale);
    }
  }

  // Rolling drift / wheelspin tire smoke across all surfaces
  if ((state.slipRatio > 0.18 || Math.abs(state.angularVelocityYaw) > 1.75) && state.speed > 3.6) {
    rates.smoke = Math.round(84 * Math.max(state.slipRatio, 0.55) * scale);
  }

  return rates;
}

export class VehicleEffects {
  private readonly dirtPS: ParticleSystem;
  private readonly gravelPS: ParticleSystem;
  private readonly waterPS: ParticleSystem;
  private readonly mudPS: ParticleSystem;
  private readonly grassPS: ParticleSystem;
  private readonly roadPS: ParticleSystem;
  private readonly smokePS: ParticleSystem;
  private readonly emitterMesh: Mesh;
  private readonly rearTrackHalf: number;
  private readonly rearAxleZ: number;
  private wheelToggle = 0;
  private burstTimer = 0;
  private burstStrength = 0;
  private lastTickMs = 0;

  constructor(
    id: string,
    parentRoot: TransformNode,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    private readonly tireMat?: PBRMaterial,
    trackWidth = 0.96,
    wheelbase = 1.48,
  ) {
    // Invisible real Mesh emitter (unlike TransformNode, Mesh integrates cleanly with ParticleSystem world matrix)
    this.emitterMesh = new Mesh(`fx_emitter_${id}`, scene);
    this.emitterMesh.parent = parentRoot;
    this.emitterMesh.position.set(0, 0.08, 0);
    this.emitterMesh.isVisible = false;
    this.emitterMesh.isPickable = false;

    this.rearTrackHalf = Math.max(0.36, trackWidth * 0.48);
    this.rearAxleZ = -Math.max(0.62, wheelbase * 0.5);

    const capacityScale = isSoftwareGl ? 0.42 : 1.35;

    const attachWheelEmitter = (
      ps: ParticleSystem,
      spreadX: number,
      spreadY: number,
      spreadZ: number,
      yOffset = 0.1,
      includeFrontOnTurn = false,
    ) => {
      ps.emitter = this.emitterMesh;
      ps.startPositionFunction = (
        worldMatrix: Matrix,
        positionToUpdate: Vector3,
        _particle,
        isLocal: boolean,
      ) => {
        this.wheelToggle = (this.wheelToggle + 1) & 3;
        const side = (this.wheelToggle & 1) === 0 ? -1 : 1;
        const useFront = includeFrontOnTurn && (this.wheelToggle & 2) === 2;
        const lx = side * this.rearTrackHalf + (Math.random() - 0.5) * spreadX;
        const ly = yOffset + Math.random() * spreadY;
        const lz =
          (useFront ? -this.rearAxleZ * 0.92 : this.rearAxleZ) +
          (Math.random() - 0.5) * spreadZ;
        if (isLocal) {
          positionToUpdate.set(lx, ly, lz);
        } else {
          Vector3.TransformCoordinatesFromFloatsToRef(lx, ly, lz, worldMatrix, positionToUpdate);
        }
      };
    };

    // 1. Dense Layered Dust & Fine Soil Plume
    this.dirtPS = new ParticleSystem(`dirt_${id}`, Math.round(170 * capacityScale), scene);
    this.dirtPS.particleTexture = assets.particleDustTex;
    this.dirtPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.dirtPS, 0.28, 0.18, 0.28, 0.12);
    this.dirtPS.color1 = new Color4(0.56, 0.41, 0.28, 0.56);
    this.dirtPS.color2 = new Color4(0.68, 0.52, 0.36, 0.44);
    this.dirtPS.colorDead = new Color4(0.54, 0.42, 0.3, 0);
    this.dirtPS.minSize = 0.22;
    this.dirtPS.maxSize = 0.58;
    this.dirtPS.addSizeGradient(0, 0.24);
    this.dirtPS.addSizeGradient(0.45, 0.56);
    this.dirtPS.addSizeGradient(1.0, 0.92);
    this.dirtPS.minLifeTime = 0.38;
    this.dirtPS.maxLifeTime = 0.82;
    this.dirtPS.minAngularSpeed = -1.8;
    this.dirtPS.maxAngularSpeed = 1.8;
    this.dirtPS.minInitialRotation = 0;
    this.dirtPS.maxInitialRotation = Math.PI * 2;
    this.dirtPS.emitRate = 0;
    this.dirtPS.gravity = new Vector3(0, -1.85, 0);
    this.dirtPS.direction1 = new Vector3(-0.65, 0.35, -1.4);
    this.dirtPS.direction2 = new Vector3(0.65, 0.95, -2.8);
    this.dirtPS.minEmitPower = 0.55;
    this.dirtPS.maxEmitPower = 1.35;
    this.dirtPS.updateSpeed = 1 / 60;
    this.dirtPS.start();

    // 2. Angular Gravel & Stone Chips with ballistic trajectories
    this.gravelPS = new ParticleSystem(`gravel_${id}`, Math.round(95 * capacityScale), scene);
    this.gravelPS.particleTexture = assets.particleGravelTex;
    this.gravelPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.gravelPS, 0.2, 0.12, 0.2, 0.1);
    this.gravelPS.color1 = new Color4(0.4, 0.35, 0.3, 0.95);
    this.gravelPS.color2 = new Color4(0.58, 0.5, 0.42, 0.9);
    this.gravelPS.colorDead = new Color4(0.44, 0.38, 0.32, 0);
    this.gravelPS.minSize = 0.045;
    this.gravelPS.maxSize = 0.105;
    this.gravelPS.minLifeTime = 0.32;
    this.gravelPS.maxLifeTime = 0.62;
    this.gravelPS.minAngularSpeed = -9.5;
    this.gravelPS.maxAngularSpeed = 9.5;
    this.gravelPS.minInitialRotation = 0;
    this.gravelPS.maxInitialRotation = Math.PI * 2;
    this.gravelPS.emitRate = 0;
    this.gravelPS.gravity = new Vector3(0, -14.5, 0);
    this.gravelPS.direction1 = new Vector3(-1.0, 1.3, -1.8);
    this.gravelPS.direction2 = new Vector3(1.0, 2.7, -3.6);
    this.gravelPS.minEmitPower = 1.25;
    this.gravelPS.maxEmitPower = 2.6;
    this.gravelPS.updateSpeed = 1 / 60;
    this.gravelPS.start();

    // 3. Puddle Water Spray, Droplets & Fine Mist
    this.waterPS = new ParticleSystem(`water_${id}`, Math.round(130 * capacityScale), scene);
    this.waterPS.particleTexture = assets.particleWaterTex;
    this.waterPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.waterPS, 0.24, 0.14, 0.25, 0.1, true);
    this.waterPS.color1 = new Color4(0.84, 0.95, 1.0, 0.94);
    this.waterPS.color2 = new Color4(0.95, 0.99, 1.0, 0.8);
    this.waterPS.colorDead = new Color4(0.9, 0.98, 1.0, 0);
    this.waterPS.minSize = 0.16;
    this.waterPS.maxSize = 0.48;
    this.waterPS.minLifeTime = 0.35;
    this.waterPS.maxLifeTime = 0.7;
    this.waterPS.minAngularSpeed = -3.0;
    this.waterPS.maxAngularSpeed = 3.0;
    this.waterPS.emitRate = 0;
    this.waterPS.gravity = new Vector3(0, -14.5, 0);
    this.waterPS.direction1 = new Vector3(-2.8, 3.6, -2.0);
    this.waterPS.direction2 = new Vector3(2.8, 6.2, 1.0);
    this.waterPS.minEmitPower = 2.2;
    this.waterPS.maxEmitPower = 4.9;
    this.waterPS.updateSpeed = 1 / 60;
    this.waterPS.start();

    // 4. Heavy Mud Droplets & Clumps
    this.mudPS = new ParticleSystem(`mud_${id}`, Math.round(80 * capacityScale), scene);
    this.mudPS.particleTexture = assets.particleMudTex;
    this.mudPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.mudPS, 0.22, 0.12, 0.22, 0.09, true);
    this.mudPS.color1 = new Color4(0.24, 0.17, 0.1, 0.96);
    this.mudPS.color2 = new Color4(0.36, 0.25, 0.16, 0.92);
    this.mudPS.colorDead = new Color4(0.26, 0.18, 0.12, 0);
    this.mudPS.minSize = 0.12;
    this.mudPS.maxSize = 0.26;
    this.mudPS.minLifeTime = 0.32;
    this.mudPS.maxLifeTime = 0.68;
    this.mudPS.minAngularSpeed = -7.0;
    this.mudPS.maxAngularSpeed = 7.0;
    this.mudPS.minInitialRotation = 0;
    this.mudPS.maxInitialRotation = Math.PI * 2;
    this.mudPS.emitRate = 0;
    this.mudPS.gravity = new Vector3(0, -16.0, 0);
    this.mudPS.direction1 = new Vector3(-2.1, 2.5, -2.2);
    this.mudPS.direction2 = new Vector3(2.1, 4.8, 0.4);
    this.mudPS.minEmitPower = 1.8;
    this.mudPS.maxEmitPower = 4.0;
    this.mudPS.updateSpeed = 1 / 60;
    this.mudPS.start();

    // 5. Grass Clippings & Leaf Debris
    this.grassPS = new ParticleSystem(`grass_${id}`, Math.round(85 * capacityScale), scene);
    this.grassPS.particleTexture = assets.particleLeafTex;
    this.grassPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.grassPS, 0.24, 0.12, 0.22, 0.1);
    this.grassPS.color1 = new Color4(0.26, 0.54, 0.2, 0.95);
    this.grassPS.color2 = new Color4(0.44, 0.66, 0.28, 0.9);
    this.grassPS.colorDead = new Color4(0.24, 0.42, 0.18, 0);
    this.grassPS.minSize = 0.12;
    this.grassPS.maxSize = 0.28;
    this.grassPS.minLifeTime = 0.34;
    this.grassPS.maxLifeTime = 0.72;
    this.grassPS.minAngularSpeed = -8.0;
    this.grassPS.maxAngularSpeed = 8.0;
    this.grassPS.minInitialRotation = 0;
    this.grassPS.maxInitialRotation = Math.PI * 2;
    this.grassPS.emitRate = 0;
    this.grassPS.gravity = new Vector3(0, -7.5, 0);
    this.grassPS.direction1 = new Vector3(-1.4, 1.6, -1.9);
    this.grassPS.direction2 = new Vector3(1.4, 3.4, -3.6);
    this.grassPS.minEmitPower = 1.3;
    this.grassPS.maxEmitPower = 3.2;
    this.grassPS.updateSpeed = 1 / 60;
    this.grassPS.start();

    // 6. Asphalt & Concrete Road Dust Wake
    this.roadPS = new ParticleSystem(`road_${id}`, Math.round(85 * capacityScale), scene);
    this.roadPS.particleTexture = assets.particleDustTex;
    this.roadPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.roadPS, 0.22, 0.12, 0.22, 0.1);
    this.roadPS.color1 = new Color4(0.72, 0.72, 0.74, 0.44);
    this.roadPS.color2 = new Color4(0.82, 0.82, 0.84, 0.34);
    this.roadPS.colorDead = new Color4(0.68, 0.68, 0.7, 0);
    this.roadPS.minSize = 0.18;
    this.roadPS.maxSize = 0.44;
    this.roadPS.minLifeTime = 0.28;
    this.roadPS.maxLifeTime = 0.56;
    this.roadPS.minAngularSpeed = -1.6;
    this.roadPS.maxAngularSpeed = 1.6;
    this.roadPS.emitRate = 0;
    this.roadPS.gravity = new Vector3(0, -1.5, 0);
    this.roadPS.direction1 = new Vector3(-0.6, 0.3, -1.3);
    this.roadPS.direction2 = new Vector3(0.6, 0.85, -2.4);
    this.roadPS.minEmitPower = 0.55;
    this.roadPS.maxEmitPower = 1.35;
    this.roadPS.updateSpeed = 1 / 60;
    this.roadPS.start();

    // 7. Volumetric Rolling Drift Tire Smoke
    this.smokePS = new ParticleSystem(`smoke_${id}`, Math.round(95 * capacityScale), scene);
    this.smokePS.particleTexture = assets.particleSmokeTex;
    this.smokePS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    attachWheelEmitter(this.smokePS, 0.24, 0.12, 0.22, 0.1);
    this.smokePS.color1 = new Color4(0.95, 0.94, 0.93, 0.64);
    this.smokePS.color2 = new Color4(0.86, 0.85, 0.84, 0.5);
    this.smokePS.colorDead = new Color4(0.85, 0.85, 0.85, 0);
    this.smokePS.minSize = 0.24;
    this.smokePS.maxSize = 0.68;
    this.smokePS.addSizeGradient(0, 0.26);
    this.smokePS.addSizeGradient(0.5, 0.64);
    this.smokePS.addSizeGradient(1.0, 0.98);
    this.smokePS.minLifeTime = 0.44;
    this.smokePS.maxLifeTime = 0.92;
    this.smokePS.minAngularSpeed = -2.2;
    this.smokePS.maxAngularSpeed = 2.2;
    this.smokePS.minInitialRotation = 0;
    this.smokePS.maxInitialRotation = Math.PI * 2;
    this.smokePS.emitRate = 0;
    this.smokePS.gravity = new Vector3(0, 0.3, 0);
    this.smokePS.direction1 = new Vector3(-0.6, 0.28, -1.2);
    this.smokePS.direction2 = new Vector3(0.6, 0.8, -2.2);
    this.smokePS.minEmitPower = 0.5;
    this.smokePS.maxEmitPower = 1.2;
    this.smokePS.updateSpeed = 1 / 60;
    this.smokePS.start();
  }

  public triggerCollisionBurst(intensity: number): void {
    // Never mutate manualEmitCount (Babylon sets it to 0 afterward and stops emitRate forever);
    // instead spike emitRate briefly so continuous wheel emission stays alive cleanly.
    this.burstTimer = Math.max(this.burstTimer, 0.22);
    this.burstStrength = Math.max(this.burstStrength, Math.min(1.6, Math.max(0.45, intensity * 0.35)));
  }

  public getEmitRatesSnapshot(): ActiveParticleRates {
    return {
      dirt: this.dirtPS.emitRate,
      gravel: this.gravelPS.emitRate,
      water: this.waterPS.emitRate,
      mud: this.mudPS.emitRate,
      grass: this.grassPS.emitRate,
      road: this.roadPS.emitRate,
      smoke: this.smokePS.emitRate,
    };
  }

  public getActiveParticleCount(): number {
    return (
      this.dirtPS.particles.length +
      this.gravelPS.particles.length +
      this.waterPS.particles.length +
      this.mudPS.particles.length +
      this.grassPS.particles.length +
      this.roadPS.particles.length +
      this.smokePS.particles.length
    );
  }

  public update(
    state: VehiclePhysicsState,
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    wind?: WindSample,
  ): void {
    const nowMs = performance.now();
    const dt = this.lastTickMs > 0 ? Math.min(0.15, Math.max(0.008, (nowMs - this.lastTickMs) / 1000)) : 0.016;
    this.lastTickMs = nowMs;

    // Ensure emitter world matrix matches the freshly synced vehicle root before ParticleSystem.animate()
    this.emitterMesh.computeWorldMatrix(true);

    // Wind drift coupling
    if (wind) {
      this.dirtPS.gravity.set(wind.velX * 2.1, -2.1, wind.velZ * 2.1);
      this.smokePS.gravity.set(wind.velX * 2.4, 0.35, wind.velZ * 2.4);
    }

    // Tire albedo surface tinting
    if (this.tireMat) {
      if (state.currentSurface === 'dirt' || state.currentSurface === 'mud') {
        this.tireMat.albedoColor.set(0.62, 0.52, 0.42);
      } else if (state.currentSurface === 'gravel' || state.currentSurface === 'sand') {
        this.tireMat.albedoColor.set(0.72, 0.66, 0.56);
      } else if (state.currentSurface === 'grass') {
        this.tireMat.albedoColor.set(0.55, 0.62, 0.48);
      } else {
        this.tireMat.albedoColor.set(0.92, 0.92, 0.92);
      }
    }

    // Heavy landing impact burst
    if (state.grounded && state.landingImpact > 0.18) {
      this.triggerCollisionBurst(state.landingImpact);
    }

    const rates = computeVehicleParticleRates(state, quality, isSoftwareGl);
    let burstDirt = 0;
    let burstGravel = 0;
    if (this.burstTimer > 0) {
      burstDirt = Math.round(240 * this.burstStrength);
      burstGravel = Math.round(145 * this.burstStrength);
      this.burstTimer = Math.max(0, this.burstTimer - dt);
      if (this.burstTimer === 0) {
        this.burstStrength = 0;
      }
    }

    this.dirtPS.emitRate = rates.dirt + burstDirt;
    this.gravelPS.emitRate = rates.gravel + burstGravel;
    this.waterPS.emitRate = rates.water;
    this.mudPS.emitRate = rates.mud;
    this.grassPS.emitRate = rates.grass;
    this.roadPS.emitRate = rates.road;
    this.smokePS.emitRate = rates.smoke;
  }

  public dispose(): void {
    // Pass disposeTexture=false because particle textures are shared across racers & environments
    this.dirtPS.dispose(false);
    this.gravelPS.dispose(false);
    this.waterPS.dispose(false);
    this.mudPS.dispose(false);
    this.grassPS.dispose(false);
    this.roadPS.dispose(false);
    this.smokePS.dispose(false);
    this.emitterMesh.dispose();
  }
}
