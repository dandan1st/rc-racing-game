import React from 'react';
import { Home, RotateCcw, Trophy } from 'lucide-react';
import { VEHICLE_SPECS } from '../tracks/TrackConfig';
import { formatRaceTime } from './RaceHUD';
import type { RaceHUDData } from '../types/game';

interface ResultsScreenProps {
  hud: RaceHUDData;
  onRestart: () => void;
  onMainMenu: () => void;
}

const ORDINALS = ['1st', '2nd', '3rd', '4th'];

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  hud,
  onRestart,
  onMainMenu,
}) => {
  const playerStanding = hud.standings.find((s) => s.isPlayer) ?? hud.standings[0];
  const placement = playerStanding?.position ?? hud.position;
  const isWinner = placement === 1;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/78 p-4">
      <div className="w-full max-w-xl rounded-xl border border-white/15 bg-[#0e1511] p-6 md:p-7 shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <div className="text-xs font-medium uppercase tracking-widest text-amber-400 mb-1">
              Forest Rush · Official Results
            </div>
            <h2 className="font-display text-3xl md:text-4xl font-bold text-white">
              {isWinner ? 'Victory!' : `Finished ${ORDINALS[placement - 1] ?? `${placement}th`}`}
            </h2>
          </div>

          <div
            className={`flex items-center justify-center w-14 h-14 rounded-xl border ${
              isWinner
                ? 'border-amber-400 bg-amber-500/20 text-amber-400'
                : 'border-white/15 bg-white/5 text-slate-300'
            }`}
          >
            <Trophy className="w-7 h-7" />
          </div>
        </div>

        {/* Player Summary Metrics */}
        <div className="grid grid-cols-3 gap-3 mb-6">
          <div className="rounded-lg border border-white/10 bg-[#141d17] p-3">
            <div className="text-[11px] text-slate-400">Position</div>
            <div className="font-display font-bold text-2xl text-amber-400 font-mono-tabular">
              {ORDINALS[placement - 1] ?? placement}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#141d17] p-3">
            <div className="text-[11px] text-slate-400">Total Time</div>
            <div className="font-mono-tabular font-bold text-lg text-white mt-0.5">
              {formatRaceTime(playerStanding?.finishTimeMs || hud.raceTimeMs)}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-[#141d17] p-3">
            <div className="text-[11px] text-slate-400">Best Lap</div>
            <div className="font-mono-tabular font-bold text-lg text-emerald-300 mt-0.5">
              {playerStanding?.bestLapMs ? formatRaceTime(playerStanding.bestLapMs) : '--:--.--'}
            </div>
          </div>
        </div>

        {/* Lap Breakdown for Player */}
        {playerStanding && playerStanding.lapTimesMs.length > 0 && (
          <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-300 border-b border-white/10 pb-3">
            {playerStanding.lapTimesMs.map((lt, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <span className="text-slate-400">Lap {idx + 1}:</span>
                <span className="font-mono-tabular text-white font-semibold">
                  {formatRaceTime(lt)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Full 4-Car Standings Table */}
        <div className="space-y-2 mb-6">
          {hud.standings.map((r) => (
            <div
              key={r.id}
              className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg border text-sm ${
                r.isPlayer
                  ? 'border-amber-400/60 bg-amber-500/12 text-white'
                  : 'border-white/8 bg-[#131c16] text-slate-200'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="font-display font-bold text-base w-7 font-mono-tabular text-amber-400">
                  {r.position}.
                </span>
                <span
                  className="w-3 h-3 rounded-sm border border-white/30"
                  style={{ backgroundColor: r.paint.primaryHex }}
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold">{r.name}</span>
                  <span className="text-xs text-slate-400 ml-2">
                    {VEHICLE_SPECS[r.archetype].name}
                  </span>
                </div>
              </div>
              <div className="font-mono-tabular text-xs text-slate-200">
                {formatRaceTime(r.finishTimeMs)}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            data-start="true"
            onClick={onRestart}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-base cursor-pointer transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Race Again
          </button>

          <button
            type="button"
            onClick={onMainMenu}
            className="flex items-center justify-center gap-2 px-5 py-3 rounded-lg border border-white/15 bg-[#152019] hover:bg-white/10 text-slate-100 text-sm font-semibold cursor-pointer transition-colors"
          >
            <Home className="w-4 h-4" />
            Main Menu
          </button>
        </div>
      </div>
    </div>
  );
};
