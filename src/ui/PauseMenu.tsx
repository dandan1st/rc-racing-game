import React from 'react';
import { Home, Play, RotateCcw, Sliders } from 'lucide-react';

interface PauseMenuProps {
  onResume: () => void;
  onRestart: () => void;
  onOpenSettings: () => void;
  onMainMenu: () => void;
}

export const PauseMenu: React.FC<PauseMenuProps> = ({
  onResume,
  onRestart,
  onOpenSettings,
  onMainMenu,
}) => {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/72 p-4">
      <div className="w-full max-w-sm rounded-xl border border-white/15 bg-[#0e1511] p-6 shadow-2xl">
        <div className="text-xs font-medium uppercase tracking-widest text-amber-400 mb-1">
          Forest Rush
        </div>
        <h2 className="font-display text-3xl font-bold text-white mb-6">Race Paused</h2>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="flex items-center justify-center gap-2 w-full py-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-base cursor-pointer transition-colors"
          >
            <Play className="w-4 h-4 fill-current" />
            Resume Race
          </button>

          <button
            type="button"
            onClick={onRestart}
            className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-white/15 bg-[#152019] hover:border-amber-400/50 text-slate-100 text-sm font-semibold cursor-pointer transition-colors"
          >
            <RotateCcw className="w-4 h-4 text-amber-400" />
            Restart Race
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-white/15 bg-[#152019] hover:border-white/30 text-slate-100 text-sm font-semibold cursor-pointer transition-colors"
          >
            <Sliders className="w-4 h-4 text-slate-400" />
            Settings
          </button>

          <button
            type="button"
            onClick={onMainMenu}
            className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-white/12 text-slate-300 hover:text-white hover:bg-white/5 text-sm font-medium cursor-pointer transition-colors mt-1"
          >
            <Home className="w-4 h-4" />
            Main Menu
          </button>
        </div>
      </div>
    </div>
  );
};
