import { GeneratedTrack } from '../tracks/TrackGenerator';
import type {
  AIPersonality,
  Difficulty,
  VehicleInput,
  VehiclePhysicsState,
} from '../types/game';
import { resetVehicleToTrack } from '../vehicles/VehiclePhysics';

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface AIConfig {
  personality: AIPersonality;
  preferredLane: number; // -1..1 normalized across half-width
  baseSpeedFactor: number;
}

export class AIDriver {
  public readonly config: AIConfig;
  private recoveryTimer = 0;
  private reversePhaseTimer = 0;

  constructor(config: AIConfig) {
    this.config = config;
  }

  public computeInput(
    self: VehiclePhysicsState,
    allVehicles: VehiclePhysicsState[],
    track: GeneratedTrack,
    difficulty: Difficulty,
    dt: number,
  ): VehicleInput {
    // If severely stuck, trigger reverse recovery then track reset
    if (self.stuckTimer > 1.3 && this.reversePhaseTimer <= 0) {
      this.reversePhaseTimer = 0.75;
      this.recoveryTimer += 1;
    }

    if (this.recoveryTimer >= 2 || !self.onTrack && Math.abs(self.lateralOffset) > 12) {
      resetVehicleToTrack(self, track);
      this.recoveryTimer = 0;
      this.reversePhaseTimer = 0;
      return { throttle: 0.6, brake: 0, steer: 0, handbrake: false };
    }

    if (this.reversePhaseTimer > 0) {
      this.reversePhaseTimer -= dt;
      return {
        throttle: 0,
        brake: 0.9,
        steer: self.lateralOffset > 0 ? 0.6 : -0.6,
        handbrake: false,
      };
    }

    // Difficulty & personality tuning
    const diffScale = difficulty === 'easy' ? 0.84 : difficulty === 'hard' ? 1.02 : 0.93;
    const personalityAggression =
      this.config.personality === 'aggressive'
        ? 1.04
        : this.config.personality === 'defensive'
          ? 0.95
          : 1.0;

    // Dynamic lookahead distance scaled by current speed
    const lookaheadDist = clamp(8.5 + self.speed * 0.42, 8.5, 22.0);
    const targetSample = track.sampleAtDistance(self.trackDistance + lookaheadDist);
    const farSample = track.sampleAtDistance(self.trackDistance + lookaheadDist * 1.9);

    // Choose racing line lateral offset, avoiding nearby opponent cars
    let laneOffset = this.config.preferredLane * (targetSample.width * 0.24);
    if (this.config.personality === 'aggressive') {
      // Cut slightly toward inside of upcoming corner
      laneOffset -= Math.sign(farSample.curvature) * (targetSample.width * 0.16);
    }

    // Car avoidance: steer around slower car directly ahead
    for (const other of allVehicles) {
      if (other.id === self.id) continue;
      let dAhead = other.trackDistance - self.trackDistance;
      if (dAhead < -track.totalLength * 0.5) dAhead += track.totalLength;
      if (dAhead > 1.0 && dAhead < 10.5) {
        const latDiff = other.lateralOffset - self.lateralOffset;
        if (Math.abs(latDiff) < 2.4) {
          const dodgeDir = other.lateralOffset > 0 ? -1 : 1;
          laneOffset += dodgeDir * 2.6;
        }
      }
    }

    laneOffset = clamp(laneOffset, -targetSample.width * 0.34, targetSample.width * 0.34);

    const targetX = targetSample.position.x + targetSample.flatRight.x * laneOffset;
    const targetZ = targetSample.position.z + targetSample.flatRight.z * laneOffset;

    const desiredYaw = Math.atan2(targetX - self.position.x, targetZ - self.position.z);
    const yawError = normalizeAngle(desiredYaw - self.yaw);

    // Compute steering command
    const steerGain = this.config.personality === 'aggressive' ? 2.1 : 1.85;
    const steer = clamp(yawError * steerGain, -1, 1);

    // Evaluate upcoming corner curvature for smart braking
    const upcomingCurv = Math.max(
      Math.abs(targetSample.curvature),
      Math.abs(farSample.curvature),
    );

    // Curvature ~ 0.05 rad/m is a tight corner -> slow down; straight ~ 0.005 -> full throttle
    let cornerSpeedLimit = self.spec.maxSpeed * diffScale * this.config.baseSpeedFactor * personalityAggression;
    if (upcomingCurv > 0.025) {
      const tightness = clamp((upcomingCurv - 0.025) / 0.065, 0, 1);
      const minCornerSpeed = self.spec.maxSpeed * (this.config.personality === 'defensive' ? 0.52 : 0.6);
      cornerSpeedLimit = Math.min(
        cornerSpeedLimit,
        cornerSpeedLimit * (1 - tightness * 0.42) + minCornerSpeed * tightness * 0.1,
      );
    }

    // Keep jumps straight & fast!
    if (targetSample.isRamp || targetSample.isBridge) {
      cornerSpeedLimit = Math.max(cornerSpeedLimit, self.spec.maxSpeed * 0.88 * diffScale);
    }

    let throttle = 0;
    let brake = 0;
    const handbrake = Math.abs(yawError) > 0.85 && self.speed > 14;

    if (self.forwardSpeed < cornerSpeedLimit) {
      throttle = clamp((cornerSpeedLimit - self.forwardSpeed) * 0.35 + 0.45, 0.35, 1.0);
    } else if (self.forwardSpeed > cornerSpeedLimit + 4.0) {
      brake = clamp((self.forwardSpeed - cornerSpeedLimit) * 0.14, 0.15, 0.85);
    } else {
      throttle = 0.25;
    }

    // Ease throttle when yawError is huge so car turns tighter
    if (Math.abs(yawError) > 0.7) {
      throttle *= 0.45;
    }

    return { throttle, brake, steer, handbrake };
  }
}

export const DEFAULT_AI_CONFIGS: AIConfig[] = [
  {
    personality: 'aggressive',
    preferredLane: -0.35,
    baseSpeedFactor: 1.01,
  },
  {
    personality: 'balanced',
    preferredLane: 0.25,
    baseSpeedFactor: 0.97,
  },
  {
    personality: 'defensive',
    preferredLane: 0.55,
    baseSpeedFactor: 0.93,
  },
];
