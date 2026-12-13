import { describe, expect, it } from 'vitest';
import {
  createAdsbFiAdapter,
  createAdsbLolAdapter,
  createOpenSkyAdapter,
  type QueryCircle,
} from '@blip/shared';
import { CircuitBreaker } from '../src/sources/circuit-breaker.js';
import { TokenBucketLimiter } from '../src/sources/rate-limiter.js';
import { SourceManager, type FetchLike } from '../src/sources/source-manager.js';

const testCircles: QueryCircle[] = [
  { id: 'ist', name: 'Istanbul', lat: 41.0, lon: 29.0, radiusNm: 200 },
  { id: 'dxb', name: 'Dubai', lat: 25.25, lon: 55.36, radiusNm: 200 },
];

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('TokenBucketLimiter', () => {
  it('enforces bucket capacity, refills over time, and honors Retry-After cooldowns', () => {
    let clock = 1_000_000;
    const limiter = new TokenBucketLimiter({
      capacity: 2,
      refillPerSec: 1,
      nowFn: () => clock,
    });

    expect(limiter.tryConsume()).toBe(true);
    expect(limiter.tryConsume()).toBe(true);
    expect(limiter.tryConsume()).toBe(false);
    expect(limiter.requestsInLastMinute()).toBe(2);

    clock += 1_000;
    expect(limiter.tryConsume()).toBe(true);

    limiter.applyCooldown(5_000);
    expect(limiter.tryConsume()).toBe(false);
    expect(limiter.msUntilAvailable()).toBe(5_000);

    clock += 5_000;
    expect(limiter.msUntilAvailable()).toBe(0);
    // Single probe succeeds, second immediate burst is blocked until refill
    expect(limiter.tryConsume()).toBe(true);
    expect(limiter.tryConsume()).toBe(false);
    clock += 1_000;
    expect(limiter.tryConsume()).toBe(true);
  });
});

describe('CircuitBreaker', () => {
  it('opens after threshold, waits through backoff, probes half-open, and closes on recovery', () => {
    let clock = 10_000;
    const breaker = new CircuitBreaker({
      failureThreshold: 2,
      baseBackoffMs: 5_000,
      maxBackoffMs: 60_000,
      nowFn: () => clock,
      randomFn: () => 1.0, // deterministic 100% of baseBackoffMs
    });

    expect(breaker.getState()).toBe('closed');
    breaker.recordFailure();
    expect(breaker.getState()).toBe('closed');
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');
    expect(breaker.canAttempt()).toBe(false);
    expect(breaker.msUntilRetry()).toBe(5_000);

    clock += 5_000;
    expect(breaker.getState()).toBe('half-open');
    expect(breaker.canAttempt()).toBe(true);

    // Failure in half-open immediately re-opens with 2x backoff (10_000 ms)
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');
    expect(breaker.msUntilRetry()).toBe(10_000);

    clock += 10_000;
    expect(breaker.getState()).toBe('half-open');
    breaker.recordSuccess();
    expect(breaker.getState()).toBe('closed');
  });
});

