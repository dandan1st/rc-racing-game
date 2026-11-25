import {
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
  private readonly assets: AssetManager;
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
    this.assets = assets;
    this.emitterMesh = new Mesh(`fx_emitter_${id}`, scene);
    this.emitterMesh.parent = parentRoot;
    this.emitterMesh.position.set(0, 0.08, 0);
    this.emitterMesh.isVisible = false;
    this.emitterMesh.isPickable = false;

    this.rearTrackHalf = Math.max(0.36, trackWidth * 0.48);
    this.rearAxleZ = -Math.max(0.62, wheelbase * 0.5);

    const capacityScale = isSoftwareGl ? 0.42 : 1.35;

    const makeWheelPositionFn = (
      spreadX: number,
      spreadY: number,
      spreadZ: number,
      yOffset = 0.1,
      includeFrontOnTurn = false,
    ) => {
      return (
        worldMatrix: Matrix,
        positionToUpdate: Vector3,
        _particle: unknown,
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

    const spawn = (
      preset: 'dirt' | 'gravel' | 'waterSplash' | 'mud' | 'grassLeaf' | 'roadDust' | 'smoke',
      prefix: string,
      baseCap: number,
      spread: [number, number, number, number, boolean?],
    ): ParticleSystem => {
      const cap = Math.round(baseCap * capacityScale);
      const posFn = makeWheelPositionFn(...spread);
      if (assets.effectsLibrary) {
        return assets.effectsLibrary.createParticleSystem({
          instanceName: `${prefix}_${id}`,
          preset,
          capacityOverride: cap,
          allowGpu: false, // Wheel-position emitters require CPU startPositionFunction
          emitter: this.emitterMesh,
          startPositionFunction: posFn,
        }).system as ParticleSystem;
      }
      // Lightweight fallback for stripped test mocks
      const ps = new ParticleSystem(`${prefix}_${id}`, cap, scene);
      ps.emitter = this.emitterMesh;
      ps.startPositionFunction = posFn;
      ps.start();
      return ps;
    };

    this.dirtPS = spawn('dirt', 'dirt', 170, [0.28, 0.18, 0.28, 0.12]);
    this.gravelPS = spawn('gravel', 'gravel', 95, [0.2, 0.12, 0.2, 0.1]);
    this.waterPS = spawn('waterSplash', 'water', 130, [0.24, 0.14, 0.25, 0.1, true]);
    this.mudPS = spawn('mud', 'mud', 80, [0.22, 0.12, 0.22, 0.09, true]);
    this.grassPS = spawn('grassLeaf', 'grass', 85, [0.24, 0.12, 0.22, 0.1]);
    this.roadPS = spawn('roadDust', 'road', 85, [0.22, 0.12, 0.22, 0.1]);
    this.smokePS = spawn('smoke', 'smoke', 95, [0.24, 0.12, 0.22, 0.1]);
  }

  public triggerCollisionBurst(intensity: number): void {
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

    this.emitterMesh.computeWorldMatrix(true);

    if (wind) {
      this.dirtPS.gravity.set(wind.velX * 2.1, -2.1, wind.velZ * 2.1);
      this.smokePS.gravity.set(wind.velX * 2.4, 0.35, wind.velZ * 2.4);
    }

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
    const disposePS = (ps: ParticleSystem) => {
      if (this.assets?.effectsLibrary) {
        this.assets.effectsLibrary.disposeSystem(ps);
      } else {
        ps.dispose(false);
      }
    };
    disposePS(this.dirtPS);
    disposePS(this.gravelPS);
    disposePS(this.waterPS);
    disposePS(this.mudPS);
    disposePS(this.grassPS);
    disposePS(this.roadPS);
    disposePS(this.smokePS);
    this.emitterMesh.dispose();
  }
}
