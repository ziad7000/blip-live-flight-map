import fs from 'node:fs';
import path from 'node:path';
import {
  AirportStatsResponseSchema,
  findAirportByCode,
  type Aircraft,
} from '@blip/shared';
import { describe, expect, it } from 'vitest';
import { createHubServer } from '../src/server/app.js';
import { computeApproachingNow } from '../src/stats/approaching.js';
import {
  ArrivalDepartureDetector,
  type FlightEvent,
} from '../src/stats/arrival-departure-detector.js';
import { InsightsEngine } from '../src/stats/insights-engine.js';
import { RedisOrMemoryAggregateStore } from '../src/stats/redis-store.js';

interface ScenarioFrame {
  dtSec: number;
  lat: number;
  lon: number;
  altBaroFt: number;
  gs: number;
  track: number;
  vr: number;
  onGround: boolean;
}

interface Scenario {
  hex: string;
  callsign: string;
  originIata?: string;
  destIata?: string;
  evictAfterLastFrame?: boolean;
  frames: ScenarioFrame[];
}

const scenariosPath = path.resolve(import.meta.dirname, '../../../fixtures/detector/scenarios.json');
const scenarios = JSON.parse(fs.readFileSync(scenariosPath, 'utf8')) as Record<string, Scenario>;

function replayScenario(detector: ArrivalDepartureDetector, scenario: Scenario, baseTs = 1_734_000_000_000): FlightEvent[] {
  const allEvents: FlightEvent[] = [];
  let lastTs = baseTs;

  for (const f of scenario.frames) {
    lastTs = baseTs + f.dtSec * 1000;
    const ac: Aircraft = {
      hex: scenario.hex,
      callsign: scenario.callsign,
      lat: f.lat,
      lon: f.lon,
      altBaroFt: f.altBaroFt,
      altGeomFt: f.altBaroFt,
      groundSpeedKt: f.gs,
      trackDeg: f.track,
      vertRateFpm: f.vr,
      squawk: '2000',
      onGround: f.onGround,
      category: 'A3',
      typeCode: 'A320',
      registration: null,
      airline: null,
      originIata: scenario.originIata ?? null,
      destIata: scenario.destIata ?? null,
      seenPosSec: 0.5,
      ts: lastTs,
    };
    allEvents.push(...detector.processBatch([ac], [], lastTs));
  }

  if (scenario.evictAfterLastFrame) {
    allEvents.push(...detector.processBatch([], [scenario.hex], lastTs + 65_000));
  }

  return allEvents;
}

function getScenario(name: string): Scenario {
  const s = scenarios[name];
  if (!s) throw new Error(`Missing detector fixture scenario: ${name}`);
  return s;
}

describe('ArrivalDepartureDetector replay harness', () => {
  it('detects a clean landing at IST', () => {
    const detector = new ArrivalDepartureDetector();
    const events = replayScenario(detector, getScenario('landingIst'));
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('arrival');
    expect(events[0]?.airportIata).toBe('IST');
    expect(events[0]?.originIata).toBe('LHR');
  });

  it('detects a clean departure from DXB', () => {
    const detector = new ArrivalDepartureDetector();
    const events = replayScenario(detector, getScenario('takeoffDxb'));
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('departure');
    expect(events[0]?.airportIata).toBe('DXB');
    expect(events[0]?.destIata).toBe('LHR');
  });

  it('handles a go-around at ATH without counting a false departure or double-counting', () => {
    const detector = new ArrivalDepartureDetector();
    const events = replayScenario(detector, getScenario('goAroundAth'));
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('arrival');
    expect(events[0]?.airportIata).toBe('ATH');
  });

  it('suppresses duplicate counting during a touch-and-go via hysteresis cooldown', () => {
    const detector = new ArrivalDepartureDetector();
    const events = replayScenario(detector, getScenario('touchAndGoIst'));
    const arrivals = events.filter((e) => e.type === 'arrival');
    expect(arrivals).toHaveLength(1);
  });

  it('counts a low-altitude runway coverage dropout as an observed arrival, but ignores cruise dropouts', () => {
    const detector = new ArrivalDepartureDetector();
    const lowAltEvents = replayScenario(detector, getScenario('lowAltCoverageGapArr'));
    expect(lowAltEvents).toHaveLength(1);
    expect(lowAltEvents[0]?.type).toBe('arrival');
    expect(lowAltEvents[0]?.airportIata).toBe('ATH');

    const cruiseEvents = replayScenario(detector, getScenario('cruiseCoverageGap'));
    expect(cruiseEvents).toHaveLength(0);
  });
});