describe('SourceManager failover', () => {
  it('fails over from primary (adsb.fi) to secondary (adsb.lol) and recovers when primary heals', async () => {
    let clock = 1_734_000_000_000;
    let primaryDown = true;

    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('adsb.fi')) {
        if (primaryDown) return jsonResponse({ error: 'upstream 503' }, 503);
        return jsonResponse({
          now: clock,
          ac: [{ hex: '4ba001', flight: 'THY101', lat: 41.2, lon: 28.8, alt_baro: 15000, gs: 320, track: 180, seen_pos: 0.5 }],
        });
      }
      if (url.includes('adsb.lol')) {
        return jsonResponse({
          now: clock,
          ac: [{ hex: '896101', flight: 'UAE202', lat: 25.3, lon: 55.4, alt_baro: 12000, gs: 290, track: 300, seen_pos: 0.3 }],
        });
      }
      return jsonResponse({ time: Math.floor(clock / 1000), states: [] });
    };

    const manager = new SourceManager({
      adapters: [createAdsbFiAdapter(), createAdsbLolAdapter(), createOpenSkyAdapter()],
      circles: testCircles,
      fetchImpl: fakeFetch,
      nowFn: () => clock,
      paceBetweenCircles: false,
    });

    // Primary returns 503 -> automatically fails over to adsb.lol and sets degraded=true
    const res1 = await manager.pollOnce();
    expect(res1.ok).toBe(true);
    expect(res1.sourceId).toBe('adsb-lol');
    expect(res1.degraded).toBe(true);
    expect(res1.aircraft).toHaveLength(1);
    expect(res1.aircraft[0]?.airline).toBe('Emirates');

    // Trip primary's circuit breaker with two more failures
    await manager.pollOnce();
    await manager.pollOnce();
    const metricsOpen = manager.getSourceMetrics();
    expect(metricsOpen.find((m) => m.id === 'adsb-fi')?.circuitState).toBe('open');

    // Primary recovers after cooldown -> manager switches back and clears degraded
    primaryDown = false;
    clock += 60_000;
    const resRecovery = await manager.pollOnce();
    expect(resRecovery.ok).toBe(true);
    expect(resRecovery.sourceId).toBe('adsb-fi');
    expect(resRecovery.degraded).toBe(false);
    expect(resRecovery.aircraft[0]?.airline).toBe('Turkish Airlines');
  });

  it('falls back all the way to OpenSky when circle sources are rate-limited (429)', async () => {
    const clock = 1_734_000_000_000;
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('opensky-network.org')) {
        return jsonResponse({
          time: Math.floor(clock / 1000),
          states: [
            ['4ba777', 'THY777 ', 'Turkey', Math.floor(clock / 1000) - 2, Math.floor(clock / 1000), 28.9, 41.1, 3000, false, 150, 90, 5, null, 3100, '2000', false, 0, 4],
          ],
        });
      }
      return jsonResponse({ error: 'slow down' }, 429, { 'Retry-After': '30' });
    };

    const manager = new SourceManager({
      adapters: [createAdsbFiAdapter(), createAdsbLolAdapter(), createOpenSkyAdapter()],
      circles: testCircles,
      fetchImpl: fakeFetch,
      nowFn: () => clock,
      paceBetweenCircles: false,
    });

    const outcome = await manager.pollOnce();
    expect(outcome.ok).toBe(true);
    expect(outcome.sourceId).toBe('opensky');
    expect(outcome.degraded).toBe(true);
    expect(outcome.aircraft).toHaveLength(1);
    expect(outcome.aircraft[0]?.callsign).toBe('THY777');
  });
});

