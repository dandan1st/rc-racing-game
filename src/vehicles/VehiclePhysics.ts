import { SURFACE_PHYSICS } from '../tracks/TrackConfig';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type {
  ObstacleCollider,
  VehicleInput,
  VehiclePhysicsState,
  VehicleSpec,
} from '../types/game';

const GRAVITY = 24.0; // Tuned for snappy 1:10 RC scale airborne feel

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function createVehiclePhysicsState(
  id: string,
  isPlayer: boolean,
  spec: VehicleSpec,
  track: GeneratedTrack,
  startDistance: number,
  lateralOffset: number,
): VehiclePhysicsState {
  const d = track.wrapDistance(startDistance);
  const sample = track.sampleAtDistance(d);
  const pos = {
    x: sample.position.x + sample.flatRight.x * lateralOffset,
    y: sample.position.y + 0.08,
    z: sample.position.z + sample.flatRight.z * lateralOffset,
  };
  const yaw = Math.atan2(sample.tangent.x, sample.tangent.z);

  return {
    id,
    isPlayer,
    spec,
    position: pos,
    velocity: { x: 0, y: 0, z: 0 },
    yaw,
    pitch: 0,
    roll: 0,
    terrainPitch: 0,
    terrainRoll: 0,
    angularVelocityYaw: 0,
    steerAngle: 0,
    wheelSpin: 0,
    wheelCompressions: [0.35, 0.35, 0.35, 0.35],
    grounded: true,
    airborneTime: 0,
    landingImpact: 0,
    wallImpact: 0,
    obstacleImpact: 0,
    speed: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    slipRatio: 0,
    currentSurface: sample.surface,
    onTrack: true,
    onBridge: sample.isBridge,
    trackDistance: d,
    lateralOffset,
    stuckTimer: 0,
    resetCooldown: 0,
  };
}

