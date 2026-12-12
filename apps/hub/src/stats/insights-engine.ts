import {
  AIRPORTS,
  findAirportByCode,
  haversineNm,
  type Aircraft,
  type AirportStatsResponse,
  type AirportSummary,
} from '@blip/shared';
import { computeApproachingNow } from './approaching.js';
import {
  ArrivalDepartureDetector,
  type FlightEvent,
} from './arrival-departure-detector.js';
import type { AggregateStore } from './redis-store.js';

const MAX_RECENT_EVENTS = 20;

export class InsightsEngine {
  private readonly detector: ArrivalDepartureDetector;
  private readonly aggregateStore: AggregateStore;
  private readonly trackingSinceMs: number;
  private readonly recentArrivals = new Map<string, FlightEvent[]>();
  private readonly recentDepartures = new Map<string, FlightEvent[]>();
  private readonly latestHourTotals = new Map<string, { arr: number; dep: number }>();

  constructor(aggregateStore: AggregateStore, trackingSinceMs = Date.now()) {
    this.detector = new ArrivalDepartureDetector();
    this.aggregateStore = aggregateStore;
    this.trackingSinceMs = trackingSinceMs;
  }

  async ingestFrame(
    aircraftList: readonly Aircraft[],
    removedHexes: readonly string[],
    expectedPollsPerHour: number,
    nowMs = Date.now(),
  ): Promise<FlightEvent[]> {
    const icaos = AIRPORTS.map((a) => a.icao);
    await this.aggregateStore.recordPollCoverage(icaos, nowMs, expectedPollsPerHour);

    const events = this.detector.processBatch(aircraftList, removedHexes, nowMs);
    for (const ev of events) {
      const otherEnd =
        ev.type === 'arrival'
          ? ev.originIata && ev.originIata !== ev.airportIata
            ? ev.originIata
            : null
          : ev.destIata && ev.destIata !== ev.airportIata
            ? ev.destIata
            : null;

      await this.aggregateStore.incrementAirportEvent(ev.airportIcao, ev.type, otherEnd, ev.detectedAt);

      const map = ev.type === 'arrival' ? this.recentArrivals : this.recentDepartures;
      const list = map.get(ev.airportIcao) ?? [];
      list.unshift(ev);
      if (list.length > MAX_RECENT_EVENTS) list.pop();
      map.set(ev.airportIcao, list);

      const hourStat = this.latestHourTotals.get(ev.airportIcao) ?? { arr: 0, dep: 0 };
      if (ev.type === 'arrival') hourStat.arr += 1;
      else hourStat.dep += 1;
      this.latestHourTotals.set(ev.airportIcao, hourStat);
    }

    return events;
  }

  buildFeaturedSummaries(aircraftList: readonly Aircraft[]): AirportSummary[] {
    return AIRPORTS.filter((a) => a.featured).map((ap) => {
      let nearbyAirborne = 0;
      let onGroundCount = 0;

      for (const ac of aircraftList) {
        const dist = haversineNm(ac.lat, ac.lon, ap.lat, ap.lon);
        if (dist <= ap.zoneRadiusNm) {
          if (ac.onGround) onGroundCount += 1;
          else nearbyAirborne += 1;
        }
      }

      const approaching = computeApproachingNow(aircraftList, ap, 20);
      const totals = this.latestHourTotals.get(ap.icao) ?? { arr: 0, dep: 0 };

      return {
        icao: ap.icao,
        iata: ap.iata,
        name: ap.name,
        city: ap.city,
        country: ap.country,
        coverageQuality: ap.coverageQuality,
        arrivalsLastHour: totals.arr,
        departuresLastHour: totals.dep,
        approachingCount: approaching.length,
        nearbyAirborne,
        onGroundCount,
      };
    });
  }

  async getAirportStats(
    code: string,
    aircraftList: readonly Aircraft[],
    hours = 24,
    nowMs = Date.now(),
  ): Promise<AirportStatsResponse | null> {
    const airport = findAirportByCode(code);
    if (!airport) return null;

    const [hourly, routes] = await Promise.all([
      this.aggregateStore.getAirportHourly(airport.icao, hours, nowMs),
      this.aggregateStore.getAirportRouteStats(airport.icao, hours, nowMs),
    ]);

    const approachingNow = computeApproachingNow(aircraftList, airport, 15);
    const arrivals = (this.recentArrivals.get(airport.icao) ?? []).map((e) => ({
      hex: e.hex,
      callsign: e.callsign,
      airline: e.airline,
      originIata: e.originIata,
      detectedAt: e.detectedAt,
    }));
    const departures = (this.recentDepartures.get(airport.icao) ?? []).map((e) => ({
      hex: e.hex,
      callsign: e.callsign,
      airline: e.airline,
      destIata: e.destIata,
      detectedAt: e.detectedAt,
    }));

    return {
      icao: airport.icao,
      iata: airport.iata,
      name: airport.name,
      city: airport.city,
      country: airport.country,
      lat: airport.lat,
      lon: airport.lon,
      elevationFt: airport.elevationFt,
      coverageQuality: airport.coverageQuality,
      coverageNote: airport.coverageNote,
      trackingSince: this.trackingSinceMs,
      hourly,
      topOrigins: routes.topOrigins,
      topDestinations: routes.topDestinations,
      routeCoveragePct: routes.routeCoveragePct,
      approachingNow,
      recentDepartures: departures,
      recentArrivals: arrivals,
    };
  }
}
