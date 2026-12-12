import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AdsbdbEnrichmentClient } from '../src/enrich/adsbdb-client.js';
import type { FetchLike } from '../src/sources/source-manager.js';

const adsbdbFixture = JSON.parse(
  fs.readFileSync(
    path.resolve(import.meta.dirname, '../../../fixtures/upstreams/adsbdb-callsign.json'),
    'utf8',
  ),
) as unknown;

describe('AdsbdbEnrichmentClient', () => {
  it('caches positive routes and negative 404s transiently and respects TTL expiration', async () => {
    let clock = 1_734_000_000_000;
    let calls = 0;

    const fakeFetch: FetchLike = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.endsWith('/THY1140')) {
        return new Response(JSON.stringify(adsbdbFixture), { status: 200 });
      }
      return new Response(JSON.stringify({ response: 'unknown callsign' }), { status: 404 });
    };

    const client = new AdsbdbEnrichmentClient({
      enabled: true,
      minSpacingMs: 1,
      positiveTtlMs: 60_000,
      negativeTtlMs: 15_000,
      fetchImpl: fakeFetch,
      nowFn: () => clock,
    });

    const route = await client.lookupCallsign('THY1140');
    expect(route).not.toBeNull();
    expect(route?.originIata).toBeTruthy();
    expect(calls).toBe(1);

    // Cached positive lookup hits memory, zero extra HTTP requests
    client.enqueue('THY1140');
    expect(client.getMetrics().cacheHits).toBe(1);
    expect(calls).toBe(1);

    // Unknown callsign negatively cached
    const unknown = await client.lookupCallsign('XYZ999');
    expect(unknown).toBeNull();
    expect(client.getCachedRoute('XYZ999')).toBeNull();

    // After negative TTL expires, cache entry clears
    clock += 20_000;
    expect(client.getCachedRoute('XYZ999')).toBeUndefined();
    // Positive entry still valid until 60s
    expect(client.getCachedRoute('THY1140')).not.toBeNull();

    clock += 50_000;
    expect(client.getCachedRoute('THY1140')).toBeUndefined();
    client.stop();
  });

  it('tracks 429 rate-limit responses and pauses lookups gracefully', async () => {
    const fakeFetch: FetchLike = async () => new Response('rate limited', { status: 429 });
    const client = new AdsbdbEnrichmentClient({
      enabled: true,
      minSpacingMs: 1,
      fetchImpl: fakeFetch,
    });

    const res = await client.lookupCallsign('MSR777');
    expect(res).toBeNull();
    expect(client.getMetrics().rateLimitedCount).toBe(1);
    client.stop();
  });
});
