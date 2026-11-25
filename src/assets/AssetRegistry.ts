import type { BaseTexture, Material, Mesh, ParticleSystem } from '@babylonjs/core';

export type AssetCategory = 'geometry' | 'material' | 'texture' | 'effect' | 'model';

export interface AssetDescriptor<TParams = Record<string, unknown>> {
  id: string;
  category: AssetCategory;
  variant?: string;
  quality?: string;
  seed?: number;
  lodLevel?: number;
  params?: TParams;
  shared?: boolean;
  pinned?: boolean;
  sceneTag?: string;
}

export interface AssetMetadata {
  key: string;
  id: string;
  category: AssetCategory;
  variant: string;
  quality: string;
  seed: number;
  lodLevel: number;
  shared: boolean;
  pinned: boolean;
  sceneTag?: string;
  refCount: number;
  createdAt: number;
  accessCount: number;
}

export interface RegisteredAssetEntry<T = unknown> {
  meta: AssetMetadata;
  resource: T;
  disposer?: (resource: T) => void;
}

export interface AssetRegistryStats {
  totalRegistered: number;
  cacheHits: number;
  cacheMisses: number;
  disposedCount: number;
  byCategory: Record<AssetCategory, number>;
}

export type AssetFactory<T, TParams = Record<string, unknown>> = (
  descriptor: AssetDescriptor<TParams>,
) => T | { resource: T; disposer?: (resource: T) => void };

export type ModelLoaderHook<T = unknown, TParams = Record<string, unknown>> = (
  descriptor: AssetDescriptor<TParams>,
) => T | Promise<T>;

function canonicalizeParams(params?: unknown): string {
  if (params === undefined || params === null) return '';
  if (typeof params !== 'object') return String(params);
  if (Array.isArray(params)) {
    return `[${params.map((v) => canonicalizeParams(v)).join(',')}]`;
  }
  const obj = params as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const k of keys) {
    const val = obj[k];
    if (val === undefined) continue;
    pairs.push(`${k}:${canonicalizeParams(val)}`);
  }
  return `{${pairs.join(',')}}`;
}

export function buildAssetKey<TParams = Record<string, unknown>>(
  descriptor: AssetDescriptor<TParams>,
): string {
  const variant = descriptor.variant ?? 'default';
  const quality = descriptor.quality ?? 'default';
  const seed = descriptor.seed ?? 0;
  const lod = descriptor.lodLevel ?? 0;
  const paramSig = canonicalizeParams(descriptor.params);
  return `${descriptor.category}:${descriptor.id}:v=${variant}:q=${quality}:s=${seed}:lod=${lod}${paramSig ? `:p=${paramSig}` : ''}`;
}

function defaultDisposeResource(resource: unknown, category: AssetCategory): void {
  if (!resource || typeof resource !== 'object') return;
  if (category === 'effect') {
    const ps = resource as ParticleSystem & { dispose?: (disposeTexture?: boolean) => void };
    if (typeof ps.dispose === 'function') {
      ps.dispose(false);
    }
    return;
  }
  const disposable = resource as {
    isDisposed?: () => boolean;
    dispose?: (doNotRecurse?: boolean, disposeMaterialAndTextures?: boolean) => void;
  };
  if (typeof disposable.isDisposed === 'function' && disposable.isDisposed()) {
    return;
  }
  if (category === 'geometry') {
    const mesh = resource as Mesh;
    if (typeof mesh.dispose === 'function') {
      mesh.dispose(false, false);
    }
    return;
  }
  if (category === 'material') {
    const mat = resource as Material;
    if (typeof mat.dispose === 'function') {
      mat.dispose(true, false);
    }
    return;
  }
  if (category === 'texture') {
    const tex = resource as BaseTexture;
    if (typeof tex.dispose === 'function') {
      tex.dispose();
    }
    return;
  }
  if (typeof disposable.dispose === 'function') {
    disposable.dispose();
  }
}

export class AssetRegistry {
  private entries = new Map<string, RegisteredAssetEntry<unknown>>();
  private factories = new Map<string, AssetFactory<unknown, unknown>>();
  private modelHooks = new Map<string, ModelLoaderHook<unknown, unknown>>();
  private cacheHits = 0;
  private cacheMisses = 0;
  private disposedCount = 0;

  public registerFactory<T, TParams = Record<string, unknown>>(
    category: AssetCategory,
    id: string,
    factory: AssetFactory<T, TParams>,
  ): void {
    this.factories.set(`${category}:${id}`, factory as AssetFactory<unknown, unknown>);
  }

