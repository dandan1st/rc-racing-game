import {
  CascadedShadowGenerator,
  Color3,
  Color4,
  ColorCurves,
  DefaultRenderingPipeline,
  DirectionalLight,
  HemisphericLight,
  ImageProcessingConfiguration,
  Scene,
  ShadowGenerator,
  SSAO2RenderingPipeline,
  Vector3,
} from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { buildForestTerrain, TerrainVisuals } from './TerrainGenerator';
import { buildForestVegetation, VegetationResult } from './VegetationGenerator';
import { EnvironmentEffects } from './EnvironmentEffects';
import { createDefaultCloudShadowState } from './CloudShadowPlugin';
import type { WindUniformState } from './VegetationWindPlugin';
import type { WindSample } from './WindSystem';
import type { PuddleSplashEvent } from './WaterSystem';
import { CityEnvironmentManager } from './CityEnvironmentManager';
import { SchoolEnvironmentManager } from './SchoolEnvironmentManager';
import { buildTrackVisuals, BuiltTrackVisuals } from '../tracks/TrackMeshBuilder';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { GraphicsQuality, ObstacleCollider } from '../types/game';

export interface ActiveEnvironment {
  colliders: ObstacleCollider[];
  startLights: BuiltTrackVisuals['startLights'];
  effects: EnvironmentEffects;
  update: (
    dt: number,
    elapsedSec: number,
    focusPos: Vector3,
    cameraPos: Vector3,
    vehicles: ReadonlyArray<{ x: number; y: number; z: number; speed: number; grounded: boolean }>,
  ) => { wind: WindSample; splashes: PuddleSplashEvent[] };
  dispose: () => void;
}

export class EnvironmentManager {
  private cityManager = new CityEnvironmentManager();
  private schoolManager = new SchoolEnvironmentManager();

