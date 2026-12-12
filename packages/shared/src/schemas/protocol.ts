import { z } from 'zod';
import { AircraftPatchSchema } from './aircraft.js';

export const ApproachingFlightSchema = z.object({
  hex: z.string(),
  callsign: z.string().nullable(),
  airline: z.string().nullable(),
  typeCode: z.string().nullable(),
  originIata: z.string().nullable(),
  distanceNm: z.number(),
  altBaroFt: z.number().nullable(),
  groundSpeedKt: z.number().nullable(),
  etaMinutes: z.number().nullable(),
  lat: z.number().optional(),
  lon: z.number().optional(),
});

export type ApproachingFlight = z.infer<typeof ApproachingFlightSchema>;

export const HourlyBucketSchema = z.object({
  hourIso: z.string(),
  arrivals: z.number().int().min(0),
  departures: z.number().int().min(0),
  coverageRatio: z.number().min(0).max(1),
});

export type HourlyBucket = z.infer<typeof HourlyBucketSchema>;

export const RouteRankSchema = z.object({
  iata: z.string(),
  count: z.number().int().min(0),
});

export type RouteRank = z.infer<typeof RouteRankSchema>;

export const AirportSummarySchema = z.object({
  icao: z.string(),
  iata: z.string(),
  name: z.string(),
  city: z.string(),
  country: z.string(),
  coverageQuality: z.enum(['high', 'moderate', 'limited-low-alt']),
  arrivalsLastHour: z.number().int().min(0),
  departuresLastHour: z.number().int().min(0),
  approachingCount: z.number().int().min(0),
  nearbyAirborne: z.number().int().min(0),
  onGroundCount: z.number().int().min(0),
});

export type AirportSummary = z.infer<typeof AirportSummarySchema>;

export const AirportStatsResponseSchema = z.object({
  icao: z.string(),
  iata: z.string(),
  name: z.string(),
  city: z.string(),
  country: z.string(),
  lat: z.number(),
  lon: z.number(),
  elevationFt: z.number(),
  coverageQuality: z.enum(['high', 'moderate', 'limited-low-alt']),
  coverageNote: z.string(),
  trackingSince: z.number(),
  hourly: z.array(HourlyBucketSchema),
  topOrigins: z.array(RouteRankSchema),
  topDestinations: z.array(RouteRankSchema),
  routeCoveragePct: z.number().min(0).max(100),
  approachingNow: z.array(ApproachingFlightSchema),
  recentDepartures: z.array(
    z.object({
      hex: z.string(),
      callsign: z.string().nullable(),
      airline: z.string().nullable(),
      destIata: z.string().nullable(),
      detectedAt: z.number(),
    }),
  ),
  recentArrivals: z.array(
    z.object({
      hex: z.string(),
      callsign: z.string().nullable(),
      airline: z.string().nullable(),
      originIata: z.string().nullable(),
      detectedAt: z.number(),
    }),
  ),
});

export type AirportStatsResponse = z.infer<typeof AirportStatsResponseSchema>;

export const AirlineCountSchema = z.object({
  airline: z.string(),
  count: z.number().int().min(1),
});

export type AirlineCount = z.infer<typeof AirlineCountSchema>;

export const RecordFlightSchema = z.object({
  hex: z.string(),
  callsign: z.string().nullable(),
  airline: z.string().nullable(),
  value: z.number(),
  unit: z.string(),
});

export type RecordFlight = z.infer<typeof RecordFlightSchema>;

export const RecordsSnapshotSchema = z.object({
  highest: RecordFlightSchema.nullable(),
  fastest: RecordFlightSchema.nullable(),
  slowestDescent: RecordFlightSchema.nullable(),
  longestTracked: RecordFlightSchema.nullable(),
});

export type RecordsSnapshot = z.infer<typeof RecordsSnapshotSchema>;

export const LiveStatsPayloadSchema = z.object({
  t: z.literal('stats'),
  ts: z.number(),
  total: z.number().int().min(0),
  airborne: z.number().int().min(0),
  onGround: z.number().int().min(0),
  egyptCount: z.number().int().min(0),
  emergencyCount: z.number().int().min(0),
  airports: z.array(AirportSummarySchema),
  topAirlines: z.array(AirlineCountSchema),
  records: RecordsSnapshotSchema,
});

export type LiveStatsPayload = z.infer<typeof LiveStatsPayloadSchema>;

export const WsStatusPayloadSchema = z.object({
  t: z.literal('status'),
  ts: z.number(),
  activeSource: z.string(),
  degraded: z.boolean(),
  demoMode: z.boolean(),
  lastSuccessAt: z.number().nullable(),
  trackingSince: z.number(),
  hubClients: z.number().int().min(0),
});

export type WsStatusPayload = z.infer<typeof WsStatusPayloadSchema>;

export const WsSnapshotPayloadSchema = z.object({
  t: z.literal('snap'),
  seq: z.number().int().min(0),
  ts: z.number(),
  src: z.string(),
  deg: z.boolean(),
  demo: z.boolean().optional(),
  ac: z.array(AircraftPatchSchema),
});

export type WsSnapshotPayload = z.infer<typeof WsSnapshotPayloadSchema>;

export const WsDeltaPayloadSchema = z.object({
  t: z.literal('d'),
  seq: z.number().int().min(1),
  ts: z.number(),
  u: z.array(AircraftPatchSchema),
  r: z.array(z.string()),
});