describe('Approaching-now estimator & InsightsEngine', () => {
  it('identifies descending inbound aircraft with ETA and excludes outbound traffic', () => {
    const ist = findAirportByCode('IST');
    if (!ist) throw new Error('IST airport missing');

    const flights: Aircraft[] = [
      // Inbound from south (heading 0 deg toward IST at 41.275, 28.752), 30 NM away at 240 kt -> ~8 min ETA
      {
        hex: '4BA111',
        callsign: 'THY111',
        lat: 40.775,
        lon: 28.752,
        altBaroFt: 9500,
        altGeomFt: 9700,
        groundSpeedKt: 240,
        trackDeg: 0,
        vertRateFpm: -1100,
        squawk: '2000',
        onGround: false,
        category: 'A3',
        typeCode: 'A321',
        registration: 'TC-JSA',
        airline: 'Turkish Airlines',
        originIata: 'ATH',
        destIata: 'IST',
        seenPosSec: 0.5,
        ts: Date.now(),
      },
      // Outbound climbing away (heading 180 deg) -> excluded
      {
        hex: '4BA222',
        callsign: 'THY222',
        lat: 40.9,
        lon: 28.752,
        altBaroFt: 8000,
        altGeomFt: 8200,
        groundSpeedKt: 260,
        trackDeg: 180,
        vertRateFpm: 1800,
        squawk: '2001',
        onGround: false,
        category: 'A3',
        typeCode: 'B738',
        registration: null,
        airline: 'Turkish Airlines',
        originIata: 'IST',
        destIata: 'CAI',
        seenPosSec: 0.5,
        ts: Date.now(),
      },
    ];

    const approaching = computeApproachingNow(flights, ist);
    expect(approaching).toHaveLength(1);
    expect(approaching[0]?.callsign).toBe('THY111');
    expect(approaching[0]?.etaMinutes).toBeGreaterThanOrEqual(6);
    expect(approaching[0]?.etaMinutes).toBeLessThanOrEqual(9);
  });

  it('aggregates hourly coverage, route coverage %, and serves /api/airports/:icao/stats', async () => {
    const aggStore = new RedisOrMemoryAggregateStore();
    const engine = new InsightsEngine(aggStore, 1_734_000_000_000);
    const now = 1_734_000_000_000;

    // Feed landing scenario through InsightsEngine
    const landing = scenarios.landingIst;
    if (!landing) throw new Error('missing fixture');
    for (const f of landing.frames) {
      await engine.ingestFrame(
        [
          {
            hex: landing.hex,
            callsign: landing.callsign,
            lat: f.lat,
            lon: f.lon,
            altBaroFt: f.altBaroFt,
            altGeomFt: f.altBaroFt,
            groundSpeedKt: f.gs,
            trackDeg: f.track,
            vertRateFpm: f.vr,
            squawk: '2000',
            onGround: f.onGround,
            category: 'A3',
            typeCode: 'A321',
            registration: null,
            airline: 'Turkish Airlines',
            originIata: 'LHR',
            destIata: 'IST',
            seenPosSec: 0.4,
            ts: now + f.dtSec * 1000,
          },
        ],
        [],
        60,
        now + f.dtSec * 1000,
      );
    }

    const stats = await engine.getAirportStats('IST', [], 6, now + 200_000);
    expect(stats).not.toBeNull();
    const parsed = AirportStatsResponseSchema.parse(stats);
    const lastBucket = parsed.hourly.at(-1);
    expect(lastBucket?.arrivals).toBe(1);
    expect(lastBucket?.coverageRatio).toBeGreaterThan(0);
    expect(parsed.topOrigins[0]).toEqual({ iata: 'LHR', count: 1 });
    expect(parsed.routeCoveragePct).toBe(100);

    // Verify HTTP endpoint on hub
    const hub = await createHubServer({
      config: { demoMode: true, logLevel: 'silent' },
      autoStartPollLoop: false,
    });
    try {
      await hub.triggerPollNow();
      const res = await hub.app.inject({ method: 'GET', url: '/api/airports/IST/stats' });
      expect(res.statusCode).toBe(200);
      expect(() => AirportStatsResponseSchema.parse(res.json())).not.toThrow();

      const badRes = await hub.app.inject({ method: 'GET', url: '/api/airports/ZZZZ/stats' });
      expect(badRes.statusCode).toBe(404);
    } finally {
      await hub.shutdown();
    }
  });
});
