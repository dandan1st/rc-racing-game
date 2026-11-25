import {
  Color4,
  Mesh,
  ParticleSystem,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { GraphicsQuality } from '../types/game';
import { WindSystem, WindSample } from './WindSystem';
import {
  ProceduralSky,
  type SkyAtmospherePreset,
} from './ProceduralSky';
import {
  CloudShadowUniformState,
  computeCloudShadowAt,
} from './CloudShadowPlugin';
import { GrassSystem } from './GrassSystem';
import { WaterSystem, PuddleSplashEvent } from './WaterSystem';
import type { WindUniformState } from './VegetationWindPlugin';

export class EnvironmentEffects {
  public readonly windSystem: WindSystem;
  public readonly sky: ProceduralSky;
  public readonly grass: GrassSystem;
  public readonly water: WaterSystem;
  public readonly sharedWind: WindUniformState;

  private readonly pollenPS: ParticleSystem;
  private readonly leavesPS: ParticleSystem;
  private readonly streamMistPS: ParticleSystem;
  private readonly insectsPS: ParticleSystem;
  private readonly emitterCenter: Vector3;
  private readonly streamMistCenter: Vector3;
  private readonly flagMeshes: Mesh[];
  private readonly isForest: boolean;

  constructor(
    track: GeneratedTrack,
    scene: Scene,
    assets: AssetManager,
    sunDirectionToSky: Vector3,
    flagMeshes: Mesh[],
    quality: GraphicsQuality,
    isSoftwareGl: boolean,
    sharedWind: WindUniformState,
    preset: SkyAtmospherePreset = 'forest',
    sharedCloudShadow?: CloudShadowUniformState,
  ) {
    this.flagMeshes = flagMeshes;
    this.sharedWind = sharedWind;
    this.isForest = preset === 'forest';

    this.windSystem = new WindSystem();
    this.sky = new ProceduralSky(
      scene,
      sunDirectionToSky,
      isSoftwareGl,
      quality,
      preset,
      sharedCloudShadow,
    );
    this.grass = new GrassSystem(track, scene, sunDirectionToSky, quality, isSoftwareGl, preset);
    this.water = new WaterSystem(track, scene, sunDirectionToSky, isSoftwareGl, this.isForest);

    // Ambient World Particles driven by WindSystem (using real Vector3 emitters)
    this.emitterCenter = new Vector3(0, 1.5, 0);
    this.streamMistCenter = new Vector3(140, 0.72, 125);

    const qualityMul =
      isSoftwareGl || quality === 'low'
        ? 0.45
        : quality === 'medium'
          ? 0.8
          : quality === 'ultra'
            ? 1.35
            : 1.0;

    // 1. Floating Pollen & Sunlit Atmospheric Dust Motes
    const pollenCap = Math.round(105 * qualityMul);
    this.pollenPS = new ParticleSystem('forestPollen', pollenCap, scene);
    this.pollenPS.particleTexture = assets.particleSoftTex;
    this.pollenPS.emitter = this.emitterCenter;
    this.pollenPS.minEmitBox = new Vector3(-24, 0.4, -24);
    this.pollenPS.maxEmitBox = new Vector3(24, 8.5, 24);
    this.pollenPS.color1 = new Color4(1.0, 0.96, 0.78, 0.42);
    this.pollenPS.color2 = new Color4(0.88, 0.96, 0.82, 0.28);
    this.pollenPS.colorDead = new Color4(1, 1, 1, 0);
    this.pollenPS.minSize = 0.06;
    this.pollenPS.maxSize = 0.14;
    this.pollenPS.minLifeTime = 2.4;
    this.pollenPS.maxLifeTime = 4.8;
    this.pollenPS.emitRate = Math.round(22 * qualityMul);
    this.pollenPS.gravity = new Vector3(0.25, -0.05, 0.15);
    this.pollenPS.minEmitPower = 0.15;
    this.pollenPS.maxEmitPower = 0.45;
    this.pollenPS.updateSpeed = 1 / 60;
    this.pollenPS.start();

    // 2. Wind-Driven Falling Leaves & Debris
    const leavesCap = Math.max(14, Math.round(52 * qualityMul));
    this.leavesPS = new ParticleSystem('fallingLeaves', leavesCap, scene);
    this.leavesPS.particleTexture = assets.particleLeafTex;
    this.leavesPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    this.leavesPS.emitter = this.emitterCenter;
    this.leavesPS.minEmitBox = new Vector3(-26, 4.5, -26);
    this.leavesPS.maxEmitBox = new Vector3(26, 12.5, 26);
    this.leavesPS.color1 = new Color4(0.54, 0.64, 0.24, 0.88);
    this.leavesPS.color2 = new Color4(0.76, 0.46, 0.18, 0.82);
    this.leavesPS.colorDead = new Color4(0.48, 0.34, 0.16, 0);
    this.leavesPS.minSize = 0.16;
    this.leavesPS.maxSize = 0.3;
    this.leavesPS.minLifeTime = 2.6;
    this.leavesPS.maxLifeTime = 5.0;
    this.leavesPS.minAngularSpeed = -2.8;
    this.leavesPS.maxAngularSpeed = 2.8;
    this.leavesPS.minInitialRotation = 0;
    this.leavesPS.maxInitialRotation = Math.PI * 2;
    this.leavesPS.emitRate = this.isForest ? Math.round(14 * qualityMul) : Math.round(5 * qualityMul);
    this.leavesPS.gravity = new Vector3(0.8, -1.5, 0.5);
    this.leavesPS.minEmitPower = 0.3;
    this.leavesPS.maxEmitPower = 1.0;
    this.leavesPS.updateSpeed = 1 / 60;
    this.leavesPS.start();

    // 3. Soft Creek Water Mist near Bridge Stream (140, 0.72, 125)
    const mistCap = Math.max(10, Math.round(36 * qualityMul));
    this.streamMistPS = new ParticleSystem('streamMist', mistCap, scene);
    this.streamMistPS.particleTexture = assets.particleDustTex;
    this.streamMistPS.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    this.streamMistPS.emitter = this.streamMistCenter;
    this.streamMistPS.minEmitBox = new Vector3(-34, 0.0, -7);
    this.streamMistPS.maxEmitBox = new Vector3(34, 0.65, 7);
    this.streamMistPS.color1 = new Color4(0.86, 0.93, 0.96, 0.15);
    this.streamMistPS.color2 = new Color4(0.78, 0.88, 0.92, 0.1);
    this.streamMistPS.colorDead = new Color4(0.85, 0.92, 0.94, 0);
    this.streamMistPS.minSize = 1.6;
    this.streamMistPS.maxSize = 3.6;
    this.streamMistPS.minLifeTime = 3.2;
    this.streamMistPS.maxLifeTime = 6.2;
    this.streamMistPS.emitRate = this.isForest ? Math.round(8 * qualityMul) : 0;
    this.streamMistPS.gravity = new Vector3(0.3, 0.14, 0.1);
    this.streamMistPS.minEmitPower = 0.15;
    this.streamMistPS.maxEmitPower = 0.4;
    this.streamMistPS.updateSpeed = 1 / 60;
    this.streamMistPS.start();

    // 4. Tiny Sunlit Woodland Insects / Gnats near undergrowth
    const insectCap = Math.max(8, Math.round(28 * qualityMul));
    this.insectsPS = new ParticleSystem('woodlandInsects', insectCap, scene);
    this.insectsPS.particleTexture = assets.particleSoftTex;
    this.insectsPS.emitter = this.emitterCenter;
    this.insectsPS.minEmitBox = new Vector3(-16, 0.35, -16);
    this.insectsPS.maxEmitBox = new Vector3(16, 2.4, 16);
    this.insectsPS.color1 = new Color4(0.95, 0.98, 0.72, 0.65);
    this.insectsPS.color2 = new Color4(0.65, 0.75, 0.55, 0.55);
    this.insectsPS.colorDead = new Color4(0.9, 0.9, 0.7, 0);
    this.insectsPS.minSize = 0.035;
    this.insectsPS.maxSize = 0.075;
    this.insectsPS.minLifeTime = 1.2;
    this.insectsPS.maxLifeTime = 2.4;
    this.insectsPS.emitRate = this.isForest ? Math.round(9 * qualityMul) : 0;
    this.insectsPS.gravity = new Vector3(0.0, 0.12, 0.0);
    this.insectsPS.minEmitPower = 0.45;
    this.insectsPS.maxEmitPower = 1.2;
    this.insectsPS.updateSpeed = 1 / 60;
    this.insectsPS.start();
  }

  public update(
    dt: number,
    elapsedSec: number,
    focusPos: Vector3,
    cameraPos: Vector3,
    vehicles: ReadonlyArray<{ x: number; y: number; z: number; speed: number; grounded: boolean }>,
  ): { wind: WindSample; cloudShadow: number; splashes: PuddleSplashEvent[] } {
    const wind = this.windSystem.update(elapsedSec);
    this.sharedWind.timeSec = elapsedSec;
    this.sharedWind.windVec.copyFrom(this.windSystem.windVector);

    this.sky.update(dt, elapsedSec, wind, focusPos, cameraPos);
    const cloudShadow = computeCloudShadowAt(focusPos.x, focusPos.z, this.sky.shadowState);

    this.emitterCenter.set(focusPos.x, focusPos.y, focusPos.z);

    // Couple environmental particle drift with live wind vector
    this.pollenPS.gravity.set(wind.velX * 0.7, -0.04, wind.velZ * 0.7);
    this.leavesPS.gravity.set(wind.velX * 1.9, -1.45, wind.velZ * 1.9);
    this.streamMistPS.gravity.set(wind.velX * 0.45, 0.14, wind.velZ * 0.45);

    this.grass.update(elapsedSec, wind, cameraPos, 1.0, vehicles, this.sky.shadowState);
    const splashes = this.water.update(elapsedSec, wind, cameraPos, vehicles, this.sky.shadowState);

    // Wind-modulated racing flag flutter
    const flutterAmp = 0.08 + wind.strength * 0.09;
    const flutterFreq = 3.8 + wind.gustFactor * 3.4;
    for (let i = 0; i < this.flagMeshes.length; i++) {
      this.flagMeshes[i].rotation.z =
        Math.sin(elapsedSec * flutterFreq + i * 1.1) * flutterAmp +
        Math.cos(elapsedSec * 9.5 + i * 2.3) * 0.03;
    }

    return { wind, cloudShadow, splashes };
  }

  public dispose(): void {
    this.pollenPS.dispose(false);
    this.leavesPS.dispose(false);
    this.streamMistPS.dispose(false);
    this.insectsPS.dispose(false);
    this.water.dispose();
    this.grass.dispose();
    this.sky.dispose();
  }
}
