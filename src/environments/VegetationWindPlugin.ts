import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
  ShaderLanguage,
  SubMesh,
  UniformBuffer,
  Vector3,
} from '@babylonjs/core';

export interface WindUniformState {
  timeSec: number;
  windVec: Vector3;
}

export type WindPartMode = 'wood' | 'broadleaf' | 'pineNeedles' | 'herb';

function partModeToFloat(mode: WindPartMode): number {
  switch (mode) {
    case 'wood':
      return 0.0;
    case 'broadleaf':
      return 1.0;
    case 'pineNeedles':
      return 2.0;
    case 'herb':
    default:
      return 3.0;
  }
}

/**
 * MaterialPluginBase that adds physically plausible multi-harmonic GPU wind animation
 * differentiated across trunks, main branches, small branches, outer deciduous leaves,
 * pine needles, and simplified LOD1 vegetation in native WGSL (plus GLSL for NullEngine tests).
 */
export class VegetationWindPlugin extends MaterialPluginBase {
  private readonly sharedWind: WindUniformState;
  public readonly swayAmplitude: number;
  public readonly heightOrigin: number;
  public readonly flutterFreq: number;
  public readonly partMode: WindPartMode;
  public readonly simplified: boolean;
  private enabled = true;

  constructor(
    material: Material,
    sharedWind: WindUniformState,
    opts: {
      swayAmplitude: number;
      heightOrigin?: number;
      flutterFreq?: number;
      partMode?: WindPartMode;
      simplified?: boolean;
      enabled?: boolean;
    },
  ) {
    super(
      material,
      'VegetationWindPlugin',
      200,
      { VEGWIND: false, VEGWIND_SIMPLE: false },
      true,
      true,
    );
    this.sharedWind = sharedWind;
    this.swayAmplitude = opts.swayAmplitude;
    this.heightOrigin = opts.heightOrigin ?? 0;
    this.flutterFreq = opts.flutterFreq ?? 3.6;
    this.partMode = opts.partMode ?? 'herb';
    this.simplified = opts.simplified ?? false;
    this.enabled = opts.enabled ?? true;
  }

