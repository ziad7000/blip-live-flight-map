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

async function fetchSourceSnapshot(
  adapter: ReturnType<typeof createAdsbLolAdapter>,
): Promise<Aircraft[] | null> {
  const batches: Aircraft[][] = [];
  let okCount = 0;

  // Query all 5 regional circles politely with short pacing; Vercel CDN s-maxage collapses viewers
  for (let i = 0; i < QUERY_CIRCLES.length; i++) {
    const circle = QUERY_CIRCLES[i];
    if (!circle || !adapter.buildCircleUrl) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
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
      // Continue remaining circles; fallback adapter handles total outage
    } finally {
      clearTimeout(timer);
    }

    if (i < QUERY_CIRCLES.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  if (okCount < 2) return null;
  return dedupeAircraftByHex(batches);
}

/**
 * Vercel CDN-cached fallback route (Section 11.3).
 * Keeps live aircraft positions updating when the Render free-tier hub is asleep
 * or unreachable. Returns positions only (no trails, stats, replay, or route enrichment).
 */
export async function GET() {
  const lol = createAdsbLolAdapter();
  const fi = createAdsbFiAdapter();

  let sourceId = lol.id;
  let aircraft = await fetchSourceSnapshot(lol);

  if (!aircraft) {
    sourceId = fi.id;
    aircraft = await fetchSourceSnapshot(fi);
  }

  if (!aircraft) {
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
