import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
  SubMesh,
  UniformBuffer,
  Vector3,
} from '@babylonjs/core';

export interface WindUniformState {
  timeSec: number;
  windVec: Vector3;
}

/**
 * MaterialPluginBase that adds physically plausible multi-harmonic GPU wind animation
 * to tree trunks, branches, pine/spruce boughs, broadleaf crowns, shrubs, and ferns.
 * Bases stay rooted while upper canopy and outer branch tips sway & flutter independently.
 */
export class VegetationWindPlugin extends MaterialPluginBase {
  private readonly sharedWind: WindUniformState;
  private readonly swayAmplitude: number;
  private readonly heightOrigin: number;
  private readonly flutterFreq: number;
  private enabled = true;

  constructor(
    material: Material,
    sharedWind: WindUniformState,
    opts: {
      swayAmplitude: number;
      heightOrigin?: number;
      flutterFreq?: number;
    },
  ) {
    super(material, 'VegetationWindPlugin', 200, { VEGWIND: false }, true, true);
    this.sharedWind = sharedWind;
    this.swayAmplitude = opts.swayAmplitude;
    this.heightOrigin = opts.heightOrigin ?? 0;
    this.flutterFreq = opts.flutterFreq ?? 3.6;
  }

  public override getClassName(): string {
    return 'VegetationWindPlugin';
  }

  public override collectDefines(defines: { [name: string]: { type: string; default: any } }): void {
    defines['VEGWIND'] = { type: 'boolean', default: false };
  }

  public override prepareDefines(defines: MaterialDefines): void {
    defines['VEGWIND'] = this.enabled;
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
      0.0,
    );
  }

  public override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'vertex') return null;
    return {
      CUSTOM_VERTEX_UPDATE_WORLDPOS: /* glsl */ `
        #ifdef VEGWIND
          float vwTime = uVegWindVec.w;
          float vwAmp = uVegWindParams.x;
          float vwOrigin = uVegWindParams.y;
          float vwFreq = uVegWindParams.z;

          // Rooted weight: 0 at base/origin, grows smoothly with height + radial branch distance
          float vwHeight = max(0.0, positionUpdated.y - vwOrigin);
          float vwBranchReach = length(positionUpdated.xz);
          float vwWeight = clamp(vwHeight * 0.24 + vwBranchReach * 0.28, 0.0, 1.85);

          // Primary slow trunk/bough sway driven by world wind direction & spatial gust wave
          float vwPhase = worldPos.x * 0.19 + worldPos.z * 0.23;
          float vwPrimary = sin(vwTime * 1.45 + vwPhase) * 0.65 + cos(vwTime * 0.78 + vwPhase * 0.5) * 0.35;

          // Higher-frequency twig & foliage needle/leaf flutter proportional to outer reach
          float vwEdge = clamp(vwBranchReach * 0.65, 0.0, 1.4);
          float vwFlutter = sin(vwTime * vwFreq + worldPos.x * 1.37 + worldPos.z * 1.61 + positionUpdated.y * 2.1) * vwEdge;

          vec2 vwDir = uVegWindVec.xz;
          float vwStrength = max(0.2, uVegWindVec.y);
          vec2 vwDisp = vwDir * (vwPrimary * 0.7 + 0.35 * vwStrength) * vwWeight * vwAmp;
          vwDisp += vec2(-vwDir.y, vwDir.x) * (vwFlutter * 0.22 * vwAmp * vwStrength);

          worldPos.x += vwDisp.x;
          worldPos.z += vwDisp.y;
          worldPos.y -= dot(vwDisp, vwDisp) * 0.08;
          vPositionW = vec3(worldPos);
        #endif
      `,
    };
  }
}