describe('SourceManager multi-feed sensor fusion', () => {
  const fusionCircles: QueryCircle[] = [
    { id: 'istanbul-marmara', name: 'Istanbul', lat: 41.0, lon: 29.0, radiusNm: 220 },
    { id: 'cairo-eastmed', name: 'Cairo', lat: 31.0, lon: 31.4, radiusNm: 250 },
    { id: 'riyadh-central-ksa', name: 'Riyadh', lat: 24.8, lon: 46.5, radiusNm: 250 },
    { id: 'dammam-kuwait-doha', name: 'Dammam', lat: 27.0, lon: 49.8, radiusNm: 250 },
  ];

  it('runs parallel adsb.fi + adsb.lol circle fusion with Cairo overlap and merges unique aircraft', async () => {
    const clock = 1_734_000_000_000;
    const hitUrls: string[] = [];

    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      hitUrls.push(url);
      if (url.includes('adsb.fi') && url.includes('/lat/24.8/')) {
        return jsonResponse({
          now: clock,
          ac: [{ hex: '710101', flight: 'SVA101', lat: 24.95, lon: 46.7, alt_baro: 4200, gs: 210, track: 150, seen_pos: 0.4 }],
        });
      }
      if (url.includes('adsb.fi') && url.includes('/lat/31/')) {
        return jsonResponse({
          now: clock,
          ac: [{ hex: '010202', flight: 'MSR777', lat: 30.85, lon: 28.1, alt_baro: 36000, gs: 460, track: 310, seen_pos: 0.6 }],
        });
      }
      if (url.includes('adsb.lol') && url.includes('/point/27/')) {
        return jsonResponse({
          now: clock,
          ac: [{ hex: '896505', flight: 'GFA205', lat: 26.27, lon: 50.63, alt_baro: 3200, gs: 195, track: 305, seen_pos: 0.3 }],
        });
      }
      return jsonResponse({ now: clock, ac: [] });
    };

    const manager = new SourceManager({
      adapters: [createAdsbFiAdapter(), createAdsbLolAdapter(), createOpenSkyAdapter()],
      circles: fusionCircles,
      fetchImpl: fakeFetch,
      nowFn: () => clock,
      paceBetweenCircles: false,
      enableFusion: true,
    });

    const outcome = await manager.pollOnce();
    expect(outcome.ok).toBe(true);
    expect(outcome.sourceId).toBe('adsb-fi+adsb-lol');
    expect(outcome.degraded).toBe(false);
    expect(outcome.aircraft.map((a) => a.hex).sort()).toEqual(['010202', '710101', '896505']);
    // Cairo circle is queried on BOTH providers for maximum Egypt receiver fusion
    expect(hitUrls.some((u) => u.includes('adsb.fi') && u.includes('/lat/31/'))).toBe(true);
    expect(hitUrls.some((u) => u.includes('adsb.lol') && u.includes('/point/31/'))).toBe(true);
  });

  it('backfills missed circles cleanly via the healthy partner when adsb.fi fails', async () => {
    const clock = 1_734_000_000_000;
    const lolBackfilledRiyadh: string[] = [];

    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('adsb.fi')) {
        return jsonResponse({ error: '503' }, 503);
      }
      if (url.includes('adsb.lol')) {
        if (url.includes('/point/24.8/')) {
          lolBackfilledRiyadh.push(url);
          return jsonResponse({
            now: clock,
            ac: [{ hex: '710202', flight: 'KNE404', lat: 24.95, lon: 46.7, alt_baro: 6000, gs: 230, track: 330, seen_pos: 0.4 }],
          });
        }
        return jsonResponse({
          now: clock,
          ac: [{ hex: '896303', flight: 'QTR103', lat: 25.27, lon: 51.6, alt_baro: 8000, gs: 260, track: 160, seen_pos: 0.5 }],
        });
      }
      return jsonResponse({ now: clock, ac: [] });
    };

    const manager = new SourceManager({
      adapters: [createAdsbFiAdapter(), createAdsbLolAdapter(), createOpenSkyAdapter()],
      circles: fusionCircles,
      fetchImpl: fakeFetch,
      nowFn: () => clock,
      paceBetweenCircles: false,
      enableFusion: true,
    });

    const outcome = await manager.pollOnce();
    expect(outcome.ok).toBe(true);
    expect(outcome.sourceId).toBe('adsb-lol');
    expect(outcome.degraded).toBe(true);
    expect(lolBackfilledRiyadh.length).toBe(1);
    expect(outcome.aircraft.map((a) => a.hex).sort()).toEqual(['710202', '896303']);
  });

  it('fuses periodic OpenSky bbox fixes without degrading on OpenSky 429', async () => {
    let clock = 1_734_000_000_000;
    let openskyRateLimited = false;

    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('opensky-network.org')) {
        if (openskyRateLimited) {
          return jsonResponse({ error: 'rate limited' }, 429, { 'Retry-After': '60' });
        }
        return jsonResponse({
          time: Math.floor(clock / 1000),
          states: [
            ['06a001', 'QTR888 ', 'Qatar', Math.floor(clock / 1000) - 2, Math.floor(clock / 1000), 51.61, 25.27, 900, false, 110, 160, -4, null, 950, '2000', false, 0, 5],
          ],
        });
      }
      return jsonResponse({
        now: clock,
        ac: [{ hex: '4ba001', flight: 'THY101', lat: 41.2, lon: 28.8, alt_baro: 15000, gs: 320, track: 180, seen_pos: 0.5 }],
      });
    };

    const manager = new SourceManager({
      adapters: [createAdsbFiAdapter(), createAdsbLolAdapter(), createOpenSkyAdapter()],
      circles: fusionCircles,
      fetchImpl: fakeFetch,
      nowFn: () => clock,
      paceBetweenCircles: false,
      enableFusion: true,
      openskyFusionIntervalMs: 60_000,
    });

    const first = await manager.pollOnce();
    expect(first.ok).toBe(true);
    expect(first.sourceId).toBe('adsb-fi+adsb-lol+opensky');
    expect(first.degraded).toBe(false);
    expect(first.aircraft.map((a) => a.hex).sort()).toEqual(['06A001', '4BA001']);

    // Next poll within 60s skips OpenSky cleanly
    clock += 10_000;
    const second = await manager.pollOnce();
    expect(second.sourceId).toBe('adsb-fi+adsb-lol');
    expect(second.degraded).toBe(false);

    // After 60s, OpenSky returns 429 -> hub stays healthy and non-degraded!
    clock += 60_000;
    openskyRateLimited = true;
    const third = await manager.pollOnce();
    expect(third.ok).toBe(true);
    expect(third.sourceId).toBe('adsb-fi+adsb-lol');
    expect(third.degraded).toBe(false);
  });
});
