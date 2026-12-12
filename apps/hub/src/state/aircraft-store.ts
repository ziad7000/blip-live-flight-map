import {
  diffAircraftPatch,
  EGYPT_BBOX,
  EMERGENCY_SQUAWKS,
  encodeAircraftFull,
  isInsideBbox,
  type Aircraft,
  type AircraftPatch,
  type AirlineCount,
  type RecordsSnapshot,
} from '@blip/shared';

export interface TrackedAircraft {
  aircraft: Aircraft;
  firstSeenAt: number;
  lastUpdatedAt: number;
}

export interface IngestResult {
  readonly upserts: AircraftPatch[];
  readonly removed: string[];
  readonly activeCount: number;
}

export interface AircraftStoreOptions {
  readonly airborneStaleMs?: number;
  readonly groundStaleMs?: number;
}

/**
 * In-memory authoritative store of currently tracked aircraft.
 * Tracks first-seen timestamps, computes minimal field-level diffs on ingest,
 * evicts stale flights, and maintains live session records & airline counts.
 */
export class AircraftStore {
  private readonly entries = new Map<string, TrackedAircraft>();
  private readonly airborneStaleMs: number;
  private readonly groundStaleMs: number;

  constructor(options: AircraftStoreOptions = {}) {
    this.airborneStaleMs = options.airborneStaleMs ?? 60_000;
    this.groundStaleMs = options.groundStaleMs ?? 25_000;
  }

  size(): number {
    return this.entries.size;
  }

  get(hex: string): TrackedAircraft | undefined {
    return this.entries.get(hex.toUpperCase());
  }

  getAll(): TrackedAircraft[] {
    return Array.from(this.entries.values());
  }

  getSnapshotPatches(): AircraftPatch[] {
    const patches: AircraftPatch[] = [];
    for (const entry of this.entries.values()) {
      patches.push(encodeAircraftFull(entry.aircraft));
    }
    return patches;
  }

  /** Merge a newly polled aircraft batch, compute minimal delta patches, and evict stale entries. */
  ingest(batch: readonly Aircraft[], nowMs = Date.now()): IngestResult {
    const upserts: AircraftPatch[] = [];
    const removed: string[] = [];

    for (const incoming of batch) {
      const hex = incoming.hex.toUpperCase();
      const existing = this.entries.get(hex);

      if (!existing) {
        const normalized: Aircraft = { ...incoming, hex };
        this.entries.set(hex, {
          aircraft: normalized,
          firstSeenAt: nowMs,
          lastUpdatedAt: nowMs,
        });
        upserts.push(encodeAircraftFull(normalized));
        continue;
      }

      // Preserve previously discovered transient route enrichment if incoming raw ADS-B lacks it
      const merged: Aircraft = {
        ...incoming,
        hex,
        callsign: incoming.callsign ?? existing.aircraft.callsign,
        registration: incoming.registration ?? existing.aircraft.registration,
        typeCode: incoming.typeCode ?? existing.aircraft.typeCode,
        airline: incoming.airline ?? existing.aircraft.airline,
        originIata: incoming.originIata ?? existing.aircraft.originIata,
        originLat: incoming.originLat ?? existing.aircraft.originLat ?? null,
        originLon: incoming.originLon ?? existing.aircraft.originLon ?? null,
        destIata: incoming.destIata ?? existing.aircraft.destIata,
        destLat: incoming.destLat ?? existing.aircraft.destLat ?? null,
        destLon: incoming.destLon ?? existing.aircraft.destLon ?? null,
      };

      const patch = diffAircraftPatch(existing.aircraft, merged);
      existing.aircraft = merged;
      existing.lastUpdatedAt = nowMs;

      if (patch) {
        upserts.push(patch);
      }
    }

    for (const [hex, entry] of this.entries.entries()) {
      const ttl = entry.aircraft.onGround ? this.groundStaleMs : this.airborneStaleMs;
      if (nowMs - entry.lastUpdatedAt > ttl) {
        this.entries.delete(hex);
        removed.push(hex);
      }
    }

    return { upserts, removed, activeCount: this.entries.size };
  }

