import { WebGPUEngine } from '@babylonjs/core';
import type { GraphicsQuality } from '../types/game';

export type LoadingStageId =
  | 'checking'
  | 'engine'
  | 'compute'
  | 'assets'
  | 'world'
  | 'shaders'
  | 'racers'
  | 'ready';

export interface LoadingProgress {
  stage: LoadingStageId;
  progress: number; // 0..100
  label: string;
}

export type WebGPUFailureReason =
  | 'insecure-context'
  | 'no-navigator-gpu'
  | 'no-adapter'
  | 'device-failed'
  | 'engine-failed';

export interface WebGPUFailureInfo {
  supported: false;
  reason: WebGPUFailureReason;
  title: string;
  message: string;
  details?: string;
}

export class WebGPUUnsupportedError extends Error {
  public readonly info: WebGPUFailureInfo;

  constructor(info: WebGPUFailureInfo) {
    super(info.message);
    this.name = 'WebGPUUnsupportedError';
    this.info = info;
  }
}

export const LOADING_STAGES: ReadonlyArray<{
  id: LoadingStageId;
  minProgress: number;
  maxProgress: number;
  label: string;
}> = [
  { id: 'checking', minProgress: 4, maxProgress: 12, label: 'Checking WebGPU device support' },
  { id: 'engine', minProgress: 14, maxProgress: 28, label: 'Initializing WebGPU graphics device' },
  { id: 'compute', minProgress: 30, maxProgress: 38, label: 'Preparing GPU compute pipelines' },
  { id: 'assets', minProgress: 40, maxProgress: 56, label: 'Generating procedural PBR textures' },
  { id: 'world', minProgress: 58, maxProgress: 74, label: 'Building track, terrain & foliage' },
  { id: 'shaders', minProgress: 76, maxProgress: 90, label: 'Compiling WGSL shaders & shadows' },
  { id: 'racers', minProgress: 92, maxProgress: 98, label: 'Tuning RC suspension & grid' },
  { id: 'ready', minProgress: 100, maxProgress: 100, label: 'Track ready' },
];

export function computeStageProgress(stage: LoadingStageId, fraction = 1): number {
  const entry = LOADING_STAGES.find((s) => s.id === stage);
  if (!entry) return 0;
  const t = Math.max(0, Math.min(1, fraction));
  return Math.round(entry.minProgress + (entry.maxProgress - entry.minProgress) * t);
}

export function classifyWebGPUFailure(
  err: unknown,
  env?: { hasNavigatorGpu?: boolean; isSecureContext?: boolean },
): WebGPUFailureInfo {
  const isSecureContext =
    env?.isSecureContext ?? (typeof window === 'undefined' ? true : Boolean(window.isSecureContext));
  const hasNavigatorGpu =
    env?.hasNavigatorGpu ?? (typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu));

  const rawMsg =
    err instanceof Error ? err.message : typeof err === 'string' ? err : err ? String(err) : '';

  if (!isSecureContext) {
    return {
      supported: false,
      reason: 'insecure-context',
      title: 'WebGPU Requires a Secure Context',
      message:
        'RC Rush uses WebGPU exclusively and requires HTTPS or localhost to access your graphics adapter.',
      details: rawMsg || undefined,
    };
  }

  if (!hasNavigatorGpu) {
    return {
      supported: false,
      reason: 'no-navigator-gpu',
      title: 'WebGPU Not Available in This Browser',
      message:
        'This game runs exclusively on WebGPU (no WebGL fallback). Open RC Rush in an up-to-date Chromium, Edge, Firefox, or Safari browser with WebGPU enabled.',
      details: rawMsg || undefined,
    };
  }

  if (/adapter|no suitable gpu|not supported/i.test(rawMsg)) {
    return {
      supported: false,
      reason: 'no-adapter',
      title: 'No Compatible WebGPU Adapter Found',
      message:
        'Your browser could not acquire a WebGPU hardware adapter. Check that hardware acceleration is enabled in browser settings and GPU drivers are current.',
      details: rawMsg || undefined,
    };
  }

  if (/device|lost|validation/i.test(rawMsg)) {
    return {
      supported: false,
      reason: 'device-failed',
      title: 'WebGPU Device Initialization Failed',
      message:
        'The browser found a GPU adapter but could not create a WebGPU device for this tab. Close extra GPU-heavy tabs or reload to retry.',
      details: rawMsg || undefined,
    };
  }

  return {
    supported: false,
    reason: 'engine-failed',
    title: 'WebGPU Engine Startup Failed',
    message:
      'RC Rush could not initialize its WebGPU rendering pipeline. Ensure WebGPU is enabled and retry.',
    details: rawMsg || undefined,
  };
}

/**
 * Creates and asynchronously initializes Babylon.js WebGPUEngine as the sole 3D rendering backend.
 * Throws WebGPUUnsupportedError on unsupported browsers or initialization failure (never falls back to WebGL).
 */
export async function createExclusiveWebGPUEngine(
  canvas: HTMLCanvasElement,
  quality: GraphicsQuality,
  onProgress?: (progress: LoadingProgress) => void,
): Promise<WebGPUEngine> {
  onProgress?.({
    stage: 'checking',
    progress: computeStageProgress('checking', 0.4),
    label: 'Checking WebGPU device support',
  });

  const isSecure = typeof window === 'undefined' ? true : Boolean(window.isSecureContext);
  const hasNavGpu = typeof navigator !== 'undefined' && Boolean((navigator as { gpu?: unknown }).gpu);
  if (!isSecure || !hasNavGpu) {
    throw new WebGPUUnsupportedError(
      classifyWebGPUFailure(null, { hasNavigatorGpu: hasNavGpu, isSecureContext: isSecure }),
    );
  }

  let supported = false;
  try {
    supported = await WebGPUEngine.IsSupportedAsync;
  } catch (err) {
    throw new WebGPUUnsupportedError(
      classifyWebGPUFailure(err, { hasNavigatorGpu: hasNavGpu, isSecureContext: isSecure }),
    );
  }

  if (!supported) {
    throw new WebGPUUnsupportedError(
      classifyWebGPUFailure(new Error('WebGPU adapter not supported'), {
        hasNavigatorGpu: hasNavGpu,
        isSecureContext: isSecure,
      }),
    );
  }

  onProgress?.({
    stage: 'engine',
    progress: computeStageProgress('engine', 0.25),
    label: 'Requesting high-performance WebGPU adapter',
  });

  let engine: WebGPUEngine | null = null;
  try {
    engine = new WebGPUEngine(canvas, {
      antialias: quality !== 'low',
      stencil: true,
      powerPreference: 'high-performance',
      adaptToDeviceRatio: false,
      enableGPUDebugMarkers: false,
    });

    onProgress?.({
      stage: 'engine',
      progress: computeStageProgress('engine', 0.65),
      label: 'Initializing WebGPU device & WGSL compiler',
    });

    await engine.initAsync();

    if (!engine.isWebGPU) {
      throw new Error('Initialized engine did not activate WebGPU backend');
    }

    onProgress?.({
      stage: 'engine',
      progress: computeStageProgress('engine', 1),
      label: 'WebGPU engine active',
    });

    return engine;
  } catch (err) {
    if (engine) {
      try {
        engine.dispose();
      } catch {
        // ignore partial engine cleanup failure
      }
    }
    throw new WebGPUUnsupportedError(
      classifyWebGPUFailure(err, { hasNavigatorGpu: hasNavGpu, isSecureContext: isSecure }),
    );
  }
}
