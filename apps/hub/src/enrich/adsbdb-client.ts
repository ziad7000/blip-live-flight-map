import { DEFAULT_USER_AGENT, type AircraftRoute } from '@blip/shared';
import type { FetchLike } from '../sources/source-manager.js';

interface CacheEntry {
  readonly route: AircraftRoute | null;
  readonly expiresAtMs: number;
}

interface AdsbdbApiResponse {
  response?: {
    flightroute?: {
      callsign?: string;
      airline?: { name?: string | null };
      origin?: {
        iata_code?: string | null;
        icao_code?: string | null;
        name?: string | null;
        municipality?: string | null;
        latitude?: number | null;
        longitude?: number | null;
      };
      destination?: {
        iata_code?: string | null;
        icao_code?: string | null;
        name?: string | null;
        municipality?: string | null;
        latitude?: number | null;
        longitude?: number | null;
      };
    };
  };
}

export interface EnrichmentClientOptions {
  readonly enabled?: boolean;
  readonly userAgent?: string;
  readonly minSpacingMs?: number;
  readonly positiveTtlMs?: number;
  readonly negativeTtlMs?: number;
  readonly maxCacheEntries?: number;
  readonly fetchImpl?: FetchLike;
  readonly nowFn?: () => number;
  readonly onRouteResolved?: (callsign: string, route: AircraftRoute) => void;
}

const AIRLINE_CALLSIGN_RE = /^[A-Z]{3}[0-9A-Z]{1,4}$/;

/**
 * Polite, rate-limited adsbdb.com callsign-to-route enrichment client.
 * - Strict FIFO queue paced well below adsbdb's rolling 60s threshold (<= 1.8 req/s)
 * - Transient in-memory LRU cache ONLY (6h positive, 1h negative); never persisted
 *   permanently or bulk-exported in compliance with adsbdb terms.
 */
export class AdsbdbEnrichmentClient {
  private readonly enabled: boolean;
  private readonly userAgent: string;
  private readonly minSpacingMs: number;
  private readonly positiveTtlMs: number;
  private readonly negativeTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly fetchImpl: FetchLike;
  private readonly nowFn: () => number;
  private readonly onRouteResolved?: (callsign: string, route: AircraftRoute) => void;

  private readonly cache = new Map<string, CacheEntry>();
  private readonly queue: string[] = [];
  private readonly queuedSet = new Set<string>();
  private processing = false;
  private stopped = false;
  private cooldownUntilMs = 0;
  private lastRequestAtMs = 0;

  private cacheHits = 0;
  private cacheMisses = 0;
  private lookupsSucceeded = 0;
  private lookupsNotFound = 0;
  private rateLimitedCount = 0;

  constructor(options: EnrichmentClientOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.minSpacingMs = options.minSpacingMs ?? 600;
    this.positiveTtlMs = options.positiveTtlMs ?? 6 * 60 * 60 * 1000;
    this.negativeTtlMs = options.negativeTtlMs ?? 60 * 60 * 1000;
    this.maxCacheEntries = options.maxCacheEntries ?? 4000;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.nowFn = options.nowFn ?? Date.now;
    this.onRouteResolved = options.onRouteResolved;
  }

  stop(): void {
    this.stopped = true;
    this.queue.length = 0;
    this.queuedSet.clear();
  }

