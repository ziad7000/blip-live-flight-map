import crypto from 'node:crypto';
import compress from '@fastify/compress';
import cors from '@fastify/cors';
import {
  AIRPORTS,
  createEmptyDiscardCounts,
  EMERGENCY_SQUAWKS,
  type HealthResponse,
  type LiveStatsPayload,
  type MetricsResponse,
  type SnapshotResponse,
  type WsStatusPayload,
} from '@blip/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type HubConfig } from '../config.js';
import { DemoFixturePoller } from '../demo/demo-poller.js';
import { AdsbdbEnrichmentClient } from '../enrich/adsbdb-client.js';
import { PollLoop } from '../sources/poll-loop.js';
import { SourceManager, type PollOutcome } from '../sources/source-manager.js';
import { AircraftStore } from '../state/aircraft-store.js';
import { DeltaEngine } from '../state/delta-engine.js';
import { ReplayBuffer } from '../state/replay-buffer.js';
import { TrailStore } from '../state/trail-store.js';
import { HeatmapAggregator } from '../stats/heatmap-grid.js';
import { InsightsEngine } from '../stats/insights-engine.js';
import {
  RedisOrMemoryAggregateStore,
  type AggregateStore,
} from '../stats/redis-store.js';
import { renderLiveStatusBadgeSvg } from './badge.js';
import { HubMetricsCollector } from './metrics.js';
import { HubWsServer } from './ws-server.js';

export interface HubServerOptions {
  readonly config?: Partial<HubConfig>;
  readonly sourceManager?: SourceManager;
  readonly demoPoller?: DemoFixturePoller;
  readonly aggregateStore?: AggregateStore;
  readonly enrichmentClient?: AdsbdbEnrichmentClient;
  readonly autoStartPollLoop?: boolean;
  readonly allowMissingOrigin?: boolean;
  readonly perMessageDeflate?: boolean;
  readonly enableEnrichment?: boolean;
}

export interface HubInstance {
  readonly app: FastifyInstance;
  readonly config: HubConfig;
  readonly store: AircraftStore;
  readonly deltaEngine: DeltaEngine;
  readonly trailStore: TrailStore;
  readonly replayBuffer: ReplayBuffer;
  readonly heatmap: HeatmapAggregator;
  readonly metrics: HubMetricsCollector;
  readonly insights: InsightsEngine;
  readonly aggregateStore: AggregateStore;
  readonly enrichment: AdsbdbEnrichmentClient;
  readonly wsServer: HubWsServer;
  readonly pollLoop: PollLoop;
  readonly triggerPollNow: () => Promise<PollOutcome>;
  readonly shutdown: () => Promise<void>;
}

/**
 * Decoupled Fastify + WebSocket hub factory.
 * Can be run via app.inject() in unit tests or bound to a port in production & integration tests.
 */
