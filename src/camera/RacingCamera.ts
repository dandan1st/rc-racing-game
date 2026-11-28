import { Scene, TargetCamera, Vector3 } from '@babylonjs/core';
import { evaluateForestTerrainHeight } from '../environments/TerrainGenerator';
import { GeneratedTrack } from '../tracks/TrackGenerator';
import type { CameraMode, VehiclePhysicsState } from '../types/game';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function computeChaseCameraGroundHeight(
  track: GeneratedTrack,
  x: number,
  z: number,
  hintDistance: number,
): number {
  const surfInfo = track.getSurfaceInfo(x, z, hintDistance);
  const envId = track.definition.environmentId;
  if ((envId === 'forest' || envId === 'cascade') && !surfInfo.onTrack && !surfInfo.onBridge) {
    const absLat = Math.abs(surfInfo.lateralOffset);
    const halfW = surfInfo.sample.width * 0.5;
    const forestY = evaluateForestTerrainHeight(x, z, track, surfInfo.sample, absLat, halfW);
    return Math.max(surfInfo.height, forestY);
  }
  return surfInfo.height;
}

export function computeChaseCameraFov(mode: CameraMode, speedNorm: number): number {
  const t = clamp(speedNorm, 0, 1);
  if (mode === 'close') {
    return 0.84 + t * 0.16;
  }
  if (mode === 'cinematic') {
    return 0.76 + t * 0.14;
  }
  return 0.80 + t * 0.18;
}

export class RacingCamera {
  public readonly camera: TargetCamera;
  public mode: CameraMode = 'chase';

  private currentPos = new Vector3(0, 6, -15);
  private currentTarget = new Vector3(0, 1, 10);
  private trauma = 0;
  private flyoverDistance = 0;
  private turntableAngle = 0.6;

  constructor(scene: Scene) {
    this.camera = new TargetCamera('racingCam', new Vector3(0, 8, -14), scene);
    this.camera.minZ = 0.25;
    this.camera.maxZ = 950;
    this.camera.fov = 0.8;
    scene.activeCamera = this.camera;
  }

  public cycleMode(): CameraMode {
    const order: CameraMode[] = ['chase', 'close', 'cinematic'];
    const idx = order.indexOf(this.mode);
    this.mode = order[(idx + 1) % order.length];
    return this.mode;
  }

