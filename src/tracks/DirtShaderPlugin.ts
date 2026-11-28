import {
  Material,
  MaterialDefines,
  MaterialPluginBase,
  Scene,
  SubMesh,
  UniformBuffer,
} from '@babylonjs/core';

export type GroundSurfaceMode =
  | 'dirt'
  | 'gravel'
  | 'shoulder'
  | 'forestFloor'
  | 'asphalt'
  | 'concrete'
  | 'wood'
  | 'mud'
  | 'urbanGround';

const MODE_CODES: Record<GroundSurfaceMode, number> = {
  dirt: 0.0,
  gravel: 1.0,
  shoulder: 2.0,
  forestFloor: 3.0,
  asphalt: 4.0,
  concrete: 5.0,
  wood: 6.0,
  mud: 7.0,
  urbanGround: 8.0,
};

/**
 * Multi-scale world-space procedural PBR surface shader plugin for all track & terrain surfaces.
 * Eliminates texture tiling repetition via domain-warped FBM & Voronoi micro-geometry,
 * blends road shoulders organically, and modulates both PBR albedo and roughness in real time.
 */
export class DirtShaderPlugin extends MaterialPluginBase {
  private readonly modeCode: number;
  private enabled = true;

  constructor(material: Material, mode: GroundSurfaceMode) {
    super(material, 'DirtShaderPlugin', 210, { DIRT_DETAIL: false }, true, true);
    this.modeCode = MODE_CODES[mode];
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
            varying float vDirtNormU;
            varying float vDirtNormalY;
            varying float vDirtBlend;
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
            #ifdef UV2
              vDirtNormU = uv2.x;
              vDirtBlend = uv2.y;
            #else
              vDirtNormU = vDirtUv.x;
              vDirtBlend = 1.0;
            #endif
            #ifdef NORMAL
              vDirtNormalY = clamp(vNormalW.y, 0.0, 1.0);
            #else
              vDirtNormalY = 1.0;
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
            varying float vDirtNormU;
            varying float vDirtNormalY;
            varying float vDirtBlend;

            float dirtHash21(vec2 p) {
              p = fract(p * vec2(234.34, 435.345));
              p += dot(p, p + 34.23);
              return fract(p.x * p.y);
            }

            vec2 dirtHash22(vec2 p) {
              vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
              p3 += dot(p3, p3.yzx + 33.33);
              return fract((p3.xx + p3.yz) * p3.zy);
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

            vec3 dirtVoronoi(vec2 x) {
              vec2 n = floor(x);
              vec2 f = fract(x);
              float f1 = 8.0;
              float f2 = 8.0;
              float id = 0.0;
              for (int j = -1; j <= 1; j++) {
                for (int i = -1; i <= 1; i++) {
                  vec2 g = vec2(float(i), float(j));
                  vec2 o = dirtHash22(n + g);
                  vec2 r = g + o - f;
                  float d = length(r);
                  if (d < f1) {
                    f2 = f1;
                    f1 = d;
                    id = o.x;
                  } else if (d < f2) {
                    f2 = d;
                  }
                }
              }
              return vec3(f1, clamp(f2 - f1, 0.0, 1.0), id);
            }

            vec2 getVoronoiSlope(vec2 x) {
              vec2 n = floor(x);
              vec2 f = fract(x);
              float f1 = 8.0;
              vec2 nearestR = vec2(0.0);
              for (int j = -1; j <= 1; j++) {
                for (int i = -1; i <= 1; i++) {
                  vec2 g = vec2(float(i), float(j));
                  vec2 o = dirtHash22(n + g);
                  vec2 r = g + o - f;
                  float d = length(r);
                  if (d < f1) {
                    f1 = d;
                    nearestR = r;
                  }
                }
              }
              return nearestR;
            }

            float computeDirtRoughnessDelta(vec2 wp, float normU, float worldY, float normalY, float mode) {
              float macroPatch = dirtFbm(wp * 0.14);
              if (mode < 0.5) {
                float rutWarp = (macroPatch - 0.5) * 0.07;
                float r1 = exp(-pow((normU - (0.32 + rutWarp)) / 0.095, 2.0));
                float r2 = exp(-pow((normU - (0.68 + rutWarp)) / 0.095, 2.0));
                float rut = clamp(r1 + r2, 0.0, 1.0);
                float edgeDust = smoothstep(0.24, 0.48, abs(normU - 0.5));
                return -rut * 0.18 + edgeDust * 0.1;
              } else if (mode < 1.5) {
                // Gravel: stone crowns smooth (0.56), crevices rough (0.95)
                float stoneCrown = 1.0 - smoothstep(0.0, 0.35, dirtVoronoi(wp * 4.4).x);
                return mix(0.15, -0.24, stoneCrown);
              } else if (mode < 2.5) {
                return 0.08;
              } else if (mode < 3.5) {
                float creekProx = exp(-(pow((wp.x - 141.0) / 38.0, 2.0) * 0.45 + pow((wp.y - 125.0) / 14.0, 2.0)));
                float lowBankWet = 1.0 - smoothstep(0.20, 0.56, worldY);
                float creekWet = max(creekProx * (1.0 - smoothstep(0.15, 0.98, worldY)), lowBankWet * 0.72);
                float wetPuddle = smoothstep(0.55, 0.8, macroPatch) * creekWet;
                return -creekWet * 0.36 - wetPuddle * 0.28 + (1.0 - normalY) * 0.08;
              } else if (mode < 4.5) {
                float t1 = exp(-pow((normU - 0.30) / 0.11, 2.0));
                float t2 = exp(-pow((normU - 0.70) / 0.11, 2.0));
                float worn = clamp(t1 + t2, 0.0, 1.0);
                return -worn * 0.14;
              } else if (mode < 5.5) {
                float worn = exp(-pow((normU - 0.5) / 0.22, 2.0));
                float stain = smoothstep(0.58, 0.85, macroPatch);
                return -worn * 0.1 + stain * 0.14;
              } else if (mode < 6.5) {
                float worn = exp(-pow((normU - 0.5) / 0.26, 2.0));
                float edgeMoss = smoothstep(0.32, 0.49, abs(normU - 0.5));
                return -worn * 0.14 + edgeMoss * 0.12;
              } else if (mode < 7.5) {
                float mudBasin = dirtFbm(wp * 0.42 + vec2(macroPatch * 0.8));
                float wetMud = 1.0 - smoothstep(0.36, 0.62, mudBasin);
                return mix(0.14, -0.62, wetMud);
              } else {
                return 0.06 + (macroPatch - 0.5) * 0.12;
              }
            }
          #endif
        `,
        CUSTOM_FRAGMENT_UPDATE_ALPHA: /* glsl */ `
          #ifdef DIRT_DETAIL
            float fadeNoise = dirtFbm(vDirtWorldPos.xz * 2.2);
            alpha *= clamp(smoothstep(0.0, 1.0, vDirtBlend + (fadeNoise - 0.5) * 0.35), 0.0, 1.0);
            if (abs(uDirtMode.x - 2.0) < 0.5) {
              float sEdge = abs(vDirtNormU - 0.5) * 2.0;
              float sNoise = dirtFbm(vDirtWorldPos.xz * 1.35);
              alpha *= clamp(1.0 - smoothstep(0.32, 0.90, sEdge + (sNoise - 0.5) * 0.42), 0.0, 1.0);
            }
          #endif
        `,
        CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: /* glsl */ `
          #ifdef DIRT_DETAIL
            metallicRoughness.g = clamp(
              metallicRoughness.g + computeDirtRoughnessDelta(
                vDirtWorldPos.xz,
                vDirtNormU,
                vDirtWorldPos.y,
                vDirtNormalY,
                uDirtMode.x
              ),
              0.08,
              0.98
            );
          #endif
        `,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: /* glsl */ `
          #ifdef DIRT_DETAIL
            vec2 wp = vDirtWorldPos.xz;
            float mode = uDirtMode.x;
            float bumpH = 0.0;

            vec2 warp = wp + vec2(dirtNoise(wp * 0.25), dirtNoise(wp * 0.25 + 17.3)) * 1.15;
            float macroPatch = dirtFbm(warp * 0.13);
            float midGrain = dirtFbm(wp * 1.35);
            float microGrit = dirtNoise(wp * 11.5);
            float fineStone = dirtNoise(wp * 26.0);

            if (mode < 0.5) {
              // 0. DIRT: high contrast wheel ruts, ochre-tan dry ridges, washboard ripples, embedded gravel flecks
              float uLat = vDirtNormU;
              float washboard = sin(vDirtUv.y * 14.0) * 0.04;
              float rutWarp = (macroPatch - 0.5) * 0.075 + washboard;
              float r1 = exp(-pow((uLat - (0.31 + rutWarp)) / 0.09, 2.0));
              float r2 = exp(-pow((uLat - (0.69 + rutWarp)) / 0.09, 2.0));
              float racingLine = clamp(r1 + r2, 0.0, 1.0);

              float edgeGravel = smoothstep(0.35, 0.48, abs(uLat - 0.5));
              float dryRidge = 1.0 - racingLine;
              float soilClump = dirtFbm(warp * 1.85);

              vec3 warmSoilMul = mix(vec3(0.68, 0.58, 0.48), vec3(1.26, 1.12, 0.90), soilClump);
              surfaceAlbedo *= warmSoilMul;
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.54, 0.47, 0.41), racingLine * 0.70);
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(1.28, 1.16, 0.96), dryRidge * 0.34 + edgeGravel * 0.28);

