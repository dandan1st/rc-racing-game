import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import type { LoadingProgress, WebGPUFailureInfo } from '../core/WebGPURuntime';

interface LoadingScreenProps {
  loading: LoadingProgress;
  visible: boolean;
  failure: WebGPUFailureInfo | null;
  onRetry: () => void;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({
  loading,
  visible,
  failure,
  onRetry,
}) => {
  if (!visible && !failure) return null;

  if (failure) {
    return (
      <div
        data-testid="webgpu-error-screen"
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#090e0b] px-6 py-8 text-slate-100"
      >
        <div
          className="absolute inset-0 pointer-events-none opacity-40"
          style={{
            background:
              'radial-gradient(circle at 50% 28%, rgba(245,158,11,0.16), transparent 62%)',
          }}
        />
        <div className="relative w-full max-w-lg rounded-2xl border border-amber-500/30 bg-[#101813] p-7 md:p-8 shadow-2xl">
          <div className="flex items-center gap-3.5 mb-5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-400">
                WebGPU Required
              </div>
              <h1 className="font-display text-2xl font-bold text-white leading-tight">
                {failure.title}
              </h1>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed mb-5">{failure.message}</p>

          <div className="rounded-xl border border-white/10 bg-[#0b110d] p-4 mb-6 text-xs text-slate-300 space-y-2">
            <div className="font-semibold text-slate-200 uppercase tracking-wider text-[11px]">
              How to enable WebGPU
            </div>
            <ul className="space-y-1.5 text-slate-400 list-disc pl-4">
              <li>Use Chrome 113+, Edge 113+, Safari 26+, or Firefox with WebGPU enabled.</li>
              <li>Enable hardware / graphics acceleration in browser system settings.</li>
              <li>Load the app over HTTPS or localhost so browser GPU APIs remain unlocked.</li>
            </ul>
            {failure.details && (
              <p className="pt-2 border-t border-white/10 font-mono-tabular text-[11px] text-amber-300/90 break-words">
                {failure.details}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onRetry}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 font-display text-sm font-bold uppercase tracking-wider text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
          >
            <RotateCw className="h-4 w-4" />
            Retry WebGPU Initialization
          </button>
        </div>
      </div>
    );
  }

  const pct = Math.max(0, Math.min(100, Math.round(loading.progress)));
  const isDone = loading.stage === 'ready' && pct >= 100;

  return (
    <div
      data-testid="loading-screen"
      className={`fixed inset-0 z-40 flex flex-col items-center justify-center bg-[#090e0b] px-6 transition-opacity duration-500 ${
        isDone ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(245,158,11,0.12) 0%, rgba(16,32,22,0.45) 42%, rgba(9,14,11,1) 80%)',
        }}
      />

      <div className="relative z-10 flex w-full max-w-md flex-col items-center text-center">
        {/* RC Rush Hexagon Emblem */}
        <div className="relative mb-6 flex items-center justify-center">
          <svg viewBox="0 0 64 64" className="h-20 w-20" aria-hidden="true">
            <polygon
              points="32,3 59,18 59,46 32,61 5,46 5,18"
              fill="#111a14"
              stroke="#f59e0b"
              strokeWidth="2.5"
            />
            <circle cx="32" cy="32" r="16" fill="none" stroke="#1e293b" strokeWidth="4" />
            <circle
              cx="32"
              cy="32"
              r="16"
              fill="none"
              stroke="#f59e0b"
              strokeWidth="4"
              strokeDasharray="24 76"
              className="origin-center animate-spin"
              style={{ animationDuration: '1.6s' }}
            />
            <path d="M22 36 L34 20 L31 30 L42 28 L29 44 L32 34 Z" fill="#f8fafc" />
          </svg>
        </div>

        <div className="text-[11px] font-semibold uppercase tracking-[0.28em] text-amber-400 mb-1.5">
          1:10 Scale Off-Road Circuit
        </div>
        <h1 className="font-display text-5xl font-bold tracking-tight text-white mb-2">
          RC RUSH
        </h1>
        <p className="text-xs text-slate-400 mb-8 max-w-xs">
          Preparing procedural woodland tracks, PBR terrain, and physics grid.
        </p>

        {/* Real Staged Progress Bar */}
        <div className="w-full rounded-xl border border-white/10 bg-[#111914] p-4 shadow-xl">
          <div className="flex items-center justify-between gap-4 text-xs mb-2.5">
            <span className="font-medium text-slate-200 truncate" data-testid="loading-stage-label">
              {loading.label}
            </span>
            <span
              className="font-mono-tabular font-semibold text-amber-400 shrink-0"
              data-testid="loading-percent"
            >
              {pct}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-300 transition-[width] duration-300 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
