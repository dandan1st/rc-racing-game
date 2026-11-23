import React from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { PAINT_OPTIONS, VEHICLE_SPECS } from '../tracks/TrackConfig';
import type { PaintOption, VehicleArchetypeId } from '../types/game';

interface VehicleSelectionProps {
  selectedArchetype: VehicleArchetypeId;
  selectedPaint: PaintOption;
  onSelectArchetype: (id: VehicleArchetypeId) => void;
  onSelectPaint: (paint: PaintOption) => void;
  onBack: () => void;
  onStartRace: () => void;
}

const ARCHETYPE_ORDER: VehicleArchetypeId[] = ['buggy', 'truggy', 'rally', 'monster'];

export const VehicleSelection: React.FC<VehicleSelectionProps> = ({
  selectedArchetype,
  selectedPaint,
  onSelectArchetype,
  onSelectPaint,
  onBack,
  onStartRace,
}) => {
  const activeSpec = VEHICLE_SPECS[selectedArchetype];

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex items-stretch justify-between p-4 md:p-8">
      {/* Left Dock Panel leaving right 60% unobstructed for live 3D turntable car preview */}
      <div className="pointer-events-auto w-full max-w-md rounded-xl border border-white/15 bg-[#0d1410]/94 p-5 md:p-6 flex flex-col justify-between shadow-2xl overflow-y-auto">
        <div>
          <div className="flex items-center justify-between mb-4">
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-1.5 text-sm text-slate-300 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <span className="text-xs font-medium text-amber-400 uppercase tracking-wider">
              3D Vehicle Garage
            </span>
          </div>

          <h2 className="font-display text-2xl font-bold text-white mb-1">{activeSpec.name}</h2>
          <p className="text-xs text-slate-300 leading-relaxed mb-5">{activeSpec.tagline}</p>

          {/* 4 Vehicle Archetype Selector */}
          <div className="mb-5">
            <div className="text-xs font-semibold text-slate-400 mb-2">Chassis Platform</div>
            <div className="grid grid-cols-2 gap-2">
              {ARCHETYPE_ORDER.map((id) => {
                const s = VEHICLE_SPECS[id];
                const active = id === selectedArchetype;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectArchetype(id)}
                    className={`text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-amber-400 bg-amber-500/15 text-white'
                        : 'border-white/12 bg-[#141e18] text-slate-300 hover:border-white/30'
                    }`}
                  >
                    <div className="font-display font-bold text-sm leading-tight">{s.name}</div>
                    <div className="text-[11px] text-slate-400 capitalize mt-0.5">{id}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paint Swatches */}
          <div className="mb-5">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-slate-400">Body Paint Livery</span>
              <span className="text-slate-200">{selectedPaint.name}</span>
            </div>
            <div className="flex items-center gap-2.5">
              {PAINT_OPTIONS.map((p) => {
                const active = p.id === selectedPaint.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-label={`Select paint ${p.name}`}
                    onClick={() => onSelectPaint(p)}
                    className={`w-9 h-9 rounded-lg border-2 transition-transform cursor-pointer ${
                      active ? 'border-white scale-110' : 'border-white/20 hover:scale-105'
                    }`}
                    style={{
                      background: `linear-gradient(135deg, ${p.primaryHex} 60%, ${p.accentHex} 60%)`,
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* Spec Ratings */}
          <div className="space-y-2.5 border-t border-white/10 pt-4">
            {(
              [
                ['Top Speed', activeSpec.statRatings.speed],
                ['Acceleration', activeSpec.statRatings.acceleration],
                ['Handling', activeSpec.statRatings.handling],
                ['Off-Road Grip', activeSpec.statRatings.offroad],
              ] as const
            ).map(([label, val]) => (
              <div key={label}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">{label}</span>
                  <span className="font-mono-tabular text-amber-300">{val}</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-200"
                    style={{ width: `${val}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onStartRace}
          className="mt-5 flex items-center justify-center gap-2 w-full py-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-base cursor-pointer transition-colors"
        >
          <Play className="w-4 h-4 fill-current" />
          Race With This Setup
        </button>
      </div>
    </div>
  );
};
