import { describe, expect, it } from 'vitest';
import type { RenderedAircraft } from '@/features/map/interpolator';
import {
  buildIntroTrailSegments,
  evaluateIntroFlight,
  INTRO_FLIGHT_END_MS,
  selectIntroFlights,
} from '@/features/map/intro-flights';
import { lookupWorldAirportCoords } from '@/features/map/world-airports';

function makeAircraft(
  hex: string,
  lat: number,
  lon: number,
  originIata: string | null = null,
  trackDeg = 120,
): RenderedAircraft {
  return {
    hex,
    callsign: `TST${hex}`,
    airline: 'Test Air',
    registration: null,
    typeCode: 'A320',
    category: 'A3',
    originIata,
    originLat: null,
    originLon: null,
    destIata: 'IST',
    destLat: null,
    destLon: null,
    squawk: '2000',
    isEmergency: false,
    onGround: false,
    groundSpeedKt: 430,
    vertRateFpm: 0,
    lat,
    lon,
    altBaroFt: 34000,
    trackDeg,
    isStale: false,
    ageSec: 1,
    enteredAtMs: 0,
    isFreshDeltaArrival: false,
    ts: Date.now(),
  };
}

describe('homepage intro flight selection & great-circle choreography', () => {
  it('selects up to 20 spatially balanced real flights, preferring resolved origin airports', () => {
    const fleet: RenderedAircraft[] = [];
    // 8 in Istanbul, 8 in Athens, 8 in East Med, 8 in Gulf (some with real origins, some without)
    for (let i = 0; i < 8; i++) {
      fleet.push(makeAircraft(`A00${i}`, 41.0 + i * 0.1, 29.0, i < 3 ? 'LHR' : null, 130));
      fleet.push(makeAircraft(`B00${i}`, 37.5 + i * 0.1, 24.0, i < 3 ? 'FRA' : null, 150));
      fleet.push(makeAircraft(`C00${i}`, 31.5 + i * 0.1, 33.0, i < 3 ? 'CAI' : null, 95));
      fleet.push(makeAircraft(`D00${i}`, 25.2 + i * 0.1, 55.0, i < 3 ? 'DEL' : null, 285));
    }

    const plans = selectIntroFlights(fleet, 20);
    expect(plans).toHaveLength(20);

    // Every regional corridor gets equal representation (5 each)
    expect(plans.filter((p) => p.hex.startsWith('A')).length).toBe(5);
    expect(plans.filter((p) => p.hex.startsWith('B')).length).toBe(5);
    expect(plans.filter((p) => p.hex.startsWith('C')).length).toBe(5);
    expect(plans.filter((p) => p.hex.startsWith('D')).length).toBe(5);

    // All 12 flights with real origin IATA codes were prioritized
    const realOriginCount = plans.filter((p) => p.hasRealOrigin).length;
    expect(realOriginCount).toBe(12);
    expect(lookupWorldAirportCoords('LHR')).toEqual([51.47, -0.45]);
  });

  it('smoothly arrives on live dead-reckoned coordinates with zero snap and fading trails', () => {
    const live = makeAircraft('4BA100', 41.2, 28.8, 'LHR', 118);
    const [plan] = selectIntroFlights([live], 20);
    if (!plan) throw new Error('Expected plan');

    const start = evaluateIntroFlight(plan, live, 0);
    expect(start.started).toBe(false);

    const mid = evaluateIntroFlight(plan, live, 1200);
    expect(mid.started).toBe(true);
    expect(mid.eased).toBeGreaterThan(0.5);
    expect(mid.lat).not.toBeCloseTo(live.lat, 1);

    // Target moves slightly due to live dead reckoning -> final position matches live target exactly
    const movedLive = { ...live, lat: 41.25, lon: 28.86 };
    const end = evaluateIntroFlight(plan, movedLive, INTRO_FLIGHT_END_MS + 10);
    expect(end.lat).toBeCloseTo(movedLive.lat, 6);
    expect(end.lon).toBeCloseTo(movedLive.lon, 6);
    expect(end.trackDeg).toBeCloseTo(movedLive.trackDeg, 4);

    // Trails sweep mid-flight and fade out completely by 2.9s
    const liveMap = new Map([[live.hex, movedLive]]);
    const midTrails = buildIntroTrailSegments([plan], liveMap, 1400, () => [122, 179, 239]);
    const endTrails = buildIntroTrailSegments([plan], liveMap, 2950, () => [122, 179, 239]);
    expect(midTrails.length).toBeGreaterThan(0);
    expect(endTrails.length).toBe(0);
  });
});
