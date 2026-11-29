import {
  Material,
  Matrix,
  Mesh,
  Scene,
  ShadowGenerator,
  TransformNode,
  VertexData,
} from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';
import type { AssetRegistry } from './AssetRegistry';
import {
  createAngularGranitePrototype,
  createBroadleafLod2CanopyPrototype,
  createBroadleafTrunkPrototype,
  createBroadleafVolumetricClusterPrototype,
  createCobblePrototype,
  createConiferLod2CanopyPrototype,
  createConiferTrunkPrototype,
  createConiferVolumetricWhorlPrototype,
  createFernPrototype,
  createFoliage001TuftGeometry,
  createFracturedSedimentaryPrototype,
  createGrassClusterGeometry,
  createGroundPlantPrototype,
  createRiverStonePrototype,
  createSculptedClodOrPebble,
  createShrubPrototype,
  createTreeStumpPrototype,
  createWeatheredBoulderPrototype,
} from './geometry/NatureGeometryBuilders';
import {
  createBridgeCrossBracePrototype,
  createBridgeDeckPrototype,
  createBridgePilingPrototype,
  createBridgePostPrototype,
  createBridgeRailPrototype,
  createBrokenBranchPrototype,
  createCampusCornicePrototype,
  createCampusHallPrototype,
  createCampusHippedRoofPrototype,
  createChevronSignPrototype,
  createCityCrownPrototype,
  createCityLampBulbPrototype,
  createCityLampPolePrototype,
  createCityPodiumPrototype,
  createCityTowerPrototype,
  createCurbPrototype,
  createExposedRootPrototype,
  createFallenLogPrototype,
  createFencePostPrototype,
  createFenceRailPrototype,
  createFlagPennantPrototype,
  createFlagPolePrototype,
  createGantryFootingPrototype,
  createGantryHeaderPrototype,
  createGantryPillarPrototype,
  createGuardrailPrototype,
  createSponsorBoardPrototype,
  createTireBarrierPrototype,
  createTrafficConePrototype,
  createTunnelArchPrototype,
} from './geometry/TrackStructureGeometryBuilders';

export type GeometryCategoryGroup =
  | 'trees'
  | 'vegetation'
  | 'rocks'
  | 'infrastructure'
  | 'structures'
  | 'groundDetails';

export type GeometryAssetId =
  // 1. Trees
  | 'tree:pineTrunk'
  | 'tree:spruceTrunk'
  | 'tree:broadleafTrunk'
  | 'tree:pineBoughLow'
  | 'tree:pineBoughMid'
  | 'tree:pineBoughTop'
  | 'tree:spruceBough'
  | 'tree:broadleafCrown'
  | 'tree:broadleafCrownWarm'
  | 'tree:pineLod2Canopy'
  | 'tree:spruceLod2Canopy'
  | 'tree:broadleafLod2Canopy'
  // 2. Vegetation
  | 'veg:shrub'
  | 'veg:fern'
  | 'veg:grassTuft0'
  | 'veg:grassTuft1'
  | 'veg:grassTuft2'
  | 'veg:foliage001Tuft0'
  | 'veg:foliage001Tuft1'
  | 'veg:foliage001Tuft2'
  | 'veg:groundPlant'
  // 3. Rocks
  | 'rock:angularGranite'
  | 'rock:riverStone'
  | 'rock:sedimentary'
  | 'rock:weatheredBoulder'
  | 'rock:cobble'
  // 4. Racing Infrastructure
  | 'infra:fencePost'
  | 'infra:fenceRail'
  | 'infra:guardrail'
  | 'infra:tireBarrier'
  | 'infra:trafficCone'
  | 'infra:curb'
  | 'infra:chevronSign'
  | 'infra:sponsorBoard'
  | 'infra:gantryPillar'
  | 'infra:gantryHeader'
  | 'infra:gantryFooting'
  | 'infra:flagPole'
  | 'infra:flagPennant'
  // 5. Structures
  | 'struct:bridgeDeck'
  | 'struct:bridgePiling'
  | 'struct:bridgePost'
  | 'struct:bridgeRail'
  | 'struct:bridgeCrossBrace'
  | 'struct:tunnelArch'
  | 'struct:cityTower'
  | 'struct:cityPodium'
  | 'struct:cityCrown'
  | 'struct:cityLampPole'
  | 'struct:cityLampBulb'
  | 'struct:campusHall'
  | 'struct:campusCornice'
  | 'struct:campusHippedRoof'
  // 6. Ground Details
  | 'detail:exposedRoot'
  | 'detail:fallenLog'
  | 'detail:brokenBranch'
  | 'detail:treeStump'
  | 'detail:pebble'
  | 'detail:soilClod'
  | 'detail:debris';

