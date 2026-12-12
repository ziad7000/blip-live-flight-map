import type { HourlyBucket, RouteRank } from '@blip/shared';
import { Redis } from 'ioredis';

const AIRPORT_TTL_SEC = 48 * 60 * 60;
const HEATMAP_TTL_SEC = 25 * 60 * 60;
const TRAILS_SNAPSHOT_KEY = 'blip:trails:snapshot';
const TRAILS_TTL_SEC = 35 * 60;

export function hourKeyFromMs(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const h = String(d.getUTCHours()).padStart(2, '0');
  return `${y}${m}${day}${h}`;
}

export function hourIsoFromMs(tsMs: number): string {
  const d = new Date(tsMs);
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

export interface AirportHourlyRecord {
  arrivals: number;
  departures: number;
  polls: number;
  expectedPolls: number;
}

export interface AggregateStore {
  isRedisConnected(): boolean;
  recordPollCoverage(airportIcaos: readonly string[], tsMs: number, expectedPollsPerHour: number): Promise<void>;
  incrementAirportEvent(
    airportIcao: string,
    type: 'arrival' | 'departure',
    otherEndIata: string | null,
    tsMs: number,
  ): Promise<void>;
  getAirportHourly(airportIcao: string, hours: number, nowMs?: number): Promise<HourlyBucket[]>;
  getAirportRouteStats(
    airportIcao: string,
    hours: number,
    nowMs?: number,
  ): Promise<{ topOrigins: RouteRank[]; topDestinations: RouteRank[]; routeCoveragePct: number }>;
  incrementHeatmapCells(cellCounts: ReadonlyMap<string, number>, tsMs: number): Promise<void>;
  getHeatmapAggregated(hours: number, nowMs?: number): Promise<{ cells: Map<string, number>; hoursCovered: number }>;
  saveTrailsSnapshot?(serialized: string): Promise<void>;
  loadTrailsSnapshot?(): Promise<string | null>;
  close(): Promise<void>;
}

/**
 * Lightweight Redis aggregate store (Upstash-compatible) with automatic
 * in-memory fallback when REDIS_URL is unset or temporarily unavailable.
 */
export class RedisOrMemoryAggregateStore implements AggregateStore {
  private redis: Redis | null = null;
  private redisConnected = false;

  // In-memory shadow/fallback stores
  private readonly memHourly = new Map<string, AirportHourlyRecord>();
  private readonly memOrigins = new Map<string, Map<string, number>>();
  private readonly memDestinations = new Map<string, Map<string, number>>();
  private readonly memRouteTotals = new Map<string, { known: number; total: number }>();
  private readonly memHeatmap = new Map<string, Map<string, number>>();

  constructor(redisUrl?: string) {
    if (redisUrl && redisUrl.trim().length > 0) {
      this.redis = new Redis(redisUrl, {
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        connectTimeout: 5000,
        lazyConnect: false,
        retryStrategy: (times) => Math.min(30_000, times * 1000),
      });

      this.redis.on('ready', () => {
        this.redisConnected = true;
      });
      this.redis.on('error', () => {
        this.redisConnected = false;
      });
      this.redis.on('close', () => {
        this.redisConnected = false;
      });
    }
  }

  isRedisConnected(): boolean {
    return this.redis !== null && this.redisConnected;
  }

  async recordPollCoverage(
    airportIcaos: readonly string[],
    tsMs: number,
    expectedPollsPerHour: number,
  ): Promise<void> {
    const hk = hourKeyFromMs(tsMs);

    for (const icao of airportIcaos) {
      const memKey = `${icao}:${hk}`;
      const cur = this.memHourly.get(memKey) ?? {
        arrivals: 0,
        departures: 0,
        polls: 0,
        expectedPolls: expectedPollsPerHour,
      };
      cur.polls += 1;
      cur.expectedPolls = Math.max(cur.expectedPolls, expectedPollsPerHour);
      this.memHourly.set(memKey, cur);
    }

    if (this.redis && this.redisConnected) {
      try {
        const pipe = this.redis.pipeline();
        for (const icao of airportIcaos) {
          const rKey = `blip:ap:${icao}:${hk}`;
          pipe.hincrby(rKey, 'polls', 1);
          pipe.hset(rKey, 'expectedPolls', String(expectedPollsPerHour));
          pipe.expire(rKey, AIRPORT_TTL_SEC);
        }
        await pipe.exec();
      } catch {
        this.redisConnected = false;
      }
    }
  }

  async incrementAirportEvent(
    airportIcao: string,
    type: 'arrival' | 'departure',
    otherEndIata: string | null,
    tsMs: number,
  ): Promise<void> {
    const hk = hourKeyFromMs(tsMs);
    const memKey = `${airportIcao}:${hk}`;
    const cur = this.memHourly.get(memKey) ?? {
      arrivals: 0,
      departures: 0,
      polls: 1,
      expectedPolls: 60,
    };
    if (type === 'arrival') cur.arrivals += 1;
    else cur.departures += 1;
    this.memHourly.set(memKey, cur);

    const rtTotals = this.memRouteTotals.get(memKey) ?? { known: 0, total: 0 };
    rtTotals.total += 1;
    if (otherEndIata) {
      rtTotals.known += 1;
      const targetMap = type === 'arrival' ? this.memOrigins : this.memDestinations;
      let counts = targetMap.get(memKey);
      if (!counts) {
        counts = new Map();
        targetMap.set(memKey, counts);
      }
      counts.set(otherEndIata, (counts.get(otherEndIata) ?? 0) + 1);
    }
    this.memRouteTotals.set(memKey, rtTotals);

    if (this.redis && this.redisConnected) {
      try {
        const pipe = this.redis.pipeline();
        const rKey = `blip:ap:${airportIcao}:${hk}`;
        pipe.hincrby(rKey, type === 'arrival' ? 'arr' : 'dep', 1);
        pipe.hincrby(rKey, 'rtTotal', 1);
        if (otherEndIata) {
          pipe.hincrby(rKey, 'rtKnown', 1);
          const dirKey = `blip:rt:${airportIcao}:${type === 'arrival' ? 'orig' : 'dest'}:${hk}`;
          pipe.hincrby(dirKey, otherEndIata, 1);
          pipe.expire(dirKey, AIRPORT_TTL_SEC);
        }
        pipe.expire(rKey, AIRPORT_TTL_SEC);
        await pipe.exec();
      } catch {
        this.redisConnected = false;
      }
    }
  }

  async getAirportHourly(
    airportIcao: string,
    hours: number,
    nowMs = Date.now(),
  ): Promise<HourlyBucket[]> {
    const buckets: HourlyBucket[] = [];
    const hourTimestamps: number[] = [];
    for (let i = hours - 1; i >= 0; i--) {
      hourTimestamps.push(nowMs - i * 3_600_000);
    }

    if (this.redis && this.redisConnected) {
      try {
        const pipe = this.redis.pipeline();
        for (const ts of hourTimestamps) {
          pipe.hgetall(`blip:ap:${airportIcao}:${hourKeyFromMs(ts)}`);
        }
        const results = await pipe.exec();
        if (results) {
          for (let i = 0; i < hourTimestamps.length; i++) {
            const ts = hourTimestamps[i] ?? nowMs;
            const raw = results[i]?.[1] as Record<string, string> | undefined;
            const arr = Number(raw?.arr ?? 0);
            const dep = Number(raw?.dep ?? 0);
            const polls = Number(raw?.polls ?? 0);
            const expected = Math.max(1, Number(raw?.expectedPolls ?? 60));
            buckets.push({
              hourIso: hourIsoFromMs(ts),
              arrivals: arr,
              departures: dep,
              coverageRatio: Number(Math.min(1, polls / expected).toFixed(2)),
            });
          }
          return buckets;
        }
      } catch {
        this.redisConnected = false;
      }
    }

    for (const ts of hourTimestamps) {
      const rec = this.memHourly.get(`${airportIcao}:${hourKeyFromMs(ts)}`);
      buckets.push({
        hourIso: hourIsoFromMs(ts),
        arrivals: rec?.arrivals ?? 0,
        departures: rec?.departures ?? 0,
        coverageRatio: rec
          ? Number(Math.min(1, rec.polls / Math.max(1, rec.expectedPolls)).toFixed(2))
          : 0,
      });
    }
    return buckets;
  }

  async getAirportRouteStats(
    airportIcao: string,
    hours: number,
    nowMs = Date.now(),
  ): Promise<{ topOrigins: RouteRank[]; topDestinations: RouteRank[]; routeCoveragePct: number }> {
    const origins = new Map<string, number>();
    const destinations = new Map<string, number>();
    let totalEvents = 0;
    let knownEvents = 0;

    const hourKeys: string[] = [];
    for (let i = 0; i < hours; i++) {
      hourKeys.push(hourKeyFromMs(nowMs - i * 3_600_000));
    }

    if (this.redis && this.redisConnected) {
      try {
        const pipe = this.redis.pipeline();
        for (const hk of hourKeys) {
          pipe.hgetall(`blip:ap:${airportIcao}:${hk}`);
          pipe.hgetall(`blip:rt:${airportIcao}:orig:${hk}`);
          pipe.hgetall(`blip:rt:${airportIcao}:dest:${hk}`);
        }
        const results = await pipe.exec();
        if (results) {
          for (let i = 0; i < hourKeys.length; i++) {
            const apHash = results[i * 3]?.[1] as Record<string, string> | undefined;
            const origHash = results[i * 3 + 1]?.[1] as Record<string, string> | undefined;
            const destHash = results[i * 3 + 2]?.[1] as Record<string, string> | undefined;

            totalEvents += Number(apHash?.rtTotal ?? 0);
            knownEvents += Number(apHash?.rtKnown ?? 0);
            if (origHash) {
              for (const [k, v] of Object.entries(origHash)) {
                origins.set(k, (origins.get(k) ?? 0) + Number(v));
              }
            }
            if (destHash) {
              for (const [k, v] of Object.entries(destHash)) {
                destinations.set(k, (destinations.get(k) ?? 0) + Number(v));
              }
            }
          }
          return {
            topOrigins: rankMap(origins),
            topDestinations: rankMap(destinations),
            routeCoveragePct:
              totalEvents > 0 ? Number(((knownEvents / totalEvents) * 100).toFixed(1)) : 0,
          };
        }
      } catch {
        this.redisConnected = false;
      }
    }

    for (const hk of hourKeys) {
      const memKey = `${airportIcao}:${hk}`;
      const rt = this.memRouteTotals.get(memKey);
      if (rt) {
        totalEvents += rt.total;
        knownEvents += rt.known;
      }
      const oMap = this.memOrigins.get(memKey);
      if (oMap) {
        for (const [k, v] of oMap.entries()) origins.set(k, (origins.get(k) ?? 0) + v);
      }
      const dMap = this.memDestinations.get(memKey);
      if (dMap) {
        for (const [k, v] of dMap.entries()) destinations.set(k, (destinations.get(k) ?? 0) + v);
      }
    }

    return {
      topOrigins: rankMap(origins),
      topDestinations: rankMap(destinations),
      routeCoveragePct:
        totalEvents > 0 ? Number(((knownEvents / totalEvents) * 100).toFixed(1)) : 0,
    };
  }

  async incrementHeatmapCells(cellCounts: ReadonlyMap<string, number>, tsMs: number): Promise<void> {
    if (cellCounts.size === 0) return;
    const hk = hourKeyFromMs(tsMs);

    let bucket = this.memHeatmap.get(hk);
    if (!bucket) {
      bucket = new Map();
      this.memHeatmap.set(hk, bucket);
      // Bound in-memory heatmap to 48 hourly buckets
      if (this.memHeatmap.size > 48) {
        const oldest = this.memHeatmap.keys().next().value;
        if (oldest !== undefined) this.memHeatmap.delete(oldest);
      }
    }
    for (const [cellKey, inc] of cellCounts.entries()) {
      bucket.set(cellKey, (bucket.get(cellKey) ?? 0) + inc);
    }

    if (this.redis && this.redisConnected) {
      try {
        const pipe = this.redis.pipeline();
        const rKey = `blip:hm:${hk}`;
        for (const [cellKey, inc] of cellCounts.entries()) {
          pipe.hincrby(rKey, cellKey, inc);
        }
        pipe.expire(rKey, HEATMAP_TTL_SEC);
        await pipe.exec();
      } catch {
        this.redisConnected = false;
      }
    }
  }

  async getHeatmapAggregated(
    hours: number,
    nowMs = Date.now(),
  ): Promise<{ cells: Map<string, number>; hoursCovered: number }> {
    const merged = new Map<string, number>();
    let hoursCovered = 0;

    const hourKeys: string[] = [];
    for (let i = 0; i < hours; i++) {
      hourKeys.push(hourKeyFromMs(nowMs - i * 3_600_000));
    }

    if (this.redis && this.redisConnected) {
      try {
        const pipe = this.redis.pipeline();
        for (const hk of hourKeys) pipe.hgetall(`blip:hm:${hk}`);
        const results = await pipe.exec();
        if (results) {
          for (const res of results) {
            const hash = res?.[1] as Record<string, string> | undefined;
            if (hash && Object.keys(hash).length > 0) {
              hoursCovered += 1;
              for (const [cellKey, val] of Object.entries(hash)) {
                merged.set(cellKey, (merged.get(cellKey) ?? 0) + Number(val));
              }
            }
          }
          return { cells: merged, hoursCovered };
        }
      } catch {
        this.redisConnected = false;
      }
    }

    for (const hk of hourKeys) {
      const bucket = this.memHeatmap.get(hk);
      if (bucket && bucket.size > 0) {
        hoursCovered += 1;
        for (const [cellKey, val] of bucket.entries()) {
          merged.set(cellKey, (merged.get(cellKey) ?? 0) + val);
        }
      }
    }
    return { cells: merged, hoursCovered };
  }

  async saveTrailsSnapshot(serialized: string): Promise<void> {
    if (!this.redis || !this.redisConnected) return;
    try {
      await this.redis.set(TRAILS_SNAPSHOT_KEY, serialized, 'EX', TRAILS_TTL_SEC);
    } catch {
      this.redisConnected = false;
    }
  }

  async loadTrailsSnapshot(): Promise<string | null> {
    if (!this.redis) return null;
    try {
      return await this.redis.get(TRAILS_SNAPSHOT_KEY);
    } catch {
      return null;
    }
  }

  async close(): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.quit();
      } catch {
        this.redis.disconnect();
      }
    }
  }
}

function rankMap(map: Map<string, number>, limit = 8): RouteRank[] {
  return Array.from(map.entries())
    .map(([iata, count]) => ({ iata, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
