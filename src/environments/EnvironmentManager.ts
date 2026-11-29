import { AbstractMesh, Scene, ShadowGenerator, Vector3 } from '@babylonjs/core';
import { AssetManager } from '../core/AssetManager';
import { buildForestTerrain, TerrainVisuals } from './TerrainGenerator';
import { buildForestVegetation, type TreeLodRuntimeStats, VegetationResult } from './VegetationGenerator';
import { EnvironmentEffects } from './EnvironmentEffects';
import type { WindSample } from './WindSystem';
import type { PuddleSplashEvent } from './WaterSystem';
import { CityEnvironmentManager } from './CityEnvironmentManager';
import { SchoolEnvironmentManager } from './SchoolEnvironmentManager';
import { createSharedEnvironmentRig } from './SharedEnvironmentRig';
import { buildTrackVisuals, BuiltTrackVisuals } from '../tracks/TrackMeshBuilder';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { GraphicsQuality, ObstacleCollider, PlayableEnvironmentId } from '../types/game';

export interface EnvironmentBuildProfile {
  environmentId: PlayableEnvironmentId | 'desert';
  quality: GraphicsQuality;
  trackGenerationMs: number;
  trackSpatialIndexMs: number;
  terrainMs: number;
  trackMeshMs: number;
  vegetationGenerationMs: number;
  grassPlacementMs: number;
  grassMeshBuildMs: number;
  waterMs: number;
  effectsMs: number;
  totalEnvironmentInitMs: number;
  treeCount?: number;
  treeLodStats?: TreeLodRuntimeStats;
}

export interface ActiveEnvironment {
  colliders: ObstacleCollider[];
  startLights: BuiltTrackVisuals['startLights'];
  effects: EnvironmentEffects;
  profile?: EnvironmentBuildProfile;
  update: (
    dt: number,
    elapsedSec: number,
    focusPos: Vector3,
    cameraPos: Vector3,
    vehicles: ReadonlyArray<{ x: number; y: number; z: number; speed: number; grounded: boolean }>,
  ) => { wind: WindSample; splashes: PuddleSplashEvent[] };
  setGarageDepthOfField?: (enabled: boolean) => void;
  registerWaterReflectors?: (meshes: ReadonlyArray<AbstractMesh>) => void;
  unregisterWaterReflectors?: (meshes: ReadonlyArray<AbstractMesh>) => void;
  dispose: () => void;
}

export class EnvironmentManager {
  private cityManager = new CityEnvironmentManager();
  private schoolManager = new SchoolEnvironmentManager();

  public buildEnvironment(
    environmentId: PlayableEnvironmentId | 'desert',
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

    const tInitStart = performance.now();
    const sunDirFromSky = new Vector3(-0.45, -0.78, -0.42).normalize();
    const sunDirToSky = sunDirFromSky.scale(-1);
    const isCascade = environmentId === 'cascade';
    assets.setAtmospherePreset('forest', sunDirToSky, isCascade ? 'cascade' : 'forest');

    const rig = createSharedEnvironmentRig(scene, {
      preset: 'forest',
      sunDirFromSky,
      quality,
      isSoftwareGl,
    });
    const shadowGenerator = rig.shadowGenerator;

    const renderQuality: GraphicsQuality = isSoftwareGl ? 'low' : quality;
    const sharedWind = assets.sharedWind;
    const sharedCloudShadow = assets.sharedCloudShadow;
    sharedCloudShadow.lowQuality = isSoftwareGl || renderQuality === 'low';

    const tTerrainStart = performance.now();
    const terrain: TerrainVisuals = buildForestTerrain(
      track,
      scene,
      assets,
      renderQuality,
      sharedCloudShadow,
    );
    const terrainMs = performance.now() - tTerrainStart;

    const tTrackMeshStart = performance.now();
    const trackVisuals: BuiltTrackVisuals = buildTrackVisuals(
      track,
      scene,
      assets,
      shadowGenerator,
      renderQuality,
      sharedCloudShadow,
    );
    const trackMeshMs = performance.now() - tTrackMeshStart;

    const tVegStart = performance.now();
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
    const vegetationGenerationMs = vegetation.buildDurationMs ?? (performance.now() - tVegStart);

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
      'clear',
      [terrain.terrainMesh, ...trackVisuals.bridgeMeshes, ...vegetation.treeMeshes],
    );

    const profile: EnvironmentBuildProfile = {
      environmentId,
      quality: renderQuality,
      trackGenerationMs: track.generationStats.trackMs,
      trackSpatialIndexMs: track.generationStats.spatialIndexMs,
      terrainMs,
      trackMeshMs,
      vegetationGenerationMs,
      grassPlacementMs: effects.grass.placementDurationMs,
      grassMeshBuildMs: effects.grass.meshBuildDurationMs,
      waterMs: effects.water.buildDurationMs,
      effectsMs: effects.buildDurationMs,
      totalEnvironmentInitMs: performance.now() - tInitStart,
      treeCount: vegetation.treeCount,
      treeLodStats: vegetation.getLodStats(),
    };

    const env: ActiveEnvironment = {
      colliders: vegetation.colliders,
      startLights: trackVisuals.startLights,
      effects,
      profile,
      update: (dt, elapsedSec, focusPos, cameraPos, vehicles) => {
        if (vegetation.update(cameraPos)) {
          profile.treeLodStats = vegetation.getLodStats();
        }
        const res = effects.update(dt, elapsedSec, focusPos, cameraPos, vehicles);
        rig.update(focusPos, res.cloudShadow);
        return { wind: res.wind, splashes: res.splashes };
      },
      setGarageDepthOfField: rig.setGarageDepthOfField,
      registerWaterReflectors: (meshes) => effects.registerWaterReflectors(meshes),
      unregisterWaterReflectors: (meshes) => effects.unregisterWaterReflectors(meshes),
      dispose: () => {
        effects.dispose();
        vegetation.dispose();
        trackVisuals.dispose();
        terrain.dispose();
        rig.dispose();
      },
    };

    return { env, shadowGenerator };
  }
}
