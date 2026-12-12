import {
  AIRPORTS,
  haversineNm,
  type Aircraft,
  type AirportDefinition,
} from '@blip/shared';

export interface FlightEvent {
  readonly type: 'arrival' | 'departure';
  readonly airportIcao: string;
  readonly airportIata: string;
  readonly hex: string;
  readonly callsign: string | null;
  readonly airline: string | null;
  readonly originIata: string | null;
  readonly destIata: string | null;
  readonly detectedAt: number;
}

interface TrackState {
  observations: number;
  maxAglSeenFt: number;
  minAglSeenFt: number;
  startedLowOrGroundAirport: string | null;
  enteredAirborneAirport: string | null;
  lastAirportIcao: string | null;
  lastDistNm: number;
  lastAglFt: number | null;
  lastVertRateFpm: number | null;
  lastGroundSpeedKt: number | null;
  lastOnGround: boolean;
  lastAircraft: Aircraft;
}

export interface DetectorOptions {
  readonly airports?: readonly AirportDefinition[];
  readonly minTrackLength?: number;
  readonly cooldownMs?: number;
}

/**
 * Heuristic arrival/departure detector operating on noisy ADS-B streams.
 * - Requires a minimum track length (>= 3 fixes) before emitting any event.
 * - Applies per-(hex, airport, eventType) hysteresis cooldown (20m) to avoid
 *   double counting go-arounds, touch-and-goes, or barometric altitude jitter.
 * - Handles low-altitude receiver drop-off near runways on track eviction, while
 *   ignoring cruise-level dropouts.
 */
export class ArrivalDepartureDetector {
  private readonly airports: readonly AirportDefinition[];
  private readonly minTrackLength: number;
  private readonly cooldownMs: number;
  private readonly tracks = new Map<string, TrackState>();
  private readonly recentCooldowns = new Map<string, number>();

  constructor(options: DetectorOptions = {}) {
    this.airports = options.airports ?? AIRPORTS;
    this.minTrackLength = options.minTrackLength ?? 3;
    this.cooldownMs = options.cooldownMs ?? 20 * 60 * 1000;
  }

  private findNearestAirport(
    lat: number,
    lon: number,
  ): { airport: AirportDefinition; distNm: number } | null {
    let best: { airport: AirportDefinition; distNm: number } | null = null;
    for (const airport of this.airports) {
      const distNm = haversineNm(lat, lon, airport.lat, airport.lon);
      if (distNm <= airport.zoneRadiusNm + 5) {
        if (!best || distNm < best.distNm) {
          best = { airport, distNm };
        }
      }
    }
    return best;
  }

  private canEmit(
    hex: string,
    airportIcao: string,
    type: 'arrival' | 'departure',
    nowMs: number,
  ): boolean {
    const key = `${hex}:${airportIcao}:${type}`;
    const last = this.recentCooldowns.get(key);
    if (last !== undefined && nowMs - last < this.cooldownMs) {
      return false;
    }
    this.recentCooldowns.set(key, nowMs);
    if (this.recentCooldowns.size > 5000) {
      for (const [k, ts] of this.recentCooldowns.entries()) {
        if (nowMs - ts >= this.cooldownMs) this.recentCooldowns.delete(k);
      }
    }
    return true;
  }

