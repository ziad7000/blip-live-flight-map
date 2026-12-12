import type { Aircraft, TrailPoint } from '@blip/shared';

export interface TrailStoreOptions {
  readonly maxPointsPerAircraft?: number;
  readonly maxAgeMs?: number;
}

/**
 * Bounded per-aircraft position history served on demand via GET /api/aircraft/:hex/trail
 * (trails are never streamed to all viewers over WebSockets).
 */
export class TrailStore {
  private readonly trails = new Map<string, TrailPoint[]>();
  private readonly maxPoints: number;
  private readonly maxAgeMs: number;

  constructor(options: TrailStoreOptions = {}) {
    this.maxPoints = options.maxPointsPerAircraft ?? 120;
    this.maxAgeMs = options.maxAgeMs ?? 15 * 60 * 1000;
  }

  recordBatch(
    aircraftList: readonly Aircraft[],
    removedHexes: readonly string[],
    nowMs = Date.now(),
  ): void {
    const cutoff = nowMs - this.maxAgeMs;

    for (const ac of aircraftList) {
      let points = this.trails.get(ac.hex);
      if (!points) {
        points = [];
        this.trails.set(ac.hex, points);
      }

      const last = points.at(-1);
      const lat = Number(ac.lat.toFixed(5));
      const lon = Number(ac.lon.toFixed(5));

      const movedEnough =
        !last ||
        Math.abs(last.lat - lat) >= 0.0005 ||
        Math.abs(last.lon - lon) >= 0.0005 ||
        nowMs - last.ts >= 30_000;

      if (movedEnough) {
        points.push({
          lat,
          lon,
          altFt: ac.altBaroFt,
          ts: nowMs,
        });
      }

      // Evict aged points and enforce ring cap
      while (points.length > 0 && ((points[0]?.ts ?? 0) < cutoff || points.length > this.maxPoints)) {
        points.shift();
      }
    }

    for (const hex of removedHexes) {
      this.trails.delete(hex.toUpperCase());
    }
  }

  getTrail(hex: string): TrailPoint[] {
    return [...(this.trails.get(hex.toUpperCase()) ?? [])];
  }
}