  public addTrauma(amount: number): void {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  public snapToVehicle(vehicle: VehiclePhysicsState): void {
    const fwdX = Math.sin(vehicle.yaw);
    const fwdZ = Math.cos(vehicle.yaw);
    this.currentPos.set(
      vehicle.position.x - fwdX * 5.6,
      vehicle.position.y + 2.35,
      vehicle.position.z - fwdZ * 5.6,
    );
    this.currentTarget.set(
      vehicle.position.x + fwdX * 4.0,
      vehicle.position.y + 0.8,
      vehicle.position.z + fwdZ * 4.0,
    );
    this.camera.position.copyFrom(this.currentPos);
    this.camera.setTarget(this.currentTarget);
  }

  public updateFlyover(track: GeneratedTrack, dt: number): void {
    this.flyoverDistance = track.wrapDistance(this.flyoverDistance + dt * 16);
    const camSample = track.sampleAtDistance(this.flyoverDistance);
    const lookSample = track.sampleAtDistance(this.flyoverDistance + 24);

    const sideWave = Math.sin(this.flyoverDistance * 0.025) * 7.5;
    const desiredPos = new Vector3(
      camSample.position.x + camSample.flatRight.x * sideWave,
      camSample.position.y + 4.4 + Math.cos(this.flyoverDistance * 0.02) * 1.4,
      camSample.position.z + camSample.flatRight.z * sideWave,
    );
    const desiredTarget = new Vector3(
      lookSample.position.x,
      lookSample.position.y + 2.6,
      lookSample.position.z,
    );

    const k = 1 - Math.exp(-3.5 * dt);
    Vector3.LerpToRef(this.currentPos, desiredPos, k, this.currentPos);
    Vector3.LerpToRef(this.currentTarget, desiredTarget, k, this.currentTarget);

    this.camera.fov = lerp(this.camera.fov, 0.78, 1 - Math.exp(-4 * dt));
    this.camera.position.copyFrom(this.currentPos);
    this.camera.setTarget(this.currentTarget);
  }

  public snapFlyoverTo(track: GeneratedTrack, dist: number): void {
    this.flyoverDistance = track.wrapDistance(dist);
    const camSample = track.sampleAtDistance(this.flyoverDistance);
    const lookSample = track.sampleAtDistance(this.flyoverDistance + 24);
    const sideWave = Math.sin(this.flyoverDistance * 0.025) * 7.5;
    this.currentPos.set(
      camSample.position.x + camSample.flatRight.x * sideWave,
      camSample.position.y + 4.8,
      camSample.position.z + camSample.flatRight.z * sideWave,
    );
    this.currentTarget.set(
      lookSample.position.x,
      lookSample.position.y + 2.4,
      lookSample.position.z,
    );
    this.camera.fov = 0.78;
    this.camera.position.copyFrom(this.currentPos);
    this.camera.setTarget(this.currentTarget);
  }

  public updateTurntable(vehicle: VehiclePhysicsState, dt: number): void {
    this.turntableAngle += dt * 0.55;
    const radius = 3.6;
    const cx = vehicle.position.x;
    const cy = vehicle.position.y;
    const cz = vehicle.position.z;

    const sinA = Math.sin(this.turntableAngle);
    const cosA = Math.cos(this.turntableAngle);
    // Camera right vector when looking from (sinA, cosA) toward origin is (-cosA, sinA)
    const shiftLeft = -0.78;
    const desiredPos = new Vector3(
      cx + sinA * radius - cosA * shiftLeft,
      cy + 1.42,
      cz + cosA * radius + sinA * shiftLeft,
    );
    const desiredTarget = new Vector3(
      cx - cosA * shiftLeft,
      cy + 0.48,
      cz + sinA * shiftLeft,
    );

    const k = 1 - Math.exp(-8 * dt);
    Vector3.LerpToRef(this.currentPos, desiredPos, k, this.currentPos);
    Vector3.LerpToRef(this.currentTarget, desiredTarget, k, this.currentTarget);

    this.camera.fov = lerp(this.camera.fov, 0.68, 1 - Math.exp(-6 * dt));
    this.camera.position.copyFrom(this.currentPos);
    this.camera.setTarget(this.currentTarget);
  }

  public snapToTurntable(vehicle: VehiclePhysicsState): void {
    const radius = 3.6;
    const cx = vehicle.position.x;
    const cy = vehicle.position.y;
    const cz = vehicle.position.z;
    const sinA = Math.sin(this.turntableAngle);
    const cosA = Math.cos(this.turntableAngle);
    const shiftLeft = -0.78;
    this.currentPos.set(
      cx + sinA * radius - cosA * shiftLeft,
      cy + 1.42,
      cz + cosA * radius + sinA * shiftLeft,
    );
    this.currentTarget.set(
      cx - cosA * shiftLeft,
      cy + 0.48,
      cz + sinA * shiftLeft,
    );
    this.camera.fov = 0.68;
    this.camera.position.copyFrom(this.currentPos);
    this.camera.setTarget(this.currentTarget);
  }

  public updateChase(vehicle: VehiclePhysicsState, track: GeneratedTrack, dt: number): void {
    let distBack = 5.2;
    let heightUp = 1.85;
    let lookAhead = 5.2;
    let posDamp = 10.5;
    let targetDamp = 14.0;

    if (this.mode === 'close') {
      distBack = 3.55;
      heightUp = 1.32;
      lookAhead = 6.0;
      posDamp = 14.0;
      targetDamp = 18.0;
    } else if (this.mode === 'cinematic') {
      distBack = 8.4;
      heightUp = 4.2;
      lookAhead = 5.6;
      posDamp = 6.5;
      targetDamp = 9.0;
    }

    const speedNorm = clamp(vehicle.speed / vehicle.spec.maxSpeed, 0, 1.1);
    const dynamicDist = distBack + speedNorm * 0.85;
    const dynamicFov = computeChaseCameraFov(this.mode, speedNorm);

    const fwdX = Math.sin(vehicle.yaw);
    const fwdZ = Math.cos(vehicle.yaw);
    // Blend vehicle forward with velocity direction slightly for natural drift framing
    let dirX = fwdX;
    let dirZ = fwdZ;
    if (vehicle.speed > 5) {
      const vnX = vehicle.velocity.x / vehicle.speed;
      const vnZ = vehicle.velocity.z / vehicle.speed;
      dirX = lerp(fwdX, vnX, 0.28);
      dirZ = lerp(fwdZ, vnZ, 0.28);
      const len = Math.hypot(dirX, dirZ) || 1;
      dirX /= len;
      dirZ /= len;
    }

    const desiredX = vehicle.position.x - dirX * dynamicDist;
    const desiredZ = vehicle.position.z - dirZ * dynamicDist;
    let desiredY = vehicle.position.y + heightUp - (vehicle.pitch + vehicle.terrainPitch) * 1.1;

    // Prevent camera from dipping under surrounding terrain, FBM ridges, or bridge
    const groundAtCam = computeChaseCameraGroundHeight(track, desiredX, desiredZ, vehicle.trackDistance);
    desiredY = Math.max(desiredY, groundAtCam + 0.95);

    const desiredPos = new Vector3(desiredX, desiredY, desiredZ);
    const desiredTarget = new Vector3(
      vehicle.position.x + fwdX * lookAhead,
      vehicle.position.y + 1.05,
      vehicle.position.z + fwdZ * lookAhead,
    );

    const kPos = 1 - Math.exp(-posDamp * dt);
    const kTgt = 1 - Math.exp(-targetDamp * dt);
    Vector3.LerpToRef(this.currentPos, desiredPos, kPos, this.currentPos);
    Vector3.LerpToRef(this.currentTarget, desiredTarget, kTgt, this.currentTarget);

    // Trauma camera shake on landings/collisions
    this.trauma = Math.max(0, this.trauma - dt * 2.4);
    const shakeMag = this.trauma * this.trauma * 0.26;
    const shakeX = shakeMag > 0.001 ? (Math.random() - 0.5) * shakeMag : 0;
    const shakeY = shakeMag > 0.001 ? (Math.random() - 0.5) * shakeMag : 0;

    this.camera.fov = lerp(this.camera.fov, dynamicFov, 1 - Math.exp(-6 * dt));
    this.camera.position.set(
      this.currentPos.x + shakeX,
      this.currentPos.y + shakeY,
      this.currentPos.z,
    );
    this.camera.setTarget(this.currentTarget);
  }
}
