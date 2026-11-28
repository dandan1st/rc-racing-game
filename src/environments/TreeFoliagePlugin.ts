import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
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
 * 1) Suppresses bright white/beige background bilinear edge bleed so needle edges never show white halos.
 * 2) Remaps dry cinnamon-brown source needle albedo into deep living Scots pine & Norway spruce foliage
 *    while preserving fine longitudinal needle shading, highlights, and NormalGL/Roughness micro-detail.
 */
export class TreeFoliagePlugin extends MaterialPluginBase {
  private readonly modeCode: number;
  private enabled = true;

  constructor(material: Material, mode: TreeFoliageShaderMode) {
    super(material, 'TreeFoliagePlugin', 215, { TREE_FOLIAGE_CONIFER: false }, true, true);
    this.modeCode = TREE_FOLIAGE_MODE_CODES[mode];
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

  public override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;

    return {
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* glsl */ `
        #ifdef TREE_FOLIAGE_CONIFER
          float pnLuma = dot(surfaceAlbedo, vec3(0.299, 0.587, 0.114));
          float pnMaxC = max(surfaceAlbedo.r, max(surfaceAlbedo.g, surfaceAlbedo.b));
          float pnMinC = min(surfaceAlbedo.r, min(surfaceAlbedo.g, surfaceAlbedo.b));
          float pnChroma = pnMaxC - pnMinC;
          // White/gray background bleed has high luma & low chroma compared to rich cinnamon needles
          float pnBleach = smoothstep(0.24, 0.44, pnLuma) * (1.0 - smoothstep(0.05, 0.18, pnChroma));
          float pnDetail = clamp(pnLuma / 0.22, 0.42, 1.18);
          pnDetail = mix(pnDetail, 0.66, pnBleach * 0.85);

          // Rich woodland Scots pine & Norway spruce linear albedos calibrated to sunlight
          vec3 pineBase = vec3(0.026, 0.088, 0.016);
          vec3 pineTip = vec3(0.066, 0.172, 0.032);
          vec3 spruceBase = vec3(0.018, 0.074, 0.036);
          vec3 spruceTip = vec3(0.048, 0.146, 0.072);

          float tipFactor = smoothstep(0.58, 1.12, pnDetail);
          vec3 targetPine = mix(pineBase, pineTip, tipFactor);
          vec3 targetSpruce = mix(spruceBase, spruceTip, tipFactor);
          vec3 livingNeedle = mix(targetPine, targetSpruce, uTreeFoliageParams.x);

          // Preserve subtle warm woody sheath/twig warmth at dark needle bases
          float warmStem = smoothstep(0.14, 0.03, pnLuma) * 0.24;
          surfaceAlbedo = mix(livingNeedle * pnDetail, livingNeedle * vec3(1.16, 0.88, 0.62) * pnDetail, warmStem);
        #endif
      `,
    };
  }
}
