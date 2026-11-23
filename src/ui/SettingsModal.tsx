import React from 'react';
import type { Difficulty, GameSettings, GraphicsQuality } from '../types/game';

interface SettingsModalProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onChange,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-md rounded-xl border border-white/15 bg-[#0e1511] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-2xl font-bold text-white">Game Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-white/15 text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            Done
          </button>
        </div>

        <div className="space-y-5">
          {/* AI Difficulty */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">
              Opponent Difficulty
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['easy', 'normal', 'hard'] as Difficulty[]).map((diff) => {
                const active = settings.difficulty === diff;
                return (
                  <button
                    key={diff}
                    type="button"
                    onClick={() => onChange({ ...settings, difficulty: diff })}
                    className={`py-2 rounded-lg border text-xs font-semibold capitalize cursor-pointer transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                        : 'border-white/12 bg-[#141e18] text-slate-300 hover:border-white/30'
                    }`}
                  >
                    {diff}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sound Volume & Mute */}
          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <label htmlFor="volume-slider" className="font-semibold text-slate-300">
                Master Volume
              </label>
              <span className="font-mono-tabular text-amber-300">
                {settings.muted ? 'Muted' : `${Math.round(settings.masterVolume * 100)}%`}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <input
                id="volume-slider"
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.masterVolume * 100)}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    masterVolume: Number(e.target.value) / 100,
                    muted: false,
                  })
                }
                className="flex-1 accent-amber-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => onChange({ ...settings, muted: !settings.muted })}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                  settings.muted
                    ? 'border-red-400/50 bg-red-500/15 text-red-300'
                    : 'border-white/15 bg-[#141e18] text-slate-200'
                }`}
              >
                {settings.muted ? 'Unmute' : 'Mute'}
              </button>
            </div>
          </div>

          {/* Graphics Quality */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">
              Graphics Quality
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['low', 'medium', 'high', 'ultra'] as GraphicsQuality[]).map((q) => {
                const active = settings.graphicsQuality === q;
                return (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onChange({ ...settings, graphicsQuality: q })}
                    className={`py-2 rounded-lg border text-xs font-semibold capitalize cursor-pointer transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                        : 'border-white/12 bg-[#141e18] text-slate-300 hover:border-white/30'
                    }`}
                  >
                    {q}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Touch Controls Toggle */}
          <div className="flex items-center justify-between pt-2 border-t border-white/10">
            <div>
              <div className="text-xs font-semibold text-slate-200">On-Screen Touch Controls</div>
              <div className="text-[11px] text-slate-400">
                Display steering and pedal buttons for touchscreens
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onChange({ ...settings, showTouchControls: !settings.showTouchControls })
              }
              className={`px-3.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                settings.showTouchControls
                  ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                  : 'border-white/15 bg-[#141e18] text-slate-300'
              }`}
            >
              {settings.showTouchControls ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
