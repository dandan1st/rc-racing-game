import { Vector3 } from '@babylonjs/core';

export interface WindSample {
  /** Normalized horizontal wind direction (XZ) */
  dirX: number;
  dirZ: number;
  /** World-space horizontal velocity components */
  velX: number;
  velZ: number;
  /** Overall normalized wind strength (0.2 .. 1.6) */
  strength: number;
  /** Gust pulse factor (0 .. 1) */
  gustFactor: number;
}

export interface WindConfig {
  baseAngleRad: number;
  baseSpeed: number;
  gustAmplitude: number;
}

export const DEFAULT_WIND_CONFIG: WindConfig = {
  baseAngleRad: 0.48,
  baseSpeed: 0.62,
  gustAmplitude: 0.55,
};

/**
 * Pure deterministic wind state calculation for a given simulation timestamp.
 * Combines continuous airflow, slow directional meander, and multi-harmonic gusts.
 */
export function computeWindSample(
  elapsedSec: number,
  config: WindConfig = DEFAULT_WIND_CONFIG,
): WindSample {
  const angleDrift =
    Math.sin(elapsedSec * 0.14) * 0.24 + Math.cos(elapsedSec * 0.07 + 1.3) * 0.14;
  const angle = config.baseAngleRad + angleDrift;
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);

  // Smooth multi-frequency gust wave (0 .. 1)
  const waveA = Math.sin(elapsedSec * 0.42) * 0.5 + 0.5;
  const waveB = Math.sin(elapsedSec * 0.91 + 1.7) * 0.5 + 0.5;
  const swell = Math.pow(waveA * 0.65 + waveB * 0.35, 1.55);
  const gustFactor = Math.max(0, Math.min(1, swell));

  const strength = config.baseSpeed + gustFactor * config.gustAmplitude;
  return {
    dirX,
    dirZ,
    velX: dirX * strength,
    velZ: dirZ * strength,
    strength,
    gustFactor,
  };
}

/**
 * Spatial wind sample at a specific world coordinate (x, z) including traveling gust ripples.
 */
export function sampleWindAt(
  x: number,
  z: number,
  elapsedSec: number,
  config: WindConfig = DEFAULT_WIND_CONFIG,
): WindSample {
  const base = computeWindSample(elapsedSec, config);
  const proj = x * base.dirX + z * base.dirZ;
  const cross = -x * base.dirZ + z * base.dirX;
  const localWave =
    Math.sin(proj * 0.09 - elapsedSec * 1.9) * 0.14 +
    Math.cos(cross * 0.13 + elapsedSec * 1.1) * 0.08;
  const localStrength = Math.max(0.15, base.strength + localWave);

  return {
    dirX: base.dirX,
    dirZ: base.dirZ,
    velX: base.dirX * localStrength,
    velZ: base.dirZ * localStrength,
    strength: localStrength,
    gustFactor: Math.max(0, Math.min(1, base.gustFactor + localWave * 0.6)),
  };
}

export class WindSystem {
  public readonly config: WindConfig;
  public current: WindSample;
  public readonly windVector = new Vector3(0.5, 0.6, 0.3);
  public elapsedSec = 0;

  constructor(config: WindConfig = DEFAULT_WIND_CONFIG) {
    this.config = config;
    this.current = computeWindSample(0, config);
    this.syncVector();
  }

  public update(elapsedSec: number): WindSample {
    this.elapsedSec = elapsedSec;
    this.current = computeWindSample(elapsedSec, this.config);
    this.syncVector();
    return this.current;
  }

  private syncVector(): void {
    // Store horizontal wind velocity in X/Z and total wind strength in Y for shader uniforms
    this.windVector.set(this.current.velX, this.current.strength, this.current.velZ);
  }
}