  public buildEnvironment(
    environmentId: 'forest' | 'desert' | 'city' | 'school',
    track: GeneratedTrack,
    scene: Scene,
    assets: AssetManager,
    isSoftwareGl: boolean,
    quality: GraphicsQuality,
  ): { env: ActiveEnvironment; shadowGenerator: ShadowGenerator | null } {
    if (environmentId === 'city') {
      return this.cityManager.buildEnvironment(track, scene, assets, isSoftwareGl, quality);
    }
    if (environmentId === 'school') {
      return this.schoolManager.buildEnvironment(track, scene, assets, isSoftwareGl, quality);
    }

    // 1. Key Sunlight (aligned with ProceduralSky sun disc & AssetManager cubemap)
    const sunDirFromSky = new Vector3(-0.45, -0.78, -0.42).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    assets.setAtmospherePreset('forest', sunDirToSky);
    const baseSunIntensity = 2.45;

    const sunLight = new DirectionalLight('forestSunLight', sunDirFromSky, scene);
    sunLight.position = new Vector3(95, 160, 85);
    sunLight.diffuse = new Color3(1.0, 0.94, 0.84);
    sunLight.specular = new Color3(1.0, 0.95, 0.88);
    sunLight.intensity = baseSunIntensity;

    // 2. Woodland Sky & Ground Ambient Fill
    const hemiLight = new HemisphericLight('forestHemiLight', new Vector3(0, 1, 0), scene);
    hemiLight.diffuse = new Color3(0.58, 0.76, 0.94);
    hemiLight.groundColor = new Color3(0.18, 0.22, 0.14);
    hemiLight.intensity = 0.64;

    // 3. Opposite Canopy Warm-Earth Bounce / Rim Light for depth on shaded car & rock surfaces
    const bounceLight = new DirectionalLight(
      'forestBounceLight',
      new Vector3(0.45, -0.35, 0.55),
      scene,
    );
    bounceLight.diffuse = new Color3(0.46, 0.44, 0.38);
    bounceLight.specular = new Color3(0.18, 0.18, 0.15);
    bounceLight.intensity = 0.26;

    // 4. Atmospheric Forest Distance Haze (linear fog preserves razor-sharp foreground contrast)
    scene.clearColor = new Color4(0.70, 0.81, 0.86, 1.0);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 130.0;
    scene.fogEnd = 390.0;
    scene.fogColor = new Color3(0.70, 0.80, 0.85);

    // 5. Shadows (quality-tiered; skipped on CPU SwiftShader for smooth framerate)
    const useShadows = !isSoftwareGl && quality !== 'low';
    let shadowGenerator: ShadowGenerator | null = null;
    let isCascaded = false;

    if (useShadows) {
      if (quality === 'ultra') {
        const csm = new CascadedShadowGenerator(2048, sunLight);
        csm.numCascades = 3;
        csm.stabilizeCascades = true;
        csm.lambda = 0.65;
        csm.cascadeBlendPercentage = 0.12;
        csm.autoCalcDepthBounds = true;
        csm.usePercentageCloserFiltering = true;
        csm.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        csm.bias = 0.0007;
        sunLight.shadowMaxZ = 220;
        shadowGenerator = csm;
        isCascaded = true;
      } else if (quality === 'high') {
        shadowGenerator = new ShadowGenerator(2048, sunLight);
        shadowGenerator.usePercentageCloserFiltering = true;
        shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        shadowGenerator.bias = 0.0007;
        sunLight.shadowOrthoScale = 0.16;
        sunLight.shadowMinZ = 20;
        sunLight.shadowMaxZ = 260;
      } else {
        // medium
        shadowGenerator = new ShadowGenerator(1024, sunLight);
        shadowGenerator.usePercentageCloserFiltering = true;
        shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_LOW;
        shadowGenerator.bias = 0.0009;
        sunLight.shadowMinZ = 28;
        sunLight.shadowMaxZ = 280;
      }
    }

    // 6. ACES Tone Mapping & Film Color Curves
    const imgCfg = scene.imageProcessingConfiguration;
    imgCfg.toneMappingEnabled = true;
    imgCfg.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    imgCfg.exposure = 1.02;
    imgCfg.contrast = 1.12;

    const curves = new ColorCurves();
    curves.highlightsHue = 38;
    curves.highlightsDensity = 12;
    curves.highlightsSaturation = 14;
    curves.shadowsHue = 210;
    curves.shadowsDensity = 10;
    curves.shadowsSaturation = 12;
    imgCfg.colorCurves = curves;
    imgCfg.colorCurvesEnabled = true;

    // 7. Post-Processing Pipeline (FXAA, crisp bloom, sharpening, MSAA, optional SSAO2 on Ultra)
    let pipeline: DefaultRenderingPipeline | null = null;
    let ssao: SSAO2RenderingPipeline | null = null;

    if (!isSoftwareGl && quality !== 'low') {
      pipeline = new DefaultRenderingPipeline('forestPipeline', true, scene, scene.cameras);
      pipeline.samples = quality === 'ultra' ? 4 : quality === 'high' ? 2 : 1;
      pipeline.fxaaEnabled = true;

      if (quality === 'high' || quality === 'ultra') {
        pipeline.bloomEnabled = true;
        pipeline.bloomThreshold = 0.94;
        pipeline.bloomWeight = 0.08;
        pipeline.bloomKernel = 40;

        pipeline.sharpenEnabled = true;
        pipeline.sharpen.edgeAmount = 0.28;
      }

      if (quality === 'ultra' && SSAO2RenderingPipeline.IsSupported && scene.cameras.length > 0) {
        try {
          ssao = new SSAO2RenderingPipeline(
            'forestSSAO',
            scene,
            { ssaoRatio: 0.5, blurRatio: 1.0 },
            scene.cameras,
            false,
          );
          ssao.radius = 1.4;
          ssao.totalStrength = 0.7;
          ssao.samples = 16;
          ssao.maxZ = 180;
          ssao.expensiveBlur = false;
        } catch {
          ssao = null;
        }
      }
    }

    // 8. Build World Geometry & Living Environmental Systems
    const renderQuality: GraphicsQuality = isSoftwareGl ? 'low' : quality;
    const sharedWind: WindUniformState = {
      timeSec: 0,
      windVec: new Vector3(0.5, 0.6, 0.3),
    };
    const sharedCloudShadow = createDefaultCloudShadowState(isSoftwareGl || renderQuality === 'low');

    const terrain: TerrainVisuals = buildForestTerrain(
      track,
      scene,
      assets,
      renderQuality,
      sharedCloudShadow,
    );
    const trackVisuals: BuiltTrackVisuals = buildTrackVisuals(
      track,
      scene,
      assets,
      shadowGenerator,
      renderQuality,
      sharedCloudShadow,
    );
    const vegetation: VegetationResult = buildForestVegetation(
      track,
      scene,
      assets,
      shadowGenerator,
      renderQuality,
      isSoftwareGl,
      sharedWind,
      sharedCloudShadow,
    );
    const effects = new EnvironmentEffects(
      track,
      scene,
      assets,
      sunDirToSky,
      trackVisuals.flagMeshes,
      renderQuality,
      isSoftwareGl,
      sharedWind,
      'forest',
      sharedCloudShadow,
    );

    const env: ActiveEnvironment = {
      colliders: vegetation.colliders,
      startLights: trackVisuals.startLights,
      effects,
      update: (dt, elapsedSec, focusPos, cameraPos, vehicles) => {
        const res = effects.update(dt, elapsedSec, focusPos, cameraPos, vehicles);
        sunLight.intensity = baseSunIntensity * (0.94 + 0.06 * res.cloudShadow);
        if (useShadows && !isCascaded) {
          sunLight.position.set(focusPos.x + 48, focusPos.y + 82, focusPos.z + 42);
        }
        return { wind: res.wind, splashes: res.splashes };
      },
      dispose: () => {
        effects.dispose();
        vegetation.dispose();
        trackVisuals.dispose();
        terrain.dispose();
        ssao?.dispose();
        pipeline?.dispose();
        shadowGenerator?.dispose();
        sunLight.dispose();
        hemiLight.dispose();
        bounceLight.dispose();
      },
    };

    return { env, shadowGenerator };
  }
}
