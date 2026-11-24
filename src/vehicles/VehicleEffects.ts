import { Color4, PBRMaterial, ParticleSystem, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import type { WindSample } from '../environments/WindSystem';
import type { GraphicsQuality, VehiclePhysicsState } from '../types/game';

export class VehicleEffects {
  private readonly dirtPS: ParticleSystem;
  private readonly gravelPS: ParticleSystem;
  private readonly waterPS: ParticleSystem;
  private readonly mudPS: ParticleSystem;
  private readonly grassPS: ParticleSystem;
  private readonly roadPS: ParticleSystem;
  private readonly smokePS: ParticleSystem;
  private readonly emitterNode: TransformNode;
  private readonly enabled = true;

  constructor(
    id: string,
    parentRoot: TransformNode,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    private readonly tireMat?: PBRMaterial,
  ) {
    this.emitterNode = new TransformNode(`fx_emitter_${id}`, scene);
    this.emitterNode.parent = parentRoot;
    this.emitterNode.position.set(0, 0.12, -0.82);

    const capacityScale = isSoftwareGl ? 0.38 : 1.25;

    // 1. Dense Layered Dust & Fine Soil Plume
    this.dirtPS = new ParticleSystem(`dirt_${id}`, Math.round(120 * capacityScale), scene);
    this.dirtPS.particleTexture = assets.particleSoftTex;
    this.dirtPS.emitter = this.emitterNode as unknown as Vector3;
    this.dirtPS.minEmitBox = new Vector3(-0.52, 0, -0.12);
    this.dirtPS.maxEmitBox = new Vector3(0.52, 0.1, 0.15);
    this.dirtPS.color1 = new Color4(0.65, 0.52, 0.38, 0.62);
    this.dirtPS.color2 = new Color4(0.78, 0.65, 0.48, 0.48);
    this.dirtPS.colorDead = new Color4(0.68, 0.58, 0.46, 0);
    this.dirtPS.minSize = 0.22;
    this.dirtPS.maxSize = 0.88;
    this.dirtPS.minLifeTime = 0.32;
    this.dirtPS.maxLifeTime = 0.85;
    this.dirtPS.emitRate = 0;
    this.dirtPS.gravity = new Vector3(0, -2.2, 0);
    this.dirtPS.direction1 = new Vector3(-1.1, 0.85, -2.6);
    this.dirtPS.direction2 = new Vector3(1.1, 2.2, -4.8);
    this.dirtPS.minEmitPower = 0.9;
    this.dirtPS.maxEmitPower = 2.8;
    this.dirtPS.start();

    // 2. Angular Gravel & Stone Chips with ballistic arcs
    this.gravelPS = new ParticleSystem(`gravel_${id}`, Math.round(75 * capacityScale), scene);
    this.gravelPS.particleTexture = assets.particleSoftTex;
    this.gravelPS.emitter = this.emitterNode as unknown as Vector3;
    this.gravelPS.minEmitBox = new Vector3(-0.55, 0, -0.12);
    this.gravelPS.maxEmitBox = new Vector3(0.55, 0.08, 0.12);
    this.gravelPS.color1 = new Color4(0.35, 0.30, 0.25, 0.95);
    this.gravelPS.color2 = new Color4(0.52, 0.46, 0.40, 0.88);
    this.gravelPS.colorDead = new Color4(0.38, 0.33, 0.28, 0);
    this.gravelPS.minSize = 0.04;
    this.gravelPS.maxSize = 0.12;
    this.gravelPS.minLifeTime = 0.2;
    this.gravelPS.maxLifeTime = 0.48;
    this.gravelPS.emitRate = 0;
    this.gravelPS.gravity = new Vector3(0, -17.5, 0);
    this.gravelPS.direction1 = new Vector3(-1.5, 2.1, -2.5);
    this.gravelPS.direction2 = new Vector3(1.5, 4.6, -5.2);
    this.gravelPS.minEmitPower = 1.8;
    this.gravelPS.maxEmitPower = 4.2;
    this.gravelPS.start();

    // 3. Puddle Water Spray, Droplets & Fine Mist
    this.waterPS = new ParticleSystem(`water_${id}`, Math.round(100 * capacityScale), scene);
    this.waterPS.particleTexture = assets.particleSoftTex;
    this.waterPS.emitter = this.emitterNode as unknown as Vector3;
    this.waterPS.minEmitBox = new Vector3(-0.58, 0, -0.05);
    this.waterPS.maxEmitBox = new Vector3(0.58, 0.15, 1.1);
    this.waterPS.color1 = new Color4(0.78, 0.94, 1.0, 0.9);
    this.waterPS.color2 = new Color4(0.94, 0.99, 1.0, 0.7);
    this.waterPS.colorDead = new Color4(0.88, 0.97, 1.0, 0);
    this.waterPS.minSize = 0.1;
    this.waterPS.maxSize = 0.38;
    this.waterPS.minLifeTime = 0.25;
    this.waterPS.maxLifeTime = 0.52;
    this.waterPS.emitRate = 0;
    this.waterPS.gravity = new Vector3(0, -15.0, 0);
    this.waterPS.direction1 = new Vector3(-2.8, 3.5, -1.8);
    this.waterPS.direction2 = new Vector3(2.8, 6.0, 1.2);
    this.waterPS.minEmitPower = 2.1;
    this.waterPS.maxEmitPower = 4.8;
    this.waterPS.start();

    // 4. Heavy Mud Droplets & Clumps
    this.mudPS = new ParticleSystem(`mud_${id}`, Math.round(60 * capacityScale), scene);
    this.mudPS.particleTexture = assets.particleSoftTex;
    this.mudPS.emitter = this.emitterNode as unknown as Vector3;
    this.mudPS.minEmitBox = new Vector3(-0.55, 0, -0.12);
    this.mudPS.maxEmitBox = new Vector3(0.55, 0.1, 0.65);
    this.mudPS.color1 = new Color4(0.22, 0.15, 0.09, 0.94);
    this.mudPS.color2 = new Color4(0.32, 0.22, 0.15, 0.85);
    this.mudPS.colorDead = new Color4(0.26, 0.18, 0.12, 0);
    this.mudPS.minSize = 0.07;
    this.mudPS.maxSize = 0.18;
    this.mudPS.minLifeTime = 0.22;
    this.mudPS.maxLifeTime = 0.5;
    this.mudPS.emitRate = 0;
    this.mudPS.gravity = new Vector3(0, -16.5, 0);
    this.mudPS.direction1 = new Vector3(-2.1, 2.5, -2.0);
    this.mudPS.direction2 = new Vector3(2.1, 4.8, 0.6);
    this.mudPS.minEmitPower = 1.8;
    this.mudPS.maxEmitPower = 3.9;
    this.mudPS.start();

    // 5. Grass Clippings & Turf Blade Debris
    this.grassPS = new ParticleSystem(`grass_${id}`, Math.round(70 * capacityScale), scene);
    this.grassPS.particleTexture = assets.particleSoftTex;
    this.grassPS.emitter = this.emitterNode as unknown as Vector3;
    this.grassPS.minEmitBox = new Vector3(-0.52, 0, -0.12);
    this.grassPS.maxEmitBox = new Vector3(0.52, 0.06, 0.22);
    this.grassPS.color1 = new Color4(0.24, 0.56, 0.20, 0.92);
    this.grassPS.color2 = new Color4(0.36, 0.70, 0.30, 0.8);
    this.grassPS.colorDead = new Color4(0.20, 0.42, 0.16, 0);
    this.grassPS.minSize = 0.08;
    this.grassPS.maxSize = 0.25;
    this.grassPS.minLifeTime = 0.2;
    this.grassPS.maxLifeTime = 0.48;
    this.grassPS.emitRate = 0;
    this.grassPS.gravity = new Vector3(0, -7.0, 0);
    this.grassPS.direction1 = new Vector3(-1.4, 1.4, -1.8);
    this.grassPS.direction2 = new Vector3(1.4, 3.1, -3.4);
    this.grassPS.minEmitPower = 1.2;
    this.grassPS.maxEmitPower = 3.1;
    this.grassPS.start();

    // 6. Asphalt Road Dust & Friction Particles
    this.roadPS = new ParticleSystem(`road_${id}`, Math.round(75 * capacityScale), scene);
    this.roadPS.particleTexture = assets.particleSoftTex;
    this.roadPS.emitter = this.emitterNode as unknown as Vector3;
    this.roadPS.minEmitBox = new Vector3(-0.5, 0, -0.1);
    this.roadPS.maxEmitBox = new Vector3(0.5, 0.05, 0.12);
    this.roadPS.color1 = new Color4(0.75, 0.75, 0.75, 0.55);
    this.roadPS.color2 = new Color4(0.88, 0.88, 0.88, 0.4);
    this.roadPS.colorDead = new Color4(0.68, 0.68, 0.68, 0);
    this.roadPS.minSize = 0.12;
    this.roadPS.maxSize = 0.35;
    this.roadPS.minLifeTime = 0.18;
    this.roadPS.maxLifeTime = 0.42;
    this.roadPS.emitRate = 0;
    this.roadPS.gravity = new Vector3(0, -1.8, 0);
    this.roadPS.direction1 = new Vector3(-0.9, 0.6, -2.0);
    this.roadPS.direction2 = new Vector3(0.9, 1.6, -3.5);
    this.roadPS.minEmitPower = 0.7;
    this.roadPS.maxEmitPower = 2.2;
    this.roadPS.start();

    // 7. Volumetric Rolling Drift Tire Smoke
    this.smokePS = new ParticleSystem(`smoke_${id}`, Math.round(70 * capacityScale), scene);
    this.smokePS.particleTexture = assets.particleSoftTex;
    this.smokePS.emitter = this.emitterNode as unknown as Vector3;
    this.smokePS.minEmitBox = new Vector3(-0.48, 0, -0.1);
    this.smokePS.maxEmitBox = new Vector3(0.48, 0.08, 0.12);
    this.smokePS.color1 = new Color4(0.88, 0.85, 0.80, 0.42);
    this.smokePS.color2 = new Color4(0.78, 0.74, 0.68, 0.28);
    this.smokePS.colorDead = new Color4(0.8, 0.8, 0.8, 0);
    this.smokePS.minSize = 0.35;
    this.smokePS.maxSize = 0.95;
    this.smokePS.minLifeTime = 0.4;
    this.smokePS.maxLifeTime = 0.92;
    this.smokePS.emitRate = 0;
    this.smokePS.gravity = new Vector3(0, 0.85, 0);
    this.smokePS.direction1 = new Vector3(-0.7, 0.5, -1.4);
    this.smokePS.direction2 = new Vector3(0.7, 1.2, -2.4);
    this.smokePS.minEmitPower = 0.5;
    this.smokePS.maxEmitPower = 1.4;
    this.smokePS.start();
  }

  public triggerCollisionBurst(intensity: number): void {
    const burst = Math.round(Math.min(35, intensity * 25));
    this.dirtPS.manualEmitCount = burst;
    this.gravelPS.manualEmitCount = Math.round(burst * 0.7);
  }

  public update(
    state: VehiclePhysicsState,
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    wind?: WindSample,
  ): void {
    if (!this.enabled) return;
    const scale = isSoftwareGl
      ? 0.38
      : quality === 'low'
        ? 0.58
        : quality === 'medium'
          ? 0.88
          : quality === 'ultra'
            ? 1.3
            : 1.0;

    // Wind drift coupling
    if (wind) {
      this.dirtPS.gravity.set(wind.velX * 2.6, -2.2, wind.velZ * 2.6);
      this.smokePS.gravity.set(wind.velX * 3.0, 0.85, wind.velZ * 3.0);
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

    if (!state.grounded) {
      this.dirtPS.emitRate = 0;
      this.gravelPS.emitRate = 0;
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.roadPS.emitRate = 0;
      this.smokePS.emitRate = 0;
      return;
    }

    const speedNorm = Math.min(1, state.speed / 28);
    const throttleAcc = Math.max(0, state.forwardSpeed > 0 ? 1 : 0);

    // Heavy landing burst
    if (state.landingImpact > 0.18) {
      this.triggerCollisionBurst(state.landingImpact);
    }

    if (state.currentSurface === 'puddle') {
      this.waterPS.emitRate = state.speed > 1.6 ? Math.round(110 * speedNorm * scale) : 0;
      this.mudPS.emitRate = state.speed > 2.5 ? Math.round(42 * speedNorm * scale) : 0;
      this.dirtPS.emitRate = 0;
      this.gravelPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.roadPS.emitRate = 0;
    } else if (state.currentSurface === 'grass') {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.dirtPS.emitRate = 0;
      this.gravelPS.emitRate = 0;
      this.roadPS.emitRate = 0;
      this.grassPS.emitRate = state.speed > 1.8 ? Math.round(85 * speedNorm * scale) : 0;
    } else if (state.currentSurface === 'asphalt') {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.dirtPS.emitRate = 0;
      this.gravelPS.emitRate = 0;
      this.roadPS.emitRate = state.speed > 3.5 ? Math.round(52 * (speedNorm + (state.slipRatio > 0.12 ? 0.7 : 0)) * scale) : 0;
    } else if (state.currentSurface === 'wood') {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.roadPS.emitRate = 0;
      this.dirtPS.emitRate = state.speed > 7 ? Math.round(15 * speedNorm * scale) : 0;
      this.gravelPS.emitRate = 0;
    } else {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.roadPS.emitRate = 0;
      const isGravel = state.currentSurface === 'gravel';
      const surfBoost = isGravel ? 1.5 : 1.0;
      const accelBoost = throttleAcc > 0 ? 1.25 : 0.8;
      this.dirtPS.emitRate =
        state.speed > 3.0 ? Math.round(75 * speedNorm * surfBoost * accelBoost * scale) : 0;

      const gravelActivity =
        (isGravel ? 1.1 : 0.38) *
        (state.slipRatio > 0.18 ? 0.75 + state.slipRatio : speedNorm * 0.65);
      this.gravelPS.emitRate =
        state.speed > 4.5 ? Math.round(50 * gravelActivity * scale) : 0;
    }

    // Drift & wheelspin rolling tire smoke
    this.smokePS.emitRate =
      (state.slipRatio > 0.24 || Math.abs(state.angularVelocityYaw) > 2.2) && state.speed > 5
        ? Math.round(62 * Math.max(state.slipRatio, 0.5) * scale)
        : 0;
  }

  public dispose(): void {
    this.dirtPS.dispose();
    this.gravelPS.dispose();
    this.waterPS.dispose();
    this.mudPS.dispose();
    this.grassPS.dispose();
    this.roadPS.dispose();
    this.smokePS.dispose();
    this.emitterNode.dispose();
  }
}