export const ALL_GEOMETRY_ASSET_IDS: ReadonlyArray<GeometryAssetId> = [
  'tree:pineTrunk',
  'tree:spruceTrunk',
  'tree:broadleafTrunk',
  'tree:pineBoughLow',
  'tree:pineBoughMid',
  'tree:pineBoughTop',
  'tree:spruceBough',
  'tree:broadleafCrown',
  'tree:broadleafCrownWarm',
  'tree:pineLod2Canopy',
  'tree:spruceLod2Canopy',
  'tree:broadleafLod2Canopy',
  'veg:shrub',
  'veg:fern',
  'veg:grassTuft0',
  'veg:grassTuft1',
  'veg:grassTuft2',
  'veg:foliage001Tuft0',
  'veg:foliage001Tuft1',
  'veg:foliage001Tuft2',
  'veg:groundPlant',
  'rock:angularGranite',
  'rock:riverStone',
  'rock:sedimentary',
  'rock:weatheredBoulder',
  'rock:cobble',
  'infra:fencePost',
  'infra:fenceRail',
  'infra:guardrail',
  'infra:tireBarrier',
  'infra:trafficCone',
  'infra:curb',
  'infra:chevronSign',
  'infra:sponsorBoard',
  'infra:gantryPillar',
  'infra:gantryHeader',
  'infra:gantryFooting',
  'infra:flagPole',
  'infra:flagPennant',
  'struct:bridgeDeck',
  'struct:bridgePiling',
  'struct:bridgePost',
  'struct:bridgeRail',
  'struct:bridgeCrossBrace',
  'struct:tunnelArch',
  'struct:cityTower',
  'struct:cityPodium',
  'struct:cityCrown',
  'struct:cityLampPole',
  'struct:cityLampBulb',
  'struct:campusHall',
  'struct:campusCornice',
  'struct:campusHippedRoof',
  'detail:exposedRoot',
  'detail:fallenLog',
  'detail:brokenBranch',
  'detail:treeStump',
  'detail:pebble',
  'detail:soilClod',
  'detail:debris',
];

export interface GeometryRequestOptions {
  variant?: string;
  quality?: GraphicsQuality;
  seed?: number;
  lodLevel?: number;
  params?: Record<string, unknown>;
  pinned?: boolean;
}

export interface ThinInstanceBatchOptions {
  castShadow?: boolean;
  shadowGenerator?: ShadowGenerator | null;
  receiveShadows?: boolean;
  isPickable?: boolean;
  colorBuffer?: Float32Array;
}

export class ProceduralGeometryLibrary {
  private readonly vertexDataCache = new WeakMap<Mesh, VertexData>();

  constructor(
    private readonly scene: Scene,
    private readonly registry: AssetRegistry,
    private readonly isSoftwareGl: boolean,
  ) {
    this.registerAllFactories();
  }

  private resolveDetail(quality: string, lodLevel: number): {
    lodLevel: 0 | 1 | 2;
    lowDetail: boolean;
    subdiv: number;
    tess: number;
    boughArms: number;
  } {
    const clampedLod: 0 | 1 | 2 = lodLevel >= 2 ? 2 : lodLevel === 1 ? 1 : 0;
    const lowDetail =
      this.isSoftwareGl || quality === 'low' || clampedLod >= 1;
    const subdiv =
      clampedLod >= 1
        ? 0
        : !lowDetail && (quality === 'high' || quality === 'ultra')
          ? 2
          : 1;
    const tess = clampedLod >= 2 ? 4 : clampedLod === 1 ? 5 : lowDetail ? 6 : 10;
    const boughArms = clampedLod >= 2 ? 3 : clampedLod === 1 ? 4 : lowDetail ? 5 : 6;
    return { lodLevel: clampedLod, lowDetail, subdiv, tess, boughArms };
  }

