import {
  AbstractMesh,
  IParticleSystem,
  Mesh,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { AssetManager, type WeatherPresetId } from '../core/AssetManager';
import { getWeatherPresetModifiers } from '../assets/EffectsLibrary';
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
import { CASCADE_WATERFALL } from './CascadeHydrology';
import { WebGPUComputeParticles } from './WebGPUComputeParticles';

export class EnvironmentEffects {
  public readonly windSystem: WindSystem;
  public readonly sky: ProceduralSky;
  public readonly grass: GrassSystem;
  public readonly water: WaterSystem;
  public readonly sharedWind: WindUniformState;
  public readonly skyBuildDurationMs: number;
  public readonly buildDurationMs: number;

  private readonly scene: Scene;
  private readonly assets: AssetManager;
  private readonly computeSwarm: WebGPUComputeParticles;
  private readonly pollenPS: IParticleSystem;
  private readonly leavesPS: IParticleSystem;
  private readonly streamMistPS: IParticleSystem;
  private readonly waterfallMidMistPS: IParticleSystem | null = null;
  private readonly insectsPS: IParticleSystem;
  private readonly rainPS: IParticleSystem | null = null;
  private readonly emitterCenter: Vector3;
  private readonly streamMistCenter: Vector3;
  private readonly waterfallMidMistCenter: Vector3 | null = null;
  private readonly flagMeshes: Mesh[];
  private readonly isForest: boolean;
  private readonly isCascade: boolean;
  private readonly qualityScale: number;
  private weatherPreset: WeatherPresetId = 'clear';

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
    weatherPreset: WeatherPresetId = 'clear',
    initialReflectors?: ReadonlyArray<AbstractMesh>,
  ) {
    const tEffectsStart = performance.now();
    this.scene = scene;
    this.assets = assets;
    this.flagMeshes = flagMeshes;
    this.sharedWind = sharedWind;
    this.isForest = preset === 'forest';
    this.isCascade = track.definition.environmentId === 'cascade';
    this.weatherPreset = weatherPreset;

    const hasWildWater = this.isForest || this.isCascade;

    this.windSystem = new WindSystem();
    this.computeSwarm = new WebGPUComputeParticles(scene, quality, preset);
    const tSkyStart = performance.now();
    this.sky = new ProceduralSky(
      scene,
      sunDirectionToSky,
      isSoftwareGl,
      quality,
      preset,
      sharedCloudShadow,
    );
    this.skyBuildDurationMs = performance.now() - tSkyStart;
    this.grass = new GrassSystem(
      track,
      scene,
      sunDirectionToSky,
      quality,
      isSoftwareGl,
      preset,
      assets,
    );
    this.water = new WaterSystem(track, scene, sunDirectionToSky, isSoftwareGl, hasWildWater, {
      quality,
      bumpTexture: assets.waterNormalTex,
      reflectorMeshes: hasWildWater
        ? [this.sky.skyDome, this.sky.cloudDome, ...(initialReflectors ?? [])]
        : undefined,
    });

    this.emitterCenter = new Vector3(0, 1.5, 0);
    this.streamMistCenter = this.isCascade
      ? new Vector3(CASCADE_WATERFALL.crestX, 1.4, CASCADE_WATERFALL.poolZ + 4.5)
      : new Vector3(140, 0.48, 125);
    this.qualityScale = assets.effectsLibrary.getQualityScale(quality);

    // Acquire centralized atmospheric particle systems from EffectsLibrary
    // (automatically uses GPUParticleSystem on high/ultra non-softwareGL hardware when supported, with CPU fallback)
    this.pollenPS = assets.effectsLibrary.createParticleSystem({
      instanceName: `env_pollen_${preset}`,
      preset: 'pollen',
      quality,
      allowGpu: true,
      emitter: this.emitterCenter,
    }).system;

    this.leavesPS = assets.effectsLibrary.createParticleSystem({
      instanceName: `env_leaves_${preset}`,
      preset: 'fallingLeaves',
      quality,
      allowGpu: true,
      emitter: this.emitterCenter,
    }).system;

    this.streamMistPS = assets.effectsLibrary.createParticleSystem({
      instanceName: `env_mist_${this.isCascade ? 'cascade' : preset}`,
      preset: 'streamMist',
      quality,
      allowGpu: true,
      emitter: this.streamMistCenter,
    }).system;

    if (this.isCascade) {
      const mistPs = this.streamMistPS as unknown as {
        minEmitBox?: Vector3;
        maxEmitBox?: Vector3;
      };
      mistPs.minEmitBox = new Vector3(-7.5, -0.2, -5.5);
      mistPs.maxEmitBox = new Vector3(7.5, 1.8, 5.5);
      this.streamMistPS.minSize = 1.1;
      this.streamMistPS.maxSize = 2.6;
      if (!isSoftwareGl) {
        this.waterfallMidMistCenter = new Vector3(
          CASCADE_WATERFALL.crestX,
          CASCADE_WATERFALL.midLedgeY + 0.6,
          CASCADE_WATERFALL.crestZ - 3.6,
        );
        this.waterfallMidMistPS = assets.effectsLibrary.createParticleSystem({
          instanceName: 'env_mist_cascade_ledge',
          preset: 'streamMist',
          quality,
          allowGpu: true,
          emitter: this.waterfallMidMistCenter,
        }).system;
        const ledgePs = this.waterfallMidMistPS as unknown as {
          minEmitBox?: Vector3;
          maxEmitBox?: Vector3;
        };
        ledgePs.minEmitBox = new Vector3(-5.8, -0.3, -1.8);
        ledgePs.maxEmitBox = new Vector3(5.8, 1.0, 1.8);
        this.waterfallMidMistPS.minSize = 0.85;
        this.waterfallMidMistPS.maxSize = 1.9;
      }
    }

    this.insectsPS = assets.effectsLibrary.createParticleSystem({
      instanceName: `env_insects_${preset}`,
      preset: 'insects',
      quality,
      allowGpu: false,
      emitter: this.emitterCenter,
    }).system;

    if (!isSoftwareGl) {
      this.rainPS = assets.effectsLibrary.createParticleSystem({
        instanceName: `env_rain_${preset}`,
        preset: 'weatherRain',
        quality,
        allowGpu: true,
        emitter: this.emitterCenter,
      }).system;
    }

    this.setWeatherPreset(weatherPreset);
    this.buildDurationMs = performance.now() - tEffectsStart;
  }

  public setWeatherPreset(preset: WeatherPresetId): void {
    this.weatherPreset = preset;
    const mods = getWeatherPresetModifiers(preset);
    const hasWildWater = this.isForest || this.isCascade;
    this.pollenPS.emitRate = Math.round(22 * this.qualityScale * mods.pollenScale);
    this.leavesPS.emitRate = Math.round(
      (hasWildWater ? 14 : 5) * this.qualityScale * mods.leavesScale,
    );
    this.streamMistPS.emitRate = hasWildWater
      ? Math.round((this.isCascade ? 20 : 8) * this.qualityScale * mods.mistScale)
      : 0;
    if (this.waterfallMidMistPS) {
      this.waterfallMidMistPS.emitRate = this.isCascade
        ? Math.round(12 * this.qualityScale * mods.mistScale)
        : 0;
    }
    this.insectsPS.emitRate = hasWildWater && preset !== 'lightRain'
      ? Math.round(9 * this.qualityScale)
      : 0;
    if (this.rainPS) {
      this.rainPS.emitRate = Math.round(mods.rainRate * this.qualityScale);
    }
  }

  public getWeatherPreset(): WeatherPresetId {
    return this.weatherPreset;
  }

  public registerWaterReflectors(meshes: ReadonlyArray<AbstractMesh>): void {
    this.water.addReflectorMeshes(meshes);
  }

  public unregisterWaterReflectors(meshes: ReadonlyArray<AbstractMesh>): void {
    this.water.removeReflectorMeshes(meshes);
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

    this.pollenPS.gravity.set(wind.velX * 0.7, -0.04, wind.velZ * 0.7);
    this.leavesPS.gravity.set(wind.velX * 1.9, -1.45, wind.velZ * 1.9);
    this.streamMistPS.gravity.set(wind.velX * 0.45, this.isCascade ? 0.34 : 0.14, wind.velZ * 0.45);
    if (this.waterfallMidMistPS) {
      this.waterfallMidMistPS.gravity.set(wind.velX * 0.45, 0.25, wind.velZ * 0.45);
    }
    if (this.rainPS) {
      this.rainPS.gravity.set(wind.velX * 2.2 - 1.2, -22.0, wind.velZ * 2.2 - 0.6);
    }

    this.computeSwarm.update(dt, elapsedSec, wind, focusPos, this.scene);
    this.grass.update(elapsedSec, wind, cameraPos, 1.0, vehicles, this.sky.shadowState);
    const splashes = this.water.update(elapsedSec, wind, cameraPos, vehicles, this.sky.shadowState);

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
    this.computeSwarm.dispose();
    this.assets.effectsLibrary.disposeSystem(this.pollenPS);
    this.assets.effectsLibrary.disposeSystem(this.leavesPS);
    this.assets.effectsLibrary.disposeSystem(this.streamMistPS);
    if (this.waterfallMidMistPS) {
      this.assets.effectsLibrary.disposeSystem(this.waterfallMidMistPS);
    }
    this.assets.effectsLibrary.disposeSystem(this.insectsPS);
    if (this.rainPS) {
      this.assets.effectsLibrary.disposeSystem(this.rainPS);
    }
    this.water.dispose();
    this.grass.dispose();
    this.sky.dispose();
  }
}