export type WsDeltaPayload = z.infer<typeof WsDeltaPayloadSchema>;

export const WsPingPayloadSchema = z.object({
  t: z.literal('ping'),
  ts: z.number(),
});

export const WsPongPayloadSchema = z.object({
  t: z.literal('pong'),
  ts: z.number(),
});

export const WsServerMessageSchema = z.discriminatedUnion('t', [
  WsSnapshotPayloadSchema,
  WsDeltaPayloadSchema,
  LiveStatsPayloadSchema,
  WsStatusPayloadSchema,
  WsPingPayloadSchema,
  WsPongPayloadSchema,
]);

export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;

export const WsClientMessageSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('resync'),
    lastSeq: z.number().int().min(0).optional(),
  }),
  z.object({
    t: z.literal('viewport'),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(),
  }),
  z.object({
    t: z.literal('pong'),
    ts: z.number(),
  }),
  z.object({
    t: z.literal('ping'),
    ts: z.number(),
  }),
]);

export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;

export const SnapshotResponseSchema = z.object({
  seq: z.number().int().min(0),
  ts: z.number(),
  activeSource: z.string(),
  degraded: z.boolean(),
  demoMode: z.boolean(),
  fallbackOnly: z.boolean().optional(),
  aircraft: z.array(AircraftPatchSchema),
});

export type SnapshotResponse = z.infer<typeof SnapshotResponseSchema>;

export const HeatmapResponseSchema = z.object({
  hoursRequested: z.number().int().min(1).max(48),
  hoursCovered: z.number().int().min(0),
  cellDeg: z.number(),
  maxWeight: z.number().int().min(0),
  /** Compact tuples: [latCenter, lonCenter, observedAircraftMinutes] */
  cells: z.array(z.tuple([z.number(), z.number(), z.number()])),
  note: z.string(),
});

export type HeatmapResponse = z.infer<typeof HeatmapResponseSchema>;

export const ReplayFrameSchema = z.object({
  ts: z.number(),
  ac: z.array(AircraftPatchSchema),
});

export type ReplayFrame = z.infer<typeof ReplayFrameSchema>;

export const ReplayResponseSchema = z.object({
  ephemeral: z.literal(true),
  bufferSince: z.number().nullable(),
  frameIntervalSec: z.number(),
  frameCount: z.number().int().min(0),
  frames: z.array(ReplayFrameSchema),
});

export type ReplayResponse = z.infer<typeof ReplayResponseSchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  status: z.enum(['healthy', 'degraded', 'starting']),
  activeSource: z.string(),
  degraded: z.boolean(),
  demoMode: z.boolean(),
  redisConnected: z.boolean(),
  aircraftCount: z.number().int().min(0),
  connectedClients: z.number().int().min(0),
  lastSuccessAt: z.number().nullable(),
  trackingSince: z.number(),
  uptimeSec: z.number(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const SourceMetricSchema = z.object({
  id: z.string(),
  circuitState: z.enum(['closed', 'open', 'half-open']),
  requestsLastMin: z.number().int().min(0),
  totalRequests: z.number().int().min(0),
  totalErrors: z.number().int().min(0),
  errorRatePct: z.number().min(0).max(100),
  lastLatencyMs: z.number().nullable(),
  lastSuccessAt: z.number().nullable(),
});

export type SourceMetric = z.infer<typeof SourceMetricSchema>;

export const MetricHistoryPointSchema = z.object({
  ts: z.number(),
  p50Ms: z.number(),
  p95Ms: z.number(),
  reductionPct: z.number(),
  aircraftTracked: z.number().int().min(0),
  connectedClients: z.number().int().min(0),
});

export type MetricHistoryPoint = z.infer<typeof MetricHistoryPointSchema>;

export const MetricsResponseSchema = z.object({
  ts: z.number(),
  uptimeSec: z.number(),
  trackingSince: z.number(),
  demoMode: z.boolean(),
  activeSource: z.string(),
  degraded: z.boolean(),
  redisConnected: z.boolean(),
  pollMode: z.enum(['active', 'idle']),
  pollIntervalMs: z.number(),
  connectedClients: z.number().int().min(0),
  peakClients: z.number().int().min(0),
  slowClientsDisconnected: z.number().int().min(0),
  aircraftTracked: z.number().int().min(0),
  sources: z.array(SourceMetricSchema),
  discards: z.object({
    missingCoords: z.number().int().min(0),
    stalePos: z.number().int().min(0),
    impossibleAlt: z.number().int().min(0),
    impossibleSpeed: z.number().int().min(0),
    outsideRegion: z.number().int().min(0),
  }),
  broadcastLatencyMs: z.object({
    p50: z.number(),
    p95: z.number(),
  }),
  wireEfficiency: z.object({
    avgSnapshotBytes: z.number(),
    avgDeltaBytes: z.number(),
    reductionPct: z.number(),
    bytesSentLastMin: z.number(),
  }),
  enrichment: z.object({
    queueDepth: z.number().int().min(0),
    cacheHits: z.number().int().min(0),
    cacheMisses: z.number().int().min(0),
    lookupsSucceeded: z.number().int().min(0),
    lookupsNotFound: z.number().int().min(0),
    rateLimitedCount: z.number().int().min(0),
  }),
  memoryMb: z.object({
    rss: z.number(),
    heapUsed: z.number(),
  }),
  history: z.array(MetricHistoryPointSchema).optional(),
});

export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;
