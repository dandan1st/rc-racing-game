import { CASCADE_STREAMS, CASCADE_WATERFALL } from '../environments/CascadeHydrology';
import type { WindSample } from '../environments/WindSystem';
import type {
  ObstacleCollider,
  SurfaceType,
  VehicleArchetypeId,
  VehiclePhysicsState,
} from '../types/game';

export type AudioEnvironmentPreset = 'forest' | 'city' | 'school' | 'cascade';
export type CollisionAudioKind = 'car' | 'obstacle' | 'wall' | 'landing';

export interface VehicleMotorAudioProfile {
  archetype: VehicleArchetypeId;
  baseHz: number;
  speedHzSpan: number;
  throttleHzBoost: number;
  airRevBoostHz: number;
  gearRatio: number;
  escPwmBaseHz: number;
  escPwmGain: number;
  osc1Type: OscillatorType;
  osc2Type: OscillatorType;
  filterFreqBase: number;
  filterFreqSpan: number;
  filterQ: number;
  baseGain: number;
}

export interface SurfaceAudioProfile {
  surface: SurfaceType;
  rollFilterType: BiquadFilterType;
  rollBaseFreq: number;
  rollSpeedSpan: number;
  rollQ: number;
  rollGain: number;
  textureMode: 'none' | 'pebble' | 'squelch' | 'bubble' | 'rustle' | 'plank';
  textureModHz: number;
  textureModDepth: number;
  slipMode: 'screech' | 'scatter' | 'splash' | 'swish' | 'rumble';
  slipFreq: number;
  slipQ: number;
  slipGain: number;
}

const MOTOR_PROFILES: Record<VehicleArchetypeId, VehicleMotorAudioProfile> = {
  // High-revving crisp 1:10 competition buggy: high KV whine + tight spur/pinion mesh
  buggy: {
    archetype: 'buggy',
    baseHz: 118,
    speedHzSpan: 345,
    throttleHzBoost: 78,
    airRevBoostHz: 175,
    gearRatio: 2.02,
    escPwmBaseHz: 1850,
    escPwmGain: 0.014,
    osc1Type: 'sawtooth',
    osc2Type: 'triangle',
    filterFreqBase: 320,
    filterFreqSpan: 1750,
    filterQ: 1.9,
    baseGain: 0.044,
  },
  // Punchy stadium truggy: wider mid-range torque growl + slightly coarser gear ratio
  truggy: {
    archetype: 'truggy',
    baseHz: 94,
    speedHzSpan: 270,
    throttleHzBoost: 64,
    airRevBoostHz: 145,
    gearRatio: 1.76,
    escPwmBaseHz: 1480,
    escPwmGain: 0.012,
    osc1Type: 'sawtooth',
    osc2Type: 'square',
    filterFreqBase: 260,
    filterFreqSpan: 1380,
    filterQ: 1.5,
    baseGain: 0.048,
  },
  // Clean touring/rally brushless: smooth turbine-like dual harmonic + crisp belt drive
  rally: {
    archetype: 'rally',
    baseHz: 132,
    speedHzSpan: 380,
    throttleHzBoost: 85,
    airRevBoostHz: 160,
    gearRatio: 2.5,
    escPwmBaseHz: 2150,
    escPwmGain: 0.015,
    osc1Type: 'triangle',
    osc2Type: 'sawtooth',
    filterFreqBase: 380,
    filterFreqSpan: 1900,
    filterQ: 2.15,
    baseGain: 0.042,
  },
  // Heavy 4WD monster truck: low-end electric torquey hum + chunky drivetrain whine
  monster: {
    archetype: 'monster',
    baseHz: 72,
    speedHzSpan: 205,
    throttleHzBoost: 52,
    airRevBoostHz: 120,
    gearRatio: 1.52,
    escPwmBaseHz: 1180,
    escPwmGain: 0.01,
    osc1Type: 'square',
    osc2Type: 'sawtooth',
    filterFreqBase: 195,
    filterFreqSpan: 1050,
    filterQ: 1.25,
    baseGain: 0.052,
  },
};

