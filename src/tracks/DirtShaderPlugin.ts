import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
  SubMesh,
  UniformBuffer,
} from '@babylonjs/core';

export type GroundSurfaceMode = 'dirt' | 'gravel' | 'shoulder' | 'forestFloor';

/**
 * Multi-layer procedural FBM surface shader plugin for PBR dirt, gravel, and woodland floor.
 * Eliminates texture tiling repetition and synthesizes fine pebbles, loose vs packed soil,
 * damp puddle zones, and subtle dual racing-line tire marks / cornering ruts.
 */
export class DirtShaderPlugin extends MaterialPluginBase {
  private readonly modeCode: number;
  private enabled = true;

  constructor(material: Material, mode: GroundSurfaceMode) {
    super(material, 'DirtShaderPlugin', 210, { DIRT_DETAIL: false }, true, true);
    this.modeCode =
      mode === 'dirt' ? 0.0 : mode === 'gravel' ? 1.0 : mode === 'shoulder' ? 2.0 : 3.0;
  }

  public override getClassName(): string {
    return 'DirtShaderPlugin';
  }

  public override collectDefines(defines: { [name: string]: { type: string; default: any } }): void {
    defines['DIRT_DETAIL'] = { type: 'boolean', default: false };
  }

  public override prepareDefines(defines: MaterialDefines): void {
    defines['DIRT_DETAIL'] = this.enabled;
  }

  public override getUniforms(): {
    ubo?: Array<{ name: string; size: number; type: string }>;
  } {
    return {
      ubo: [{ name: 'uDirtMode', size: 4, type: 'vec4' }],
    };
  }

  public override bindForSubMesh(
    uniformBuffer: UniformBuffer,
    _scene: Scene,
    _engine: any,
    _subMesh: SubMesh,
  ): void {
    if (!this.enabled) return;
    uniformBuffer.updateFloat4('uDirtMode', this.modeCode, 0.0, 0.0, 0.0);
  }

  public override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: /* glsl */ `
          #ifdef DIRT_DETAIL
            varying vec3 vDirtWorldPos;
            varying vec2 vDirtUv;
          #endif
        `,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: /* glsl */ `
          #ifdef DIRT_DETAIL
            vDirtWorldPos = worldPos.xyz;
            #ifdef UV1
              vDirtUv = uv;
            #else
              vDirtUv = vec2(0.5, 0.0);
            #endif
          #endif
        `,
      };
    }

    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: /* glsl */ `
          #ifdef DIRT_DETAIL
            varying vec3 vDirtWorldPos;
            varying vec2 vDirtUv;

            float dirtHash21(vec2 p) {
              p = fract(p * vec2(234.34, 435.345));
              p += dot(p, p + 34.23);
              return fract(p.x * p.y);
            }

            float dirtNoise(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              vec2 u = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(dirtHash21(i), dirtHash21(i + vec2(1.0, 0.0)), u.x),
                mix(dirtHash21(i + vec2(0.0, 1.0)), dirtHash21(i + vec2(1.0, 1.0)), u.x),
                u.y
              );
            }

            float dirtFbm(vec2 p) {
              float s = 0.0;
              float a = 0.5;
              mat2 m = mat2(0.8, -0.6, 0.6, 0.8);
              for (int i = 0; i < 3; i++) {
                s += a * dirtNoise(p);
                p = m * p * 2.13;
                a *= 0.5;
              }
              return s;
            }
          #endif
        `,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* glsl */ `
          #ifdef DIRT_DETAIL
            vec2 wp = vDirtWorldPos.xz;
            float mode = uDirtMode.x;

            // Multi-scale non-repeating world-space soil & pebble frequencies
            float macroPatch = dirtFbm(wp * 0.14);
            float midGrain = dirtFbm(wp * 1.45);
            float microGrit = dirtNoise(wp * 11.5);
            float fineStone = dirtNoise(wp * 24.0);

            if (mode < 2.5) {
              // Track Dirt / Gravel / Shoulder
              // Subtle dual racing grooves + lateral drift/scuff variation
              float uLat = vDirtUv.x;
              float rutWarp = (macroPatch - 0.5) * 0.07 + sin(vDirtUv.y * 0.45) * 0.03;
              float r1 = exp(-pow((uLat - (0.32 + rutWarp)) / 0.095, 2.0));
              float r2 = exp(-pow((uLat - (0.68 + rutWarp)) / 0.095, 2.0));
              float racingLine = clamp(r1 + r2, 0.0, 1.0);

              // Subtle cornering tire scuff marks along track edge
              float scuffPattern = smoothstep(0.55, 0.92, dirtNoise(vec2(uLat * 9.0, vDirtUv.y * 2.2)));
              float tireTracks = racingLine * (0.45 + 0.55 * scuffPattern);

              // Loose outer dust near road edges vs packed clay in center
              float edgeDust = smoothstep(0.24, 0.48, abs(uLat - 0.5));
              float dampPatch = smoothstep(0.62, 0.85, macroPatch) * (1.0 - edgeDust * 0.7);

              // Base earthy tone modulation breaking up tiling
              vec3 packedTone = mix(vec3(0.95, 0.9, 0.85), vec3(1.12, 1.07, 1.0), midGrain);
              surfaceAlbedo *= packedTone;

              // Compacted darker tire ruts
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.74, 0.71, 0.68), tireTracks * 0.42);

              // Slightly dusty warm dry outer shoulder
              vec3 dryDustTint = surfaceAlbedo * vec3(1.18, 1.13, 1.04) + vec3(0.035, 0.028, 0.018);
              surfaceAlbedo = mix(surfaceAlbedo, dryDustTint, edgeDust * 0.45);

              // Subtle damp darker clay patches
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.66, 0.65, 0.64), dampPatch * 0.34);

              // Micro gravel stones & pebbles
              float pebbleThreshold = (mode > 0.5 && mode < 1.5) ? 0.64 : 0.79;
              float pebbleMask = smoothstep(pebbleThreshold, pebbleThreshold + 0.14, fineStone * 0.7 + microGrit * 0.3);
              vec3 stoneCol = mix(vec3(0.46, 0.43, 0.39), vec3(0.68, 0.65, 0.6), microGrit);
              surfaceAlbedo = mix(surfaceAlbedo, stoneCol, pebbleMask * (mode > 0.5 && mode < 1.5 ? 0.48 : 0.24));

              // Micro relief shadow contrast
              surfaceAlbedo *= 0.9 + microGrit * 0.18;
            } else {
              // Forest Floor: mossy grass patches, fallen pine-needle humus, damp dark earth
              float mossPatch = smoothstep(0.32, 0.72, macroPatch);
              float needlePatch = smoothstep(0.58, 0.84, dirtFbm(wp * 0.38 + vec2(9.2, 4.7)));
              float twigGrit = smoothstep(0.78, 0.95, fineStone);

              vec3 mossShift = mix(vec3(0.84, 0.92, 0.78), vec3(1.08, 1.14, 0.95), mossPatch);
              surfaceAlbedo *= mossShift;
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.28, 0.21, 0.13), needlePatch * 0.42);
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.38, 0.33, 0.26), twigGrit * 0.22);
              surfaceAlbedo *= 0.88 + midGrain * 0.24;
            }
          #endif
        `,
      };
    }

    return null;
  }
}