export function resetVehicleToTrack(
  state: VehiclePhysicsState,
  track: GeneratedTrack,
  targetDistance?: number,
): void {
  const dist = targetDistance !== undefined ? track.wrapDistance(targetDistance) : state.trackDistance;
  const sample = track.sampleAtDistance(dist);
  const safeLat = clamp(state.lateralOffset, -sample.width * 0.25, sample.width * 0.25);

  state.position.x = sample.position.x + sample.flatRight.x * safeLat;
  state.position.y = sample.position.y + 0.35;
  state.position.z = sample.position.z + sample.flatRight.z * safeLat;
  state.velocity.x = 0;
  state.velocity.y = 0;
  state.velocity.z = 0;
  state.yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
  state.pitch = 0;
  state.roll = 0;
  state.terrainPitch = 0;
  state.terrainRoll = 0;
  state.angularVelocityYaw = 0;
  state.steerAngle = 0;
  state.grounded = true;
  state.airborneTime = 0;
  state.stuckTimer = 0;
  state.resetCooldown = 1.2;
}

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  input: VehicleInput,
  track: GeneratedTrack,
  obstacles: ObstacleCollider[],
  dt: number,
  speedMultiplier = 1.0,
): void {
  const spec = state.spec;
  if (state.resetCooldown > 0) {
    state.resetCooldown = Math.max(0, state.resetCooldown - dt);
  }
  state.landingImpact = Math.max(0, state.landingImpact - dt * 3.5);
  state.wallImpact = Math.max(0, state.wallImpact - dt * 5.0);
  state.obstacleImpact = Math.max(0, state.obstacleImpact - dt * 5.0);

  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);
  // Forward vector in XZ plane: (sinY, 0, cosY)
  // Right vector in XZ plane: (cosY, 0, -sinY)
  const fwdX = sinY;
  const fwdZ = cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  // Query surface info at vehicle center
  const centerInfo = track.getSurfaceInfo(
    state.position.x,
    state.position.z,
    state.trackDistance,
    state.position.y,
  );
  state.trackDistance = centerInfo.sample.distance;
  state.lateralOffset = centerInfo.lateralOffset;
  state.onTrack = centerInfo.onTrack;
  state.onBridge = centerInfo.onBridge;
  state.currentSurface = centerInfo.surface;

  const surfProps = SURFACE_PHYSICS[state.currentSurface];
  const offroadFactor = state.onTrack ? 1.0 : 1.0 - spec.offroadPenalty;

  // 1. Grounded vs Airborne evaluation
  const groundY = centerInfo.height;
  const clearance = state.position.y - groundY;
  const wasGrounded = state.grounded;
  const fwdVelApprox = state.velocity.x * fwdX + state.velocity.z * fwdZ;
  const terrainSlopeVy = fwdVelApprox * centerInfo.sample.slope;
  const separatingUpward = state.velocity.y > terrainSlopeVy + 0.9 && fwdVelApprox > 10;

  if (clearance <= 0.11 && !separatingUpward && state.velocity.y <= terrainSlopeVy + 1.2) {
    if (!wasGrounded && state.airborneTime > 0.18) {
      state.landingImpact = clamp(Math.abs(state.velocity.y - terrainSlopeVy) / 9.5, 0.2, 1.0);
    }
    state.grounded = true;
    state.airborneTime = 0;
    state.position.y = groundY;
    // Align vertical velocity to slope when grounded so cresting a ramp launches cleanly!
    const slopeVy = fwdVelApprox * centerInfo.sample.slope;
    if (state.velocity.y < slopeVy || centerInfo.sample.isRamp) {
      state.velocity.y = Math.max(state.velocity.y, slopeVy);
    }
  } else {
    state.grounded = false;
    state.airborneTime += dt;
  }

  // 2. Decompose velocity into forward & lateral components
  let vFwd = state.velocity.x * fwdX + state.velocity.z * fwdZ;
  let vLat = state.velocity.x * rightX + state.velocity.z * rightZ;

  // 3. Steering angle smoothing (speed-sensitive steering curve for realistic stability)
  const speedRatio = clamp(Math.abs(vFwd) / spec.maxSpeed, 0, 1);
  const speedSteerScale = lerp(1.0, 0.56, speedRatio * speedRatio);
  const targetSteer = clamp(input.steer, -1, 1) * spec.maxSteerAngle * speedSteerScale;
  state.steerAngle = lerp(state.steerAngle, targetSteer, clamp(dt * spec.steerSpeed * 2.2, 0, 1));

  // 4. Longitudinal & Lateral forces
  const effectiveMaxSpeed = spec.maxSpeed * surfProps.maxSpeedFactor * offroadFactor * speedMultiplier;
  let targetPitchOffset = 0;
  let targetRollOffset = 0;

  if (state.grounded) {
    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);

    // Acceleration / Braking / Reverse
    if (throttle > 0.01) {
      const powerScale = clamp(1.15 - Math.max(0, vFwd) / effectiveMaxSpeed, 0.08, 1.15);
      vFwd += throttle * spec.accelForce * powerScale * speedMultiplier * dt;
      targetPitchOffset += throttle * 0.045;
    }

    if (brake > 0.01) {
      if (vFwd > 0.8) {
        vFwd = Math.max(0, vFwd - brake * spec.brakeForce * dt);
        targetPitchOffset -= brake * 0.06;
      } else {
        // Reverse
        vFwd = Math.max(-spec.reverseSpeed, vFwd - brake * spec.accelForce * 0.65 * dt);
      }
    }

    if (input.handbrake) {
      vFwd *= Math.exp(-2.1 * dt);
    }

    // Rolling resistance + aerodynamic drag
    const drag = surfProps.rollingDrag + (state.onTrack ? 0 : 0.42);
    vFwd *= Math.exp(-drag * dt);
    vFwd = clamp(vFwd, -spec.reverseSpeed, effectiveMaxSpeed * 1.12);

    // Bicycle-model yaw rate + controlled drift oversteer
    const effectiveGrip =
      (input.handbrake ? spec.driftGrip : spec.lateralGrip) * surfProps.gripMultiplier;

    if (Math.abs(vFwd) > 0.25) {
      const dirSign = vFwd >= 0 ? 1 : -1;
      const turnRadiusFactor = Math.tan(state.steerAngle) / spec.wheelbase;
      let targetYawRate = vFwd * turnRadiusFactor * (input.handbrake ? 1.32 : 1.0);
      // Slight understeer at high speed unless drifting
      if (!input.handbrake && speedRatio > 0.75) {
        targetYawRate *= lerp(1.0, 0.86, (speedRatio - 0.75) / 0.25);
      }
      state.angularVelocityYaw = lerp(
        state.angularVelocityYaw,
        targetYawRate * dirSign * dirSign,
        clamp(dt * 12, 0, 1),
      );
      state.yaw = normalizeAngle(state.yaw + state.angularVelocityYaw * dt);
    } else {
      state.angularVelocityYaw *= Math.exp(-10 * dt);
    }

    // Lateral tire friction damping (generates drift slip when turning hard or handbraking)
    const newFwdX = Math.sin(state.yaw);
    const newFwdZ = Math.cos(state.yaw);
    const newRightX = Math.cos(state.yaw);
    const newRightZ = -Math.sin(state.yaw);

    // Reconstruct world XZ velocity before lateral damping, then re-project onto new yaw frame
    const worldVx = fwdX * vFwd + rightX * vLat;
    const worldVz = fwdZ * vFwd + rightZ * vLat;
    vFwd = worldVx * newFwdX + worldVz * newFwdZ;
    vLat = worldVx * newRightX + worldVz * newRightZ;

    // Damp lateral velocity according to tire grip
    vLat *= Math.exp(-effectiveGrip * dt);

    // Body roll from lateral acceleration
    const lateralG = (vFwd * state.angularVelocityYaw) / 18.0;
    targetRollOffset = clamp(-lateralG * 0.16, -0.18, 0.18);

    // Compute world velocity including slope vertical component
    state.velocity.x = newFwdX * vFwd + newRightX * vLat;
    state.velocity.z = newFwdZ * vFwd + newRightZ * vLat;
    const slopeVelY = vFwd * centerInfo.sample.slope;
    state.velocity.y = Math.max(slopeVelY, state.velocity.y - GRAVITY * dt * 0.25);
  } else {
    // Airborne physics: authentic 1:10 scale RC car mid-air throttle/brake gyroscopic pitch control
    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const gyroPitch = (throttle - brake) * 0.18;

    state.velocity.y -= GRAVITY * dt;
    state.velocity.x *= Math.exp(-0.08 * dt);
    state.velocity.z *= Math.exp(-0.08 * dt);
    state.angularVelocityYaw *= Math.exp(-2.2 * dt);
    state.yaw = normalizeAngle(state.yaw + state.angularVelocityYaw * dt * 0.35);
    targetPitchOffset = clamp(state.velocity.y * 0.045 + gyroPitch, -0.4, 0.4);
  }

  // 5. Integrate position
  state.position.x += state.velocity.x * dt;
  state.position.y += state.velocity.y * dt;
  state.position.z += state.velocity.z * dt;

  // Prevent falling beneath ground
  const postInfo = track.getSurfaceInfo(
    state.position.x,
    state.position.z,
    state.trackDistance,
    state.position.y,
  );
  if (state.position.y < postInfo.height) {
    if (!state.grounded && state.airborneTime > 0.16) {
      state.landingImpact = clamp(Math.abs(state.velocity.y) / 9.5, 0.25, 1.0);
    }
    state.position.y = postInfo.height;
    if (state.velocity.y < 0) state.velocity.y = 0;
    state.grounded = true;
    state.airborneTime = 0;
  }

  // 6. Track border / bridge guardrail containment
  const halfW = postInfo.sample.width * 0.5;
  const maxAllowedLat = postInfo.sample.hasWalls ? halfW - spec.chassisWidth * 0.48 : halfW + 5.6;
  if (Math.abs(postInfo.lateralOffset) > maxAllowedLat) {
    const sign = Math.sign(postInfo.lateralOffset);
    const excess = Math.abs(postInfo.lateralOffset) - maxAllowedLat;
    // Push back inward along flatRight
    state.position.x -= postInfo.sample.flatRight.x * sign * excess;
    state.position.z -= postInfo.sample.flatRight.z * sign * excess;

    // Reflect outward velocity component gently
    const vOut =
      state.velocity.x * postInfo.sample.flatRight.x * sign +
      state.velocity.z * postInfo.sample.flatRight.z * sign;
    if (vOut > 0) {
      if (postInfo.sample.hasWalls && vOut > 2.0) {
        state.wallImpact = Math.max(state.wallImpact, clamp(vOut / 18.0, 0.15, 1.0));
      }
      const restitution = postInfo.sample.hasWalls ? 1.35 : 1.15;
      state.velocity.x -= postInfo.sample.flatRight.x * sign * vOut * restitution;
      state.velocity.z -= postInfo.sample.flatRight.z * sign * vOut * restitution;
      // Scrub a bit of wall-grind speed
      state.velocity.x *= 0.88;
      state.velocity.z *= 0.88;
    }
  }

  // 7. Obstacle collisions (trees, rocks, fence posts, logs)
  const carRadius = spec.chassisWidth * 0.55;
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    const dx = state.position.x - obs.x;
    const dz = state.position.z - obs.z;
    const minDist = carRadius + obs.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist && state.position.y < obs.y + obs.height) {
      const dist = Math.max(0.001, Math.sqrt(distSq));
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = minDist - dist;
      state.position.x += nx * overlap;
      state.position.z += nz * overlap;

      const vn = state.velocity.x * nx + state.velocity.z * nz;
      if (vn < 0) {
        const impactNorm = clamp(Math.abs(vn) / 16.0, 0.18, 1.0);
        if (impactNorm > state.obstacleImpact) {
          state.obstacleImpact = impactNorm;
          state.obstacleImpactKind = obs.kind;
        }
        state.velocity.x -= 1.45 * vn * nx;
        state.velocity.z -= 1.45 * vn * nz;
        state.velocity.x *= 0.78;
        state.velocity.z *= 0.78;
      }
    }
  }

  // 8. 4-Wheel suspension sampling & chassis pitch/roll
  const halfWb = spec.wheelbase * 0.5;
  const halfTw = spec.trackWidth * 0.5;
  const finalFwdX = Math.sin(state.yaw);
  const finalFwdZ = Math.cos(state.yaw);
  const finalRightX = Math.cos(state.yaw);
  const finalRightZ = -Math.sin(state.yaw);

  const wheelOffsets: Array<[number, number]> = [
    [halfWb, -halfTw], // FL
    [halfWb, halfTw], // FR
    [-halfWb, -halfTw], // RL
    [-halfWb, halfTw], // RR
  ];

  const restLen = spec.suspensionRestLength;
  const wheelGroundHeights = [0, 0, 0, 0];

  for (let w = 0; w < 4; w++) {
    const [wf, wr] = wheelOffsets[w];
    const wx = state.position.x + finalFwdX * wf + finalRightX * wr;
    const wz = state.position.z + finalFwdZ * wf + finalRightZ * wr;
    const wInfo = track.getSurfaceInfo(wx, wz, state.trackDistance, state.position.y);
    wheelGroundHeights[w] = wInfo.height;
    const wheelDelta = wInfo.height - state.position.y;
    const targetComp = state.grounded
      ? clamp(0.45 + wheelDelta * 1.4 + state.landingImpact * 0.45, 0.05, 0.98)
      : 0.06;
    state.wheelCompressions[w] = lerp(state.wheelCompressions[w], targetComp, clamp(dt * 18, 0, 1));
  }

  // Terrain slope pitch + bank roll kept separate from sprung suspension squat/dive & lean
  const rawTerrainPitch = state.grounded
    ? Math.atan2(
        (wheelGroundHeights[0] + wheelGroundHeights[1]) * 0.5 -
          (wheelGroundHeights[2] + wheelGroundHeights[3]) * 0.5,
        spec.wheelbase,
      )
    : 0;
  const rawTerrainRoll = state.grounded
    ? Math.atan2(
        (wheelGroundHeights[0] + wheelGroundHeights[2]) * 0.5 -
          (wheelGroundHeights[1] + wheelGroundHeights[3]) * 0.5,
        spec.trackWidth,
      )
    : 0;

  state.terrainPitch = lerp(state.terrainPitch, clamp(rawTerrainPitch, -0.55, 0.55), clamp(dt * 14, 0, 1));
  state.terrainRoll = lerp(state.terrainRoll, clamp(rawTerrainRoll, -0.42, 0.42), clamp(dt * 14, 0, 1));
  state.pitch = lerp(state.pitch, clamp(targetPitchOffset, -0.45, 0.45), clamp(dt * 12, 0, 1));
  state.roll = lerp(state.roll, clamp(targetRollOffset, -0.25, 0.25), clamp(dt * 12, 0, 1));

  // 9. Update telemetry scalars & wheel spin
  state.forwardSpeed = state.velocity.x * finalFwdX + state.velocity.z * finalFwdZ;
  state.lateralSpeed = state.velocity.x * finalRightX + state.velocity.z * finalRightZ;
  state.speed = Math.hypot(state.velocity.x, state.velocity.z);
  state.wheelSpin += (state.forwardSpeed / spec.wheelRadius) * dt;

  const lateralRatio = state.speed > 1.5 ? Math.abs(state.lateralSpeed) / state.speed : 0;
  state.slipRatio = state.grounded
    ? clamp(lateralRatio * 1.6 + (input.handbrake && state.speed > 3 ? 0.45 : 0), 0, 1)
    : 0;

  // Stuck detection
  if (Math.abs(input.throttle) > 0.3 && state.speed < 1.1) {
    state.stuckTimer += dt;
  } else {
    state.stuckTimer = Math.max(0, state.stuckTimer - dt * 2);
  }
}

