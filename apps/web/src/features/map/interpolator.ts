import {
  applyAircraftPatch,
  deadReckon,
  EMERGENCY_SQUAWKS,
  shortestAngleDeltaDeg,
  type Aircraft,
  type AircraftPatch,
} from '@blip/shared';

export interface RenderedAircraft {
  readonly hex: string;
  readonly callsign: string | null;
  readonly airline: string | null;
  readonly registration: string | null;
  readonly typeCode: string | null;
  readonly category: string | null;
  readonly originIata: string | null;
  readonly originLat: number | null;
  readonly originLon: number | null;
  readonly destIata: string | null;
  readonly destLat: number | null;
  readonly destLon: number | null;
  readonly squawk: string | null;
  readonly isEmergency: boolean;
  readonly onGround: boolean;
  readonly groundSpeedKt: number | null;
  readonly vertRateFpm: number | null;
  readonly lat: number;
  readonly lon: number;
  readonly altBaroFt: number | null;
  readonly trackDeg: number;
  readonly isStale: boolean;
  readonly ageSec: number;
  readonly enteredAtMs: number;
  readonly isFreshDeltaArrival: boolean;
  readonly ts: number;
}

interface BlendOrigin {
  readonly lat: number;
  readonly lon: number;
  readonly altBaroFt: number | null;
  readonly trackDeg: number;
}

interface InternalTrack {
  aircraft: Aircraft;
  fixReceivedMs: number;
  enteredAtMs: number;
  fromDelta: boolean;
  blendFrom: BlendOrigin | null;
  blendStartMs: number;
  lastSampledLat: number;
  lastSampledLon: number;
  lastSampledAlt: number | null;
  lastSampledTrack: number;
}

export interface InterpolatorOptions {
  readonly blendDurationMs?: number;
  readonly maxExtrapolationSec?: number;
}

/**
 * Pure, framework-agnostic 60fps dead-reckoning and smooth-blend engine.
 * Lives outside React state so rAF updates deck.gl directly with zero React re-renders.
 */
export class InterpolatorEngine {
  private readonly tracks = new Map<string, InternalTrack>();
  private readonly blendDurationMs: number;
  private readonly maxExtrapolationSec: number;
  private hasHydratedSnapshot = false;

  constructor(options: InterpolatorOptions = {}) {
    this.blendDurationMs = options.blendDurationMs ?? 450;
    this.maxExtrapolationSec = options.maxExtrapolationSec ?? 18;
  }

  size(): number {
    return this.tracks.size;
  }

  clear(): void {
    this.tracks.clear();
    this.hasHydratedSnapshot = false;
  }

  getAircraft(hex: string): Aircraft | undefined {
    return this.tracks.get(hex.toUpperCase())?.aircraft;
  }

  getAllAircraft(): Aircraft[] {
    const out: Aircraft[] = [];
    for (const track of this.tracks.values()) {
      out.push(track.aircraft);
    }
    return out;
  }

  /** Replace the full fleet from a snapshot while preserving smooth blend origins for existing aircraft. */
  applySnapshot(patches: readonly AircraftPatch[], nowMs = performance.now()): void {
    const nextHexes = new Set<string>();
    const isInitial = !this.hasHydratedSnapshot;
    for (const patch of patches) {
      const hex = patch.h.toUpperCase();
      nextHexes.add(hex);
      this.upsertPatch(patch, nowMs, !isInitial);
    }
    for (const hex of this.tracks.keys()) {
      if (!nextHexes.has(hex)) {
        this.tracks.delete(hex);
      }
    }
    this.hasHydratedSnapshot = true;
  }

  /** Apply an incremental delta (upserts + removals). */
  applyDelta(
    upserts: readonly AircraftPatch[],
    removed: readonly string[],
    nowMs = performance.now(),
  ): void {
    for (const patch of upserts) {
      this.upsertPatch(patch, nowMs, this.hasHydratedSnapshot);
    }
    for (const hex of removed) {
      this.tracks.delete(hex.toUpperCase());
    }
  }

