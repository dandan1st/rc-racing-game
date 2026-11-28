export type GameScreenState = 'title' | 'playing' | 'paused' | 'gameover';

export type VehicleArchetypeId = 'buggy' | 'truggy' | 'rally' | 'monster';

export type SurfaceType =
  | 'dirt'
  | 'wood'
  | 'gravel'
  | 'grass'
  | 'mud'
  | 'puddle'
  | 'asphalt'
  | 'concrete'
  | 'sand';

export type CameraMode = 'chase' | 'close' | 'cinematic';

export type Difficulty = 'easy' | 'normal' | 'hard';

export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra';

export type AIPersonality = 'aggressive' | 'balanced' | 'defensive';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface VehicleSpec {
  id: VehicleArchetypeId;
  name: string;
  tagline: string;
  chassisLength: number;
  chassisWidth: number;
  chassisHeight: number;
  wheelRadius: number;
  wheelWidth: number;
  wheelbase: number;
  trackWidth: number;
  mass: number;
  maxSpeed: number; // world units / s (scaled to feel like fast 1:10 RC car)
  accelForce: number;
  brakeForce: number;
  reverseSpeed: number;
  maxSteerAngle: number; // radians
  steerSpeed: number;
  lateralGrip: number;
  driftGrip: number;
  suspensionRestLength: number;
  suspensionStiffness: number;
  suspensionDamping: number;
  offroadPenalty: number; // 0 = no penalty, higher = slower offroad
  statRatings: {
    speed: number; // 1-100
    acceleration: number;
    handling: number;
    offroad: number;
  };
}

export interface PaintOption {
  id: string;
  name: string;
  primaryHex: string;
  accentHex: string;
  rimHex: string;
}

export interface TrackControlPoint {
  x: number;
  y: number;
  z: number;
  width?: number;
  bankAngle?: number; // radians, positive tilts right side up
  surface?: SurfaceType;
  isBridge?: boolean;
  isRamp?: boolean;
  hasWalls?: boolean;
}

export interface TrackSample {
  distance: number; // meters along track [0, totalLength)
  t: number; // normalized [0, 1)
  position: Vec3;
  tangent: Vec3; // unit forward vector
  right: Vec3; // unit right vector (with banking applied)
  up: Vec3; // unit up normal (with banking applied)
  flatRight: Vec3; // horizontal right vector
  width: number;
  bankAngle: number;
  curvature: number; // signed horizontal curvature (rad/m)
  slope: number; // dy / ds
  surface: SurfaceType;
  isBridge: boolean;
  isRamp: boolean;
  hasWalls: boolean;
}

export type PlayableEnvironmentId = 'forest' | 'city' | 'school' | 'cascade';

export interface PuddleZone {
  distance: number;
  lateralOffset: number;
  radius: number;
  isStreamFord?: boolean;
}

export interface TrackDefinition {
  id: string;
  name: string;
  subtitle: string;
  environmentId: 'forest' | 'desert' | 'city' | 'school' | 'cascade';
  laps: number;
  defaultWidth: number;
  controlPoints: TrackControlPoint[];
  puddles: PuddleZone[];
  checkpointCount: number;
  locked?: boolean;
}

export interface ObstacleCollider {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  kind: 'tree' | 'rock' | 'post' | 'log';
}

export interface VehicleInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
}

export interface VehiclePhysicsState {
  id: string;
  isPlayer: boolean;
  spec: VehicleSpec;
  position: Vec3;
  velocity: Vec3;
  yaw: number; // radians, 0 = +Z, +PI/2 = +X
  pitch: number; // radians, suspension squat/dive & mid-air pitch (positive = nose up)
  roll: number; // radians, suspension cornering lean (positive = lean right)
  terrainPitch: number; // radians, terrain slope pitch under wheelbase
  terrainRoll: number; // radians, terrain bank roll across track width
  angularVelocityYaw: number;
  steerAngle: number;
  wheelSpin: number;
  wheelCompressions: [number, number, number, number]; // FL, FR, RL, RR [0..1]
  grounded: boolean;
  airborneTime: number;
  landingImpact: number; // transient impulse 0..1 for effects/audio
  wallImpact: number; // transient impulse 0..1 when hitting track walls/guardrails
  obstacleImpact: number; // transient impulse 0..1 when hitting trees/rocks/posts/logs
  obstacleImpactKind?: ObstacleCollider['kind'];
  speed: number; // scalar forward/total speed
  forwardSpeed: number;
  lateralSpeed: number;
  slipRatio: number; // 0..1 for tire smoke & audio
  currentSurface: SurfaceType;
  onTrack: boolean;
  onBridge: boolean;
  trackDistance: number;
  lateralOffset: number;
  stuckTimer: number;
  resetCooldown: number;
}

export interface RacerRaceState {
  id: string;
  name: string;
  isPlayer: boolean;
  archetype: VehicleArchetypeId;
  paint: PaintOption;
  currentLap: number; // 1-indexed during race
  nextCheckpoint: number; // 0..checkpointCount-1
  checkpointsPassedInLap: number;
  totalProgress: number; // meters across all laps
  finished: boolean;
  finishTimeMs: number;
  lapStartTimeMs: number;
  lapTimesMs: number[];
  bestLapMs: number | null;
  position: number; // 1..4
  wrongWay: boolean;
}

export interface MinimapRacerDot {
  id: string;
  x: number;
  z: number;
  isPlayer: boolean;
  color: string;
}

export interface RaceHUDData {
  phase: 'countdown' | 'racing' | 'finished';
  countdownValue: number; // 3, 2, 1, 0 (GO)
  position: number;
  totalRacers: number;
  lap: number;
  totalLaps: number;
  raceTimeMs: number;
  currentLapTimeMs: number;
  bestLapMs: number | null;
  speedKmh: number;
  rpmRatio: number;
  surface: SurfaceType;
  airborne: boolean;
  drifting: boolean;
  wrongWay: boolean;
  cameraMode: CameraMode;
  checkpointBanner: string | null;
  lapBanner: string | null;
  racers: MinimapRacerDot[];
  standings: RacerRaceState[];
}

export interface GameSettings {
  difficulty: Difficulty;
  masterVolume: number; // 0..1
  muted: boolean;
  graphicsQuality: GraphicsQuality;
  showTouchControls: boolean;
}