  getCachedRoute(callsign: string | null | undefined): AircraftRoute | null | undefined {
    if (!callsign) return undefined;
    const key = callsign.trim().toUpperCase();
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (this.nowFn() > entry.expiresAtMs) {
      this.cache.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.route;
  }

  enqueue(callsign: string | null | undefined): void {
    if (!this.enabled || this.stopped || !callsign) return;
    const key = callsign.trim().toUpperCase();
    if (!AIRLINE_CALLSIGN_RE.test(key)) return;

    const cached = this.getCachedRoute(key);
    if (cached !== undefined) {
      this.cacheHits += 1;
      if (cached) this.onRouteResolved?.(key, cached);
      return;
    }

    if (this.queuedSet.has(key) || this.queue.length >= 400) return;
    this.cacheMisses += 1;
    this.queuedSet.add(key);
    this.queue.push(key);
    void this.drainQueue();
  }

  getMetrics() {
    return {
      queueDepth: this.queue.length,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      lookupsSucceeded: this.lookupsSucceeded,
      lookupsNotFound: this.lookupsNotFound,
      rateLimitedCount: this.rateLimitedCount,
    };
  }

  private putCache(key: string, route: AircraftRoute | null, ttlMs: number): void {
    if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      route,
      expiresAtMs: this.nowFn() + ttlMs,
    });
  }

  private async drainQueue(): Promise<void> {
    if (this.processing || this.stopped) return;
    this.processing = true;

    try {
      while (!this.stopped && this.queue.length > 0) {
        const now = this.nowFn();
        if (now < this.cooldownUntilMs) {
          await new Promise((r) => setTimeout(r, Math.min(2000, this.cooldownUntilMs - now)));
          continue;
        }

        const sinceLast = now - this.lastRequestAtMs;
        if (sinceLast < this.minSpacingMs) {
          await new Promise((r) => setTimeout(r, this.minSpacingMs - sinceLast));
        }
        if (this.stopped) break;

        const callsign = this.queue.shift();
        if (!callsign) break;
        this.queuedSet.delete(callsign);

        await this.lookupCallsign(callsign);
      }
    } finally {
      this.processing = false;
    }
  }

  async lookupCallsign(callsign: string): Promise<AircraftRoute | null> {
    const key = callsign.trim().toUpperCase();
    this.lastRequestAtMs = this.nowFn();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await this.fetchImpl(
        `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(key)}`,
        {
          headers: {
            'User-Agent': this.userAgent,
            Accept: 'application/json',
          },
          signal: controller.signal,
        },
      );

      if (res.status === 429) {
        this.rateLimitedCount += 1;
        this.cooldownUntilMs = this.nowFn() + 65_000;
        return null;
      }

      if (res.status === 404) {
        this.lookupsNotFound += 1;
        this.putCache(key, null, this.negativeTtlMs);
        return null;
      }

      if (!res.ok) return null;

      const json = (await res.json()) as AdsbdbApiResponse;
      const fr = json.response?.flightroute;
      if (!fr || (!fr.origin?.iata_code && !fr.destination?.iata_code)) {
        this.lookupsNotFound += 1;
        this.putCache(key, null, this.negativeTtlMs);
        return null;
      }

      const route: AircraftRoute = {
        callsign: key,
        originIata: fr.origin?.iata_code ?? null,
        originIcao: fr.origin?.icao_code ?? null,
        originName: fr.origin?.name ?? null,
        originCity: fr.origin?.municipality ?? null,
        originLat:
          typeof fr.origin?.latitude === 'number' && Number.isFinite(fr.origin.latitude)
            ? fr.origin.latitude
            : null,
        originLon:
          typeof fr.origin?.longitude === 'number' && Number.isFinite(fr.origin.longitude)
            ? fr.origin.longitude
            : null,
        destIata: fr.destination?.iata_code ?? null,
        destIcao: fr.destination?.icao_code ?? null,
        destName: fr.destination?.name ?? null,
        destCity: fr.destination?.municipality ?? null,
        destLat:
          typeof fr.destination?.latitude === 'number' && Number.isFinite(fr.destination.latitude)
            ? fr.destination.latitude
            : null,
        destLon:
          typeof fr.destination?.longitude === 'number' && Number.isFinite(fr.destination.longitude)
            ? fr.destination.longitude
            : null,
        airlineName: fr.airline?.name ?? null,
        fetchedAt: this.nowFn(),
      };

      this.lookupsSucceeded += 1;
      this.putCache(key, route, this.positiveTtlMs);
      this.onRouteResolved?.(key, route);
      return route;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
