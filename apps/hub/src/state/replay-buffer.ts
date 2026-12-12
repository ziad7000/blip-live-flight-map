import type { AircraftPatch, ReplayFrame, ReplayResponse } from '@blip/shared';

export interface ReplayBufferOptions {
  readonly frameIntervalMs?: number;
  readonly maxFrames?: number;
}

/**
 * In-memory 30-minute ring buffer storing compact aircraft snapshots every 10 seconds
 * (180 frames max, ~2-4 MB RAM). Explicitly ephemeral: resets when the hub restarts.
 */
export class ReplayBuffer {
  private readonly frames: ReplayFrame[] = [];
  private readonly frameIntervalMs: number;
  private readonly maxFrames: number;
  private lastCapturedMs = 0;

  constructor(options: ReplayBufferOptions = {}) {
    this.frameIntervalMs = options.frameIntervalMs ?? 10_000;
    this.maxFrames = options.maxFrames ?? 180;
  }

  maybeCapture(patches: readonly AircraftPatch[], nowMs = Date.now()): boolean {
    if (this.lastCapturedMs !== 0 && nowMs - this.lastCapturedMs < this.frameIntervalMs) {
      return false;
    }
    this.lastCapturedMs = nowMs;

    // Strip static/non-essential fields for replay compactness while keeping full visual state
    const compact: AircraftPatch[] = patches.map((p) => ({
      h: p.h,
      cs: p.cs,
      la: p.la,
      lo: p.lo,
      ab: p.ab,
      gs: p.gs,
      tr: p.tr,
      vr: p.vr,
      og: p.og,
      al: p.al,
      tc: p.tc,
      sq: p.sq,
      ts: nowMs,
    }));

    this.frames.push({ ts: nowMs, ac: compact });
    if (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }
    return true;
  }

  getReplay(fromMs?: number, toMs?: number): ReplayResponse {
    const filtered = this.frames.filter((f) => {
      if (fromMs !== undefined && f.ts < fromMs) return false;
      if (toMs !== undefined && f.ts > toMs) return false;
      return true;
    });

    return {
      ephemeral: true,
      bufferSince: this.frames[0]?.ts ?? null,
      frameIntervalSec: Math.round(this.frameIntervalMs / 1000),
      frameCount: filtered.length,
      frames: filtered,
    };
  }
}
