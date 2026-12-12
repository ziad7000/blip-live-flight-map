import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyDiscardCounts,
  deadReckon,
  dedupeAircraftByHex,
  isInsideBbox,
  normalizeAdsbxV2,
  REGION_BBOX,
  type Aircraft,
} from '@blip/shared';
import type { PollOutcome } from '../sources/source-manager.js';

/**
 * Offline fixture poller used when DEMO_MODE=true.
 * Loads real Milestone 0 Eastern Med & MENA recordings and advances each aircraft
 * smoothly by spherical dead reckoning on every tick so the full app runs locally
 * with zero external API calls.
 */
export class DemoFixturePoller {
  private readonly initialFleet: Aircraft[];
  private currentFleet: Aircraft[];
  private lastTickMs: number | null = null;

  constructor(fixturesDir?: string) {
    const resolvedDir =
      fixturesDir ?? path.resolve(import.meta.dirname, '../../../../fixtures/upstreams');
    const files = [
      'adsb-fi-istanbul-marmara.json',
      'adsb-fi-eastmed-egypt.json',
      'adsb-fi-gulf-dubai.json',
    ];

    const batches: Aircraft[][] = [];
    for (const file of files) {
      const fullPath = path.join(resolvedDir, file);
      if (!fs.existsSync(fullPath)) continue;
      const raw: unknown = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      batches.push(normalizeAdsbxV2(raw, Date.now(), { bbox: REGION_BBOX }).aircraft);
    }

    const deduped = dedupeAircraftByHex(batches);
    this.initialFleet = deduped;
    this.currentFleet = deduped.map((a) => ({ ...a }));
  }

  async pollOnce(nowMs = Date.now()): Promise<PollOutcome> {
    const dtSec =
      this.lastTickMs === null ? 0 : Math.min(15, Math.max(1, (nowMs - this.lastTickMs) / 1000));
    this.lastTickMs = nowMs;

    if (dtSec > 0) {
      this.currentFleet = this.currentFleet.map((ac, idx) => {
        const next = deadReckon(ac, dtSec, 15);
        // If a demo flight exits the regional bbox, recycle it back to its recorded origin
        if (!isInsideBbox(next.lat, next.lon, REGION_BBOX)) {
          const origin = this.initialFleet[idx];
          if (origin) {
            return { ...origin, seenPosSec: 0.4, ts: nowMs };
          }
        }
        return {
          ...ac,
          lat: next.lat,
          lon: next.lon,
          altBaroFt: next.altBaroFt,
          seenPosSec: 0.4,
          ts: nowMs,
        };
      });
    } else {
      this.currentFleet = this.currentFleet.map((ac) => ({
        ...ac,
        seenPosSec: 0.4,
        ts: nowMs,
      }));
    }

    return {
      ok: true,
      sourceId: 'demo-fixtures',
      degraded: false,
      aircraft: this.currentFleet.map((a) => ({ ...a })),
      discards: createEmptyDiscardCounts(),
      ts: nowMs,
    };
  }
}
