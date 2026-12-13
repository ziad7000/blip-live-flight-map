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
  readonly enableFusion?: boolean;
  readonly openskyFusionIntervalMs?: number;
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
  private readonly enableFusion: boolean;
  private readonly openskyFusionIntervalMs: number;
  private readonly forceOpenSkyFusion: boolean;

  private activeSourceId: string;
  private degraded = false;
  private lastSuccessAt: number | null = null;
  private lastOpenSkyFusionMs = 0;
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
    this.enableFusion = options.enableFusion ?? false;
    this.openskyFusionIntervalMs = options.openskyFusionIntervalMs ?? 60_000;
    this.forceOpenSkyFusion = options.openskyFusionIntervalMs !== undefined;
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

  private async pollCircleSubset(
    managed: ManagedSource,
    subset: readonly QueryCircle[],
    now: number,
  ): Promise<{
    batches: Aircraft[][];
    discards: DiscardCounts;
    succeededIds: Set<string>;
    failedCircles: QueryCircle[];
    rateLimited: boolean;
    retryAfterMs?: number;
  }> {
    const batches: Aircraft[][] = [];
    const discards = createEmptyDiscardCounts();
    const succeededIds = new Set<string>();
    const failedCircles: QueryCircle[] = [];
    let rateLimited = false;
    let retryAfterMs: number | undefined;

    if (!managed.adapter.buildCircleUrl) {
      return { batches, discards, succeededIds, failedCircles: [...subset], rateLimited };
    }

    for (let i = 0; i < subset.length; i++) {
      const circle = subset[i];
      if (!circle) continue;
      const primaryUrl = managed.adapter.buildCircleUrl(circle);
      let result = await this.fetchJson(managed, primaryUrl);
      if (!result.ok && result.status === 404 && managed.adapter.fallbackCircleUrl) {
        result = await this.fetchJson(managed, managed.adapter.fallbackCircleUrl(circle));
      }

      if (!result.ok) {
        failedCircles.push(circle);
        if (result.status === 429) {
          rateLimited = true;
          retryAfterMs = result.retryAfterMs;
          for (let j = i + 1; j < subset.length; j++) {
            const remaining = subset[j];
            if (remaining) failedCircles.push(remaining);
          }
          break;
        }
        continue;
      }

      succeededIds.add(circle.id);
      const normalized = managed.adapter.normalize(result.payload, now, { bbox: this.bbox });
      batches.push(normalized.aircraft);
      addDiscardCounts(discards, normalized.discards);
    }

    return { batches, discards, succeededIds, failedCircles, rateLimited, retryAfterMs };
  }

  private async maybeFuseOpenSky(
    now: number,
  ): Promise<{ aircraft: Aircraft[]; discards: DiscardCounts } | null> {
    if (!this.enableFusion) return null;
    const hasCreds = Boolean(this.openskyClientId && this.openskyClientSecret);
    if (!hasCreds && !this.forceOpenSkyFusion) return null;
    if (this.lastOpenSkyFusionMs > 0 && now - this.lastOpenSkyFusionMs < this.openskyFusionIntervalMs) {
      return null;
    }

    const opensky = this.sources.find((s) => s.adapter.id === 'opensky');
    if (!opensky || !opensky.breaker.canAttempt() || !opensky.adapter.buildBboxUrl) return null;

    this.lastOpenSkyFusionMs = now;
    const url = opensky.adapter.buildBboxUrl(this.bbox);
    const authHeaders = await this.getOpenSkyAuthHeader();
    const result = await this.fetchJson(opensky, url, authHeaders);
    if (!result.ok) {
      opensky.breaker.recordFailure(result.retryAfterMs);
      return null;
    }

    const normalized = opensky.adapter.normalize(result.payload, now, { bbox: this.bbox });
    opensky.breaker.recordSuccess();
    opensky.lastSuccessAt = this.nowFn();
    return { aircraft: normalized.aircraft, discards: normalized.discards };
  }

  /**
   * Parallel dual-source circle fusion (adsb.fi + adsb.lol) with automatic partner backfill
   * and optional credit-aware OpenSky supplement. Cuts 8-circle sweep wall time in half while
   * fusing complementary community receivers across Egypt, Saudi Arabia, and the Gulf.
   */
  private async pollFusedPrimary(): Promise<PollOutcome | null> {
    const fi = this.sources[0];
    const lol = this.sources[1];
    if (
      !fi ||
      !lol ||
      fi.adapter.mode !== 'circles' ||
      lol.adapter.mode !== 'circles' ||
      !fi.breaker.canAttempt() ||
      !lol.breaker.canAttempt() ||
      this.circles.length < 2
    ) {
      return null;
    }

    const now = this.nowFn();
    const fiCircles: QueryCircle[] = [];
    const lolCircles: QueryCircle[] = [];
    for (let i = 0; i < this.circles.length; i++) {
      const circle = this.circles[i];
      if (!circle) continue;
      if (i % 2 === 0) {
        fiCircles.push(circle);
      } else {
        lolCircles.push(circle);
        // Query Egypt/Cairo circle on both networks so every sparse Egypt receiver fix is fused
        if (circle.id.includes('cairo')) {
          fiCircles.push(circle);
        }
      }
    }

    const [fiRes, lolRes, openskyRes] = await Promise.all([
      this.pollCircleSubset(fi, fiCircles, now),
      this.pollCircleSubset(lol, lolCircles, now),
      this.maybeFuseOpenSky(now),
    ]);

    const combinedDiscards = createEmptyDiscardCounts();
    addDiscardCounts(combinedDiscards, fiRes.discards);
    addDiscardCounts(combinedDiscards, lolRes.discards);
    if (openskyRes) addDiscardCounts(combinedDiscards, openskyRes.discards);

    const batches: Aircraft[][] = [...fiRes.batches, ...lolRes.batches];
    const coveredIds = new Set<string>([...fiRes.succeededIds, ...lolRes.succeededIds]);

    const fiHealthy = !fiRes.rateLimited && fiRes.succeededIds.size >= Math.ceil(fiCircles.length / 2);
    const lolHealthy = !lolRes.rateLimited && lolRes.succeededIds.size >= Math.ceil(lolCircles.length / 2);

    if (fiHealthy) {
      fi.breaker.recordSuccess();
      fi.lastSuccessAt = this.nowFn();
    } else {
      fi.breaker.recordFailure(fiRes.retryAfterMs);
    }

    if (lolHealthy) {
      lol.breaker.recordSuccess();
      lol.lastSuccessAt = this.nowFn();
    } else {
      lol.breaker.recordFailure(lolRes.retryAfterMs);
    }

    // Backfill any circles missed by a degraded partner using the healthy partner
    const uncovered = this.circles.filter((c) => !coveredIds.has(c.id));
    if (uncovered.length > 0) {
      const survivor = fiHealthy ? fi : lolHealthy ? lol : null;
      if (survivor && survivor.breaker.canAttempt()) {
        const backfill = await this.pollCircleSubset(survivor, uncovered, now);
        batches.push(...backfill.batches);
        addDiscardCounts(combinedDiscards, backfill.discards);
        for (const id of backfill.succeededIds) coveredIds.add(id);
      }
    }

    if (coveredIds.size < Math.ceil(this.circles.length / 2)) {
      return null;
    }

    if (openskyRes && openskyRes.aircraft.length > 0) {
      batches.push(openskyRes.aircraft);
    }

    const activeIds: string[] = [];
    if (fiHealthy) activeIds.push(fi.adapter.id);
    if (lolHealthy) activeIds.push(lol.adapter.id);
    if (openskyRes && openskyRes.aircraft.length > 0) activeIds.push('opensky');

    const sourceLabel = activeIds.length > 0 ? activeIds.join('+') : fi.adapter.id;
    const fusedDegraded = !fiHealthy;

    addDiscardCounts(this.totalDiscards, combinedDiscards);
    this.activeSourceId = sourceLabel;
    this.degraded = fusedDegraded;
    this.lastSuccessAt = this.nowFn();

    return {
      ok: true,
      sourceId: sourceLabel,
      degraded: fusedDegraded,
      aircraft: dedupeAircraftByHex(batches),
      discards: combinedDiscards,
      ts: this.lastSuccessAt,
    };
  }

  /** Poll the highest-priority healthy upstream source (or fused primary pair), failing over cleanly on errors. */
  async pollOnce(): Promise<PollOutcome> {
    if (this.enableFusion) {
      const fused = await this.pollFusedPrimary();
      if (fused) return fused;
    }

    const primaryId = this.sources[0]?.adapter.id ?? 'none';

    for (const managed of this.sources) {
      if (!managed.breaker.canAttempt()) continue;

      const outcome = await this.pollSingleSource(managed);
      if (outcome.ok) {
        const batches: Aircraft[][] = [outcome.aircraft];
        const discards = createEmptyDiscardCounts();
        addDiscardCounts(discards, outcome.discards);
        let sourceLabel: string = managed.adapter.id;

        if (this.enableFusion && managed.adapter.id !== 'opensky') {
          const openskyRes = await this.maybeFuseOpenSky(this.nowFn());
          if (openskyRes && openskyRes.aircraft.length > 0) {
            batches.push(openskyRes.aircraft);
            addDiscardCounts(discards, openskyRes.discards);
            sourceLabel = `${sourceLabel}+opensky`;
          }
        }

        addDiscardCounts(this.totalDiscards, discards);
        this.activeSourceId = sourceLabel;
        this.degraded = managed.adapter.id !== primaryId;
        this.lastSuccessAt = this.nowFn();
        return {
          ok: true,
          sourceId: sourceLabel,
          degraded: this.degraded,
          aircraft: dedupeAircraftByHex(batches),
          discards,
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