  public override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.WGSL || shaderLanguage === ShaderLanguage.GLSL;
  }

  public override getClassName(): string {
    return 'VegetationWindPlugin';
  }

  public override collectDefines(defines: { [name: string]: { type: string; default: any } }): void {
    defines['VEGWIND'] = { type: 'boolean', default: false };
    defines['VEGWIND_SIMPLE'] = { type: 'boolean', default: false };
  }

  public override prepareDefines(defines: MaterialDefines): void {
    defines['VEGWIND'] = this.enabled;
    defines['VEGWIND_SIMPLE'] = this.enabled && this.simplified;
  }

  public override getUniforms(): {
    ubo?: Array<{ name: string; size: number; type: string }>;
  } {
    return {
      ubo: [
        { name: 'uVegWindVec', size: 4, type: 'vec4' },
        { name: 'uVegWindParams', size: 4, type: 'vec4' },
      ],
    };
  }

  public override bindForSubMesh(
    uniformBuffer: UniformBuffer,
    _scene: Scene,
    _engine: any,
    _subMesh: SubMesh,
  ): void {
    if (!this.enabled) return;
    uniformBuffer.updateFloat4(
      'uVegWindVec',
      this.sharedWind.windVec.x,
      this.sharedWind.windVec.y,
      this.sharedWind.windVec.z,
      this.sharedWind.timeSec,
    );
    uniformBuffer.updateFloat4(
      'uVegWindParams',
      this.swayAmplitude,
      this.heightOrigin,
      this.flutterFreq,
      partModeToFloat(this.partMode),
    );
  }

  public override getCustomCode(
    shaderType: string,
    shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL,
  ): { [pointName: string]: string } | null {
    if (shaderType !== 'vertex') return null;

    if (shaderLanguage === ShaderLanguage.WGSL) {
      return {
        CUSTOM_VERTEX_UPDATE_WORLDPOS: /* wgsl */ `
          #ifdef VEGWIND
            let vwTime: f32 = uniforms.uVegWindVec.w;
            let vwAmp: f32 = uniforms.uVegWindParams.x;
            let vwOrigin: f32 = uniforms.uVegWindParams.y;
            let vwFreq: f32 = uniforms.uVegWindParams.z;
            let vwPartMode: f32 = uniforms.uVegWindParams.w;

            let vwHeight: f32 = max(0.0, positionUpdated.y - vwOrigin);
            let vwBranchReach: f32 = length(positionUpdated.xz);
            let vwDir: vec2f = uniforms.uVegWindVec.xz;
            let vwStrength: f32 = max(0.2, uniforms.uVegWindVec.y);

            let vwTreeHash: f32 = finalWorld[3].x * 0.73 + finalWorld[3].z * 1.17;
            let vwGustPhase: f32 = worldPos.x * 0.11 + worldPos.z * 0.15 + vwTreeHash;

            #ifdef VEGWIND_SIMPLE
              let vwSimpleWave: f32 = sin(vwTime * 1.25 + vwGustPhase);
              var vwSimpleW: f32 = clamp(vwHeight * 0.19 + vwBranchReach * 0.24, 0.0, 1.55);
              if (vwPartMode < 0.5) {
                vwSimpleW *= 0.42;
              }
              let vwDisp: vec2f = vwDir * (vwSimpleWave * 0.72 + 0.25 * vwStrength) * vwSimpleW * vwAmp;
              worldPos.x += vwDisp.x;
              worldPos.z += vwDisp.y;
              vertexOutputs.vPositionW = worldPos.xyz;
            #else
              let vwPrimary: f32 = sin(vwTime * 1.32 + vwGustPhase) * 0.62
                + cos(vwTime * 0.74 + vwGustPhase * 0.55 - worldPos.z * 0.09) * 0.38;

              var vwPartWeight: f32 = 1.0;
              var vwFlutterScale: f32 = 0.22;
              if (vwPartMode < 0.5) {
                #ifdef VERTEXCOLOR
                  let vwBranchTier: f32 = clamp(colorUpdated.a, 0.12, 1.0);
                #else
                  let vwBranchTier: f32 = 0.35;
                #endif
                vwPartWeight = clamp(vwHeight * 0.16 + vwBranchReach * 0.22, 0.0, 1.4) * vwBranchTier;
                vwFlutterScale = max(0.0, vwBranchTier - 0.32) * 0.24;
              } else if (vwPartMode < 1.5) {
                vwPartWeight = clamp(vwHeight * 0.22 + vwBranchReach * 0.34, 0.12, 1.85);
                vwFlutterScale = 0.26 * clamp(vwBranchReach * 0.55 + 0.25, 0.25, 1.35);
              } else if (vwPartMode < 2.5) {
                vwPartWeight = clamp(vwHeight * 0.18 + vwBranchReach * 0.26, 0.10, 1.55);
                vwFlutterScale = 0.15 * clamp(vwBranchReach * 0.48 + 0.18, 0.18, 1.15);
              } else {
                vwPartWeight = clamp(vwHeight * 0.45 + vwBranchReach * 0.42, 0.0, 1.65);
                vwFlutterScale = 0.24 * clamp(vwBranchReach * 0.75, 0.0, 1.35);
              }

              let vwFlutter: f32 = sin(vwTime * vwFreq + worldPos.x * 1.53 + worldPos.z * 1.87 + positionUpdated.y * 2.3 + vwTreeHash)
                * cos(vwTime * (vwFreq * 0.63) + positionUpdated.x * 2.7 - positionUpdated.z * 2.1);

              var vwDisp: vec2f = vwDir * (vwPrimary * 0.70 + 0.32 * vwStrength) * vwPartWeight * vwAmp;
              vwDisp += vec2f(-vwDir.y, vwDir.x) * (vwFlutter * vwFlutterScale * vwAmp * vwStrength);

              worldPos.x += vwDisp.x;
              worldPos.z += vwDisp.y;
              worldPos.y -= dot(vwDisp, vwDisp) * 0.08;
              vertexOutputs.vPositionW = worldPos.xyz;
            #endif
          #endif
        `,
      };
    }

    return {
      CUSTOM_VERTEX_UPDATE_WORLDPOS: /* glsl */ `
        #ifdef VEGWIND
          float vwTime = uVegWindVec.w;
          float vwAmp = uVegWindParams.x;
          float vwOrigin = uVegWindParams.y;
          float vwFreq = uVegWindParams.z;
          float vwPartMode = uVegWindParams.w;

          float vwHeight = max(0.0, positionUpdated.y - vwOrigin);
          float vwBranchReach = length(positionUpdated.xz);
          vec2 vwDir = uVegWindVec.xz;
          float vwStrength = max(0.2, uVegWindVec.y);

          float vwTreeHash = finalWorld[3].x * 0.73 + finalWorld[3].z * 1.17;
          float vwGustPhase = worldPos.x * 0.11 + worldPos.z * 0.15 + vwTreeHash;

          #ifdef VEGWIND_SIMPLE
            float vwSimpleWave = sin(vwTime * 1.25 + vwGustPhase);
            float vwSimpleW = clamp(vwHeight * 0.19 + vwBranchReach * 0.24, 0.0, 1.55);
            if (vwPartMode < 0.5) {
              vwSimpleW *= 0.42;
            }
            vec2 vwDisp = vwDir * (vwSimpleWave * 0.72 + 0.25 * vwStrength) * vwSimpleW * vwAmp;
            worldPos.x += vwDisp.x;
            worldPos.z += vwDisp.y;
            vPositionW = vec3(worldPos);
          #else
            float vwPrimary = sin(vwTime * 1.32 + vwGustPhase) * 0.62
              + cos(vwTime * 0.74 + vwGustPhase * 0.55 - worldPos.z * 0.09) * 0.38;

            float vwPartWeight = 1.0;
            float vwFlutterScale = 0.22;
            if (vwPartMode < 0.5) {
              #ifdef VERTEXCOLOR
                float vwBranchTier = clamp(color.a, 0.12, 1.0);
              #else
                float vwBranchTier = 0.35;
              #endif
              vwPartWeight = clamp(vwHeight * 0.16 + vwBranchReach * 0.22, 0.0, 1.4) * vwBranchTier;
              vwFlutterScale = max(0.0, vwBranchTier - 0.32) * 0.24;
            } else if (vwPartMode < 1.5) {
              vwPartWeight = clamp(vwHeight * 0.22 + vwBranchReach * 0.34, 0.12, 1.85);
              vwFlutterScale = 0.26 * clamp(vwBranchReach * 0.55 + 0.25, 0.25, 1.35);
            } else if (vwPartMode < 2.5) {
              vwPartWeight = clamp(vwHeight * 0.18 + vwBranchReach * 0.26, 0.10, 1.55);
              vwFlutterScale = 0.15 * clamp(vwBranchReach * 0.48 + 0.18, 0.18, 1.15);
            } else {
              vwPartWeight = clamp(vwHeight * 0.45 + vwBranchReach * 0.42, 0.0, 1.65);
              vwFlutterScale = 0.24 * clamp(vwBranchReach * 0.75, 0.0, 1.35);
            }

            float vwFlutter = sin(vwTime * vwFreq + worldPos.x * 1.53 + worldPos.z * 1.87 + positionUpdated.y * 2.3 + vwTreeHash)
              * cos(vwTime * (vwFreq * 0.63) + positionUpdated.x * 2.7 - positionUpdated.z * 2.1);

            vec2 vwDisp = vwDir * (vwPrimary * 0.70 + 0.32 * vwStrength) * vwPartWeight * vwAmp;
            vwDisp += vec2(-vwDir.y, vwDir.x) * (vwFlutter * vwFlutterScale * vwAmp * vwStrength);

            worldPos.x += vwDisp.x;
            worldPos.z += vwDisp.y;
            worldPos.y -= dot(vwDisp, vwDisp) * 0.08;
            vPositionW = vec3(worldPos);
          #endif
        #endif
      `,
    };
  }
}
