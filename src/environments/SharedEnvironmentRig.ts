import {
  CascadedShadowGenerator,
  Color3,
  Color4,
  ColorCurves,
  DefaultRenderingPipeline,
  DepthOfFieldEffectBlurLevel,
  DirectionalLight,
  HemisphericLight,
  ImageProcessingConfiguration,
  Scene,
  ShadowGenerator,
  SSAO2RenderingPipeline,
  Vector3,
} from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';
import type { SkyAtmospherePreset } from './ProceduralSky';

export interface SharedEnvironmentRigOptions {
  preset: SkyAtmospherePreset;
  sunDirFromSky: Vector3;
  quality: GraphicsQuality;
  isSoftwareGl: boolean;
}

export interface SharedEnvironmentRig {
  sunLight: DirectionalLight;
  hemiLight: HemisphericLight;
  bounceLight: DirectionalLight | null;
  shadowGenerator: ShadowGenerator | null;
  baseSunIntensity: number;
  cascadeCount: number;
  setGarageDepthOfField: (enabled: boolean) => void;
  update: (focusPos: Vector3, cloudShadow: number) => void;
  dispose: () => void;
}

export interface PostProcessingConfigSnapshot {
  bloomThreshold: number;
  bloomWeight: number;
  grainIntensity: number;
  grainAnimated: boolean;
  garageDofFocusDistanceMm: number;
}

export function getPostProcessingConfigSnapshot(): PostProcessingConfigSnapshot {
  return {
    bloomThreshold: 0.86,
    bloomWeight: 0.14,
    grainIntensity: 7,
    grainAnimated: true,
    garageDofFocusDistanceMm: 3600,
  };
}

interface PresetRigConfig {
  baseSunIntensity: number;
  sunPos: [number, number, number];
  sunDiffuse: [number, number, number];
  sunSpecular: [number, number, number];
  hemiDiffuse: [number, number, number];
  hemiGround: [number, number, number];
  hemiIntensity: number;
  bounce: {
    dir: [number, number, number];
    diffuse: [number, number, number];
    specular: [number, number, number];
    intensity: number;
  } | null;
  clearColor: [number, number, number, number];
  fogStart: number;
  fogEnd: number;
  fogColor: [number, number, number];
  contrast: number;
  curves: {
    highlightsHue: number;
    highlightsDensity: number;
    highlightsSaturation: number;
    shadowsHue: number;
    shadowsDensity: number;
    shadowsSaturation: number;
  };
  sharpenEdge: number;
}

const PRESET_RIG_CONFIGS: Record<SkyAtmospherePreset, PresetRigConfig> = {
  forest: {
    baseSunIntensity: 2.45,
    sunPos: [95, 160, 85],
    sunDiffuse: [1.0, 0.94, 0.84],
    sunSpecular: [1.0, 0.95, 0.88],
    hemiDiffuse: [0.58, 0.76, 0.94],
    hemiGround: [0.18, 0.22, 0.14],
    hemiIntensity: 0.64,
    bounce: {
      dir: [0.45, -0.35, 0.55],
      diffuse: [0.46, 0.44, 0.38],
      specular: [0.18, 0.18, 0.15],
      intensity: 0.26,
    },
    clearColor: [0.70, 0.81, 0.86, 1.0],
    fogStart: 130.0,
    fogEnd: 390.0,
    fogColor: [0.70, 0.80, 0.85],
    contrast: 1.12,
    curves: {
      highlightsHue: 38,
      highlightsDensity: 12,
      highlightsSaturation: 14,
      shadowsHue: 210,
      shadowsDensity: 10,
      shadowsSaturation: 12,
    },
    sharpenEdge: 0.28,
  },
  city: {
    baseSunIntensity: 2.55,
    sunPos: [80, 150, 80],
    sunDiffuse: [1.0, 0.93, 0.82],
    sunSpecular: [1.0, 0.96, 0.90],
    hemiDiffuse: [0.58, 0.72, 0.88],
    hemiGround: [0.20, 0.22, 0.24],
    hemiIntensity: 0.68,
    bounce: null,
    clearColor: [0.68, 0.76, 0.84, 1.0],
    fogStart: 125.0,
    fogEnd: 360.0,
    fogColor: [0.68, 0.77, 0.84],
    contrast: 1.12,
    curves: {
      highlightsHue: 32,
      highlightsDensity: 10,
      highlightsSaturation: 14,
      shadowsHue: 215,
      shadowsDensity: 12,
      shadowsSaturation: 0,
    },
    sharpenEdge: 0.25,
  },
  school: {
    baseSunIntensity: 2.5,
    sunPos: [85, 140, 90],
    sunDiffuse: [1.0, 0.95, 0.85],
    sunSpecular: [1.0, 0.97, 0.91],
    hemiDiffuse: [0.62, 0.76, 0.90],
    hemiGround: [0.22, 0.28, 0.19],
    hemiIntensity: 0.66,
    bounce: null,
    clearColor: [0.70, 0.80, 0.88, 1.0],
    fogStart: 125.0,
    fogEnd: 370.0,
    fogColor: [0.71, 0.80, 0.87],
    contrast: 1.1,
    curves: {
      highlightsHue: 35,
      highlightsDensity: 10,
      highlightsSaturation: 14,
      shadowsHue: 210,
      shadowsDensity: 10,
      shadowsSaturation: 0,
    },
    sharpenEdge: 0.24,
  },
};

