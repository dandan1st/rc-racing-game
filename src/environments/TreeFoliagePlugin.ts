import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
  ShaderLanguage,
  SubMesh,
  UniformBuffer,
} from '@babylonjs/core';

export type TreeFoliageShaderMode = 'pine' | 'spruce';

const TREE_FOLIAGE_MODE_CODES: Record<TreeFoliageShaderMode, number> = {
  pine: 0.0,
  spruce: 1.0,
};

/**
 * MaterialPluginBase for conifer needle atlas materials (PineNeedles001).
 * Native WGSL for WebGPU (with GLSL preserved for headless NullEngine unit tests).
 */
export class TreeFoliagePlugin extends MaterialPluginBase {
  private readonly modeCode: number;
  private enabled = true;

  constructor(material: Material, mode: TreeFoliageShaderMode) {
    super(material, 'TreeFoliagePlugin', 215, { TREE_FOLIAGE_CONIFER: false }, true, true);
    this.modeCode = TREE_FOLIAGE_MODE_CODES[mode];
  }

  public override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.WGSL || shaderLanguage === ShaderLanguage.GLSL;
  }

  public override getClassName(): string {
    return 'TreeFoliagePlugin';
  }

  public override collectDefines(defines: { [name: string]: { type: string; default: any } }): void {
    defines['TREE_FOLIAGE_CONIFER'] = { type: 'boolean', default: false };
  }

  public override prepareDefines(defines: MaterialDefines): void {
    defines['TREE_FOLIAGE_CONIFER'] = this.enabled;
  }

  public override getUniforms(): {
    ubo?: Array<{ name: string; size: number; type: string }>;
  } {
    return {
      ubo: [{ name: 'uTreeFoliageParams', size: 4, type: 'vec4' }],
    };
  }

  public override bindForSubMesh(
    uniformBuffer: UniformBuffer,
    _scene: Scene,
    _engine: any,
    _subMesh: SubMesh,
  ): void {
    if (!this.enabled) return;
    uniformBuffer.updateFloat4('uTreeFoliageParams', this.modeCode, 0.0, 0.0, 0.0);
  }

  public override getCustomCode(
    shaderType: string,
    shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL,
  ): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;

    if (shaderLanguage === ShaderLanguage.WGSL) {
      return {
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* wgsl */ `
          #ifdef TREE_FOLIAGE_CONIFER
            let pnLuma: f32 = dot(surfaceAlbedo, vec3f(0.299, 0.587, 0.114));
            let pnMaxC: f32 = max(surfaceAlbedo.r, max(surfaceAlbedo.g, surfaceAlbedo.b));
            let pnMinC: f32 = min(surfaceAlbedo.r, min(surfaceAlbedo.g, surfaceAlbedo.b));
            let pnChroma: f32 = pnMaxC - pnMinC;
            let pnBleach: f32 = smoothstep(0.24, 0.44, pnLuma) * (1.0 - smoothstep(0.05, 0.18, pnChroma));
            var pnDetail: f32 = clamp(pnLuma / 0.22, 0.42, 1.18);
            pnDetail = mix(pnDetail, 0.66, pnBleach * 0.85);

            let pineBase: vec3f = vec3f(0.026, 0.088, 0.016);
            let pineTip: vec3f = vec3f(0.066, 0.172, 0.032);
            let spruceBase: vec3f = vec3f(0.018, 0.074, 0.036);
            let spruceTip: vec3f = vec3f(0.048, 0.146, 0.072);

            let tipFactor: f32 = smoothstep(0.58, 1.12, pnDetail);
            let targetPine: vec3f = mix(pineBase, pineTip, tipFactor);
            let targetSpruce: vec3f = mix(spruceBase, spruceTip, tipFactor);
            let livingNeedle: vec3f = mix(targetPine, targetSpruce, uniforms.uTreeFoliageParams.x);

            let warmStem: f32 = smoothstep(0.14, 0.03, pnLuma) * 0.24;
            surfaceAlbedo = mix(livingNeedle * pnDetail, livingNeedle * vec3f(1.16, 0.88, 0.62) * pnDetail, warmStem);
          #endif
        `,
      };
    }

    return {
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* glsl */ `
        #ifdef TREE_FOLIAGE_CONIFER
          float pnLuma = dot(surfaceAlbedo, vec3(0.299, 0.587, 0.114));
          float pnMaxC = max(surfaceAlbedo.r, max(surfaceAlbedo.g, surfaceAlbedo.b));
          float pnMinC = min(surfaceAlbedo.r, min(surfaceAlbedo.g, surfaceAlbedo.b));
          float pnChroma = pnMaxC - pnMinC;
          float pnBleach = smoothstep(0.24, 0.44, pnLuma) * (1.0 - smoothstep(0.05, 0.18, pnChroma));
          float pnDetail = clamp(pnLuma / 0.22, 0.42, 1.18);
          pnDetail = mix(pnDetail, 0.66, pnBleach * 0.85);

          vec3 pineBase = vec3(0.026, 0.088, 0.016);
          vec3 pineTip = vec3(0.066, 0.172, 0.032);
          vec3 spruceBase = vec3(0.018, 0.074, 0.036);
          vec3 spruceTip = vec3(0.048, 0.146, 0.072);

          float tipFactor = smoothstep(0.58, 1.12, pnDetail);
          vec3 targetPine = mix(pineBase, pineTip, tipFactor);
          vec3 targetSpruce = mix(spruceBase, spruceTip, tipFactor);
          vec3 livingNeedle = mix(targetPine, targetSpruce, uTreeFoliageParams.x);

          float warmStem = smoothstep(0.14, 0.03, pnLuma) * 0.24;
          surfaceAlbedo = mix(livingNeedle * pnDetail, livingNeedle * vec3(1.16, 0.88, 0.62) * pnDetail, warmStem);
        #endif
      `,
    };
  }
}
