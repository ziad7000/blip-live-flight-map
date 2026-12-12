import {
  addDiscardCounts,
  createAdsbFiAdapter,
  createAdsbLolAdapter,
  createAirplanesLiveAdapter,
  createEmptyDiscardCounts,
  createOpenSkyAdapter,
  dedupeAircraftByHex,
  DEFAULT_USER_AGENT,
  QUERY_CIRCLES,
  REGION_BBOX,
  type AdsbSourceAdapter,
  type Aircraft,
  type BBox,
  type DiscardCounts,
  type QueryCircle,
  type SourceMetric,
} from '@blip/shared';
import { CircuitBreaker } from './circuit-breaker.js';
import { TokenBucketLimiter } from './rate-limiter.js';

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface SourceManagerOptions {
  readonly adapters?: readonly AdsbSourceAdapter[];
  readonly circles?: readonly QueryCircle[];
  readonly bbox?: BBox;
  readonly userAgent?: string;
  readonly requestTimeoutMs?: number;
  readonly fetchImpl?: FetchLike;
  readonly openskyClientId?: string;
  readonly openskyClientSecret?: string;
  readonly nowFn?: () => number;
  readonly paceBetweenCircles?: boolean;
}

export interface PollOutcome {
  readonly ok: boolean;
  readonly sourceId: string;
  readonly degraded: boolean;
  readonly aircraft: Aircraft[];
  readonly discards: DiscardCounts;
  readonly ts: number;
}

interface ManagedSource {
  readonly adapter: AdsbSourceAdapter;
  readonly limiter: TokenBucketLimiter;
  readonly breaker: CircuitBreaker;
  totalRequests: number;
  totalErrors: number;
  lastLatencyMs: number | null;
  lastSuccessAt: number | null;
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const asSeconds = Number(headerVal);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return asSeconds * 1000;
  }
  const parsedDate = Date.parse(headerVal);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return undefined;
}

/**
 * Orchestrates polite multi-circle ADS-B polling with per-source rate limiting,
 * circuit breakers, and ordered failover (adsb.fi -> adsb.lol -> airplanes.live -> opensky).
 */
export class SourceManager {
  private readonly sources: ManagedSource[];
  private readonly circles: readonly QueryCircle[];
  private readonly bbox: BBox;
  private readonly userAgent: string;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly openskyClientId?: string;
  private readonly openskyClientSecret?: string;
  private readonly nowFn: () => number;
  private readonly paceBetweenCircles: boolean;

  private activeSourceId: string;
  private degraded = false;
  private lastSuccessAt: number | null = null;
  private readonly totalDiscards: DiscardCounts = createEmptyDiscardCounts();

  private openskyToken: { accessToken: string; expiresAtMs: number } | null = null;

  constructor(options: SourceManagerOptions = {}) {
    this.nowFn = options.nowFn ?? Date.now;
    const adapters = options.adapters ?? [
      createAdsbFiAdapter(),
      createAdsbLolAdapter(),
      createAirplanesLiveAdapter(),
      createOpenSkyAdapter(),
    ];

    this.sources = adapters.map((adapter) => ({
      adapter,
      limiter: new TokenBucketLimiter({
        capacity: 1,
        refillPerSec: 1000 / Math.max(250, adapter.minSpacingMs),
        nowFn: this.nowFn,
      }),
      breaker: new CircuitBreaker({
        failureThreshold: adapter.id === 'airplanes-live' ? 2 : 3,
        baseBackoffMs: 10_000,
        maxBackoffMs: 180_000,
        nowFn: this.nowFn,
      }),
      totalRequests: 0,
      totalErrors: 0,
      lastLatencyMs: null,
      lastSuccessAt: null,
    }));

    this.circles = options.circles ?? QUERY_CIRCLES;
    this.bbox = options.bbox ?? REGION_BBOX;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 9_000;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.openskyClientId = options.openskyClientId;
    this.openskyClientSecret = options.openskyClientSecret;
    this.paceBetweenCircles = options.paceBetweenCircles ?? true;
    this.activeSourceId = this.sources[0]?.adapter.id ?? 'none';
  }

  getActiveSource(): string {
    return this.activeSourceId;
  }

  isDegraded(): boolean {
    return this.degraded;
  }

  getLastSuccessAt(): number | null {
    return this.lastSuccessAt;
  }

  getTotalDiscards(): DiscardCounts {
    return { ...this.totalDiscards };
  }

  getSourceMetrics(): SourceMetric[] {
    return this.sources.map((s) => ({
      id: s.adapter.id,
      circuitState: s.breaker.getState(),
      requestsLastMin: s.limiter.requestsInLastMinute(),
      totalRequests: s.totalRequests,
      totalErrors: s.totalErrors,
      errorRatePct:
        s.totalRequests > 0
          ? Number(((s.totalErrors / s.totalRequests) * 100).toFixed(1))
          : 0,
      lastLatencyMs: s.lastLatencyMs,
      lastSuccessAt: s.lastSuccessAt,
    }));
  }

