import { Color3, Color4, PBRMaterial, ParticleSystem, Scene, TransformNode, Vector3 } from '@babylonjs/core';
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
    this.emitterNode.position.set(0, 0.14, -0.78);

    const capacityScale = isSoftwareGl ? 0.36 : 1.15;

    // 1. Billowing Fine Soil / Dust Plume
    this.dirtPS = new ParticleSystem(`dirt_${id}`, Math.round(105 * capacityScale), scene);
    this.dirtPS.particleTexture = assets.particleSoftTex;
    this.dirtPS.emitter = this.emitterNode as unknown as Vector3;
    this.dirtPS.minEmitBox = new Vector3(-0.48, 0, -0.1);
    this.dirtPS.maxEmitBox = new Vector3(0.48, 0.08, 0.12);
    this.dirtPS.color1 = new Color4(0.62, 0.49, 0.35, 0.56);
    this.dirtPS.color2 = new Color4(0.74, 0.62, 0.46, 0.42);
    this.dirtPS.colorDead = new Color4(0.66, 0.57, 0.45, 0);
    this.dirtPS.minSize = 0.24;
    this.dirtPS.maxSize = 0.78;
    this.dirtPS.minLifeTime = 0.28;
    this.dirtPS.maxLifeTime = 0.75;
    this.dirtPS.emitRate = 0;
    this.dirtPS.gravity = new Vector3(0, -2.6, 0);
    this.dirtPS.direction1 = new Vector3(-0.9, 0.75, -2.4);
    this.dirtPS.direction2 = new Vector3(0.9, 2.0, -4.4);
    this.dirtPS.minEmitPower = 0.85;
    this.dirtPS.maxEmitPower = 2.5;
    this.dirtPS.start();

    // 2. Kicked-Up Gravel & Small Stone Chips
    this.gravelPS = new ParticleSystem(`gravel_${id}`, Math.round(65 * capacityScale), scene);
    this.gravelPS.particleTexture = assets.particleSoftTex;
    this.gravelPS.emitter = this.emitterNode as unknown as Vector3;
    this.gravelPS.minEmitBox = new Vector3(-0.5, 0, -0.1);
    this.gravelPS.maxEmitBox = new Vector3(0.5, 0.06, 0.1);
    this.gravelPS.color1 = new Color4(0.32, 0.28, 0.24, 0.92);
    this.gravelPS.color2 = new Color4(0.48, 0.43, 0.37, 0.85);
    this.gravelPS.colorDead = new Color4(0.36, 0.31, 0.26, 0);
    this.gravelPS.minSize = 0.05;
    this.gravelPS.maxSize = 0.11;
    this.gravelPS.minLifeTime = 0.18;
    this.gravelPS.maxLifeTime = 0.42;
    this.gravelPS.emitRate = 0;
    this.gravelPS.gravity = new Vector3(0, -16.0, 0);
    this.gravelPS.direction1 = new Vector3(-1.3, 1.8, -2.2);
    this.gravelPS.direction2 = new Vector3(1.3, 4.1, -4.6);
    this.gravelPS.minEmitPower = 1.6;
    this.gravelPS.maxEmitPower = 3.8;
    this.gravelPS.start();

    // 3. Puddle Water Spray & Droplets
    this.waterPS = new ParticleSystem(`water_${id}`, Math.round(90 * capacityScale), scene);
    this.waterPS.particleTexture = assets.particleSoftTex;
    this.waterPS.emitter = this.emitterNode as unknown as Vector3;
    this.waterPS.minEmitBox = new Vector3(-0.54, 0, 0);
    this.waterPS.maxEmitBox = new Vector3(0.54, 0.12, 0.9);
    this.waterPS.color1 = new Color4(0.76, 0.92, 1.0, 0.86);
    this.waterPS.color2 = new Color4(0.92, 0.98, 1.0, 0.65);
    this.waterPS.colorDead = new Color4(0.86, 0.96, 1.0, 0);
    this.waterPS.minSize = 0.12;
    this.waterPS.maxSize = 0.34;
    this.waterPS.minLifeTime = 0.22;
    this.waterPS.maxLifeTime = 0.48;
    this.waterPS.emitRate = 0;
    this.waterPS.gravity = new Vector3(0, -14.5, 0);
    this.waterPS.direction1 = new Vector3(-2.6, 3.2, -1.6);
    this.waterPS.direction2 = new Vector3(2.6, 5.6, 1.0);
    this.waterPS.minEmitPower = 1.9;
    this.waterPS.maxEmitPower = 4.2;
    this.waterPS.start();

    // 4. Wet Mud Specks
    this.mudPS = new ParticleSystem(`mud_${id}`, Math.round(50 * capacityScale), scene);
    this.mudPS.particleTexture = assets.particleSoftTex;
    this.mudPS.emitter = this.emitterNode as unknown as Vector3;
    this.mudPS.minEmitBox = new Vector3(-0.52, 0, -0.1);
    this.mudPS.maxEmitBox = new Vector3(0.52, 0.08, 0.6);
    this.mudPS.color1 = new Color4(0.24, 0.17, 0.11, 0.9);
    this.mudPS.color2 = new Color4(0.35, 0.25, 0.17, 0.8);
    this.mudPS.colorDead = new Color4(0.28, 0.2, 0.14, 0);
    this.mudPS.minSize = 0.06;
    this.mudPS.maxSize = 0.15;
    this.mudPS.minLifeTime = 0.2;
    this.mudPS.maxLifeTime = 0.45;
    this.mudPS.emitRate = 0;
    this.mudPS.gravity = new Vector3(0, -15.5, 0);
    this.mudPS.direction1 = new Vector3(-1.9, 2.2, -1.8);
    this.mudPS.direction2 = new Vector3(1.9, 4.4, 0.4);
    this.mudPS.minEmitPower = 1.6;
    this.mudPS.maxEmitPower = 3.6;
    this.mudPS.start();

    // 5. Grass Clippings & Turf Blade Dust (when driving on grass)
    this.grassPS = new ParticleSystem(`grass_${id}`, Math.round(60 * capacityScale), scene);
    this.grassPS.particleTexture = assets.particleSoftTex;
    this.grassPS.emitter = this.emitterNode as unknown as Vector3;
    this.grassPS.minEmitBox = new Vector3(-0.5, 0, -0.1);
    this.grassPS.maxEmitBox = new Vector3(0.5, 0.05, 0.2);
    this.grassPS.color1 = new Color4(0.26, 0.58, 0.22, 0.88);
    this.grassPS.color2 = new Color4(0.38, 0.72, 0.32, 0.75);
    this.grassPS.colorDead = new Color4(0.22, 0.45, 0.18, 0);
    this.grassPS.minSize = 0.08;
    this.grassPS.maxSize = 0.22;
    this.grassPS.minLifeTime = 0.18;
    this.grassPS.maxLifeTime = 0.45;
    this.grassPS.emitRate = 0;
    this.grassPS.gravity = new Vector3(0, -6.5, 0);
    this.grassPS.direction1 = new Vector3(-1.2, 1.2, -1.5);
    this.grassPS.direction2 = new Vector3(1.2, 2.8, -3.0);
    this.grassPS.minEmitPower = 1.0;
    this.grassPS.maxEmitPower = 2.8;
    this.grassPS.start();

    // 6. Asphalt Road Dust & Micro Tire Friction Particles (when on asphalt)
    this.roadPS = new ParticleSystem(`road_${id}`, Math.round(70 * capacityScale), scene);
    this.roadPS.particleTexture = assets.particleSoftTex;
    this.roadPS.emitter = this.emitterNode as unknown as Vector3;
    this.roadPS.minEmitBox = new Vector3(-0.48, 0, -0.1);
    this.roadPS.maxEmitBox = new Vector3(0.48, 0.04, 0.1);
    this.roadPS.color1 = new Color4(0.72, 0.72, 0.72, 0.5);
    this.roadPS.color2 = new Color4(0.85, 0.85, 0.85, 0.35);
    this.roadPS.colorDead = new Color4(0.65, 0.65, 0.65, 0);
    this.roadPS.minSize = 0.1;
    this.roadPS.maxSize = 0.32;
    this.roadPS.minLifeTime = 0.15;
    this.roadPS.maxLifeTime = 0.4;
    this.roadPS.emitRate = 0;
    this.roadPS.gravity = new Vector3(0, -1.5, 0);
    this.roadPS.direction1 = new Vector3(-0.8, 0.5, -1.8);
    this.roadPS.direction2 = new Vector3(0.8, 1.5, -3.2);
    this.roadPS.minEmitPower = 0.6;
    this.roadPS.maxEmitPower = 2.0;
    this.roadPS.start();

    // 7. Drift Tire Smoke
    this.smokePS = new ParticleSystem(`smoke_${id}`, Math.round(55 * capacityScale), scene);
    this.smokePS.particleTexture = assets.particleSoftTex;
    this.smokePS.emitter = this.emitterNode as unknown as Vector3;
    this.smokePS.minEmitBox = new Vector3(-0.46, 0, -0.1);
    this.smokePS.maxEmitBox = new Vector3(0.46, 0.05, 0.1);
    this.smokePS.color1 = new Color4(0.84, 0.81, 0.76, 0.36);
    this.smokePS.color2 = new Color4(0.74, 0.7, 0.64, 0.24);
    this.smokePS.colorDead = new Color4(0.75, 0.75, 0.75, 0);
    this.smokePS.minSize = 0.3;
    this.smokePS.maxSize = 0.85;
    this.smokePS.minLifeTime = 0.36;
    this.smokePS.maxLifeTime = 0.82;
    this.smokePS.emitRate = 0;
    this.smokePS.gravity = new Vector3(0, 0.75, 0);
    this.smokePS.direction1 = new Vector3(-0.6, 0.4, -1.2);
    this.smokePS.direction2 = new Vector3(0.6, 1.0, -2.0);
    this.smokePS.minEmitPower = 0.4;
    this.smokePS.maxEmitPower = 1.2;
    this.smokePS.start();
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
        ? 0.55
        : quality === 'medium'
          ? 0.85
          : quality === 'ultra'
            ? 1.25
            : 1.0;

    // Carry billowing dust & tire smoke with global wind
    if (wind) {
      this.dirtPS.gravity.set(wind.velX * 2.4, -2.5, wind.velZ * 2.4);
      this.smokePS.gravity.set(wind.velX * 2.8, 0.72, wind.velZ * 2.8);
    }

    // Dynamic Tire Dust / Surface Material Tinting
    if (this.tireMat) {
      if (state.currentSurface === 'dirt' || state.currentSurface === 'mud') {
        this.tireMat.albedoColor.set(0.65, 0.55, 0.44); // dust/mud on tires
      } else if (state.currentSurface === 'gravel' || state.currentSurface === 'sand') {
        this.tireMat.albedoColor.set(0.74, 0.68, 0.58);
      } else if (state.currentSurface === 'grass') {
        this.tireMat.albedoColor.set(0.58, 0.65, 0.52); // grass stain on tires
      } else {
        this.tireMat.albedoColor.set(0.92, 0.92, 0.92); // clean rubber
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

    // Heavy landing dust + gravel burst after jumps
    if (state.landingImpact > 0.2) {
      this.dirtPS.manualEmitCount = Math.round(24 * state.landingImpact * scale);
      this.gravelPS.manualEmitCount = Math.round(14 * state.landingImpact * scale);
    }

    if (state.currentSurface === 'puddle') {
      this.waterPS.emitRate = state.speed > 1.8 ? Math.round(98 * speedNorm * scale) : 0;
      this.mudPS.emitRate = state.speed > 3 ? Math.round(34 * speedNorm * scale) : 0;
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
      this.grassPS.emitRate = state.speed > 2 ? Math.round(72 * speedNorm * scale) : 0;
    } else if (state.currentSurface === 'asphalt') {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.dirtPS.emitRate = 0;
      this.gravelPS.emitRate = 0;
      this.roadPS.emitRate = state.speed > 4 ? Math.round(45 * (speedNorm + (state.slipRatio > 0.15 ? 0.6 : 0)) * scale) : 0;
    } else if (state.currentSurface === 'wood') {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.roadPS.emitRate = 0;
      this.dirtPS.emitRate = state.speed > 8 ? Math.round(12 * speedNorm * scale) : 0;
      this.gravelPS.emitRate = 0;
    } else {
      this.waterPS.emitRate = 0;
      this.mudPS.emitRate = 0;
      this.grassPS.emitRate = 0;
      this.roadPS.emitRate = 0;
      const isGravel = state.currentSurface === 'gravel';
      const surfBoost = isGravel ? 1.45 : 1.0;
      this.dirtPS.emitRate =
        state.speed > 3.5 ? Math.round(68 * speedNorm * surfBoost * scale) : 0;

      const gravelActivity =
        (isGravel ? 1.0 : 0.35) *
        (state.slipRatio > 0.2 ? 0.65 + state.slipRatio : speedNorm * 0.6);
      this.gravelPS.emitRate =
        state.speed > 5 ? Math.round(44 * gravelActivity * scale) : 0;
    }

    // Drift tire smoke
    this.smokePS.emitRate =
      state.slipRatio > 0.28 && state.speed > 6
        ? Math.round(52 * state.slipRatio * scale)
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
