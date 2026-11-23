import type { TrackDefinition } from '../types/game';

/**
 * LEVEL 01 — FOREST RUSH
 * Complete closed-loop miniature RC circuit (~690m) featuring:
 * 1. Starting grid & wide opening straight
 * 2. Winding forest corners (banked sweepers)
 * 3. Narrow dirt technical chicane
 * 4. Elevated wooden bridge crossing a forest stream
 * 5. Downhill run into flowing S-curves
 * 6. Small wooden kick jump ramp
 * 7. Larger jump over a terrain depression
 * 8. Loose gravel rocky section
 * 9. Tight hairpin corner
 * 10. Final fast straight & finish gantry
 */
export const FOREST_RUSH_TRACK: TrackDefinition = {
  id: 'forest-rush',
  name: 'Forest Rush',
  subtitle: 'Timberland RC Pro Circuit · Level 01',
  environmentId: 'forest',
  laps: 3,
  defaultWidth: 10.0,
  checkpointCount: 10,
  controlPoints: [
    // 1. Starting grid & wide opening straight (heading +Z)
    { x: 0, y: 0.0, z: 0, width: 11.5, surface: 'dirt' },
    { x: 0, y: 0.1, z: 42, width: 11.5, surface: 'dirt' },

    // 2. Winding forest corners (sweeping banked right-hander & uphill crest)
    { x: 10, y: 1.1, z: 76, width: 10.6, bankAngle: -0.09, surface: 'dirt' },
    { x: 36, y: 2.6, z: 96, width: 10.4, bankAngle: -0.12, surface: 'dirt' },
    { x: 62, y: 3.9, z: 82, width: 9.8, bankAngle: -0.06, surface: 'dirt' },

    // 3. Narrow dirt technical chicane
    { x: 78, y: 4.5, z: 58, width: 7.4, surface: 'dirt' },
    { x: 96, y: 4.9, z: 42, width: 7.2, bankAngle: 0.06, surface: 'dirt' },
    { x: 118, y: 5.3, z: 56, width: 7.6, surface: 'dirt' },

    // 4. Elevated wooden bridge over forest stream
    { x: 134, y: 5.9, z: 84, width: 8.4, surface: 'dirt', hasWalls: true },
    { x: 140, y: 6.5, z: 106, width: 7.6, surface: 'wood', isBridge: true, hasWalls: true },
    { x: 141, y: 6.8, z: 128, width: 7.6, surface: 'wood', isBridge: true, hasWalls: true },
    { x: 135, y: 6.0, z: 148, width: 8.6, surface: 'dirt', hasWalls: true },

    // 5. Downhill section into flowing S-curves
    { x: 112, y: 3.6, z: 168, width: 10.2, bankAngle: -0.08, surface: 'dirt' },
    { x: 78, y: 1.8, z: 158, width: 10.2, bankAngle: 0.1, surface: 'dirt' },
    { x: 52, y: 1.1, z: 178, width: 10.4, bankAngle: -0.1, surface: 'dirt' },
    { x: 20, y: 0.8, z: 172, width: 10.2, bankAngle: 0.06, surface: 'dirt' },

    // 6. Small jump ramp & landing
    { x: -10, y: 0.9, z: 154, width: 10.2, surface: 'dirt' },
    { x: -24, y: 2.75, z: 140, width: 9.2, surface: 'wood', isRamp: true },
    { x: -35, y: 0.65, z: 129, width: 11.2, surface: 'dirt' },
    { x: -46, y: 0.85, z: 118, width: 10.8, surface: 'dirt' },

    // 7. Larger jump over terrain depression
    { x: -64, y: 1.3, z: 100, width: 10.2, surface: 'dirt' },
    { x: -77, y: 4.35, z: 84, width: 9.2, surface: 'wood', isRamp: true },
    { x: -89, y: 0.25, z: 68, width: 11.6, surface: 'dirt' },
    { x: -99, y: 0.9, z: 50, width: 11.0, surface: 'dirt' },

    // 8. Rocky gravel section
    { x: -103, y: 1.4, z: 22, width: 8.8, surface: 'gravel' },
    { x: -92, y: 1.9, z: -8, width: 8.6, bankAngle: 0.07, surface: 'gravel' },
    { x: -106, y: 1.4, z: -38, width: 8.8, surface: 'gravel' },

    // 9. Tight hairpin corner
    { x: -90, y: 0.7, z: -68, width: 9.4, bankAngle: -0.1, surface: 'dirt' },
    { x: -64, y: 0.4, z: -82, width: 9.8, bankAngle: -0.13, surface: 'dirt' },
    { x: -36, y: 0.2, z: -64, width: 10.2, surface: 'dirt' },

    // 10. Final fast straight back to finish line
    { x: -12, y: 0.0, z: -50, width: 11.0, surface: 'dirt' },
    { x: -1, y: 0.0, z: -28, width: 11.5, surface: 'dirt' },
  ],
  // Stream puddles and muddy ruts along natural low spots
  puddles: [
    { distance: 35, lateralOffset: -2.2, radius: 2.3 },
    { distance: 315, lateralOffset: 1.4, radius: 2.6 },
    { distance: 472, lateralOffset: -1.1, radius: 2.4 },
    { distance: 615, lateralOffset: 2.0, radius: 2.2 },
  ],
};
