import type { WindSample } from '../environments/WindSystem';
import type { SurfaceType, VehiclePhysicsState } from '../types/game';

/**
 * Pure spatial proximity curve for the running creek stream under the wooden bridge (x=140, z=125).
 * Returns normalized gain multiplier in [0 .. 1].
 */
export function computeStreamAudioGain(x: number, z: number): number {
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
  private motorOsc1: OscillatorNode | null = null;
  private motorOsc2: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  private slipGain: GainNode | null = null;
  private slipFilter: BiquadFilterNode | null = null;

  // Environmental Ambience Nodes
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private leafRustleGain: GainNode | null = null;
  private leafRustleFilter: BiquadFilterNode | null = null;
  private streamGain: GainNode | null = null;
  private streamFilter: BiquadFilterNode | null = null;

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

      // 1. Brushless RC Motor Synth (characteristic high-pitched whine + gear hum)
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

      osc1.connect(motorFilter);
      osc2.connect(motorFilter);
      motorFilter.connect(motorGain);
      motorGain.connect(master);

      osc1.start();
      osc2.start();

      this.motorOsc1 = osc1;
      this.motorOsc2 = osc2;
      this.motorFilter = motorFilter;
      this.motorGain = motorGain;

      // 2. Shared Noise Buffer for Tire Slide / Gravel / Water Splash / Wind / Leaf Rustle / Stream
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const slipSource = ctx.createBufferSource();
      slipSource.buffer = noiseBuf;
      slipSource.loop = true;

      const slipFilter = ctx.createBiquadFilter();
      slipFilter.type = 'bandpass';
      slipFilter.frequency.value = 1200;
      slipFilter.Q.value = 1.2;

      const slipGain = ctx.createGain();
      slipGain.gain.value = 0;

      slipSource.connect(slipFilter);
      slipFilter.connect(slipGain);
      slipGain.connect(master);
      slipSource.start();
      this.slipFilter = slipFilter;
      this.slipGain = slipGain;

      // 3. Dynamic Forest Wind Bed (lowpass whoosh modulated by wind gusts)
      const windSource = ctx.createBufferSource();
      windSource.buffer = noiseBuf;
      windSource.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 340;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.026;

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
      leafGain.gain.value = 0.012;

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

      this.initialized = true;
    } catch {
      // Ignore Web Audio errors in headless environments without audio devices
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
    if (!active && this.ctx && this.motorGain && this.slipGain) {
      const t = this.ctx.currentTime;
      this.motorGain.gain.setTargetAtTime(0, t, 0.06);
      this.slipGain.gain.setTargetAtTime(0, t, 0.06);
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

    // Wind swells & leaf rustle intensity scale directly with global WindSystem
    const baseWind = this.activeInRace ? 0.022 : 0.015;
    this.windGain?.gain.setTargetAtTime(baseWind * (0.7 + strengthNorm * 0.75), t, 0.14);
    this.windFilter?.frequency.setTargetAtTime(260 + wind.gustFactor * 260, t, 0.18);

    const rustleBase = this.activeInRace ? 0.01 : 0.008;
    this.leafRustleGain?.gain.setTargetAtTime(
      rustleBase * (0.4 + wind.gustFactor * 1.45),
      t,
      0.16,
    );
    this.leafRustleFilter?.frequency.setTargetAtTime(1750 + wind.gustFactor * 950, t, 0.18);

    // Spatialized stream water ambience near bridge creek (140, 125)
    const streamProx = computeStreamAudioGain(listenerPos.x, listenerPos.z);
    const targetStreamVol = streamProx * (this.activeInRace ? 0.095 : 0.07);
    this.streamGain?.gain.setTargetAtTime(targetStreamVol, t, 0.12);
    this.streamFilter?.frequency.setTargetAtTime(
      820 + Math.sin(t * 2.7) * 140 + streamProx * 260,
      t,
      0.12,
    );

    // Subtle periodic procedural forest birdsong
    if (!this.muted) {
      this.birdCooldownSec -= dt;
      if (this.birdCooldownSec <= 0) {
        this.birdCooldownSec = 6.5 + Math.random() * 7.5;
        this.playBirdChirp();
      }
    }
  }

  private playBirdChirp(): void {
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
        g.gain.linearRampToValueAtTime(0.022, t + 0.015);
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
    const dur = 0.24;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp((-i / ch.length) * 3.5);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, t);
    filter.frequency.exponentialRampToValueAtTime(620, t + dur);
    filter.Q.value = 0.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.24, 0.11 * intensity), t);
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
    const speedRatio = Math.min(1.15, state.speed / state.spec.maxSpeed);
    const pitchBoost = state.grounded ? 0 : throttle * 0.28;
    const baseFreq = 95 + speedRatio * 295 + throttle * 65 + pitchBoost * 140;

    this.motorOsc1?.frequency.setTargetAtTime(baseFreq, t, 0.04);
    this.motorOsc2?.frequency.setTargetAtTime(baseFreq * 2.02, t, 0.04);
    this.motorFilter?.frequency.setTargetAtTime(240 + speedRatio * 1400, t, 0.05);

    const targetMotorVol = 0.045 + speedRatio * 0.08 + throttle * 0.04;
    this.motorGain?.gain.setTargetAtTime(targetMotorVol, t, 0.05);

    // Surface / tire slide sound
    let slipVol = 0;
    let slipFreq = 1100;
    if (state.grounded && state.speed > 2) {
      if (state.currentSurface === 'puddle') {
        slipVol = Math.min(0.2, (state.speed / 28) * 0.17);
        slipFreq = 2250;
      } else if (state.slipRatio > 0.22) {
        slipVol = Math.min(0.15, state.slipRatio * 0.145);
        slipFreq = this.getSurfaceSlideFreq(state.currentSurface);
      } else {
        slipVol = Math.min(0.045, (state.speed / 35) * 0.038);
        slipFreq = state.currentSurface === 'gravel' ? 920 : 560;
      }
    }
    this.slipFilter?.frequency.setTargetAtTime(slipFreq, t, 0.04);
    this.slipGain?.gain.setTargetAtTime(slipVol, t, 0.04);
  }

  private getSurfaceSlideFreq(surface: SurfaceType): number {
    switch (surface) {
      case 'gravel':
        return 1680;
      case 'wood':
        return 760;
      case 'puddle':
        return 2250;
      default:
        return 1080;
    }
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

  public playImpact(strength: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.14);
    g.gain.setValueAtTime(Math.min(0.24, 0.07 + strength * 0.15), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.18);
  }

  public dispose(): void {
    try {
      this.motorOsc1?.stop();
      this.motorOsc2?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.initialized = false;
  }
}