  processBatch(
    aircraftList: readonly Aircraft[],
    removedHexes: readonly string[],
    nowMs = Date.now(),
  ): FlightEvent[] {
    const events: FlightEvent[] = [];

    for (const ac of aircraftList) {
      const nearest = this.findNearestAirport(ac.lat, ac.lon);
      const aglFt =
        ac.onGround
          ? 0
          : ac.altBaroFt !== null && nearest
            ? Math.max(0, ac.altBaroFt - nearest.airport.elevationFt)
            : ac.altBaroFt;

      let state = this.tracks.get(ac.hex);
      if (!state) {
        const startedLowOrGround =
          nearest &&
          nearest.distNm <= nearest.airport.zoneRadiusNm &&
          (ac.onGround || (aglFt !== null && aglFt <= 1000 && (ac.groundSpeedKt ?? 0) <= 165));

        const enteredAirborne =
          nearest &&
          !ac.onGround &&
          ((aglFt !== null && aglFt > 1400) || (ac.groundSpeedKt ?? 0) > 130);

        state = {
          observations: 1,
          maxAglSeenFt: aglFt ?? 0,
          minAglSeenFt: aglFt ?? Number.POSITIVE_INFINITY,
          startedLowOrGroundAirport: startedLowOrGround ? nearest.airport.icao : null,
          enteredAirborneAirport: enteredAirborne ? nearest.airport.icao : null,
          lastAirportIcao: nearest ? nearest.airport.icao : null,
          lastDistNm: nearest ? nearest.distNm : Number.POSITIVE_INFINITY,
          lastAglFt: aglFt,
          lastVertRateFpm: ac.vertRateFpm,
          lastGroundSpeedKt: ac.groundSpeedKt,
          lastOnGround: ac.onGround,
          lastAircraft: ac,
        };
        this.tracks.set(ac.hex, state);
        continue;
      }

      state.observations += 1;
      if (aglFt !== null) {
        state.maxAglSeenFt = Math.max(state.maxAglSeenFt, aglFt);
        state.minAglSeenFt = Math.min(state.minAglSeenFt, aglFt);
      }

      if (nearest) {
        const inZone = nearest.distNm <= nearest.airport.zoneRadiusNm;

        // Track airborne arrival candidate
        if (!ac.onGround && aglFt !== null && aglFt >= 1500) {
          state.enteredAirborneAirport = nearest.airport.icao;
        }

        // Track ground/low departure candidate if not already airborne arriving
        if (
          inZone &&
          !state.enteredAirborneAirport &&
          (ac.onGround || (aglFt !== null && aglFt <= 900 && (ac.groundSpeedKt ?? 0) <= 150))
        ) {
          state.startedLowOrGroundAirport = nearest.airport.icao;
        }

        if (state.observations >= this.minTrackLength) {
          // 1) Arrival detection: came from airborne (>1,500ft AGL), descended into zone,
          //    and touched down (onGround) OR slowed below 75kt under 850ft AGL
          const wasAirborne =
            state.enteredAirborneAirport === nearest.airport.icao || state.maxAglSeenFt >= 1500;
          const isTouchdownOrRollout =
            inZone &&
            (ac.onGround ||
              (aglFt !== null &&
                aglFt <= 850 &&
                ac.groundSpeedKt !== null &&
                ac.groundSpeedKt <= 75));

          if (
            wasAirborne &&
            isTouchdownOrRollout &&
            this.canEmit(ac.hex, nearest.airport.icao, 'arrival', nowMs)
          ) {
            events.push({
              type: 'arrival',
              airportIcao: nearest.airport.icao,
              airportIata: nearest.airport.iata,
              hex: ac.hex,
              callsign: ac.callsign,
              airline: ac.airline,
              originIata: ac.originIata,
              destIata: ac.destIata ?? nearest.airport.iata,
              detectedAt: nowMs,
            });
            // Reset airborne flag so rollout doesn't re-trigger; keep startedLowOrGround null
            // so a subsequent go-around isn't immediately misclassified as a fresh departure
            state.enteredAirborneAirport = null;
          }

          // 2) Departure detection: started low/on-ground at this airport, now climbing past
          //    1,500 ft AGL with positive climb rate and flying speed (>110 kt)
          const climbingAway =
            state.startedLowOrGroundAirport === nearest.airport.icao &&
            !ac.onGround &&
            aglFt !== null &&
            aglFt >= 1500 &&
            (ac.groundSpeedKt ?? 0) >= 110 &&
            ((ac.vertRateFpm ?? 0) >= 250 || aglFt - state.minAglSeenFt >= 900);

          if (
            climbingAway &&
            this.canEmit(ac.hex, nearest.airport.icao, 'departure', nowMs)
          ) {
            events.push({
              type: 'departure',
              airportIcao: nearest.airport.icao,
              airportIata: nearest.airport.iata,
              hex: ac.hex,
              callsign: ac.callsign,
              airline: ac.airline,
              originIata: ac.originIata ?? nearest.airport.iata,
              destIata: ac.destIata,
              detectedAt: nowMs,
            });
            state.startedLowOrGroundAirport = null;
          }
        }
      }

      state.lastAirportIcao = nearest ? nearest.airport.icao : null;
      state.lastDistNm = nearest ? nearest.distNm : Number.POSITIVE_INFINITY;
      state.lastAglFt = aglFt;
      state.lastVertRateFpm = ac.vertRateFpm;
      state.lastGroundSpeedKt = ac.groundSpeedKt;
      state.lastOnGround = ac.onGround;
      state.lastAircraft = ac;
    }

    // Handle low-altitude receiver drop-off near runways when tracks are evicted
    for (const hex of removedHexes) {
      const state = this.tracks.get(hex);
      if (!state) continue;
      this.tracks.delete(hex);

      if (
        state.observations >= this.minTrackLength &&
        state.lastAirportIcao &&
        state.enteredAirborneAirport === state.lastAirportIcao &&
        state.lastDistNm <= 6 &&
        state.lastAglFt !== null &&
        state.lastAglFt <= 1200 &&
        (state.lastVertRateFpm === null || state.lastVertRateFpm <= -200) &&
        !state.lastOnGround
      ) {
        const airport = this.airports.find((a) => a.icao === state.lastAirportIcao);
        if (airport && this.canEmit(hex, airport.icao, 'arrival', nowMs)) {
          events.push({
            type: 'arrival',
            airportIcao: airport.icao,
            airportIata: airport.iata,
            hex,
            callsign: state.lastAircraft.callsign,
            airline: state.lastAircraft.airline,
            originIata: state.lastAircraft.originIata,
            destIata: state.lastAircraft.destIata ?? airport.iata,
            detectedAt: nowMs,
          });
        }
      }
    }

    return events;
  }
}