  public hasFactory(category: AssetCategory, id: string): boolean {
    return this.factories.has(`${category}:${id}`);
  }

  public registerModelHook<T, TParams = Record<string, unknown>>(
    id: string,
    loader: ModelLoaderHook<T, TParams>,
  ): void {
    this.modelHooks.set(id, loader as ModelLoaderHook<unknown, unknown>);
  }

  public has(descriptorOrKey: AssetDescriptor | string): boolean {
    const key = typeof descriptorOrKey === 'string' ? descriptorOrKey : buildAssetKey(descriptorOrKey);
    return this.entries.has(key);
  }

  public get<T>(descriptorOrKey: AssetDescriptor | string): T | undefined {
    const key = typeof descriptorOrKey === 'string' ? descriptorOrKey : buildAssetKey(descriptorOrKey);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    entry.meta.accessCount++;
    this.cacheHits++;
    return entry.resource as T;
  }

  public getMetadata(descriptorOrKey: AssetDescriptor | string): AssetMetadata | undefined {
    const key = typeof descriptorOrKey === 'string' ? descriptorOrKey : buildAssetKey(descriptorOrKey);
    const entry = this.entries.get(key);
    return entry ? { ...entry.meta } : undefined;
  }

  public registerExisting<T>(
    descriptor: AssetDescriptor,
    resource: T,
    disposer?: (resource: T) => void,
    initialRefCount = 1,
  ): { key: string; resource: T } {
    const key = buildAssetKey(descriptor);
    const existing = this.entries.get(key);
    if (existing) {
      existing.meta.refCount += Math.max(0, initialRefCount);
      existing.meta.accessCount++;
      this.cacheHits++;
      return { key, resource: existing.resource as T };
    }

    this.entries.set(key, {
      meta: {
        key,
        id: descriptor.id,
        category: descriptor.category,
        variant: descriptor.variant ?? 'default',
        quality: descriptor.quality ?? 'default',
        seed: descriptor.seed ?? 0,
        lodLevel: descriptor.lodLevel ?? 0,
        shared: descriptor.shared ?? true,
        pinned: descriptor.pinned ?? false,
        sceneTag: descriptor.sceneTag,
        refCount: Math.max(0, initialRefCount),
        createdAt: Date.now(),
        accessCount: 1,
      },
      resource,
      disposer: disposer as ((r: unknown) => void) | undefined,
    });
    return { key, resource };
  }

  public acquire<T, TParams = Record<string, unknown>>(
    descriptor: AssetDescriptor<TParams>,
    inlineFactory?: AssetFactory<T, TParams>,
  ): { key: string; resource: T; cacheHit: boolean } {
    const key = buildAssetKey(descriptor);
    const existing = this.entries.get(key);
    if (existing) {
      existing.meta.refCount++;
      existing.meta.accessCount++;
      if (descriptor.pinned) {
        existing.meta.pinned = true;
      }
      this.cacheHits++;
      return { key, resource: existing.resource as T, cacheHit: true };
    }

    const factory =
      (inlineFactory as AssetFactory<unknown, unknown> | undefined) ??
      this.factories.get(`${descriptor.category}:${descriptor.id}`);
    if (!factory) {
      throw new Error(`No factory registered for asset "${descriptor.category}:${descriptor.id}"`);
    }

    this.cacheMisses++;
    const produced = factory(descriptor as AssetDescriptor<unknown>);
    let resource: T;
    let disposer: ((r: T) => void) | undefined;
    if (
      produced &&
      typeof produced === 'object' &&
      'resource' in produced &&
      Object.keys(produced).every((k) => k === 'resource' || k === 'disposer')
    ) {
      const wrapped = produced as { resource: T; disposer?: (r: T) => void };
      resource = wrapped.resource;
      disposer = wrapped.disposer;
    } else {
      resource = produced as T;
    }

    this.entries.set(key, {
      meta: {
        key,
        id: descriptor.id,
        category: descriptor.category,
        variant: descriptor.variant ?? 'default',
        quality: descriptor.quality ?? 'default',
        seed: descriptor.seed ?? 0,
        lodLevel: descriptor.lodLevel ?? 0,
        shared: descriptor.shared ?? true,
        pinned: descriptor.pinned ?? false,
        sceneTag: descriptor.sceneTag,
        refCount: 1,
        createdAt: Date.now(),
        accessCount: 1,
      },
      resource,
      disposer: disposer as ((r: unknown) => void) | undefined,
    });

    return { key, resource, cacheHit: false };
  }

