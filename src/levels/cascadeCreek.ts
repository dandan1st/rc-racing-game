import type { TrackDefinition } from '../types/game';

/**
 * LEVEL 05 — CASCADE CREEK
 * Winding forest canyon circuit (~785m) featuring:
 * 1. Opening sprint straight into Cross-Stream Ford #1
 * 2. Banked timberland sweepers & Cross-Stream Ford #2
 * 3. Loose gravel canyon switchback + Timber Kick Jump #1
 * 4. Waterfall Overlook & Outflow Ford #3 directly facing the 14m rocky waterfall & mist
 * 5. Elevated Wooden Bridge spanning the waterfall gorge
 * 6. Fast downhill S-curves through varied-scale old-growth pines & Cross-Stream Ford #4
 * 7. Canyon Gorge Kick Jump #2 & Cross-Stream Ford #5 into the final hairpin sprint
 */
export const CASCADE_CREEK_TRACK: TrackDefinition = {
  id: 'cascade-creek',
  name: 'Cascade Creek',
  subtitle: 'Waterfall Gorge & Cross-Stream RC Circuit · Level 05',
  environmentId: 'cascade',
  laps: 3,
  defaultWidth: 10.2,
  checkpointCount: 10,
  controlPoints: [
    // 1. Starting grid & opening straight into Cross-Stream Ford #1 (z=44)
    { x: 0, y: 0.46, z: -10, width: 11.6, surface: 'dirt' },
    { x: 0, y: 0.42, z: 22, width: 11.6, surface: 'dirt' },
    { x: 0, y: 0.10, z: 44, width: 11.4, surface: 'dirt' }, // Ford #1

    // 2. Banked forest right-hander into Cross-Stream Ford #2 (76, 62)
    { x: 10, y: 0.72, z: 68, width: 10.8, bankAngle: -0.09, surface: 'dirt' },
    { x: 38, y: 1.45, z: 80, width: 10.6, bankAngle: -0.12, surface: 'dirt' },
    { x: 64, y: 0.85, z: 72, width: 10.4, surface: 'dirt' },
    { x: 76, y: 0.10, z: 62, width: 10.6, surface: 'dirt' }, // Ford #2

    // 3. Gravel canyon switchback & Timber Kick Jump #1
    { x: 96, y: 1.15, z: 44, width: 9.2, bankAngle: 0.08, surface: 'gravel' },
    { x: 118, y: 1.85, z: 52, width: 8.8, bankAngle: -0.11, surface: 'gravel' },
    { x: 126, y: 1.75, z: 80, width: 9.2, surface: 'gravel' },
    { x: 116, y: 1.95, z: 102, width: 9.8, surface: 'dirt' },
    { x: 104, y: 3.75, z: 118, width: 9.2, surface: 'wood', isRamp: true }, // Jump #1
    { x: 86, y: 1.15, z: 132, width: 11.4, surface: 'dirt' },

    // 4. Waterfall Outflow Ford #3 (48, 134) facing the 14m Waterfall (28, 156)
    { x: 64, y: 0.55, z: 136, width: 10.8, surface: 'dirt' },
    { x: 48, y: 0.10, z: 134, width: 10.8, surface: 'dirt' }, // Ford #3

    // 5. Climb onto Elevated Timber Bridge crossing the waterfall gorge (8, 112)
    { x: 31, y: 2.35, z: 128, width: 9.2, surface: 'dirt', hasWalls: true },
    { x: 17, y: 5.05, z: 118, width: 7.8, surface: 'wood', isBridge: true, hasWalls: true },
    { x: -1, y: 5.25, z: 106, width: 7.8, surface: 'wood', isBridge: true, hasWalls: true },
    { x: -18, y: 3.45, z: 98, width: 8.8, surface: 'dirt', hasWalls: true },

    // 6. Flowing downhill S-curves through dense forest canopy
    { x: -44, y: 1.95, z: 92, width: 10.2, bankAngle: 0.09, surface: 'dirt' },
    { x: -68, y: 1.65, z: 108, width: 10.2, bankAngle: -0.10, surface: 'dirt' },
    { x: -92, y: 1.40, z: 92, width: 9.6, bankAngle: -0.11, surface: 'dirt' },
    { x: -94, y: 0.85, z: 72, width: 10.0, surface: 'dirt' },
    { x: -88, y: 0.10, z: 56, width: 10.6, surface: 'dirt' }, // Ford #4

    // 7. Big Gorge Kick Jump #2 & fast lower canyon sweeper
    { x: -84, y: 1.15, z: 32, width: 10.2, surface: 'dirt' },
    { x: -78, y: 4.15, z: 12, width: 9.2, surface: 'wood', isRamp: true }, // Jump #2
    { x: -72, y: 0.45, z: -8, width: 11.4, surface: 'dirt' },
    { x: -66, y: 0.85, z: -28, width: 10.4, bankAngle: -0.07, surface: 'gravel' },
    { x: -52, y: 0.10, z: -46, width: 10.8, surface: 'dirt' }, // Ford #5

    // 8. Final banked gravel hairpin & sprint back to start gantry
    { x: -30, y: 0.72, z: -60, width: 10.2, bankAngle: -0.12, surface: 'gravel' },
    { x: -10, y: 0.55, z: -46, width: 10.8, bankAngle: -0.08, surface: 'dirt' },
    { x: -2, y: 0.46, z: -26, width: 11.4, surface: 'dirt' },
  ],
  // Exact spline arc distances aligned to all 5 cross-stream fords across full road width
  puddles: [
    // Ford #1 (x=0, z=44, dist=54.08)
    { distance: 54.1, lateralOffset: -3.2, radius: 3.4, isStreamFord: true },
    { distance: 54.1, lateralOffset: 0.0, radius: 3.5, isStreamFord: true },
    { distance: 54.1, lateralOffset: 3.2, radius: 3.4, isStreamFord: true },
    // Ford #2 (x=76, z=62, dist=154.69)
    { distance: 154.7, lateralOffset: -3.1, radius: 3.3, isStreamFord: true },
    { distance: 154.7, lateralOffset: 0.0, radius: 3.4, isStreamFord: true },
    { distance: 154.7, lateralOffset: 3.1, radius: 3.3, isStreamFord: true },
    // Ford #3 Waterfall Outflow (x=48, z=134, dist=342.36)
    { distance: 342.4, lateralOffset: -3.2, radius: 3.4, isStreamFord: true },
    { distance: 342.4, lateralOffset: 0.0, radius: 3.5, isStreamFord: true },
    { distance: 342.4, lateralOffset: 3.2, radius: 3.4, isStreamFord: true },
    // Ford #4 West Creek (x=-88, z=56, dist=542.40)
    { distance: 542.4, lateralOffset: -3.1, radius: 3.3, isStreamFord: true },
    { distance: 542.4, lateralOffset: 0.0, radius: 3.4, isStreamFord: true },
    { distance: 542.4, lateralOffset: 3.1, radius: 3.3, isStreamFord: true },
    // Ford #5 Lower River Bend (x=-52, z=-46, dist=653.04)
    { distance: 653.0, lateralOffset: -3.2, radius: 3.4, isStreamFord: true },
    { distance: 653.0, lateralOffset: 0.0, radius: 3.5, isStreamFord: true },
    { distance: 653.0, lateralOffset: 3.2, radius: 3.4, isStreamFord: true },
  ],
};