              float fleck = smoothstep(0.82, 0.95, fineStone);
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.18, 0.14, 0.10), fleck * 0.45);

              bumpH = soilClump * 0.032 + washboard * 0.02 + fleck * 0.015 - racingLine * 0.012;
            } else if (mode < 1.5) {
              // 1. GRAVEL: analytical Voronoi stone slopes applied directly to normalW, mineral colors, deep crevice AO
              vec3 gCoarse = dirtVoronoi(wp * 4.4 + midGrain * 0.35);
              vec3 gFine = dirtVoronoi(wp * 9.8);
              float stoneMask = smoothstep(0.02, 0.16, gCoarse.y);
              float fineMask = smoothstep(0.02, 0.14, gFine.y);
              float stoneId = mix(gFine.z, gCoarse.z, stoneMask);

              vec3 mineral = vec3(0.48, 0.46, 0.44);
              if (stoneId < 0.25) {
                mineral = vec3(0.30, 0.31, 0.34);
              } else if (stoneId < 0.55) {
                mineral = vec3(0.56, 0.49, 0.41);
              } else if (stoneId > 0.80) {
                mineral = vec3(0.68, 0.66, 0.62);
              }
              mineral *= 0.82 + microGrit * 0.32;
              float gapShadow = mix(0.60, 1.08, stoneMask * 0.65 + fineMask * 0.35);
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * mineral * 1.85, 0.55) * gapShadow;

              vec2 stoneGrad = getVoronoiSlope(wp * 4.4);
              normalW = normalize(normalW + vec3(stoneGrad.x, 0.0, stoneGrad.y) * 0.75);
              bumpH = (stoneMask * 0.68 + fineMask * 0.32) * 0.045;
            } else if (mode < 2.5) {
              // 2. SHOULDER: natural compacted verge soil & pebbles, feathered transparently into forestTerrain via alpha
              float finePeb = smoothstep(0.84, 0.96, fineStone * 0.65 + microGrit * 0.35);
              vec3 shoulderSoil = surfaceAlbedo * mix(vec3(0.74, 0.66, 0.55), vec3(0.90, 0.82, 0.70), midGrain);
              shoulderSoil = mix(shoulderSoil, vec3(0.36, 0.31, 0.25), finePeb * 0.26);
              surfaceAlbedo = shoulderSoil * (0.90 + microGrit * 0.20);
            } else if (mode < 3.5) {
              // 3. FOREST FLOOR (Grass005 base): preserve 2K grass detail while breaking up tiling and blending cliffs & creek mud
              float mossPatch = smoothstep(0.24, 0.72, macroPatch);
              float needlePatch = smoothstep(0.60, 0.88, dirtFbm(wp * 0.38 + vec2(9.2, 4.7)));
              float leafPatch = smoothstep(0.66, 0.90, dirtFbm(wp * 0.75 + vec2(3.4, 8.8)));

              float rockSlope = (1.0 - smoothstep(0.64, 0.84, vDirtNormalY)) * smoothstep(3.5, 5.8, vDirtWorldPos.y);
              vec3 biomeTint = mix(vec3(0.86, 0.91, 0.82), vec3(1.08, 1.05, 0.94), mossPatch);
              surfaceAlbedo *= biomeTint;
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.22, 0.16, 0.09), needlePatch * 0.22);
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.28, 0.19, 0.09), leafPatch * 0.18);

              // Stratified triplanar-style rock layers & strata bands on steep hills
              vec3 rockVor = dirtVoronoi(wp * 1.8 + vDirtWorldPos.y * 0.35);
              float strata = sin(vDirtWorldPos.y * 2.4 + dirtFbm(wp * 0.4) * 1.5) * 0.5 + 0.5;
              float crevice = rockVor.x;
              vec3 cliffRock = mix(vec3(0.34, 0.32, 0.29), vec3(0.52, 0.49, 0.44), strata * 0.6 + crevice * 0.4);
              surfaceAlbedo = mix(surfaceAlbedo, cliffRock * (0.85 + microGrit * 0.24), rockSlope * 0.84);

              float creekProx = exp(-(pow((wp.x - 141.0) / 38.0, 2.0) * 0.45 + pow((wp.y - 125.0) / 14.0, 2.0)));
              float lowBankWet = 1.0 - smoothstep(0.20, 0.56, vDirtWorldPos.y);
              float creekWet = max(creekProx * (1.0 - smoothstep(0.15, 0.98, vDirtWorldPos.y)), lowBankWet * 0.72);
              vec3 creekMud = mix(vec3(0.12, 0.09, 0.06), vec3(0.20, 0.17, 0.13), microGrit);
              surfaceAlbedo = mix(surfaceAlbedo, creekMud, creekWet * 0.80);
              surfaceAlbedo *= 0.94 + midGrain * 0.12;
              bumpH = rockSlope * (strata * 0.12 + crevice * 0.08);
            } else if (mode < 4.5) {
              // 4. ASPHALT: crisp stone aggregate micro-contrast, subtle tire rubber lanes & fine hairline weathering
              float macroTone = dirtFbm(wp * 0.18);
              float microAgg = dirtNoise(wp * 34.0);
              float fineHairline = 1.0 - smoothstep(0.004, 0.016, abs(dirtFbm(wp * 1.9 + vec2(2.4, 8.1)) - 0.5));
              float hairlineMask = fineHairline * smoothstep(0.62, 0.88, macroTone) * 0.28;

              float t1 = exp(-pow((vDirtNormU - 0.30) / 0.11, 2.0));
              float t2 = exp(-pow((vDirtNormU - 0.70) / 0.11, 2.0));
              float rubberTrack = clamp(t1 + t2, 0.0, 1.0) * (0.65 + 0.35 * dirtNoise(wp * 2.2));

              surfaceAlbedo *= mix(vec3(0.92, 0.92, 0.94), vec3(1.10, 1.09, 1.07), macroTone);
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.76, 0.76, 0.78), rubberTrack * 0.36);
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.10, 0.10, 0.11), hairlineMask);
              surfaceAlbedo *= 0.92 + microAgg * 0.16;
              bumpH = microAgg * 0.008 - hairlineMask * 0.025;
            } else if (mode < 5.5) {
              // 5. CONCRETE: world-space slab joints, subtle pour variations, weather stains & hairline cracks
              vec2 slabGrid = wp * 0.34;
              vec2 slabCell = floor(slabGrid);
              vec2 slabLocal = fract(slabGrid);
              float slabRand = dirtHash21(slabCell);
              float joint = max(
                1.0 - smoothstep(0.006, 0.020, min(slabLocal.x, 1.0 - slabLocal.x)),
                1.0 - smoothstep(0.006, 0.020, min(slabLocal.y, 1.0 - slabLocal.y))
              );
              float weatherStain = smoothstep(0.58, 0.86, macroPatch);
              float hairline = 1.0 - smoothstep(0.004, 0.015, abs(dirtFbm(wp * 1.25) - 0.5));
              float hairlineMask = hairline * smoothstep(0.62, 0.88, midGrain);
              float wornCenter = exp(-pow((vDirtNormU - 0.5) / 0.26, 2.0));

              surfaceAlbedo *= mix(0.93, 1.07, slabRand);
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.88, 0.85, 0.79), weatherStain * 0.38);
              surfaceAlbedo = mix(surfaceAlbedo, vec3(0.28, 0.27, 0.26), joint * 0.42 + hairlineMask * 0.22);
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.94, 0.94, 0.96), wornCenter * 0.22);
              surfaceAlbedo *= 0.93 + microGrit * 0.14;
              bumpH = -joint * 0.042 - hairlineMask * 0.022 + microGrit * 0.007;
            } else if (mode < 6.5) {
              // 6. WOOD: sun-bleached deck wheel path, weathered grain aligned with planks, plank grooves & twin wheel boards
              float plankUvY = vDirtUv.y * 12.0;
              float plankCell = floor(plankUvY);
              float plankFrac = fract(plankUvY);
              float seam = smoothstep(0.0, 0.08, plankFrac) * (1.0 - smoothstep(0.92, 1.0, plankFrac));
              float rings = dirtFbm(vec2(vDirtUv.x * 1.2, plankUvY * 1.5));
              float grainStreak = dirtFbm(vec2(vDirtUv.x * 1.2, plankUvY) + wp * 0.1);

              float wheelBoard1 = exp(-pow((vDirtNormU - 0.32) / 0.14, 2.0));
              float wheelBoard2 = exp(-pow((vDirtNormU - 0.68) / 0.14, 2.0));
              float wornPath = clamp(wheelBoard1 + wheelBoard2, 0.0, 1.0);

              vec3 cedarBase = mix(vec3(0.38, 0.25, 0.15), vec3(0.52, 0.36, 0.22), rings);
              surfaceAlbedo = mix(surfaceAlbedo * 0.65, cedarBase * (0.85 + grainStreak * 0.3), seam);
              surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(1.22, 1.18, 1.12), wornPath * 0.42);

              bumpH = -seam * 0.08 + rings * 0.02 + wornPath * 0.01;
            } else if (mode < 7.5) {
              // 7. MUD: churned wet pockets & raised drying clods
              float mudBasin = dirtFbm(wp * 0.42 + vec2(macroPatch * 0.8));
              float wetMud = 1.0 - smoothstep(0.36, 0.62, mudBasin);
              vec3 clod = dirtVoronoi(wp * 4.5);
              float clodRidge = smoothstep(0.03, 0.2, clod.y);

              vec3 dryClay = surfaceAlbedo * mix(0.95, 1.18, clodRidge);
              vec3 wetSilt = vec3(0.11, 0.085, 0.06) * (0.9 + microGrit * 0.2);
              surfaceAlbedo = mix(dryClay, wetSilt, wetMud * 0.85);
              bumpH = clodRidge * (1.0 - wetMud * 0.85) * 0.052;
            } else {
              // 8. URBAN GROUND: anti-tiling multi-scale surface micro-grain respecting lawn/sidewalk vertex colors cleanly
              float macroTone = dirtFbm(wp * 0.16);
              surfaceAlbedo *= mix(vec3(0.88, 0.89, 0.87), vec3(1.10, 1.11, 1.09), macroTone * 0.65 + midGrain * 0.35);
              surfaceAlbedo *= 0.92 + microGrit * 0.16;
            }

            // Screen-space surface-gradient bump perturbation (executed uniformly outside branches)
            vec3 dPosX = dFdx(vPositionW);
            vec3 dPosY = dFdy(vPositionW);
            float dBx = dFdx(bumpH);
            float dBy = dFdy(bumpH);
            vec3 r1 = cross(dPosY, normalW);
            vec3 r2 = cross(normalW, dPosX);
            float det = dot(dPosX, r1);
            if (abs(det) > 1e-6 && (abs(dBx) + abs(dBy)) > 1e-6) {
              vec3 surfGrad = sign(det) * (dBx * r1 + dBy * r2);
              vec3 perturbed = abs(det) * normalW - surfGrad;
              if (dot(perturbed, perturbed) > 1e-8) {
                normalW = normalize(perturbed);
              }
            }
          #endif
        `,
      };
    }

    return null;
  }
}