  public getOrCreate<T, TParams = Record<string, unknown>>(
    descriptor: AssetDescriptor<TParams>,
    inlineFactory?: AssetFactory<T, TParams>,
  ): T {
    return this.acquire(descriptor, inlineFactory).resource;
  }

  public async acquireModelAsync<T, TParams = Record<string, unknown>>(
    descriptor: Omit<AssetDescriptor<TParams>, 'category'>,
  ): Promise<{ key: string; resource: T; cacheHit: boolean }> {
    const fullDesc: AssetDescriptor<TParams> = { ...descriptor, category: 'model' };
    const key = buildAssetKey(fullDesc);
    const existing = this.entries.get(key);
    if (existing) {
      existing.meta.refCount++;
      existing.meta.accessCount++;
      this.cacheHits++;
      return { key, resource: existing.resource as T, cacheHit: true };
    }
    const hook = this.modelHooks.get(fullDesc.id);
    if (!hook) {
      throw new Error(`No model importer hook registered for model "${fullDesc.id}"`);
    }
    this.cacheMisses++;
    const resource = (await hook(fullDesc as AssetDescriptor<any>)) as T;
    this.registerExisting(fullDesc as AssetDescriptor<any>, resource, undefined, 1);
    return { key, resource, cacheHit: false };
  }

  public pin(descriptorOrKey: AssetDescriptor | string, pinned = true): boolean {
    const key = typeof descriptorOrKey === 'string' ? descriptorOrKey : buildAssetKey(descriptorOrKey);
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.meta.pinned = pinned;
    return true;
  }

  public release(descriptorOrKey: AssetDescriptor | string, disposeIfZero = false): boolean {
    const key = typeof descriptorOrKey === 'string' ? descriptorOrKey : buildAssetKey(descriptorOrKey);
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (entry.meta.refCount > 0) {
      entry.meta.refCount--;
    }
    if (disposeIfZero && entry.meta.refCount <= 0 && !entry.meta.pinned) {
      this.disposeEntry(key, entry);
      return true;
    }
    return false;
  }

  public disposeUnused(): number {
    let freed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.meta.refCount <= 0 && !entry.meta.pinned) {
        this.disposeEntry(key, entry);
        freed++;
      }
    }
    return freed;
  }

  public disposeBySceneTag(sceneTag: string, force = false): number {
    let freed = 0;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.meta.sceneTag !== sceneTag) continue;
      if (!force && (entry.meta.pinned || entry.meta.refCount > 1)) {
        if (entry.meta.refCount > 0) entry.meta.refCount--;
        continue;
      }
      this.disposeEntry(key, entry);
      freed++;
    }
    return freed;
  }

  public disposeAll(): number {
    let freed = 0;
    // Dispose effects & geometries first, then materials, then textures so shared textures are last
    const order: AssetCategory[] = ['effect', 'model', 'geometry', 'material', 'texture'];
    for (const cat of order) {
      for (const [key, entry] of Array.from(this.entries.entries())) {
        if (entry.meta.category === cat) {
          this.disposeEntry(key, entry);
          freed++;
        }
      }
    }
    return freed;
  }

  private disposeEntry(key: string, entry: RegisteredAssetEntry<unknown>): void {
    this.entries.delete(key);
    this.disposedCount++;
    try {
      if (entry.disposer) {
        entry.disposer(entry.resource);
      } else {
        defaultDisposeResource(entry.resource, entry.meta.category);
      }
    } catch {
      // ignore defensive double-dispose
    }
  }

  public listByCategory(category?: AssetCategory): AssetMetadata[] {
    const out: AssetMetadata[] = [];
    for (const entry of this.entries.values()) {
      if (!category || entry.meta.category === category) {
        out.push({ ...entry.meta });
      }
    }
    return out;
  }

  public getStats(): AssetRegistryStats {
    const byCategory: Record<AssetCategory, number> = {
      geometry: 0,
      material: 0,
      texture: 0,
      effect: 0,
      model: 0,
    };
    for (const entry of this.entries.values()) {
      byCategory[entry.meta.category]++;
    }
    return {
      totalRegistered: this.entries.size,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      disposedCount: this.disposedCount,
      byCategory,
    };
  }
}