  private registerAllFactories(): void {
    const reg = <TParams = Record<string, unknown>>(
      id: GeometryAssetId,
      builder: (
        meshName: string,
        seed: number,
        detail: ReturnType<ProceduralGeometryLibrary['resolveDetail']>,
        params: TParams,
      ) => Mesh,
    ) => {
      this.registry.registerFactory<Mesh, TParams>('geometry', id, (desc) => {
        const quality = desc.quality ?? (this.isSoftwareGl ? 'low' : 'high');
        const lod = desc.lodLevel ?? 0;
        const seed = desc.seed ?? 101;
        const detail = this.resolveDetail(quality, lod);
        const safeName = `geom_${id.replace(':', '_')}_${desc.variant ?? 'def'}_l${lod}_s${seed}`;
        const mesh = builder(safeName, seed, detail, (desc.params ?? {}) as TParams);
        mesh.isVisible = false;
        return mesh;
      });
    };

    // 1. Trees
    reg('tree:pineTrunk', (n, seed, d) =>
      createConiferTrunkPrototype(n, 8.8, 0.42, this.scene, seed, d.lowDetail, d.lodLevel, 'pine'),
    );
    reg('tree:spruceTrunk', (n, seed, d) =>
      createConiferTrunkPrototype(n, 7.4, 0.36, this.scene, seed, d.lowDetail, d.lodLevel, 'spruce'),
    );
    reg('tree:broadleafTrunk', (n, seed, d) =>
      createBroadleafTrunkPrototype(n, this.scene, seed, d.lowDetail, d.lodLevel),
    );
    reg('tree:pineBoughLow', (n, seed, d) =>
      createConiferVolumetricWhorlPrototype(
        n,
        3.2,
        1.05,
        0.48,
        d.lodLevel >= 1 ? 4 : d.boughArms + 1,
        this.scene,
        seed,
        d.subdiv,
      ),
    );
    reg('tree:pineBoughMid', (n, seed, d) =>
      createConiferVolumetricWhorlPrototype(
        n,
        2.45,
        0.92,
        0.38,
        d.lodLevel >= 1 ? 4 : d.boughArms,
        this.scene,
        seed,
        d.subdiv,
      ),
    );
    reg('tree:pineBoughTop', (n, seed, d) =>
      createConiferVolumetricWhorlPrototype(
        n,
        1.55,
        0.85,
        0.26,
        d.lodLevel >= 1 ? 4 : 5,
        this.scene,
        seed,
        d.lodLevel >= 1 ? 0 : 1,
      ),
    );
    reg('tree:spruceBough', (n, seed, d) =>
      createConiferVolumetricWhorlPrototype(
        n,
        2.75,
        1.0,
        0.58,
        d.lodLevel >= 1 ? 4 : d.boughArms + 1,
        this.scene,
        seed,
        d.subdiv,
      ),
    );
    reg('tree:broadleafCrown', (n, seed, d) =>
      createBroadleafVolumetricClusterPrototype(n, 2.15, this.scene, seed, d.subdiv),
    );
    reg('tree:broadleafCrownWarm', (n, seed, d) =>
      createBroadleafVolumetricClusterPrototype(n, 2.05, this.scene, seed, d.subdiv),
    );
    reg('tree:pineLod2Canopy', (n, seed) =>
      createConiferLod2CanopyPrototype(n, 'pine', this.scene, seed),
    );
    reg('tree:spruceLod2Canopy', (n, seed) =>
      createConiferLod2CanopyPrototype(n, 'spruce', this.scene, seed),
    );
    reg('tree:broadleafLod2Canopy', (n, seed) =>
      createBroadleafLod2CanopyPrototype(n, this.scene, seed),
    );

    // 2. Vegetation
    reg('veg:shrub', (n, seed, d) =>
      createShrubPrototype(n, this.scene, seed, d.lodLevel >= 1 ? 0 : d.lowDetail ? 1 : 2),
    );
    reg('veg:fern', (n, seed, d) =>
      createFernPrototype(n, this.scene, d.lowDetail ? 3 : 5, seed),
    );
    reg('veg:grassTuft0', (n, _seed, d) =>
      createGrassClusterGeometry(n, this.scene, 0, d.lowDetail ? 2 : 3),
    );
    reg('veg:grassTuft1', (n, _seed, d) =>
      createGrassClusterGeometry(n, this.scene, 1, d.lowDetail ? 2 : 3),
    );
    reg('veg:grassTuft2', (n, _seed, d) =>
      createGrassClusterGeometry(n, this.scene, 2, d.lowDetail ? 2 : 3),
    );
    reg('veg:foliage001Tuft0', (n, _seed, d) =>
      createFoliage001TuftGeometry(n, this.scene, 0, d.lowDetail ? 2 : 3),
    );
    reg('veg:foliage001Tuft1', (n, _seed, d) =>
      createFoliage001TuftGeometry(n, this.scene, 1, d.lowDetail ? 2 : 3),
    );
    reg('veg:foliage001Tuft2', (n, _seed, d) =>
      createFoliage001TuftGeometry(n, this.scene, 2, d.lowDetail ? 2 : 3),
    );
    reg('veg:groundPlant', (n, seed) =>
      createGroundPlantPrototype(n, this.scene, seed),
    );

    // 3. Rocks
    reg('rock:angularGranite', (n, seed, d) =>
      createAngularGranitePrototype(n, this.scene, seed, d.subdiv),
    );
    reg('rock:riverStone', (n, seed, d) =>
      createRiverStonePrototype(n, this.scene, seed, d.subdiv),
    );
    reg('rock:sedimentary', (n, seed, d) =>
      createFracturedSedimentaryPrototype(n, this.scene, seed, d.lowDetail ? 2 : 3),
    );
    reg('rock:weatheredBoulder', (n, seed, d) =>
      createWeatheredBoulderPrototype(n, this.scene, seed, d.lowDetail ? 2 : 3),
    );
    reg('rock:cobble', (n, seed, d) =>
      createCobblePrototype(n, this.scene, seed, d.lowDetail ? 1 : 2),
    );

    // 4. Racing Infrastructure
    reg('infra:fencePost', (n, _seed, d) =>
      createFencePostPrototype(n, this.scene, d.tess),
    );
    reg('infra:fenceRail', (n) => createFenceRailPrototype(n, this.scene));
    reg<{ length?: number }>('infra:guardrail', (n, _s, _d, p) =>
      createGuardrailPrototype(n, this.scene, p.length ?? 4.0),
    );
    reg('infra:tireBarrier', (n, _s, d) =>
      createTireBarrierPrototype(n, this.scene, d.lowDetail ? 10 : 14),
    );
    reg('infra:trafficCone', (n, _s, d) =>
      createTrafficConePrototype(n, this.scene, d.tess),
    );
    reg<{ width?: number; height?: number; depth?: number }>('infra:curb', (n, _s, _d, p) =>
      createCurbPrototype(n, this.scene, p.width ?? 0.68, p.height ?? 0.15, p.depth ?? 2.02),
    );
    reg('infra:chevronSign', (n) => createChevronSignPrototype(n, this.scene));
    reg('infra:sponsorBoard', (n) => createSponsorBoardPrototype(n, this.scene));
    reg<{ height?: number }>('infra:gantryPillar', (n, _s, _d, p) =>
      createGantryPillarPrototype(n, this.scene, p.height ?? 4.7),
    );
    reg<{ width?: number }>('infra:gantryHeader', (n, _s, _d, p) =>
      createGantryHeaderPrototype(n, this.scene, p.width ?? 10.6),
    );
    reg('infra:gantryFooting', (n) => createGantryFootingPrototype(n, this.scene));
    reg<{ height?: number }>('infra:flagPole', (n, _s, d, p) =>
      createFlagPolePrototype(n, this.scene, d.tess, p.height ?? 3.1),
    );
    reg('infra:flagPennant', (n) => createFlagPennantPrototype(n, this.scene));

    // 5. Structures
    reg<{ width?: number; height?: number; depth?: number }>('struct:bridgeDeck', (n, _s, _d, p) =>
      createBridgeDeckPrototype(n, this.scene, p.width ?? 1.0, p.height ?? 0.44, p.depth ?? 2.08),
    );
    reg('struct:bridgePiling', (n, _s, d) =>
      createBridgePilingPrototype(n, this.scene, d.tess),
    );
    reg('struct:bridgePost', (n) => createBridgePostPrototype(n, this.scene));
    reg('struct:bridgeRail', (n) => createBridgeRailPrototype(n, this.scene));
    reg<{ width?: number }>('struct:bridgeCrossBrace', (n, _s, _d, p) =>
      createBridgeCrossBracePrototype(n, this.scene, p.width ?? 1.0),
    );
    reg<{ innerRadius?: number; wallThickness?: number; length?: number }>(
      'struct:tunnelArch',
      (n, _s, d, p) =>
        createTunnelArchPrototype(
          n,
          this.scene,
          p.innerRadius ?? 5.4,
          p.wallThickness ?? 0.65,
          p.length ?? 6.0,
          d.lowDetail ? 8 : 12,
        ),
    );
    reg('struct:cityTower', (n) => createCityTowerPrototype(n, this.scene));
    reg('struct:cityPodium', (n) => createCityPodiumPrototype(n, this.scene));
    reg('struct:cityCrown', (n) => createCityCrownPrototype(n, this.scene));
    reg('struct:cityLampPole', (n, _s, d) => createCityLampPolePrototype(n, this.scene, d.tess));
    reg('struct:cityLampBulb', (n) => createCityLampBulbPrototype(n, this.scene));
    reg('struct:campusHall', (n) => createCampusHallPrototype(n, this.scene));
    reg('struct:campusCornice', (n) => createCampusCornicePrototype(n, this.scene));
    reg('struct:campusHippedRoof', (n) => createCampusHippedRoofPrototype(n, this.scene));

    // 6. Ground Details
    reg('detail:exposedRoot', (n, seed, d) =>
      createExposedRootPrototype(n, this.scene, seed, d.lowDetail ? 5 : 7),
    );
    reg('detail:fallenLog', (n, seed, d) =>
      createFallenLogPrototype(n, this.scene, seed, d.lowDetail ? 6 : 8),
    );
    reg('detail:brokenBranch', (n, seed, d) =>
      createBrokenBranchPrototype(n, this.scene, seed, d.lowDetail ? 5 : 6),
    );
    reg('detail:treeStump', (n, seed, d) =>
      createTreeStumpPrototype(n, this.scene, seed, d.lowDetail),
    );
    reg('detail:pebble', (n, seed) =>
      createSculptedClodOrPebble(n, this.scene, 0.11, 0.52, seed, 1),
    );
    reg('detail:soilClod', (n, seed) =>
      createSculptedClodOrPebble(n, this.scene, 0.12, 0.45, seed, 1),
    );
    reg('detail:debris', (n, seed) =>
      createSculptedClodOrPebble(n, this.scene, 0.16, 0.36, seed + 17, 1),
    );
  }

