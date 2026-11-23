import React, { useMemo } from 'react';
import { Camera, Pause, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { SURFACE_PHYSICS } from '../tracks/TrackConfig';
import type { RaceHUDData, VehicleInput } from '../types/game';

interface RaceHUDProps {
  hud: RaceHUDData;
  minimapPath: Array<{ x: number; z: number }>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  muted: boolean;
  showTouchControls: boolean;
  onPause: () => void;
  onRestartResetVehicle: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onTouchInput: (input: Partial<VehicleInput>) => void;
}

export function formatRaceTime(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const hundredths = Math.floor((ms % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export const RaceHUD: React.FC<RaceHUDProps> = ({
  hud,
  minimapPath,
  bounds,
  muted,
  showTouchControls,
  onPause,
  onRestartResetVehicle,
  onCycleCamera,
  onToggleMute,
  onTouchInput,
}) => {
  // Precompute SVG minimap path string
  const minimapData = useMemo(() => {
    const pad = 16;
    const spanX = Math.max(1, bounds.maxX - bounds.minX);
    const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
    const scale = 104 / Math.max(spanX, spanZ);
    const offsetX = (132 - spanX * scale) * 0.5;
    const offsetY = (132 - spanZ * scale) * 0.5;

    const toSvg = (x: number, z: number) => ({
      sx: offsetX + (x - bounds.minX) * scale,
      sy: 132 - (offsetY + (z - bounds.minZ) * scale),
    });

    const d =
      minimapPath
        .map((p, idx) => {
          const { sx, sy } = toSvg(p.x, p.z);
          return `${idx === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
        })
        .join(' ') + ' Z';

    void pad;
    return { d, toSvg };
  }, [minimapPath, bounds]);

  const surfaceLabel = hud.airborne ? 'Airborne' : SURFACE_PHYSICS[hud.surface].label;
  const cameraLabel =
    hud.cameraMode === 'chase'
      ? 'Chase'
      : hud.cameraMode === 'close'
        ? 'Close'
        : 'Broadcast';

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-4 md:p-6">
      {/* Top Perimeter Row */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left Cluster: Position, Lap, Timers */}
        <div className="rounded-xl border border-white/12 bg-[#0b120e]/82 px-4 py-3 flex items-center gap-5 shadow-lg">
          <div>
            <div className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">
              Pos
            </div>
            <div className="font-display font-bold text-3xl leading-none text-white font-mono-tabular">
              {hud.position}
              <span className="text-base text-slate-400 font-normal">/{hud.totalRacers}</span>
            </div>
          </div>

          <div className="h-9 w-px bg-white/12" aria-hidden="true" />

          <div>
            <div className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">
              Lap
            </div>
            <div className="font-display font-bold text-3xl leading-none text-amber-400 font-mono-tabular">
              {hud.lap}
              <span className="text-base text-slate-400 font-normal">/{hud.totalLaps}</span>
            </div>
          </div>

          <div className="h-9 w-px bg-white/12" aria-hidden="true" />

          <div className="min-w-[105px]">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Race</span>
              <span className="font-mono-tabular text-white font-semibold">
                {formatRaceTime(hud.raceTimeMs)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
              <span>Best</span>
              <span className="font-mono-tabular text-emerald-300">
                {hud.bestLapMs !== null ? formatRaceTime(hud.bestLapMs) : '--:--.--'}
              </span>
            </div>
          </div>
        </div>

        {/* Top-Right Cluster: Quick Controls + Live Minimap */}
        <div className="flex flex-col items-end gap-2.5">
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              aria-label={`Change camera (${cameraLabel})`}
              title="Camera [C]"
              className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-white/15 bg-[#0b120e]/85 text-xs font-medium text-slate-200 hover:border-amber-400/60 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">{cameraLabel}</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onRestartResetVehicle();
              }}
              aria-label="Reset vehicle to track"
              title="Reset Vehicle [R]"
              className="flex items-center justify-center w-9 h-9 rounded-lg border border-white/15 bg-[#0b120e]/85 text-slate-200 hover:border-amber-400/60 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              title="Mute [M]"
              className="flex items-center justify-center w-9 h-9 rounded-lg border border-white/15 bg-[#0b120e]/85 text-slate-200 hover:border-amber-400/60 cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onPause();
              }}
              aria-label="Pause race"
              title="Pause [Esc / P]"
              className="flex items-center justify-center w-9 h-9 rounded-lg border border-white/15 bg-[#0b120e]/85 text-slate-200 hover:border-amber-400/60 cursor-pointer"
            >
              <Pause className="w-4 h-4" />
            </button>
          </div>

          {/* Live Track Minimap */}
          <div className="hidden sm:block rounded-xl border border-white/12 bg-[#0b120e]/78 p-1.5 shadow-lg">
            <svg width="132" height="132" viewBox="0 0 132 132" aria-label="Track minimap">
              <path
                d={minimapData.d}
                fill="none"
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="5"
                strokeLinejoin="round"
              />
              <path
                d={minimapData.d}
                fill="none"
                stroke="rgba(245,158,11,0.55)"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              {hud.racers.map((r) => {
                const { sx, sy } = minimapData.toSvg(r.x, r.z);
                return (
                  <circle
                    key={r.id}
                    cx={sx}
                    cy={sy}
                    r={r.isPlayer ? 4.5 : 3.2}
                    fill={r.color}
                    stroke={r.isPlayer ? '#ffffff' : '#0b120e'}
                    strokeWidth={r.isPlayer ? 1.8 : 1}
                  />
                );
              })}
            </svg>
          </div>
        </div>
      </div>

      {/* Transient Center Announcements (Countdown / Lap / Checkpoint / Wrong Way) */}
      <div className="flex flex-col items-center justify-center pointer-events-none">
        {hud.phase === 'countdown' && (
          <div className="font-display font-bold text-7xl md:text-8xl text-amber-400 hud-text-stroke tracking-wider">
            {hud.countdownValue > 0 ? hud.countdownValue : 'GO!'}
          </div>
        )}

        {hud.phase === 'racing' && hud.wrongWay && (
          <div className="px-5 py-2 rounded-lg bg-red-600/90 border border-red-300 text-white font-display font-bold text-xl tracking-wider shadow-lg">
            WRONG WAY — TURN AROUND
          </div>
        )}

        {hud.phase === 'racing' && !hud.wrongWay && hud.lapBanner && (
          <div className="font-display font-bold text-4xl text-white hud-text-stroke">
            {hud.lapBanner}
          </div>
        )}

        {hud.phase === 'racing' && !hud.wrongWay && !hud.lapBanner && hud.checkpointBanner && (
          <div className="font-display font-semibold text-lg text-amber-300 hud-text-stroke tracking-wider uppercase">
            {hud.checkpointBanner}
          </div>
        )}
      </div>

      {/* Bottom Perimeter Row */}
      <div className="flex items-end justify-between gap-4">
        {/* Bottom-Left: Touch Steering (mobile/optional) OR quiet keybind reminder */}
        {showTouchControls ? (
          <div className="pointer-events-auto flex items-center gap-2.5">
            <button
              type="button"
              onPointerDown={() => onTouchInput({ steer: -1 })}
              onPointerUp={() => onTouchInput({ steer: 0 })}
              onPointerLeave={() => onTouchInput({ steer: 0 })}
              className="w-16 h-16 rounded-xl border border-white/25 bg-[#0b120e]/85 text-white font-display font-bold text-xl active:bg-amber-500 active:text-slate-950"
            >
              L
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchInput({ steer: 1 })}
              onPointerUp={() => onTouchInput({ steer: 0 })}
              onPointerLeave={() => onTouchInput({ steer: 0 })}
              className="w-16 h-16 rounded-xl border border-white/25 bg-[#0b120e]/85 text-white font-display font-bold text-xl active:bg-amber-500 active:text-slate-950"
            >
              R
            </button>
          </div>
        ) : (
          <div className="hidden md:block text-[11px] text-slate-300/80 hud-text-stroke">
            WASD Drive · Space Drift · C Camera · R Reset
          </div>
        )}

        {/* Bottom-Right: Speedometer + Surface + Optional Touch Pedals */}
        <div className="flex items-end gap-3">
          {showTouchControls && (
            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onPointerDown={() => onTouchInput({ brake: 1 })}
                onPointerUp={() => onTouchInput({ brake: 0 })}
                onPointerLeave={() => onTouchInput({ brake: 0 })}
                className="w-16 h-14 rounded-xl border border-red-400/40 bg-[#1a0d0d]/85 text-red-200 font-display font-bold text-xs"
              >
                BRAKE
              </button>
              <button
                type="button"
                onPointerDown={() => onTouchInput({ throttle: 1 })}
                onPointerUp={() => onTouchInput({ throttle: 0 })}
                onPointerLeave={() => onTouchInput({ throttle: 0 })}
                className="w-20 h-16 rounded-xl border border-amber-400/50 bg-amber-500/85 text-slate-950 font-display font-bold text-sm"
              >
                GAS
              </button>
            </div>
          )}

          <div className="rounded-xl border border-white/12 bg-[#0b120e]/84 px-4 py-3 min-w-[162px] shadow-lg">
            <div className="flex items-baseline justify-end gap-1.5">
              <span className="font-display font-bold text-4xl leading-none text-white font-mono-tabular">
                {hud.speedKmh}
              </span>
              <span className="text-xs font-semibold text-slate-400">KM/H</span>
            </div>

            {/* Motor RPM / Power Bar */}
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden my-2">
              <div
                className="h-full bg-amber-400 transition-all duration-75"
                style={{ width: `${Math.round(hud.rpmRatio * 100)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">{surfaceLabel}</span>
              {hud.drifting && (
                <span className="font-display font-bold text-amber-400 tracking-wider">DRIFT</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
