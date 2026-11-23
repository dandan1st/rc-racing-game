import type { TrackDefinition } from '../types/game';

/**
 * METRO MINI PRIX CIRCUIT — LEVEL 03 / URBAN STREET RACE
 * Complete closed-loop miniature RC urban street circuit (~740m) featuring:
 * 1. Downtown start/finish straight with asphalt texture & starting grid
 * 2. 90-degree city block turns with concrete curbs & rumble strips
 * 3. Elevated concrete parking deck ramp and overpass
 * 4. City plaza square with decorative reflecting fountain pool
 * 5. Tram line straight with smooth asphalt and safety barriers
 * 6. Tight urban hairpin and chicane through jersey barriers
 */
export const METRO_MINI_PRIX_TRACK: TrackDefinition = {
  id: 'city-street',
  name: 'Metro Mini Prix',
  subtitle: 'Downtown Urban Street Circuit · Level 03',
  environmentId: 'city',
  laps: 3,
  defaultWidth: 10.5,
  checkpointCount: 10,
  controlPoints: [
    // 1. Starting grid & wide downtown straight (heading +Z)
    { x: 0, y: 0.0, z: 0, width: 11.5, surface: 'asphalt' },
    { x: 0, y: 0.1, z: 45, width: 11.5, surface: 'asphalt' },

    // 2. City block 90-deg right turn & banked sweeper
    { x: 12, y: 0.3, z: 75, width: 10.5, bankAngle: -0.12, surface: 'asphalt' },
    { x: 42, y: 0.8, z: 92, width: 10.2, bankAngle: -0.15, surface: 'asphalt' },
    { x: 72, y: 1.2, z: 84, width: 10.0, bankAngle: -0.08, surface: 'asphalt' },

    // 3. Elevated concrete parking deck ramp & overpass bridge
    { x: 94, y: 2.1, z: 66, width: 9.5, surface: 'asphalt', hasWalls: true },
    { x: 112, y: 3.8, z: 82, width: 9.0, surface: 'asphalt', isBridge: true, hasWalls: true },
    { x: 115, y: 4.2, z: 108, width: 9.0, surface: 'asphalt', isBridge: true, hasWalls: true },
    { x: 104, y: 3.1, z: 130, width: 9.5, surface: 'asphalt', hasWalls: true },

    // 4. City plaza square & reflecting fountain splash pool
    { x: 78, y: 1.4, z: 152, width: 11.0, surface: 'asphalt' },
    { x: 48, y: 0.6, z: 165, width: 11.5, surface: 'asphalt' },
    { x: 18, y: 0.3, z: 162, width: 11.0, surface: 'asphalt' },

    // 5. Tram line straight & safety barriers
    { x: -12, y: 0.1, z: 148, width: 10.5, surface: 'asphalt' },
    { x: -38, y: 0.2, z: 132, width: 10.5, surface: 'asphalt' },
    { x: -62, y: 0.5, z: 112, width: 10.2, surface: 'asphalt' },

    // 6. Urban chicane & barrier slalom
    { x: -78, y: 0.8, z: 90, width: 8.5, surface: 'asphalt' },
    { x: -88, y: 0.9, z: 65, width: 8.2, surface: 'asphalt' },
    { x: -95, y: 0.8, z: 40, width: 8.6, surface: 'asphalt' },

    // 7. Tight hairpin corner around commercial tower
    { x: -94, y: 0.5, z: 12, width: 9.2, bankAngle: -0.16, surface: 'asphalt' },
    { x: -80, y: 0.3, z: -14, width: 9.8, bankAngle: -0.12, surface: 'asphalt' },
    { x: -56, y: 0.1, z: -28, width: 10.5, surface: 'asphalt' },

    // 8. Final downtown boulevard straight back to start gantry
    { x: -28, y: 0.0, z: -25, width: 11.0, surface: 'asphalt' },
    { x: -10, y: 0.0, z: -12, width: 11.5, surface: 'asphalt' },
  ],
  // Street puddles and plaza fountain splash zones
  puddles: [
    { distance: 48, lateralOffset: -2.0, radius: 2.2 },
    { distance: 340, lateralOffset: 1.8, radius: 2.5 },
    { distance: 512, lateralOffset: -1.5, radius: 2.3 },
    { distance: 645, lateralOffset: 2.1, radius: 2.4 },
  ],
};