  public getGeometry(
    id: GeometryAssetId,
    opts: GeometryRequestOptions = {},
  ): Mesh {
    const quality = opts.quality ?? (this.isSoftwareGl ? 'low' : 'high');
    return this.registry.getOrCreate<Mesh>({
      category: 'geometry',
      id,
      variant: opts.variant ?? 'default',
      quality,
      seed: opts.seed ?? 101,
      lodLevel: opts.lodLevel ?? 0,
      params: opts.params,
      pinned: opts.pinned ?? true,
    });
  }

  public createInstanceMesh(
    sourceProto: Mesh,
    name: string,
    material: Material,
    parent: TransformNode,
    transforms: ReadonlyArray<Matrix>,
    options: ThinInstanceBatchOptions = {},
  ): Mesh | null {
    if (transforms.length === 0) return null;

    // Extract VertexData once per prototype and apply to a fresh Mesh so each thinInstance batch
    // owns an isolated Geometry (world0..3 / color attributes cannot collide across batches).
    let vd = this.vertexDataCache.get(sourceProto);
    if (!vd) {
      vd = VertexData.ExtractFromMesh(sourceProto);
      this.vertexDataCache.set(sourceProto, vd);
    }

    const container = new Mesh(name, this.scene);
    vd.applyToMesh(container, false);
    container.parent = parent;
    container.material = material;
    container.isVisible = true;
    container.isPickable = options.isPickable ?? false;
    container.receiveShadows = options.receiveShadows ?? true;

    const matrixBuffer = new Float32Array(transforms.length * 16);
    for (let i = 0; i < transforms.length; i++) {
      transforms[i].copyToArray(matrixBuffer, i * 16);
    }
    container.thinInstanceSetBuffer('matrix', matrixBuffer, 16, true);
    if (options.colorBuffer && options.colorBuffer.length === transforms.length * 4) {
      container.thinInstanceSetBuffer('color', options.colorBuffer, 4, true);
    }
    container.thinInstanceRefreshBoundingInfo(false);

    if (options.castShadow && options.shadowGenerator && !this.isSoftwareGl) {
      options.shadowGenerator.addShadowCaster(container, false);
    }

    return container;
  }

  public listGeometryIds(): ReadonlyArray<GeometryAssetId> {
    return ALL_GEOMETRY_ASSET_IDS;
  }
}