const SURFACE_PROFILES: Record<SurfaceType, SurfaceAudioProfile> = {
  // Grass: soft high-mid leafy swish/rustle with gentle fluttering modulation
  grass: {
    surface: 'grass',
    rollFilterType: 'bandpass',
    rollBaseFreq: 1650,
    rollSpeedSpan: 1250,
    rollQ: 0.72,
    rollGain: 0.088,
    textureMode: 'rustle',
    textureModHz: 14,
    textureModDepth: 520,
    slipMode: 'swish',
    slipFreq: 2150,
    slipQ: 0.9,
    slipGain: 0.125,
  },
  // Water / Puddle: bubbly liquid slosh & high splash hiss
  puddle: {
    surface: 'puddle',
    rollFilterType: 'bandpass',
    rollBaseFreq: 1450,
    rollSpeedSpan: 1550,
    rollQ: 1.45,
    rollGain: 0.165,
    textureMode: 'bubble',
    textureModHz: 22,
    textureModDepth: 780,
    slipMode: 'splash',
    slipFreq: 2450,
    slipQ: 1.05,
    slipGain: 0.21,
  },
  // Gravel / Stone: crisp high-Q crunchy pebble impacts & loose rock scatter
  gravel: {
    surface: 'gravel',
    rollFilterType: 'bandpass',
    rollBaseFreq: 1180,
    rollSpeedSpan: 1120,
    rollQ: 2.3,
    rollGain: 0.105,
    textureMode: 'pebble',
    textureModHz: 32,
    textureModDepth: 680,
    slipMode: 'scatter',
    slipFreq: 1920,
    slipQ: 1.85,
    slipGain: 0.165,
  },
  // Compacted Dirt: warm earthy rumble with moderate grit
  dirt: {
    surface: 'dirt',
    rollFilterType: 'lowpass',
    rollBaseFreq: 480,
    rollSpeedSpan: 580,
    rollQ: 0.95,
    rollGain: 0.072,
    textureMode: 'pebble',
    textureModHz: 18,
    textureModDepth: 280,
    slipMode: 'rumble',
    slipFreq: 980,
    slipQ: 1.15,
    slipGain: 0.135,
  },
  // Wet Mud: thick low-mid suction squelch & sticky tire slap
  mud: {
    surface: 'mud',
    rollFilterType: 'bandpass',
    rollBaseFreq: 390,
    rollSpeedSpan: 440,
    rollQ: 2.8,
    rollGain: 0.115,
    textureMode: 'squelch',
    textureModHz: 9.5,
    textureModDepth: 310,
    slipMode: 'rumble',
    slipFreq: 660,
    slipQ: 2.1,
    slipGain: 0.155,
  },
  // Wooden Bridge: hollow warm plank cadence & timber resonance
  wood: {
    surface: 'wood',
    rollFilterType: 'bandpass',
    rollBaseFreq: 310,
    rollSpeedSpan: 340,
    rollQ: 2.4,
    rollGain: 0.082,
    textureMode: 'plank',
    textureModHz: 16,
    textureModDepth: 160,
    slipMode: 'rumble',
    slipFreq: 780,
    slipQ: 1.4,
    slipGain: 0.11,
  },
  // Asphalt: quiet smooth rubber roll + resonant high-Q drift tire screech
  asphalt: {
    surface: 'asphalt',
    rollFilterType: 'lowpass',
    rollBaseFreq: 360,
    rollSpeedSpan: 420,
    rollQ: 0.6,
    rollGain: 0.036,
    textureMode: 'none',
    textureModHz: 0,
    textureModDepth: 0,
    slipMode: 'screech',
    slipFreq: 1580,
    slipQ: 4.8,
    slipGain: 0.155,
  },
  // Concrete / Stone paving: firmer bright tire hum + tight chirp on slip
  concrete: {
    surface: 'concrete',
    rollFilterType: 'bandpass',
    rollBaseFreq: 560,
    rollSpeedSpan: 640,
    rollQ: 0.85,
    rollGain: 0.048,
    textureMode: 'plank',
    textureModHz: 11,
    textureModDepth: 110,
    slipMode: 'screech',
    slipFreq: 1760,
    slipQ: 4.2,
    slipGain: 0.15,
  },
  // Loose Sand: airy wide sizzle & soft granular drag
  sand: {
    surface: 'sand',
    rollFilterType: 'highpass',
    rollBaseFreq: 1350,
    rollSpeedSpan: 1100,
    rollQ: 0.75,
    rollGain: 0.092,
    textureMode: 'rustle',
    textureModHz: 20,
    textureModDepth: 420,
    slipMode: 'swish',
    slipFreq: 1980,
    slipQ: 0.85,
    slipGain: 0.14,
  },
};

