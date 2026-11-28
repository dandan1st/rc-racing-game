import React, { useState } from 'react';
import { Play, Sliders, Volume2, VolumeX, Wrench, Map as MapIcon, Lock } from 'lucide-react';
import { ENVIRONMENT_CATALOG, VEHICLE_SPECS } from '../tracks/TrackConfig';
import type {
  GameSettings,
  PaintOption,
  PlayableEnvironmentId,
  VehicleArchetypeId,
} from '../types/game';

interface MainMenuProps {
  selectedArchetype: VehicleArchetypeId;
  selectedPaint: PaintOption;
  settings: GameSettings;
  selectedEnvironment: PlayableEnvironmentId;
  onSelectEnvironment: (envId: PlayableEnvironmentId) => void;
  onStartRace: () => void;
  onOpenGarage: () => void;
  onOpenSettings: () => void;
  onToggleMute: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  selectedArchetype,
  selectedPaint,
  settings,
  selectedEnvironment,
  onSelectEnvironment,
  onStartRace,
  onOpenGarage,
  onOpenSettings,
  onToggleMute,
}) => {
  const [tracksModalOpen, setTracksModalOpen] = useState(false);
  const spec = VEHICLE_SPECS[selectedArchetype];

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between">
      {/* Left-third directional scrim so title & controls stay crisp over live 3D flyover */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(90deg, rgba(9,14,11,0.92) 0%, rgba(9,14,11,0.68) 38%, rgba(9,14,11,0.12) 72%, rgba(9,14,11,0.0) 100%)',
        }}
      />

      {/* Top right quiet audio quick toggle */}
      <div className="relative z-10 flex items-center justify-end p-6">
        <button
          type="button"
          onClick={onToggleMute}
          aria-label={settings.muted ? 'Unmute audio' : 'Mute audio'}
          className="pointer-events-auto flex items-center justify-center w-11 h-11 rounded-lg border border-white/15 bg-[#0e1511]/85 text-slate-200 hover:border-amber-400/60 hover:text-amber-300 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          {settings.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
      </div>

      {/* Main Left-Third Title Lockup & Menu Actions */}
      <div className="relative z-10 px-8 md:px-14 my-auto max-w-xl">
        {/* Custom Inline SVG Emblem + Wordmark */}
        <div className="flex items-center gap-4 mb-5">
          <svg
            viewBox="0 0 64 64"
            className="w-14 h-14 shrink-0"
            aria-hidden="true"
          >
            <polygon
              points="32,3 59,18 59,46 32,61 5,46 5,18"
              fill="#111a14"
              stroke="#f59e0b"
              strokeWidth="2.5"
            />
            <circle cx="32" cy="32" r="16" fill="none" stroke="#334155" strokeWidth="4" />
            <circle cx="32" cy="32" r="16" fill="none" stroke="#f59e0b" strokeWidth="4" strokeDasharray="12 7" />
            <path d="M22 36 L34 20 L31 30 L42 28 L29 44 L32 34 Z" fill="#f8fafc" />
          </svg>
          <div>
            <div className="text-xs font-medium tracking-[0.22em] text-amber-400 uppercase">
              {selectedEnvironment === 'city'
                ? 'Level 03 · Metro Mini Prix'
                : selectedEnvironment === 'school'
                  ? 'Level 04 · Campus Courtyard'
                  : selectedEnvironment === 'cascade'
                    ? 'Level 05 · Cascade Creek'
                    : 'Level 01 · Forest Rush'}
            </div>
            <h1 className="font-display text-5xl md:text-6xl font-bold tracking-tight text-white leading-none">
              RC RUSH
            </h1>
          </div>
        </div>

        <p className="text-slate-300 text-sm md:text-base leading-relaxed mb-7 max-w-md">
          Scale 1:10 brushless RC racing across winding woodland dirt, timber bridges, stream splashes, and double jumps.
        </p>

        {/* Active Car Summary Line (unboxed clean metadata) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 mb-6">
          <span
            className="inline-block w-3 h-3 rounded-sm border border-white/30"
            style={{ backgroundColor: selectedPaint.primaryHex }}
            aria-hidden="true"
          />
          <span className="font-semibold text-white">{spec.name}</span>
          <span aria-hidden="true" className="text-slate-500">·</span>
          <span>{selectedPaint.name}</span>
          <span aria-hidden="true" className="text-slate-500">·</span>
          <span className="capitalize">{settings.difficulty} AI</span>
        </div>

        {/* Primary & Secondary Menu Actions */}
        <div className="flex flex-col gap-3 max-w-xs pointer-events-auto">
          <button
            type="button"
            data-start="true"
            onClick={onStartRace}
            className="flex items-center justify-center gap-3 px-6 py-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 font-display font-bold text-lg tracking-wide transition-all cursor-pointer shadow-lg focus-visible:outline-2 focus-visible:outline-white whitespace-nowrap"
          >
            <Play className="w-5 h-5 fill-current" />
            Start Race
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onOpenGarage}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141e18]/90 border border-white/15 hover:border-amber-400/60 text-slate-100 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Wrench className="w-4 h-4 text-amber-400" />
              Garage
            </button>

            <button
              type="button"
              onClick={() => setTracksModalOpen(true)}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141e18]/90 border border-white/15 hover:border-amber-400/60 text-slate-100 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <MapIcon className="w-4 h-4 text-amber-400" />
              Circuits
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#141e18]/80 border border-white/12 hover:border-white/30 text-slate-200 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sliders className="w-4 h-4 text-slate-400" />
            Settings & Difficulty
          </button>
        </div>
      </div>

      {/* Bottom Safe-Margin Control Hint Line */}
      <div className="relative z-10 px-8 md:px-14 pb-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
        <div>
          W / Up Accelerate · S / Down Brake &amp; Reverse · A / D Steer · Space Handbrake · C Camera · R Reset · Esc Pause
        </div>
        <div className="text-slate-500">Press Enter or Space to start</div>
      </div>

      {/* Circuit Selection Modal (Forest Rush active + Desert/City/School future expansion) */}
      {tracksModalOpen && (
        <div className="fixed inset-0 z-30 pointer-events-auto flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-white/15 bg-[#0e1511] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="font-display text-2xl font-bold text-white">Racing Circuits</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select an environment. Additional circuits unlock in future updates.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTracksModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-white/15 text-sm text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ENVIRONMENT_CATALOG.map((env) => {
                const isSelected = selectedEnvironment === env.id;
                return (
                  <button
                    key={env.id}
                    type="button"
                    disabled={env.locked}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (
                        !env.locked &&
                        (env.id === 'forest' ||
                          env.id === 'city' ||
                          env.id === 'school' ||
                          env.id === 'cascade')
                      ) {
                        onSelectEnvironment(env.id as PlayableEnvironmentId);
                      }
                    }}
                    className={`text-left rounded-lg border p-4 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400 ${
                      env.locked
                        ? 'border-white/10 bg-[#131b16]/60 opacity-65 cursor-not-allowed'
                        : isSelected
                        ? 'border-amber-400 bg-[#212f24] ring-2 ring-amber-400/50 cursor-pointer'
                        : 'border-white/15 bg-[#16231b] hover:border-amber-400/50 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-display font-bold text-base text-white">{env.name}</span>
                      {env.locked ? (
                        <span className="flex items-center gap-1 text-xs text-slate-400">
                          <Lock className="w-3.5 h-3.5" /> Coming Soon
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-amber-400">
                          {isSelected ? 'Selected' : 'Unlocked'} · {env.laps} Laps
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed mb-2">{env.subtitle}</p>
                    <div className="text-[11px] text-slate-400">{env.surfaceLabel}</div>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setTracksModalOpen(false);
                  onStartRace();
                }}
                className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm cursor-pointer"
              >
                Start Race ({selectedEnvironment === 'city' ? 'Metro Mini Prix' : selectedEnvironment === 'school' ? 'Campus Courtyard' : selectedEnvironment === 'cascade' ? 'Cascade Creek' : 'Forest Rush'})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
