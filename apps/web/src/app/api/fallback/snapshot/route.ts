import {
  createAdsbFiAdapter,
  createAdsbLolAdapter,
  dedupeAircraftByHex,
  DEFAULT_USER_AGENT,
  encodeAircraftFull,
  QUERY_CIRCLES,
  REGION_BBOX,
  type Aircraft,
  type SnapshotResponse,
} from '@blip/shared';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

async function fetchSubset(
  adapter: ReturnType<typeof createAdsbLolAdapter>,
  circles: typeof QUERY_CIRCLES,
): Promise<{ batches: Aircraft[][]; okCount: number }> {
  const batches: Aircraft[][] = [];
  let okCount = 0;

  for (let i = 0; i < circles.length; i++) {
    const circle = circles[i];
    if (!circle || !adapter.buildCircleUrl) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const url = adapter.buildCircleUrl(circle);
      const res = await fetch(url, {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'application/json',
        },
        signal: controller.signal,
        cache: 'no-store',
      });
      if (res.ok) {
        const json: unknown = await res.json();
        batches.push(adapter.normalize(json, Date.now(), { bbox: REGION_BBOX }).aircraft);
        okCount += 1;
      }
    } catch {
      // Continue remaining circles; partner adapter covers failures
    } finally {
      clearTimeout(timer);
    }

    if (i < circles.length - 1) {
      await new Promise((r) => setTimeout(r, 220));
    }
  }

  return { batches, okCount };
}

/**
 * Vercel CDN-cached fallback route (Section 11.3).
 * Splits the 8 MENA circles concurrently across adsb.lol + adsb.fi so cold-start
 * fallback snapshots stay fast (< 2s) and cover Egypt, Saudi Arabia, and the Gulf.
 */
export async function GET() {
  const lol = createAdsbLolAdapter();
  const fi = createAdsbFiAdapter();

  const fiCircles = QUERY_CIRCLES.filter((c, i) => i % 2 === 0 || c.id.includes('cairo'));
  const lolCircles = QUERY_CIRCLES.filter((_, i) => i % 2 === 1);

  const [fiRes, lolRes] = await Promise.all([
    fetchSubset(fi, fiCircles),
    fetchSubset(lol, lolCircles),
  ]);

  const totalOk = fiRes.okCount + lolRes.okCount;
  const activeProviders: string[] = [];
  if (fiRes.okCount > 0) activeProviders.push(fi.id);
  if (lolRes.okCount > 0) activeProviders.push(lol.id);

  if (totalOk < 2) {
    return NextResponse.json(
      {
        error: {
          code: 'UPSTREAM_UNAVAILABLE',
          message: 'Fallback ADS-B sources are temporarily unreachable.',
        },
      },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  }

  const aircraft = dedupeAircraftByHex([...fiRes.batches, ...lolRes.batches]);
  const sourceId = activeProviders.join('+');

  const payload: SnapshotResponse = {
    seq: 0,
    ts: Date.now(),
    activeSource: `${sourceId} (CDN fallback)`,
    degraded: true,
    demoMode: false,
    fallbackOnly: true,
    aircraft: aircraft.map(encodeAircraftFull),
  };

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      'Cache-Control': 'public, s-maxage=12, stale-while-revalidate=24',
    },
  });
}
