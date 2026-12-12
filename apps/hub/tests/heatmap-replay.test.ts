import {
  HeatmapResponseSchema,
  ReplayResponseSchema,
  TrailResponseSchema,
  type Aircraft,
} from '@blip/shared';
import { describe, expect, it } from 'vitest';
import { createHubServer } from '../src/server/app.js';
import { ReplayBuffer } from '../src/state/replay-buffer.js';
import { TrailStore } from '../src/state/trail-store.js';
import { HeatmapAggregator } from '../src/stats/heatmap-grid.js';
import { RedisOrMemoryAggregateStore } from '../src/stats/redis-store.js';

function makeFlight(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    hex: '4BA123',
    callsign: 'THY123',
    lat: 30.15,
    lon: 31.45,
    altBaroFt: 35000,
    altGeomFt: 35200,
    groundSpeedKt: 450,
    trackDeg: 140,
    vertRateFpm: 0,
    squawk: '2000',
    onGround: false,
    category: 'A3',
    typeCode: 'A321',
    registration: 'TC-JSA',
    airline: 'Turkish Airlines',
    originIata: null,
    destIata: null,
    seenPosSec: 0.4,
    ts: 1_734_000_000_000,
    ...overrides,
  };
}

describe('HeatmapAggregator', () => {
  it('increments each 0.1 deg cell at most once per aircraft per UTC minute and excludes ground traffic', async () => {
    const aggStore = new RedisOrMemoryAggregateStore();
    const heatmap = new HeatmapAggregator(aggStore);
    const t0 = 1_734_000_000_000;

    const airborne = makeFlight({ hex: '4BA111', lat: 27.84, lon: 34.12, onGround: false });
    const ground = makeFlight({ hex: '4BA222', lat: 41.27, lon: 28.75, onGround: true });

    // Same minute -> counted once even across 3 polls
    await heatmap.ingestFrame([airborne, ground], t0);
    await heatmap.ingestFrame([airborne, ground], t0 + 8_000);
    await heatmap.ingestFrame([airborne, ground], t0 + 16_000);

    // Next minute -> counted a second time
    await heatmap.ingestFrame([airborne, ground], t0 + 65_000);

    const res = HeatmapResponseSchema.parse(await heatmap.getHeatmap(24, t0 + 70_000));
    expect(res.cells).toHaveLength(1);
    expect(res.cells[0]?.[2]).toBe(2);
    expect(res.maxWeight).toBe(2);
    expect(res.hoursCovered).toBe(1);
  });
});

describe('TrailStore & ReplayBuffer', () => {
  it('records movement trails, caps length, and evicts removed aircraft', () => {
    const trails = new TrailStore({ maxPointsPerAircraft: 3 });
    const t0 = 1_734_000_000_000;

    for (let i = 0; i < 5; i++) {
      trails.recordBatch([makeFlight({ hex: '4BA111', lat: 30 + i * 0.05 })], [], t0 + i * 5000);
    }

    const pts = trails.getTrail('4BA111');
    expect(pts).toHaveLength(3);
    expect(pts[0]?.lat).toBeCloseTo(30.1, 4);
    expect(pts[2]?.lat).toBeCloseTo(30.2, 4);

    trails.recordBatch([], ['4BA111'], t0 + 30_000);
    expect(trails.getTrail('4BA111')).toHaveLength(0);
  });

  it('samples replay frames on interval, enforces ring cap, and supports from/to slicing', () => {
    const replay = new ReplayBuffer({ frameIntervalMs: 10_000, maxFrames: 3 });
    const t0 = 1_734_000_000_000;

    expect(replay.maybeCapture([{ h: '4BA111', la: 30.0, lo: 31.0 }], t0)).toBe(true);
    // Too soon (5s < 10s) -> skipped
    expect(replay.maybeCapture([{ h: '4BA111', la: 30.1, lo: 31.1 }], t0 + 5_000)).toBe(false);
    expect(replay.maybeCapture([{ h: '4BA111', la: 30.2, lo: 31.2 }], t0 + 10_000)).toBe(true);
    expect(replay.maybeCapture([{ h: '4BA111', la: 30.3, lo: 31.3 }], t0 + 20_000)).toBe(true);
    // 4th frame evicts oldest frame
    expect(replay.maybeCapture([{ h: '4BA111', la: 30.4, lo: 31.4 }], t0 + 30_000)).toBe(true);

    const all = ReplayResponseSchema.parse(replay.getReplay());
    expect(all.ephemeral).toBe(true);
    expect(all.frameCount).toBe(3);
    expect(all.bufferSince).toBe(t0 + 10_000);

    const slice = replay.getReplay(t0 + 20_000, t0 + 30_000);
    expect(slice.frameCount).toBe(2);
  });
});

describe('Milestone 6 HTTP endpoints', () => {
  it('serves /api/aircraft/:hex/trail, /api/heatmap, /api/replay, and /api/badge.svg', async () => {
    const hub = await createHubServer({
      config: { demoMode: true, logLevel: 'silent' },
      autoStartPollLoop: false,
    });

    try {
      await hub.triggerPollNow();
      const firstHex = hub.store.getAll()[0]?.aircraft.hex;
      if (!firstHex) throw new Error('Expected demo aircraft');

      const trailRes = await hub.app.inject({
        method: 'GET',
        url: `/api/aircraft/${firstHex}/trail`,
      });
      expect(trailRes.statusCode).toBe(200);
      const trail = TrailResponseSchema.parse(trailRes.json());
      expect(trail.points.length).toBeGreaterThanOrEqual(1);

      const hmRes = await hub.app.inject({ method: 'GET', url: '/api/heatmap?hours=24' });
      expect(hmRes.statusCode).toBe(200);
      const hm = HeatmapResponseSchema.parse(hmRes.json());
      expect(hm.cells.length).toBeGreaterThan(20);

      const repRes = await hub.app.inject({ method: 'GET', url: '/api/replay' });
      expect(repRes.statusCode).toBe(200);
      const rep = ReplayResponseSchema.parse(repRes.json());
      expect(rep.frameCount).toBeGreaterThanOrEqual(1);

      const badgeRes = await hub.app.inject({ method: 'GET', url: '/api/badge.svg' });
      expect(badgeRes.statusCode).toBe(200);
      expect(badgeRes.headers['content-type']).toContain('image/svg+xml');
      expect(badgeRes.body).toContain('<svg');
      expect(badgeRes.body).toContain('blip radar');
    } finally {
      await hub.shutdown();
    }
  });
});
