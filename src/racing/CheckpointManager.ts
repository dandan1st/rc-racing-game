import { GeneratedTrack } from '../tracks/TrackGenerator';
import type {
  PaintOption,
  RacerRaceState,
  VehicleArchetypeId,
  VehiclePhysicsState,
} from '../types/game';

export interface RacerIdentity {
  id: string;
  name: string;
  isPlayer: boolean;
  archetype: VehicleArchetypeId;
  paint: PaintOption;
}

export class RaceProgressManager {
  public readonly track: GeneratedTrack;
  public readonly totalLaps: number;
  public readonly checkpointCount: number;
  public readonly racers: Map<string, RacerRaceState> = new Map();

  private readonly checkpointSpan: number;

  constructor(track: GeneratedTrack, totalLaps: number, identities: RacerIdentity[]) {
    this.track = track;
    this.totalLaps = totalLaps;
    this.checkpointCount = track.checkpoints.length;
    this.checkpointSpan = track.totalLength / this.checkpointCount;

    identities.forEach((idInfo, idx) => {
      this.racers.set(idInfo.id, {
        id: idInfo.id,
        name: idInfo.name,
        isPlayer: idInfo.isPlayer,
        archetype: idInfo.archetype,
        paint: idInfo.paint,
        currentLap: 1,
        nextCheckpoint: 1 % this.checkpointCount,
        checkpointsPassedInLap: 0,
        totalProgress: -idx * 2.5,
        finished: false,
        finishTimeMs: 0,
        lapStartTimeMs: 0,
        lapTimesMs: [],
        bestLapMs: null,
        position: idx + 1,
        wrongWay: false,
      });
    });
  }

  public updateRacer(
    physics: VehiclePhysicsState,
    raceTimeMs: number,
  ): { checkpointReached: boolean; lapCompleted: boolean; raceFinished: boolean } {
    const state = this.racers.get(physics.id);
    if (!state) {
      return { checkpointReached: false, lapCompleted: false, raceFinished: false };
    }

    const trackLen = this.track.totalLength;
    const sample = this.track.sampleAtDistance(physics.trackDistance);

    // Wrong-way detection: dot product between car heading and track tangent
    const fwdX = Math.sin(physics.yaw);
    const fwdZ = Math.cos(physics.yaw);
    const headingDot = fwdX * sample.tangent.x + fwdZ * sample.tangent.z;
    state.wrongWay = headingDot < -0.35 && physics.speed > 2.5;

    if (state.finished) {
      return { checkpointReached: false, lapCompleted: false, raceFinished: false };
    }

    let checkpointReached = false;
    let lapCompleted = false;
    let raceFinished = false;

    // Check proximity to next expected checkpoint along track distance (prevents skipping!)
    const targetCpDist = (state.nextCheckpoint / this.checkpointCount) * trackLen;
    let deltaToCp = physics.trackDistance - targetCpDist;
    // Handle wrap-around near 0 / trackLen
    if (deltaToCp > trackLen * 0.5) deltaToCp -= trackLen;
    if (deltaToCp < -trackLen * 0.5) deltaToCp += trackLen;

    // Must be inside a generous crossing window ahead of checkpoint & near track
    if (deltaToCp >= 0 && deltaToCp < this.checkpointSpan * 0.85) {
      if (state.nextCheckpoint === 0) {
        // Crossing finish line ONLY counts if enough checkpoints were passed in this lap
        const requiredCheckpoints = Math.max(2, this.checkpointCount - 2);
        if (state.checkpointsPassedInLap >= requiredCheckpoints) {
          const lapDuration = Math.max(0, raceTimeMs - state.lapStartTimeMs);
          state.lapTimesMs.push(lapDuration);
          if (state.bestLapMs === null || lapDuration < state.bestLapMs) {
            state.bestLapMs = lapDuration;
          }
          state.lapStartTimeMs = raceTimeMs;
          lapCompleted = true;

          if (state.currentLap >= this.totalLaps) {
            state.finished = true;
            state.finishTimeMs = raceTimeMs;
            state.totalProgress = this.totalLaps * trackLen + 100;
            raceFinished = true;
          } else {
            state.currentLap += 1;
            state.checkpointsPassedInLap = 0;
            state.nextCheckpoint = 1;
          }
        }
      } else {
        state.checkpointsPassedInLap += 1;
        state.nextCheckpoint = (state.nextCheckpoint + 1) % this.checkpointCount;
        checkpointReached = true;
      }
    }

    if (!state.finished) {
      // Progress within current lap based on validated checkpoints + local segment fraction
      // Prevents jumping progress from -10m behind start line to +trackLen
      const minExpectedDist =
        state.checkpointsPassedInLap === 0 && physics.trackDistance > trackLen * 0.75
          ? physics.trackDistance - trackLen
          : physics.trackDistance;

      const validatedFloor = Math.max(0, state.checkpointsPassedInLap - 1) * this.checkpointSpan;
      const lapDist = Math.max(validatedFloor, minExpectedDist);
      state.totalProgress = (state.currentLap - 1) * trackLen + lapDist;
    }

    return { checkpointReached, lapCompleted, raceFinished };
  }

  public computeStandings(): RacerRaceState[] {
    const list = Array.from(this.racers.values());
    list.sort((a, b) => {
      if (a.finished && b.finished) {
        return a.finishTimeMs - b.finishTimeMs;
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });
    list.forEach((r, idx) => {
      r.position = idx + 1;
    });
    return list;
  }

  public getNearestCheckpointDistance(currentDist: number): number {
    // Return safe forward-facing track point slightly behind or at current track distance
    return this.track.wrapDistance(currentDist);
  }
}