  /** Attach asynchronously enriched route data to a tracked flight, returning a delta patch if changed. */
  applyRouteEnrichment(
    hex: string,
    originIata: string | null,
    destIata: string | null,
    airlineName: string | null,
    nowMs = Date.now(),
    originLat: number | null = null,
    originLon: number | null = null,
    destLat: number | null = null,
    destLon: number | null = null,
  ): AircraftPatch | null {
    const entry = this.entries.get(hex.toUpperCase());
    if (!entry) return null;

    const next: Aircraft = {
      ...entry.aircraft,
      originIata: originIata ?? entry.aircraft.originIata,
      originLat: originLat ?? entry.aircraft.originLat ?? null,
      originLon: originLon ?? entry.aircraft.originLon ?? null,
      destIata: destIata ?? entry.aircraft.destIata,
      destLat: destLat ?? entry.aircraft.destLat ?? null,
      destLon: destLon ?? entry.aircraft.destLon ?? null,
      airline: entry.aircraft.airline ?? airlineName,
      ts: nowMs,
    };

    const patch = diffAircraftPatch(entry.aircraft, next);
    if (!patch) return null;
    entry.aircraft = next;
    return patch;
  }

  /** Compute live aggregate counts, airline leaderboard, and session records. */
  computeLiveSummary(nowMs = Date.now()): {
    total: number;
    airborne: number;
    onGround: number;
    egyptCount: number;
    emergencyCount: number;
    topAirlines: AirlineCount[];
    records: RecordsSnapshot;
  } {
    let airborne = 0;
    let onGround = 0;
    let egyptCount = 0;
    let emergencyCount = 0;
    const airlineCounts = new Map<string, number>();

    let highest: TrackedAircraft | null = null;
    let fastest: TrackedAircraft | null = null;
    let slowestDescent: TrackedAircraft | null = null;
    let longestTracked: TrackedAircraft | null = null;

    for (const entry of this.entries.values()) {
      const ac = entry.aircraft;
      if (ac.onGround) {
        onGround += 1;
      } else {
        airborne += 1;
      }

      if (isInsideBbox(ac.lat, ac.lon, EGYPT_BBOX)) {
        egyptCount += 1;
      }

      if (ac.squawk && ac.squawk in EMERGENCY_SQUAWKS) {
        emergencyCount += 1;
      }

      if (ac.airline) {
        airlineCounts.set(ac.airline, (airlineCounts.get(ac.airline) ?? 0) + 1);
      }

      if (!ac.onGround && ac.altBaroFt !== null) {
        if (!highest || (highest.aircraft.altBaroFt ?? -Infinity) < ac.altBaroFt) {
          highest = entry;
        }
      }

      if (!ac.onGround && ac.groundSpeedKt !== null) {
        if (!fastest || (fastest.aircraft.groundSpeedKt ?? -Infinity) < ac.groundSpeedKt) {
          fastest = entry;
        }
      }

      // Gentlest active descent (negative vertical rate closest to 0, excluding level noise >= -64 fpm)
      if (!ac.onGround && ac.vertRateFpm !== null && ac.vertRateFpm <= -128) {
        if (
          !slowestDescent ||
          ac.vertRateFpm > (slowestDescent.aircraft.vertRateFpm ?? -Infinity)
        ) {
          slowestDescent = entry;
        }
      }

      if (!longestTracked || entry.firstSeenAt < longestTracked.firstSeenAt) {
        longestTracked = entry;
      }
    }

    const topAirlines: AirlineCount[] = Array.from(airlineCounts.entries())
      .map(([airline, count]) => ({ airline, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    const records: RecordsSnapshot = {
      highest: highest && highest.aircraft.altBaroFt !== null
        ? {
            hex: highest.aircraft.hex,
            callsign: highest.aircraft.callsign,
            airline: highest.aircraft.airline,
            value: highest.aircraft.altBaroFt,
            unit: 'ft',
          }
        : null,
      fastest: fastest && fastest.aircraft.groundSpeedKt !== null
        ? {
            hex: fastest.aircraft.hex,
            callsign: fastest.aircraft.callsign,
            airline: fastest.aircraft.airline,
            value: Math.round(fastest.aircraft.groundSpeedKt),
            unit: 'kt',
          }
        : null,
      slowestDescent: slowestDescent && slowestDescent.aircraft.vertRateFpm !== null
        ? {
            hex: slowestDescent.aircraft.hex,
            callsign: slowestDescent.aircraft.callsign,
            airline: slowestDescent.aircraft.airline,
            value: slowestDescent.aircraft.vertRateFpm,
            unit: 'fpm',
          }
        : null,
      longestTracked: longestTracked
        ? {
            hex: longestTracked.aircraft.hex,
            callsign: longestTracked.aircraft.callsign,
            airline: longestTracked.aircraft.airline,
            value: Math.max(1, Math.round((nowMs - longestTracked.firstSeenAt) / 60_000)),
            unit: 'min',
          }
        : null,
    };

    return {
      total: this.entries.size,
      airborne,
      onGround,
      egyptCount,
      emergencyCount,
      topAirlines,
      records,
    };
  }
}