  private async getOpenSkyAuthHeader(): Promise<Record<string, string>> {
    if (!this.openskyClientId || !this.openskyClientSecret) return {};
    const now = this.nowFn();
    if (this.openskyToken && now < this.openskyToken.expiresAtMs - 30_000) {
      return { Authorization: `Bearer ${this.openskyToken.accessToken}` };
    }

    try {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.openskyClientId,
        client_secret: this.openskyClientSecret,
      });
      const res = await this.fetchImpl(
        'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': this.userAgent,
          },
          body: body.toString(),
        },
      );
      if (!res.ok) return {};
      const json = (await res.json()) as { access_token?: string; expires_in?: number };
      if (typeof json.access_token === 'string') {
        const ttlMs = (typeof json.expires_in === 'number' ? json.expires_in : 1800) * 1000;
        this.openskyToken = {
          accessToken: json.access_token,
          expiresAtMs: now + ttlMs,
        };
        return { Authorization: `Bearer ${json.access_token}` };
      }
    } catch {
      // Fall back to anonymous OpenSky if OAuth exchange fails
    }
    return {};
  }

  private async fetchJson(
    managed: ManagedSource,
    url: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<{ ok: true; payload: unknown } | { ok: false; status: number; retryAfterMs?: number }> {
    if (this.paceBetweenCircles) {
      const allowed = await managed.limiter.waitAndConsume(12_000);
      if (!allowed) {
        return { ok: false, status: 429 };
      }
    } else {
      managed.limiter.tryConsume();
    }

    const start = this.nowFn();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    managed.totalRequests += 1;

    try {
      const res = await this.fetchImpl(url, {
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'application/json',
          ...extraHeaders,
        },
        signal: controller.signal,
      });
      managed.lastLatencyMs = Math.max(0, this.nowFn() - start);

      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after')) ?? 30_000;
        managed.limiter.applyCooldown(retryAfterMs);
        managed.totalErrors += 1;
        return { ok: false, status: 429, retryAfterMs };
      }

      if (!res.ok) {
        managed.totalErrors += 1;
        return { ok: false, status: res.status };
      }

      const payload: unknown = await res.json();
      return { ok: true, payload };
    } catch {
      managed.lastLatencyMs = Math.max(0, this.nowFn() - start);
      managed.totalErrors += 1;
      return { ok: false, status: 0 };
    } finally {
      clearTimeout(timer);
    }
  }

  private async pollSingleSource(
    managed: ManagedSource,
  ): Promise<{ ok: true; aircraft: Aircraft[]; discards: DiscardCounts } | { ok: false }> {
    const discards = createEmptyDiscardCounts();
    const now = this.nowFn();

    if (managed.adapter.mode === 'circles' && managed.adapter.buildCircleUrl) {
      const batches: Aircraft[][] = [];
      let succeededCircles = 0;

      for (const circle of this.circles) {
        const primaryUrl = managed.adapter.buildCircleUrl(circle);
        let result = await this.fetchJson(managed, primaryUrl);
        if (!result.ok && result.status === 404 && managed.adapter.fallbackCircleUrl) {
          result = await this.fetchJson(managed, managed.adapter.fallbackCircleUrl(circle));
        }

        if (!result.ok) {
          if (result.status === 429) {
            managed.breaker.recordFailure(result.retryAfterMs);
            return { ok: false };
          }
          continue;
        }

        succeededCircles += 1;
        const normalized = managed.adapter.normalize(result.payload, now, { bbox: this.bbox });
        batches.push(normalized.aircraft);
        addDiscardCounts(discards, normalized.discards);
      }

      // Require at least half the circles to succeed to consider the source healthy
      if (succeededCircles < Math.ceil(this.circles.length / 2)) {
        managed.breaker.recordFailure();
        return { ok: false };
      }

      managed.breaker.recordSuccess();
      managed.lastSuccessAt = this.nowFn();
      return { ok: true, aircraft: dedupeAircraftByHex(batches), discards };
    }

    if (managed.adapter.mode === 'bbox' && managed.adapter.buildBboxUrl) {
      const url = managed.adapter.buildBboxUrl(this.bbox);
      const authHeaders =
        managed.adapter.id === 'opensky' ? await this.getOpenSkyAuthHeader() : {};
      const result = await this.fetchJson(managed, url, authHeaders);
      if (!result.ok) {
        managed.breaker.recordFailure(result.retryAfterMs);
        return { ok: false };
      }
      const normalized = managed.adapter.normalize(result.payload, now, { bbox: this.bbox });
      addDiscardCounts(discards, normalized.discards);
      managed.breaker.recordSuccess();
      managed.lastSuccessAt = this.nowFn();
      return { ok: true, aircraft: normalized.aircraft, discards };
    }

    return { ok: false };
  }

  /** Poll the highest-priority healthy upstream source, failing over cleanly on errors. */
  async pollOnce(): Promise<PollOutcome> {
    const primaryId = this.sources[0]?.adapter.id ?? 'none';

    for (const managed of this.sources) {
      if (!managed.breaker.canAttempt()) continue;

      const outcome = await this.pollSingleSource(managed);
      if (outcome.ok) {
        addDiscardCounts(this.totalDiscards, outcome.discards);
        this.activeSourceId = managed.adapter.id;
        this.degraded = managed.adapter.id !== primaryId;
        this.lastSuccessAt = this.nowFn();
        return {
          ok: true,
          sourceId: managed.adapter.id,
          degraded: this.degraded,
          aircraft: outcome.aircraft,
          discards: outcome.discards,
          ts: this.lastSuccessAt,
        };
      }
    }

    this.degraded = true;
    return {
      ok: false,
      sourceId: this.activeSourceId,
      degraded: true,
      aircraft: [],
      discards: createEmptyDiscardCounts(),
      ts: this.nowFn(),
    };
  }
}
