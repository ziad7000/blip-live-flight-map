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
    this.maxPoints = options.maxPointsPerAircraft ?? 160;
    this.maxAgeMs = options.maxAgeMs ?? 30 * 60 * 1000;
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

  /** Export a compact JSON snapshot of active recent trails for lightweight Redis persistence. */
  exportSnapshot(nowMs = Date.now()): string {
    const cutoff = nowMs - this.maxAgeMs;
    const compact: Record<string, [number, number, number | null, number][]> = {};
    for (const [hex, points] of this.trails.entries()) {
      const fresh = points.filter((p) => p.ts >= cutoff);
      if (fresh.length >= 2) {
        compact[hex] = fresh.map((p) => [p.lat, p.lon, p.altFt, p.ts]);
      }
    }
    return JSON.stringify(compact);
  }

  /** Hydrate previously persisted trails on startup, discarding anything past maxAgeMs. */
  hydrateSnapshot(serialized: string, nowMs = Date.now()): number {
    try {
      const parsed = JSON.parse(serialized) as Record<
        string,
        [number, number, number | null, number][]
      >;
      if (!parsed || typeof parsed !== 'object') return 0;
      const cutoff = nowMs - this.maxAgeMs;
      let restored = 0;
      for (const [hexRaw, tuples] of Object.entries(parsed)) {
        if (!Array.isArray(tuples)) continue;
        const hex = hexRaw.toUpperCase();
        const existing = this.trails.get(hex);
        if (existing && existing.length > 0) continue;
        const points: TrailPoint[] = [];
        for (const t of tuples) {
          if (!Array.isArray(t) || t.length < 4) continue;
          const [lat, lon, altFt, ts] = t;
          if (typeof lat === 'number' && typeof lon === 'number' && typeof ts === 'number' && ts >= cutoff) {
            points.push({ lat, lon, altFt: typeof altFt === 'number' ? altFt : null, ts });
          }
        }
        if (points.length > 0) {
          this.trails.set(hex, points.slice(-this.maxPoints));
          restored += 1;
        }
      }
      return restored;
    } catch {
      return 0;
    }
  }
}
