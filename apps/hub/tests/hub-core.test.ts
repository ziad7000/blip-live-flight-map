import { describe, expect, it } from 'vitest';
import {
  HealthResponseSchema,
  MetricsResponseSchema,
  SnapshotResponseSchema,
  type Aircraft,
} from '@blip/shared';
import { DemoFixturePoller } from '../src/demo/demo-poller.js';
import { createHubServer } from '../src/server/app.js';
import { AircraftStore } from '../src/state/aircraft-store.js';
import { DeltaEngine } from '../src/state/delta-engine.js';

function makeAircraft(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    hex: '4BA901',
    callsign: 'THY401',
    lat: 41.2,
    lon: 28.8,
    altBaroFt: 14000,
    altGeomFt: 14200,
    groundSpeedKt: 320,
    trackDeg: 180,
    vertRateFpm: -640,
    squawk: '2100',
    onGround: false,
    category: 'A3',
    typeCode: 'A321',
    registration: 'TC-JSA',
    airline: 'Turkish Airlines',
    originIata: null,
    destIata: null,
    seenPosSec: 0.5,
    ts: 1_734_000_000_000,
    ...overrides,
  };
}

describe('AircraftStore & DeltaEngine', () => {
  it('computes minimal delta patches, preserves enrichment, and evicts stale airborne vs ground flights', () => {
    const store = new AircraftStore({ airborneStaleMs: 60_000, groundStaleMs: 25_000 });
    const deltaEngine = new DeltaEngine();
    const t0 = 1_734_000_000_000;

    const air = makeAircraft({ hex: '4BA901', onGround: false });
    const gnd = makeAircraft({ hex: '896101', callsign: 'UAE10', onGround: true, altBaroFt: 0, groundSpeedKt: 12 });

    const r1 = store.ingest([air, gnd], t0);
    expect(r1.upserts).toHaveLength(2);
    expect(r1.removed).toHaveLength(0);

    // Enrich airborne flight with transient route
    const enrichPatch = store.applyRouteEnrichment('4BA901', 'LHR', 'IST', null, t0 + 1000);
    expect(enrichPatch?.oi).toBe('LHR');
    expect(enrichPatch?.di).toBe('IST');

    // Second tick 6s later: only position changed on airborne flight; ground flight omitted
    const r2 = store.ingest(
      [makeAircraft({ hex: '4BA901', lat: 41.19, lon: 28.805, ts: t0 + 6_000 })],
      t0 + 6_000,
    );
    expect(r2.upserts).toHaveLength(1);
    expect(r2.upserts[0]?.la).toBe(41.19);
    expect(r2.upserts[0]?.tc).toBeUndefined(); // unchanged metadata omitted
    expect(store.get('4BA901')?.aircraft.originIata).toBe('LHR'); // enrichment preserved

    const d2 = deltaEngine.buildDelta(
      r2.upserts,
      r2.removed,
      store.getSnapshotPatches(),
      'adsb-fi',
      false,
      false,
      t0 + 6_000,
    );
    expect(d2).not.toBeNull();
    expect(d2?.payload.seq).toBe(1);
    expect(deltaEngine.getWireStats().reductionPct).toBeGreaterThan(50);

    // 30s later: ground flight exceeds 25s ground TTL and is evicted; airborne still alive (< 60s)
    const r3 = store.ingest([], t0 + 30_000);
    expect(r3.removed).toEqual(['896101']);
    expect(store.size()).toBe(1);

    // 70s later: airborne flight exceeds 60s TTL and is evicted
    const r4 = store.ingest([], t0 + 70_000);
    expect(r4.removed).toEqual(['4BA901']);
    expect(store.size()).toBe(0);
  });

  it('computes live summary records and top airlines', () => {
    const store = new AircraftStore();
    const t0 = 1_734_000_000_000;
    store.ingest(
      [
        makeAircraft({ hex: '111111', altBaroFt: 41000, groundSpeedKt: 510, vertRateFpm: 0, airline: 'Turkish Airlines' }),
        makeAircraft({ hex: '222222', altBaroFt: 28000, groundSpeedKt: 420, vertRateFpm: -512, squawk: '7700', airline: 'Turkish Airlines' }),
        makeAircraft({ hex: '333333', lat: 30.2, lon: 31.3, altBaroFt: 35000, groundSpeedKt: 460, vertRateFpm: -1600, airline: 'EgyptAir' }),
      ],
      t0,
    );

    const summary = store.computeLiveSummary(t0 + 180_000);
    expect(summary.total).toBe(3);
    expect(summary.egyptCount).toBe(1);
    expect(summary.emergencyCount).toBe(1);
    expect(summary.records.highest?.hex).toBe('111111');
    expect(summary.records.fastest?.hex).toBe('111111');
    expect(summary.records.slowestDescent?.hex).toBe('222222');
    expect(summary.topAirlines[0]).toEqual({ airline: 'Turkish Airlines', count: 2 });
  });
});

describe('DemoFixturePoller & Fastify HTTP endpoints', () => {
  it('loads real recorded fixtures and advances aircraft smoothly across ticks', async () => {
    const poller = new DemoFixturePoller();
    const first = await poller.pollOnce(1_734_000_000_000);
    expect(first.ok).toBe(true);
    expect(first.sourceId).toBe('demo-fixtures');
    expect(first.aircraft.length).toBeGreaterThan(100);

    const sampleHex = first.aircraft.find((a) => !a.onGround && (a.groundSpeedKt ?? 0) > 200)?.hex;
    expect(sampleHex).toBeDefined();

    const second = await poller.pollOnce(1_734_000_008_000);
    const a1 = first.aircraft.find((a) => a.hex === sampleHex);
    const a2 = second.aircraft.find((a) => a.hex === sampleHex);
    expect(a1 && a2 && (a1.lat !== a2.lat || a1.lon !== a2.lon)).toBe(true);
  });

  it('serves validated /api/snapshot, /api/health, and /api/metrics via Fastify inject', async () => {
    const hub = await createHubServer({
      config: { demoMode: true, logLevel: 'silent' },
      autoStartPollLoop: false,
    });

    try {
      await hub.triggerPollNow();
      await hub.triggerPollNow();

      const snapRes = await hub.app.inject({ method: 'GET', url: '/api/snapshot' });
      expect(snapRes.statusCode).toBe(200);
      expect(snapRes.headers['x-content-type-options']).toBe('nosniff');
      const snap = SnapshotResponseSchema.parse(snapRes.json());
      expect(snap.demoMode).toBe(true);
      expect(snap.aircraft.length).toBeGreaterThan(100);

      const healthRes = await hub.app.inject({ method: 'GET', url: '/api/health' });
      expect(healthRes.statusCode).toBe(200);
      const health = HealthResponseSchema.parse(healthRes.json());
      expect(health.status).toBe('healthy');
      expect(health.aircraftCount).toBeGreaterThan(100);

      const metricsRes = await hub.app.inject({ method: 'GET', url: '/api/metrics' });
      expect(metricsRes.statusCode).toBe(200);
      const metrics = MetricsResponseSchema.parse(metricsRes.json());
      expect(metrics.aircraftTracked).toBeGreaterThan(100);
      expect(metrics.wireEfficiency.reductionPct).toBeGreaterThan(0);
      expect(metrics.history?.length).toBeGreaterThanOrEqual(2);
    } finally {
      await hub.shutdown();
    }
  });
});