export async function createHubServer(options: HubServerOptions = {}): Promise<HubInstance> {
  const baseConfig = loadConfig();
  const config: HubConfig = {
    ...baseConfig,
    ...options.config,
  };

  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
    genReqId: () => crypto.randomUUID().slice(0, 8),
  });

  await app.register(compress, { global: true, threshold: 512 });
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) {
        cb(null, true);
        return;
      }
      const allowed = config.allowedOrigins.some(
        (a) => a.toLowerCase() === origin.toLowerCase(),
      );
      cb(null, allowed);
    },
    methods: ['GET', 'OPTIONS'],
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  });

  const store = new AircraftStore();
  const deltaEngine = new DeltaEngine();
  const trailStore = new TrailStore();
  const replayBuffer = new ReplayBuffer();
  const metrics = new HubMetricsCollector();
  const aggregateStore =
    options.aggregateStore ?? new RedisOrMemoryAggregateStore(config.redisUrl || undefined);
  const insights = new InsightsEngine(aggregateStore, metrics.getStartedAtMs());
  const heatmap = new HeatmapAggregator(aggregateStore);

  const sourceManager =
    options.sourceManager ??
    new SourceManager({
      userAgent: config.userAgent,
      openskyClientId: config.openskyClientId || undefined,
      openskyClientSecret: config.openskyClientSecret || undefined,
      enableFusion: config.enableMultiSourceFusion,
    });

  const demoPoller =
    config.demoMode ? (options.demoPoller ?? new DemoFixturePoller()) : null;

  let activeSource = config.demoMode ? 'demo-fixtures' : sourceManager.getActiveSource();
  let degraded = false;
  let lastSuccessAt: number | null = null;
  let lastStatsBroadcastMs = 0;
  let lastTrailPersistMs = 0;
  let trailsHydrated = false;

  let wsServerRef: HubWsServer | null = null;

  const enrichment =
    options.enrichmentClient ??
    new AdsbdbEnrichmentClient({
      enabled: options.enableEnrichment ?? (!config.demoMode && config.nodeEnv !== 'test'),
      userAgent: config.userAgent,
      onRouteResolved: (callsign, route) => {
        // Attach discovered route to any currently tracked aircraft matching this callsign
        const now = Date.now();
        const patches = [];
        for (const entry of store.getAll()) {
          if (entry.aircraft.callsign?.toUpperCase() === callsign) {
            const patch = store.applyRouteEnrichment(
              entry.aircraft.hex,
              route.originIata,
              route.destIata,
              route.airlineName,
              now,
              route.originLat ?? null,
              route.originLon ?? null,
              route.destLat ?? null,
              route.destLon ?? null,
            );
            if (patch) patches.push(patch);
          }
        }
        if (patches.length > 0 && wsServerRef) {
          const delta = deltaEngine.buildDelta(
            patches,
            [],
            store.getSnapshotPatches(),
            activeSource,
            degraded,
            config.demoMode,
            now,
          );
          if (delta) wsServerRef.broadcastDelta(delta.payload, delta.serialized);
        }
      },
    });

  const buildStatusPayload = (): WsStatusPayload => ({
    t: 'status',
    ts: Date.now(),
    activeSource,
    degraded,
    demoMode: config.demoMode,
    lastSuccessAt,
    trackingSince: metrics.getStartedAtMs(),
    hubClients: wsServer.getClientCount(),
  });

  const buildStatsPayload = (): LiveStatsPayload => {
    const summary = store.computeLiveSummary();
    const allAircraft = store.getAll().map((e) => e.aircraft);
    return {
      t: 'stats',
      ts: Date.now(),
      ...summary,
      airports: insights.buildFeaturedSummaries(allAircraft),
    };
  };

  let pollLoopRef: PollLoop | null = null;

  const wsServer = new HubWsServer({
    allowedOrigins: config.allowedOrigins,
    allowMissingOrigin: options.allowMissingOrigin ?? config.nodeEnv !== 'production',
    maxClients: config.maxClients,
    maxClientsPerIp: config.maxClientsPerIp,
    maxConnRatePerIpMin: config.maxConnRatePerIpMin,
    maxPayloadBytes: config.maxWsPayloadBytes,
    maxBufferedBytes: config.maxWsBufferedBytes,
    perMessageDeflate: options.perMessageDeflate ?? true,
    logger: app.log,
    metrics,
    getSnapshot: () => {
      const patches = store.getSnapshotPatches();
      const snap = deltaEngine.buildSnapshot(patches, activeSource, degraded, config.demoMode);
      return { serialized: snap.serialized, bytes: snap.bytes, patches };
    },
    getAircraftCoord: (hex: string) => {
      const entry = store.get(hex);
      return entry ? { lat: entry.aircraft.lat, lon: entry.aircraft.lon } : undefined;
    },
    getStatus: buildStatusPayload,
    getStats: buildStatsPayload,
    onFirstClientConnected: () => {
      pollLoopRef?.notifyClientConnected();
    },
  });
  wsServerRef = wsServer;

  const triggerPollNow = async (): Promise<PollOutcome> => {
    const outcome = demoPoller
      ? await demoPoller.pollOnce()
      : await sourceManager.pollOnce();

    const prevSource = activeSource;
    const prevDegraded = degraded;

    activeSource = outcome.sourceId;
    degraded = outcome.degraded;

    if (outcome.ok) {
      lastSuccessAt = outcome.ts;
      const ingest = store.ingest(outcome.aircraft, outcome.ts);
      const allAircraft = store.getAll().map((e) => e.aircraft);

      // Enqueue missing routes for asynchronous, rate-limited adsbdb enrichment
      for (const ac of allAircraft) {
        if (ac.callsign && !ac.originIata && !ac.destIata) {
          enrichment.enqueue(ac.callsign);
        }
      }

      const expectedPollsPerHour = Math.max(
        1,
        Math.round(3_600_000 / Math.max(2000, pollLoopRef?.getCurrentIntervalMs() ?? config.activePollIntervalMs)),
      );
      await insights.ingestFrame(allAircraft, ingest.removed, expectedPollsPerHour, outcome.ts);
      if (!trailsHydrated && aggregateStore.loadTrailsSnapshot && aggregateStore.isRedisConnected()) {
        trailsHydrated = true;
        const saved = await aggregateStore.loadTrailsSnapshot();
        if (saved) trailStore.hydrateSnapshot(saved, outcome.ts);
      }
      trailStore.recordBatch(allAircraft, ingest.removed, outcome.ts);
      if (
        aggregateStore.saveTrailsSnapshot &&
        aggregateStore.isRedisConnected() &&
        outcome.ts - lastTrailPersistMs >= 60_000
      ) {
        lastTrailPersistMs = outcome.ts;
        void aggregateStore.saveTrailsSnapshot(trailStore.exportSnapshot(outcome.ts));
      }
      await heatmap.ingestFrame(allAircraft, outcome.ts);

      const fullPatches = store.getSnapshotPatches();
      replayBuffer.maybeCapture(fullPatches, outcome.ts);
      const delta = deltaEngine.buildDelta(
        ingest.upserts,
        ingest.removed,
        fullPatches,
        activeSource,
        degraded,
        config.demoMode,
        outcome.ts,
      );

      if (delta) {
        wsServer.broadcastDelta(delta.payload, delta.serialized);
      }

      const latPct = metrics.getBroadcastLatencyPercentiles();
      const wireNow = deltaEngine.getWireStats();
      metrics.recordSnapshotPoint({
        ts: outcome.ts,
        p50Ms: latPct.p50,
        p95Ms: latPct.p95,
        reductionPct: wireNow.reductionPct,
        aircraftTracked: store.size(),
        connectedClients: wsServer.getClientCount(),
      });

      if (outcome.ts - lastStatsBroadcastMs >= 10_000) {
        lastStatsBroadcastMs = outcome.ts;
        wsServer.broadcastControl(buildStatsPayload());
      }
    }

    if (prevSource !== activeSource || prevDegraded !== degraded) {
      wsServer.broadcastControl(buildStatusPayload());
    }

    return outcome;
  };

  const pollLoop = new PollLoop({
    activeIntervalMs: config.activePollIntervalMs,
    idleIntervalMs: config.idlePollIntervalMs,
    hasActiveClients: () => wsServer.getClientCount() > 0,
    onPoll: async () => {
      await triggerPollNow();
    },
    onError: (err) => {
      app.log.error({ err }, 'Unhandled error during upstream poll cycle');
    },
  });
  pollLoopRef = pollLoop;

  wsServer.attach(app.server, '/ws');

  // --- HTTP Endpoints ---

  app.get('/api/snapshot', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=3');
    const body: SnapshotResponse = {
      seq: deltaEngine.getSeq(),
      ts: Date.now(),
      activeSource,
      degraded,
      demoMode: config.demoMode,
      aircraft: store.getSnapshotPatches(),
    };
    return body;
  });

  app.get<{ Params: { hex: string } }>('/api/aircraft/:hex', async (req, reply) => {
    const entry = store.get(req.params.hex);
    if (!entry) {
      reply.code(404);
      return { error: { code: 'NOT_FOUND', message: 'Aircraft not currently tracked' } };
    }
    const sq = entry.aircraft.squawk;
    const emergencyLabel = sq && sq in EMERGENCY_SQUAWKS ? (EMERGENCY_SQUAWKS[sq] ?? null) : null;
    const route = enrichment.getCachedRoute(entry.aircraft.callsign) ?? null;
    if (route === null && entry.aircraft.callsign) {
      enrichment.enqueue(entry.aircraft.callsign);
    }
    return {
      aircraft: entry.aircraft,
      route,
      firstSeenAt: entry.firstSeenAt,
      emergencyLabel,
    };
  });

  app.get<{ Params: { hex: string } }>('/api/aircraft/:hex/trail', async (req, reply) => {
    const hex = req.params.hex.trim().toUpperCase();
    const points = trailStore.getTrail(hex);
    if (points.length === 0 && !store.get(hex)) {
      reply.code(404);
      return { error: { code: 'NOT_FOUND', message: 'Trail not found for aircraft' } };
    }
    reply.header('Cache-Control', 'public, max-age=5');
    return { hex, points };
  });

  app.get<{ Querystring: { hours?: string } }>('/api/heatmap', async (req, reply) => {
    const hoursRaw = Number(req.query.hours ?? 24);
    const hours = Number.isFinite(hoursRaw) ? Math.min(48, Math.max(1, Math.round(hoursRaw))) : 24;
    reply.header('Cache-Control', 'public, max-age=30');
    return heatmap.getHeatmap(hours);
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/api/replay', async (req, reply) => {
    const fromMs = req.query.from !== undefined ? Number(req.query.from) : undefined;
    const toMs = req.query.to !== undefined ? Number(req.query.to) : undefined;
    reply.header('Cache-Control', 'no-store');
    return replayBuffer.getReplay(
      fromMs !== undefined && Number.isFinite(fromMs) ? fromMs : undefined,
      toMs !== undefined && Number.isFinite(toMs) ? toMs : undefined,
    );
  });

  app.get('/api/badge.svg', async (_req, reply) => {
    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=30');
    return renderLiveStatusBadgeSvg({
      aircraftCount: store.size(),
      degraded,
      demoMode: config.demoMode,
    });
  });

  app.get('/api/airports', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=10');
    const allAircraft = store.getAll().map((e) => e.aircraft);
    return {
      airports: AIRPORTS,
      summaries: insights.buildFeaturedSummaries(allAircraft),
    };
  });

  app.get<{ Params: { icao: string }; Querystring: { hours?: string } }>(
    '/api/airports/:icao/stats',
    async (req, reply) => {
      const hoursRaw = Number(req.query.hours ?? 24);
      const hours = Number.isFinite(hoursRaw) ? Math.min(48, Math.max(1, Math.round(hoursRaw))) : 24;
      const allAircraft = store.getAll().map((e) => e.aircraft);
      const stats = await insights.getAirportStats(req.params.icao, allAircraft, hours);
      if (!stats) {
        reply.code(404);
        return { error: { code: 'AIRPORT_NOT_FOUND', message: 'Unknown airport code' } };
      }
      reply.header('Cache-Control', 'public, max-age=10');
      return stats;
    },
  );

  app.get('/api/health', async (_req, reply) => {
    const status: HealthResponse['status'] =
      lastSuccessAt === null ? 'starting' : degraded ? 'degraded' : 'healthy';
    reply.header('Cache-Control', 'no-store');
    const body: HealthResponse = {
      ok: status !== 'degraded' || store.size() > 0,
      status,
      activeSource,
      degraded,
      demoMode: config.demoMode,
      redisConnected: aggregateStore.isRedisConnected(),
      aircraftCount: store.size(),
      connectedClients: wsServer.getClientCount(),
      lastSuccessAt,
      trackingSince: metrics.getStartedAtMs(),
      uptimeSec: metrics.getUptimeSec(),
    };
    return body;
  });

  app.get('/api/metrics', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const wire = deltaEngine.getWireStats();
    const body: MetricsResponse = {
      ts: Date.now(),
      uptimeSec: metrics.getUptimeSec(),
      trackingSince: metrics.getStartedAtMs(),
      demoMode: config.demoMode,
      activeSource,
      degraded,
      redisConnected: aggregateStore.isRedisConnected(),
      pollMode: pollLoop.getMode(),
      pollIntervalMs: pollLoop.getCurrentIntervalMs(),
      connectedClients: wsServer.getClientCount(),
      peakClients: metrics.getPeakClients(),
      slowClientsDisconnected: metrics.getSlowClientsDisconnected(),
      aircraftTracked: store.size(),
      sources: config.demoMode ? [] : sourceManager.getSourceMetrics(),
      discards: config.demoMode ? createEmptyDiscardCounts() : sourceManager.getTotalDiscards(),
      broadcastLatencyMs: metrics.getBroadcastLatencyPercentiles(),
      wireEfficiency: {
        avgSnapshotBytes: wire.avgSnapshotBytes,
        avgDeltaBytes: wire.avgDeltaBytes,
        reductionPct: wire.reductionPct,
        bytesSentLastMin: metrics.getBytesSentLastMin(),
      },
      enrichment: enrichment.getMetrics(),
      memoryMb: metrics.getMemoryMb(),
      history: metrics.getHistory(),
    };
    return body;
  });

  if (options.autoStartPollLoop !== false) {
    pollLoop.start(true);
  }

  const shutdown = async (): Promise<void> => {
    pollLoop.stop();
    enrichment.stop();
    await wsServer.closeAll();
    await aggregateStore.close();
    await app.close();
  };

  return {
    app,
    config,
    store,
    deltaEngine,
    trailStore,
    replayBuffer,
    heatmap,
    metrics,
    insights,
    aggregateStore,
    enrichment,
    wsServer,
    pollLoop,
    triggerPollNow,
    shutdown,
  };
}