  private upsertPatch(patch: AircraftPatch, nowMs: number, fromDelta: boolean): void {
    const hex = patch.h.toUpperCase();
    const existing = this.tracks.get(hex);
    const merged = applyAircraftPatch(existing?.aircraft, { ...patch, h: hex });

    if (!existing) {
      const trackDeg = merged.trackDeg ?? 0;
      this.tracks.set(hex, {
        aircraft: merged,
        fixReceivedMs: nowMs,
        enteredAtMs: nowMs,
        fromDelta,
        blendFrom: null,
        blendStartMs: nowMs,
        lastSampledLat: merged.lat,
        lastSampledLon: merged.lon,
        lastSampledAlt: merged.altBaroFt,
        lastSampledTrack: trackDeg,
      });
      return;
    }

    // Compute where the plane is currently rendered before accepting the new fix so we blend smoothly
    const current = this.sampleTrack(existing, nowMs);
    const posChanged = patch.la !== undefined || patch.lo !== undefined || patch.tr !== undefined;

    existing.aircraft = merged;
    if (posChanged) {
      existing.blendFrom = {
        lat: current.lat,
        lon: current.lon,
        altBaroFt: current.altBaroFt,
        trackDeg: current.trackDeg,
      };
      existing.blendStartMs = nowMs;
      existing.fixReceivedMs = nowMs;
    }
  }

  private sampleTrack(track: InternalTrack, nowMs: number): RenderedAircraft {
    const ac = track.aircraft;
    const dtSec = Math.max(0, (nowMs - track.fixReceivedMs) / 1000);
    const isStale = dtSec > this.maxExtrapolationSec;

    const target = deadReckon(ac, dtSec, this.maxExtrapolationSec);
    const targetTrack = ac.trackDeg ?? track.lastSampledTrack;

    let lat = target.lat;
    let lon = target.lon;
    let altBaroFt = target.altBaroFt;
    let trackDeg = targetTrack;

    if (track.blendFrom && this.blendDurationMs > 0) {
      const elapsed = nowMs - track.blendStartMs;
      if (elapsed < this.blendDurationMs) {
        const rawT = Math.max(0, elapsed / this.blendDurationMs);
        // Smooth cubic ease-out
        const t = 1 - (1 - rawT) ** 3;
        lat = track.blendFrom.lat + (target.lat - track.blendFrom.lat) * t;
        lon = track.blendFrom.lon + (target.lon - track.blendFrom.lon) * t;
        if (track.blendFrom.altBaroFt !== null && target.altBaroFt !== null) {
          altBaroFt = Math.round(
            track.blendFrom.altBaroFt + (target.altBaroFt - track.blendFrom.altBaroFt) * t,
          );
        }
        const angleDelta = shortestAngleDeltaDeg(track.blendFrom.trackDeg, targetTrack);
        trackDeg = ((track.blendFrom.trackDeg + angleDelta * t) % 360 + 360) % 360;
      } else {
        track.blendFrom = null;
      }
    }

    track.lastSampledLat = lat;
    track.lastSampledLon = lon;
    track.lastSampledAlt = altBaroFt;
    track.lastSampledTrack = trackDeg;

    const isEmergency = Boolean(ac.squawk && ac.squawk in EMERGENCY_SQUAWKS);

    return {
      hex: ac.hex,
      callsign: ac.callsign,
      airline: ac.airline,
      registration: ac.registration,
      typeCode: ac.typeCode,
      category: ac.category,
      originIata: ac.originIata,
      originLat: ac.originLat ?? null,
      originLon: ac.originLon ?? null,
      destIata: ac.destIata,
      destLat: ac.destLat ?? null,
      destLon: ac.destLon ?? null,
      squawk: ac.squawk,
      isEmergency,
      onGround: ac.onGround,
      groundSpeedKt: ac.groundSpeedKt,
      vertRateFpm: ac.vertRateFpm,
      lat,
      lon,
      altBaroFt,
      trackDeg,
      isStale,
      ageSec: Math.round(dtSec + ac.seenPosSec),
      enteredAtMs: track.enteredAtMs,
      isFreshDeltaArrival: track.fromDelta && nowMs - track.enteredAtMs < 1200,
      ts: ac.ts,
    };
  }

  sampleOne(hex: string, nowMs = performance.now()): RenderedAircraft | null {
    const track = this.tracks.get(hex.toUpperCase());
    if (!track) return null;
    return this.sampleTrack(track, nowMs);
  }

  /** Sample all tracked aircraft at `nowMs` for deck.gl rendering (optional filter predicate). */
  sampleAll(
    nowMs = performance.now(),
    predicate?: (ac: Aircraft) => boolean,
  ): RenderedAircraft[] {
    const result: RenderedAircraft[] = [];
    for (const track of this.tracks.values()) {
      if (predicate && !predicate(track.aircraft)) continue;
      result.push(this.sampleTrack(track, nowMs));
    }
    return result;
  }
}