export function getShadowCascadeCount(quality: GraphicsQuality, isSoftwareGl: boolean): number {
  if (isSoftwareGl || quality === 'low') return 0;
  if (quality === 'medium') return 2;
  if (quality === 'high') return 3;
  return 4;
}

export function createSharedEnvironmentRig(
  scene: Scene,
  opts: SharedEnvironmentRigOptions,
): SharedEnvironmentRig {
  const { preset, sunDirFromSky, quality, isSoftwareGl } = opts;
  const cfg = PRESET_RIG_CONFIGS[preset];
  const baseSunIntensity = cfg.baseSunIntensity;

  const sunLight = new DirectionalLight(`${preset}SunLight`, sunDirFromSky, scene);
  sunLight.position = new Vector3(cfg.sunPos[0], cfg.sunPos[1], cfg.sunPos[2]);
  sunLight.diffuse = new Color3(...cfg.sunDiffuse);
  sunLight.specular = new Color3(...cfg.sunSpecular);
  sunLight.intensity = baseSunIntensity;

  const hemiLight = new HemisphericLight(`${preset}HemiLight`, new Vector3(0, 1, 0), scene);
  hemiLight.diffuse = new Color3(...cfg.hemiDiffuse);
  hemiLight.groundColor = new Color3(...cfg.hemiGround);
  hemiLight.intensity = cfg.hemiIntensity;

  let bounceLight: DirectionalLight | null = null;
  if (cfg.bounce) {
    bounceLight = new DirectionalLight(
      `${preset}BounceLight`,
      new Vector3(...cfg.bounce.dir),
      scene,
    );
    bounceLight.diffuse = new Color3(...cfg.bounce.diffuse);
    bounceLight.specular = new Color3(...cfg.bounce.specular);
    bounceLight.intensity = cfg.bounce.intensity;
  }

  scene.clearColor = new Color4(...cfg.clearColor);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogStart = cfg.fogStart;
  scene.fogEnd = cfg.fogEnd;
  scene.fogColor = new Color3(...cfg.fogColor);

  const cascadeCount = getShadowCascadeCount(quality, isSoftwareGl);
  let shadowGenerator: ShadowGenerator | null = null;

  if (cascadeCount > 0) {
    const mapRes = quality === 'ultra' ? 4096 : 2048;
    if (CascadedShadowGenerator.IsSupported) {
      const csm = new CascadedShadowGenerator(mapRes, sunLight);
      csm.numCascades = cascadeCount;
      csm.lambda = 0.85;
      csm.stabilizeCascades = true;
      csm.autoCalcDepthBounds = true;
      csm.depthClamp = true;
      csm.cascadeBlendPercentage = 0.12;
      csm.usePercentageCloserFiltering = true;
      csm.filteringQuality =
        quality === 'medium' ? ShadowGenerator.QUALITY_MEDIUM : ShadowGenerator.QUALITY_HIGH;
      csm.bias = 0.0008;
      csm.normalBias = 0.012;
      csm.transparencyShadow = true;
      sunLight.shadowMinZ = 1;
      sunLight.shadowMaxZ = 155;
      shadowGenerator = csm;
    } else {
      try {
        const sg = new ShadowGenerator(mapRes, sunLight);
        sunLight.shadowMinZ = 1;
        sunLight.shadowMaxZ = 155;
        shadowGenerator = sg;
      } catch {
        shadowGenerator = null;
      }
    }
  }

  const imgCfg = scene.imageProcessingConfiguration;
  imgCfg.toneMappingEnabled = true;
  imgCfg.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  imgCfg.exposure = 1.02;
  imgCfg.contrast = cfg.contrast;

  const curves = new ColorCurves();
  curves.highlightsHue = cfg.curves.highlightsHue;
  curves.highlightsDensity = cfg.curves.highlightsDensity;
  curves.highlightsSaturation = cfg.curves.highlightsSaturation;
  curves.shadowsHue = cfg.curves.shadowsHue;
  curves.shadowsDensity = cfg.curves.shadowsDensity;
  curves.shadowsSaturation = cfg.curves.shadowsSaturation;
  imgCfg.colorCurves = curves;
  imgCfg.colorCurvesEnabled = true;

  let pipeline: DefaultRenderingPipeline | null = null;
  let ssao: SSAO2RenderingPipeline | null = null;

  const ppCfg = getPostProcessingConfigSnapshot();

  if (!isSoftwareGl && quality !== 'low') {
    pipeline = new DefaultRenderingPipeline(`${preset}Pipeline`, true, scene, scene.cameras);
    pipeline.samples = quality === 'ultra' ? 4 : quality === 'high' ? 2 : 1;
    pipeline.fxaaEnabled = true;

    pipeline.grainEnabled = true;
    pipeline.grain.intensity = ppCfg.grainIntensity;
    pipeline.grain.animated = ppCfg.grainAnimated;

    if (quality === 'high' || quality === 'ultra') {
      pipeline.bloomEnabled = true;
      pipeline.bloomThreshold = ppCfg.bloomThreshold;
      pipeline.bloomWeight = ppCfg.bloomWeight;
      pipeline.bloomKernel = 40;

      pipeline.sharpenEnabled = true;
      pipeline.sharpen.edgeAmount = cfg.sharpenEdge;
    }

    if (quality === 'ultra' && SSAO2RenderingPipeline.IsSupported && scene.cameras.length > 0) {
      try {
        ssao = new SSAO2RenderingPipeline(
          `${preset}SSAO`,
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

  const setGarageDepthOfField = (enabled: boolean): void => {
    if (!pipeline) return;
    pipeline.depthOfFieldEnabled = enabled;
    if (enabled) {
      pipeline.depthOfFieldBlurLevel = DepthOfFieldEffectBlurLevel.Low;
      pipeline.depthOfField.focalLength = 50;
      pipeline.depthOfField.fStop = 2.2;
      pipeline.depthOfField.focusDistance = ppCfg.garageDofFocusDistanceMm;
    }
  };

  return {
    sunLight,
    hemiLight,
    bounceLight,
    shadowGenerator,
    baseSunIntensity,
    cascadeCount,
    setGarageDepthOfField,
    update: (_focusPos: Vector3, cloudShadow: number) => {
      sunLight.intensity = baseSunIntensity * (0.94 + 0.06 * cloudShadow);
    },
    dispose: () => {
      ssao?.dispose();
      pipeline?.dispose();
      shadowGenerator?.dispose();
      sunLight.dispose();
      hemiLight.dispose();
      bounceLight?.dispose();
    },
  };
}
