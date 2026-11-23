import type { TrackDefinition } from '../types/game';

/**
 * CAMPUS COURTYARD CIRCUIT — LEVEL 04 / SCHOOL YARD RACE
 * Complete closed-loop miniature RC courtyard circuit (~780m) featuring:
 * 1. Main quad start/finish asphalt & concrete straight
 * 2. Basketball court sweeping banked turns & painted court markings
 * 3. Concrete stair set ramp and bleacher drop
 * 4. Playground turf slalom & red brick quad archway
 * 5. Science building chicane and decorative courtyard fountain
 * 6. Final quad sprint back to start gantry
 */
export const SCHOOL_YARD_TRACK: TrackDefinition = {
  id: 'school-yard',
  name: 'Campus Courtyard',
  subtitle: 'Academic Quad & Sports Court Circuit · Level 04',
  environmentId: 'school',
  laps: 3,
  defaultWidth: 11.0,
  checkpointCount: 10,
  controlPoints: [
    // 1. Quad start/finish straight (heading +Z)
    { x: 0, y: 0.0, z: 0, width: 11.5, surface: 'asphalt' },
    { x: 0, y: 0.1, z: 42, width: 11.5, surface: 'asphalt' },

    // 2. Basketball court sweeping turns & grip surface
    { x: 14, y: 0.2, z: 74, width: 11.0, bankAngle: -0.14, surface: 'asphalt' },
    { x: 45, y: 0.5, z: 95, width: 10.5, bankAngle: -0.18, surface: 'asphalt' },
    { x: 78, y: 0.8, z: 88, width: 10.2, bankAngle: -0.1, surface: 'asphalt' },

    // 3. Concrete stair set ramp & bleacher drop
    { x: 102, y: 1.8, z: 70, width: 9.8, surface: 'concrete' as any, hasWalls: true },
    { x: 122, y: 3.2, z: 86, width: 9.2, surface: 'concrete' as any, isBridge: true, hasWalls: true },
    { x: 128, y: 2.1, z: 112, width: 9.5, surface: 'concrete' as any, hasWalls: true },

    // 4. Playground turf slalom & brick archway
    { x: 106, y: 1.0, z: 138, width: 10.2, surface: 'grass', hasWalls: true },
    { x: 75, y: 0.4, z: 155, width: 11.0, surface: 'asphalt' },
    { x: 42, y: 0.2, z: 158, width: 11.5, surface: 'asphalt' },

    // 5. Science quad chicane & fountain curve
    { x: 10, y: 0.1, z: 145, width: 10.8, surface: 'asphalt' },
    { x: -18, y: 0.2, z: 128, width: 10.5, surface: 'asphalt' },
    { x: -45, y: 0.4, z: 105, width: 10.2, surface: 'asphalt' },

    // 6. Tight hairpin around campus clocktower plaza
    { x: -68, y: 0.6, z: 80, width: 9.5, bankAngle: -0.16, surface: 'asphalt' },
    { x: -75, y: 0.4, z: 50, width: 9.8, bankAngle: -0.12, surface: 'asphalt' },
    { x: -68, y: 0.2, z: 22, width: 10.5, surface: 'asphalt' },

    // 7. Final quad sprint back to start gantry
    { x: -42, y: 0.0, z: -5, width: 11.0, surface: 'asphalt' },
    { x: -18, y: 0.0, z: -10, width: 11.5, surface: 'asphalt' },
  ],
  puddles: [
    { distance: 55, lateralOffset: -2.2, radius: 2.0 },
    { distance: 290, lateralOffset: 1.8, radius: 2.3 },
    { distance: 540, lateralOffset: -1.6, radius: 2.2 },
  ],
};