export function getVehicleMotorAudioProfile(archetype: VehicleArchetypeId): VehicleMotorAudioProfile {
  return MOTOR_PROFILES[archetype] ?? MOTOR_PROFILES.buggy;
}

export function getSurfaceAudioProfile(surface: SurfaceType): SurfaceAudioProfile {
  return SURFACE_PROFILES[surface] ?? SURFACE_PROFILES.dirt;
}

/**
 * Pure spatial proximity curve for running streams and waterfall audio.
 * Returns normalized gain multiplier in [0 .. 1].
 */
export function computeStreamAudioGain(
  x: number,
  z: number,
  preset: AudioEnvironmentPreset = 'forest',
): number {
  if (preset === 'cascade') {
    const wfDist = Math.hypot(x - CASCADE_WATERFALL.poolX, z - (CASCADE_WATERFALL.poolZ + 5));
    const wfNorm = wfDist < 95 ? 1 - wfDist / 95 : 0;
    const wfGain = wfNorm * wfNorm;

    let minStreamDist = Infinity;
    for (let s = 0; s < CASCADE_STREAMS.length; s++) {
      const pts = CASCADE_STREAMS[s].points;
      for (let i = 0; i < pts.length - 1; i++) {
        const vx = pts[i + 1].x - pts[i].x;
        const vz = pts[i + 1].z - pts[i].z;
        const lenSq = vx * vx + vz * vz;
        const t =
          lenSq > 1e-6
            ? Math.max(0, Math.min(1, ((x - pts[i].x) * vx + (z - pts[i].z) * vz) / lenSq))
            : 0;
        const d = Math.hypot(x - (pts[i].x + vx * t), z - (pts[i].z + vz * t));
        if (d < minStreamDist) minStreamDist = d;
      }
    }
    const stNorm = minStreamDist < 48 ? 1 - minStreamDist / 48 : 0;
    const stGain = stNorm * stNorm * 0.72;
    return Math.min(1, Math.max(wfGain, stGain));
  }

  const dx = Math.max(0, Math.abs(x - 140) - 24);
  const dz = Math.max(0, Math.abs(z - 125) - 6);
  const dist = Math.hypot(dx, dz);
  if (dist >= 70) return 0;
  const norm = 1 - dist / 70;
  return norm * norm;
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Multi-layer electric motor synth (rotor fundamental + gear mesh + ESC PWM whine)
  private motorOsc1: OscillatorNode | null = null;
  private motorOsc2: OscillatorNode | null = null;
  private motorEscOsc: OscillatorNode | null = null;
  private motorEscGain: GainNode | null = null;
  private motorGain: GainNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  private currentMotorArchetype: VehicleArchetypeId | null = null;

  // Material-specific rolling & slip channels
  private rollFilter: BiquadFilterNode | null = null;
  private rollGain: GainNode | null = null;
  private rollTexLfo: OscillatorNode | null = null;
  private rollTexLfoGain: GainNode | null = null;
  private slipFilter: BiquadFilterNode | null = null;
  private slipGain: GainNode | null = null;
  private lastSurface: SurfaceType | null = null;

  // Environmental Ambience Nodes
  private envPreset: AudioEnvironmentPreset = 'forest';
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private leafRustleGain: GainNode | null = null;
  private leafRustleFilter: BiquadFilterNode | null = null;
  private streamGain: GainNode | null = null;
  private streamFilter: BiquadFilterNode | null = null;
  private cityBedGain: GainNode | null = null;
  private cityBedFilter: BiquadFilterNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.65;
  private muted = false;
  private initialized = false;
  private activeInRace = false;
  private birdCooldownSec = 3.5;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.masterGain = master;

      // 1. Brushless RC Motor Synth (rotor + gear mesh + ESC high-frequency PWM whine)
      const motorFilter = ctx.createBiquadFilter();
      motorFilter.type = 'bandpass';
      motorFilter.frequency.value = 320;
      motorFilter.Q.value = 1.6;

      const motorGain = ctx.createGain();
      motorGain.gain.value = 0;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 110;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 220;

      const escOsc = ctx.createOscillator();
      escOsc.type = 'sine';
      escOsc.frequency.value = 1850;
      const escGain = ctx.createGain();
      escGain.gain.value = 0;

      osc1.connect(motorFilter);
      osc2.connect(motorFilter);
      motorFilter.connect(motorGain);
      escOsc.connect(escGain);
      escGain.connect(motorGain);
      motorGain.connect(master);

      osc1.start();
      osc2.start();
      escOsc.start();

      this.motorOsc1 = osc1;
      this.motorOsc2 = osc2;
      this.motorEscOsc = escOsc;
      this.motorEscGain = escGain;
      this.motorFilter = motorFilter;
      this.motorGain = motorGain;

      // 2. Shared Noise Buffer for Rolling Surface, Tire Slide, Water, Wind & Ambience
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = noiseBuf;

      // 2a. Surface rolling texture channel (with LFO modulation for pebbles/water/mud/planks)
      const rollSource = ctx.createBufferSource();
      rollSource.buffer = noiseBuf;
      rollSource.loop = true;

      const rollFilter = ctx.createBiquadFilter();
      rollFilter.type = 'bandpass';
      rollFilter.frequency.value = 600;
      rollFilter.Q.value = 1.0;

      const rollTexLfo = ctx.createOscillator();
      rollTexLfo.type = 'sine';
      rollTexLfo.frequency.value = 18;
      const rollTexLfoGain = ctx.createGain();
      rollTexLfoGain.gain.value = 0;
      rollTexLfo.connect(rollTexLfoGain);
      rollTexLfoGain.connect(rollFilter.frequency);
      rollTexLfo.start();

      const rollGain = ctx.createGain();
      rollGain.gain.value = 0;

      rollSource.connect(rollFilter);
      rollFilter.connect(rollGain);
      rollGain.connect(master);
      rollSource.start();

      this.rollFilter = rollFilter;
      this.rollGain = rollGain;
      this.rollTexLfo = rollTexLfo;
      this.rollTexLfoGain = rollTexLfoGain;

      // 2b. Dedicated Tire Slip / Skid / Spray channel
      const slipSource = ctx.createBufferSource();
      slipSource.buffer = noiseBuf;
      slipSource.loop = true;

      const slipFilter = ctx.createBiquadFilter();
      slipFilter.type = 'bandpass';
      slipFilter.frequency.value = 1200;
      slipFilter.Q.value = 1.6;

      const slipGain = ctx.createGain();
      slipGain.gain.value = 0;

      slipSource.connect(slipFilter);
      slipFilter.connect(slipGain);
      slipGain.connect(master);
      slipSource.start();
      this.slipFilter = slipFilter;
      this.slipGain = slipGain;

      // 3. Dynamic Wind Bed (lowpass whoosh modulated by wind gusts)
      const windSource = ctx.createBufferSource();
      windSource.buffer = noiseBuf;
      windSource.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 340;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.024;

      windSource.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSource.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // 4. Tree Canopy Leaf Rustle (high-mid bandpass triggered by wind gusts)
      const leafSource = ctx.createBufferSource();
      leafSource.buffer = noiseBuf;
      leafSource.loop = true;

      const leafFilter = ctx.createBiquadFilter();
      leafFilter.type = 'bandpass';
      leafFilter.frequency.value = 2100;
      leafFilter.Q.value = 0.85;

      const leafGain = ctx.createGain();
      leafGain.gain.value = 0.01;

      leafSource.connect(leafFilter);
      leafFilter.connect(leafGain);
      leafGain.connect(master);
      leafSource.start();
      this.leafRustleFilter = leafFilter;
      this.leafRustleGain = leafGain;

      // 5. Spatialized Forest Creek Water Ambience (louder near bridge stream)
      const streamSource = ctx.createBufferSource();
      streamSource.buffer = noiseBuf;
      streamSource.loop = true;

      const streamFilter = ctx.createBiquadFilter();
      streamFilter.type = 'bandpass';
      streamFilter.frequency.value = 920;
      streamFilter.Q.value = 0.7;

      const streamGain = ctx.createGain();
      streamGain.gain.value = 0.0;

      streamSource.connect(streamFilter);
      streamFilter.connect(streamGain);
      streamGain.connect(master);
      streamSource.start();
      this.streamFilter = streamFilter;
      this.streamGain = streamGain;

      // 6. Urban / Campus Air Bed (soft distant low-frequency city/courtyard hum)
      const citySource = ctx.createBufferSource();
      citySource.buffer = noiseBuf;
      citySource.loop = true;

      const cityFilter = ctx.createBiquadFilter();
      cityFilter.type = 'bandpass';
      cityFilter.frequency.value = 145;
      cityFilter.Q.value = 0.9;

      const cityGain = ctx.createGain();
      cityGain.gain.value = 0.0;

      citySource.connect(cityFilter);
      cityFilter.connect(cityGain);
      cityGain.connect(master);
      citySource.start();
      this.cityBedFilter = cityFilter;
      this.cityBedGain = cityGain;

      this.initialized = true;
    } catch {
      // Ignore Web Audio errors in headless environments without audio devices
    }
  }

  public setEnvironmentPreset(preset: AudioEnvironmentPreset): void {
    this.envPreset = preset;
    if (this.initialized && this.ctx) {
      const t = this.ctx.currentTime;
      const isWildWater = preset === 'forest' || preset === 'cascade';
      if (!isWildWater) {
        this.streamGain?.gain.setTargetAtTime(0, t, 0.1);
      }
      if (isWildWater) {
        this.cityBedGain?.gain.setTargetAtTime(0, t, 0.1);
      }
    }
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setRaceActive(active: boolean): void {
    this.activeInRace = active;
    if (!active && this.ctx) {
      const t = this.ctx.currentTime;
      this.motorGain?.gain.setTargetAtTime(0, t, 0.06);
      this.rollGain?.gain.setTargetAtTime(0, t, 0.06);
      this.slipGain?.gain.setTargetAtTime(0, t, 0.06);
    }
  }

  public updateEnvironmentAudio(
    dt: number,
    wind: WindSample,
    listenerPos: { x: number; z: number },
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state === 'suspended') return;

    const t = this.ctx.currentTime;
    const strengthNorm = Math.min(1.5, Math.max(0.2, wind.strength));
    const isWildWater = this.envPreset === 'forest' || this.envPreset === 'cascade';

    // Wind intensity & pitch vary by environment preset (canyon gusts in city, canopy rustle in forest/cascade/school)
    const windBase = this.envPreset === 'city' ? 0.025 : this.envPreset === 'school' ? 0.018 : 0.022;
    const windPitch = this.envPreset === 'city' ? 320 + wind.gustFactor * 340 : 250 + wind.gustFactor * 260;
    this.windGain?.gain.setTargetAtTime(windBase * (0.65 + strengthNorm * 0.72), t, 0.14);
    this.windFilter?.frequency.setTargetAtTime(windPitch, t, 0.18);

    // Leaf canopy rustle (prominent in Forest/Cascade, gentle in School, silent in concrete City)
    const leafScale = isWildWater ? 1.0 : this.envPreset === 'school' ? 0.45 : 0.06;
    const rustleBase = (this.activeInRace ? 0.011 : 0.008) * leafScale;
    this.leafRustleGain?.gain.setTargetAtTime(
      rustleBase * (0.4 + wind.gustFactor * 1.45),
      t,
      0.16,
    );
    this.leafRustleFilter?.frequency.setTargetAtTime(1750 + wind.gustFactor * 950, t, 0.18);

    // Spatialized creek streams & waterfall roar in Forest Rush and Cascade Creek
    if (isWildWater) {
      const streamProx = computeStreamAudioGain(listenerPos.x, listenerPos.z, this.envPreset);
      const baseStreamCap =
        this.envPreset === 'cascade'
          ? (this.activeInRace ? 0.115 : 0.085)
          : (this.activeInRace ? 0.095 : 0.07);
      const targetStreamVol = streamProx * baseStreamCap;
      this.streamGain?.gain.setTargetAtTime(targetStreamVol, t, 0.12);
      this.streamFilter?.frequency.setTargetAtTime(
        (this.envPreset === 'cascade' ? 760 : 820) + Math.sin(t * 2.7) * 140 + streamProx * 320,
        t,
        0.12,
      );
      this.cityBedGain?.gain.setTargetAtTime(0, t, 0.15);
    } else {
      this.streamGain?.gain.setTargetAtTime(0, t, 0.12);
      const cityBedTarget = this.envPreset === 'city' ? 0.022 : 0.011;
      this.cityBedGain?.gain.setTargetAtTime(cityBedTarget, t, 0.2);
      this.cityBedFilter?.frequency.setTargetAtTime(
        this.envPreset === 'city' ? 155 + Math.sin(t * 0.6) * 20 : 120,
        t,
        0.2,
      );
    }

    // Birds in Forest/Cascade (frequent) and School courtyard (occasional), omitted in dense City downtown
    if (!this.muted && this.envPreset !== 'city') {
      this.birdCooldownSec -= dt;
      if (this.birdCooldownSec <= 0) {
        this.birdCooldownSec = isWildWater
          ? 6.0 + Math.random() * 7.0
          : 11.0 + Math.random() * 10.0;
        this.playBirdChirp(this.envPreset === 'school' ? 0.65 : 1.0);
      }
    }
  }

  private playBirdChirp(volumeScale = 1.0): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const baseFreq = 2400 + Math.random() * 1100;
    const notes = Math.random() < 0.5 ? 2 : 3;
    for (let i = 0; i < notes; i++) {
      const delayMs = i * (95 + Math.random() * 45);
      setTimeout(() => {
        if (!this.ctx || !this.masterGain || this.muted) return;
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        const f0 = baseFreq * (i % 2 === 0 ? 1.0 : 1.18);
        osc.frequency.setValueAtTime(f0, t);
        osc.frequency.exponentialRampToValueAtTime(f0 * 1.24, t + 0.055);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.022 * volumeScale, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.095);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.11);
      }, delayMs);
    }
  }

  public playWaterSplash(intensity = 0.8): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const dur = 0.28;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp((-i / ch.length) * 3.1);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1950, t);
    filter.frequency.exponentialRampToValueAtTime(520, t + dur);
    filter.Q.value = 0.9;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.28, 0.13 * intensity), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
  }

  public updateVehicleAudio(state: VehiclePhysicsState, throttle: number): void {
    if (!this.initialized || !this.ctx || !this.activeInRace) return;
    if (this.ctx.state === 'suspended') return;

    const t = this.ctx.currentTime;
    const profile = getVehicleMotorAudioProfile(state.spec.id);

    // Apply vehicle-specific oscillator timbre when archetype changes
    if (this.currentMotorArchetype !== profile.archetype && this.motorOsc1 && this.motorOsc2) {
      this.motorOsc1.type = profile.osc1Type;
      this.motorOsc2.type = profile.osc2Type;
      if (this.motorFilter) {
        this.motorFilter.Q.value = profile.filterQ;
      }
      this.currentMotorArchetype = profile.archetype;
    }

    const speedRatio = Math.min(1.18, state.speed / Math.max(1, state.spec.maxSpeed));
    const airborneSpinBoost = state.grounded ? 0 : throttle * profile.airRevBoostHz;
    const rotorFreq =
      profile.baseHz +
      speedRatio * profile.speedHzSpan +
      throttle * profile.throttleHzBoost +
      airborneSpinBoost;

    this.motorOsc1?.frequency.setTargetAtTime(rotorFreq, t, 0.04);
    this.motorOsc2?.frequency.setTargetAtTime(rotorFreq * profile.gearRatio, t, 0.04);
    this.motorEscOsc?.frequency.setTargetAtTime(
      profile.escPwmBaseHz + speedRatio * 480 + throttle * 320,
      t,
      0.05,
    );
    this.motorEscGain?.gain.setTargetAtTime(
      profile.escPwmGain * (0.35 + throttle * 0.65),
      t,
      0.04,
    );
    this.motorFilter?.frequency.setTargetAtTime(
      profile.filterFreqBase + speedRatio * profile.filterFreqSpan + throttle * 260,
      t,
      0.05,
    );

    const targetMotorVol =
      profile.baseGain + speedRatio * 0.075 + throttle * 0.042 + (state.grounded ? 0 : 0.015);
    this.motorGain?.gain.setTargetAtTime(targetMotorVol, t, 0.05);

    // Surface-specific rolling & slip sound synthesis
    const surfProfile = getSurfaceAudioProfile(state.currentSurface);
    if (this.lastSurface !== state.currentSurface && this.rollFilter) {
      this.rollFilter.type = surfProfile.rollFilterType;
      this.lastSurface = state.currentSurface;
    }

    if (!state.grounded || state.speed < 1.1) {
      this.rollGain?.gain.setTargetAtTime(0, t, 0.05);
      this.slipGain?.gain.setTargetAtTime(0, t, 0.05);
      return;
    }

    const spdNorm = Math.min(1.1, state.speed / Math.max(1, state.spec.maxSpeed));
    const speedFactor = Math.min(1.0, state.speed / 28);

    // Rolling tire-surface layer
    const rollFreq = surfProfile.rollBaseFreq + spdNorm * surfProfile.rollSpeedSpan;
    this.rollFilter?.frequency.setTargetAtTime(rollFreq, t, 0.04);
    this.rollFilter?.Q.setTargetAtTime(surfProfile.rollQ, t, 0.05);
    this.rollGain?.gain.setTargetAtTime(surfProfile.rollGain * speedFactor, t, 0.04);

    // Granular / bubbly / squelchy / plank cadence modulation
    if (this.rollTexLfo && this.rollTexLfoGain) {
      const modHz = surfProfile.textureModHz * (0.45 + spdNorm * 0.85);
      this.rollTexLfo.frequency.setTargetAtTime(Math.max(0.5, modHz), t, 0.06);
      this.rollTexLfoGain.gain.setTargetAtTime(
        surfProfile.textureMode === 'none' ? 0 : surfProfile.textureModDepth * speedFactor,
        t,
        0.05,
      );
    }

    // Slip / Drift / Spray channel
    let slipVol = 0;
    if (state.currentSurface === 'puddle') {
      slipVol = Math.min(0.22, speedFactor * surfProfile.slipGain);
    } else if (state.slipRatio > 0.18) {
      const slipStrength = Math.min(1.0, (state.slipRatio - 0.15) / 0.65);
      slipVol = slipStrength * surfProfile.slipGain * Math.min(1.0, state.speed / 14);
    }
    this.slipFilter?.frequency.setTargetAtTime(
      surfProfile.slipFreq + spdNorm * 320,
      t,
      0.04,
    );
    this.slipFilter?.Q.setTargetAtTime(surfProfile.slipQ, t, 0.05);
    this.slipGain?.gain.setTargetAtTime(slipVol, t, 0.04);
  }

  public playTone(freq: number, duration: number, type: OscillatorType = 'sine', gain = 0.14): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + duration);
  }

  public playCountdownBeep(go: boolean): void {
    this.playTone(go ? 880 : 440, go ? 0.35 : 0.16, 'triangle', go ? 0.2 : 0.14);
  }

  public playLapChime(): void {
    this.playTone(587.33, 0.14, 'triangle', 0.15);
    setTimeout(() => this.playTone(880, 0.24, 'triangle', 0.15), 95);
  }

  public playFinishFanfare(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      setTimeout(() => this.playTone(n, 0.26, 'triangle', 0.16), idx * 105);
    });
  }

  /**
   * Layered material-aware collision synth for vehicle bumps, obstacle hits, guardrails, and landings.
   */
  public playCollision(
    kind: CollisionAudioKind,
    strength: number,
    obstacleKind?: ObstacleCollider['kind'],
  ): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const s = Math.max(0.15, Math.min(1.0, strength));
    const t = this.ctx.currentTime;

    // 1. Low body thump / suspension punch
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    let fStart = 135;
    let fEnd = 40;
    let dur = 0.16;

    if (kind === 'car') {
      thump.type = 'triangle';
      fStart = 210 + s * 70;
      fEnd = 68;
      dur = 0.14;
    } else if (kind === 'wall') {
      thump.type = 'sawtooth';
      fStart = 170;
      fEnd = 52;
      dur = 0.18;
    } else if (kind === 'obstacle') {
      thump.type = obstacleKind === 'rock' ? 'square' : 'triangle';
      fStart = obstacleKind === 'rock' ? 240 : 120;
      fEnd = obstacleKind === 'rock' ? 80 : 38;
      dur = 0.17;
    } else {
      // Landing suspension thump
      thump.type = 'sine';
      fStart = 120;
      fEnd = 34;
      dur = 0.18;
    }

    thump.frequency.setValueAtTime(fStart, t);
    thump.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    thumpGain.gain.setValueAtTime(Math.min(0.28, 0.08 + s * 0.16), t);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    thump.start(t);
    thump.stop(t + dur + 0.02);

    // 2. Material clatter / scrape / pebble crunch burst from shared noise buffer
    if (this.noiseBuffer && kind !== 'landing') {
      const burstSrc = this.ctx.createBufferSource();
      burstSrc.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      if (kind === 'car') {
        // Polycarbonate shell clack
        filter.frequency.value = 1850;
        filter.Q.value = 2.6;
      } else if (kind === 'wall') {
        // Metallic / concrete guardrail scrape
        filter.frequency.value = 1350;
        filter.Q.value = 1.8;
      } else if (obstacleKind === 'rock') {
        filter.frequency.value = 2300;
        filter.Q.value = 2.2;
      } else {
        // Wood/tree knock
        filter.frequency.value = 680;
        filter.Q.value = 2.4;
      }

      const burstGain = this.ctx.createGain();
      const burstDur = kind === 'wall' ? 0.19 : 0.11;
      burstGain.gain.setValueAtTime(Math.min(0.22, 0.06 + s * 0.14), t);
      burstGain.gain.exponentialRampToValueAtTime(0.001, t + burstDur);

      burstSrc.connect(filter);
      filter.connect(burstGain);
      burstGain.connect(this.masterGain);
      burstSrc.start(t, Math.random() * 0.5, burstDur + 0.02);
    }
  }

  public playImpact(strength: number): void {
    this.playCollision('landing', strength);
  }

  public dispose(): void {
    try {
      this.motorOsc1?.stop();
      this.motorOsc2?.stop();
      this.motorEscOsc?.stop();
      this.rollTexLfo?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.initialized = false;
  }
}