export function resolveVehicleCollisions(vehicles: VehiclePhysicsState[]): number {
  let maxImpact = 0;
  for (let i = 0; i < vehicles.length; i++) {
    for (let j = i + 1; j < vehicles.length; j++) {
      const a = vehicles[i];
      const b = vehicles[j];
      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const dz = b.position.z - a.position.z;

      if (Math.abs(dy) > 1.2) continue;

      const radA = a.spec.chassisWidth * 0.58;
      const radB = b.spec.chassisWidth * 0.58;
      const minDist = radA + radB;
      const distSq = dx * dx + dz * dz;

      if (distSq < minDist * minDist) {
        const dist = Math.max(0.001, Math.sqrt(distSq));
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        const totalMass = a.spec.mass + b.spec.mass;
        const shareA = b.spec.mass / totalMass;
        const shareB = a.spec.mass / totalMass;

        a.position.x -= nx * overlap * shareA;
        a.position.z -= nz * overlap * shareA;
        b.position.x += nx * overlap * shareB;
        b.position.z += nz * overlap * shareB;

        const rvx = b.velocity.x - a.velocity.x;
        const rvz = b.velocity.z - a.velocity.z;
        const velAlongNormal = rvx * nx + rvz * nz;

        if (velAlongNormal < 0) {
          const restitution = 0.45;
          const jImpulse = (-(1 + restitution) * velAlongNormal) / (1 / a.spec.mass + 1 / b.spec.mass);
          const ix = jImpulse * nx;
          const iz = jImpulse * nz;

          a.velocity.x -= ix / a.spec.mass;
          a.velocity.z -= iz / a.spec.mass;
          b.velocity.x += ix / b.spec.mass;
          b.velocity.z += iz / b.spec.mass;

          maxImpact = Math.max(maxImpact, Math.abs(velAlongNormal));
        }
      }
    }
  }
  return maxImpact;
}
