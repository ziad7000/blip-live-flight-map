import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  WsClientMessageSchema,
  type AircraftPatch,
  type LiveStatsPayload,
  type WsDeltaPayload,
  type WsStatusPayload,
} from '@blip/shared';
import type { FastifyBaseLogger } from 'fastify';
import { WebSocket, WebSocketServer } from 'ws';
import type { HubMetricsCollector } from './metrics.js';

export interface WsClientMeta {
  readonly connId: string;
  readonly ip: string;
  alive: boolean;
  viewport: [number, number, number, number] | null;
}

export interface HubWsServerOptions {
  readonly allowedOrigins: readonly string[];
  readonly allowMissingOrigin?: boolean;
  readonly maxClients: number;
  readonly maxClientsPerIp: number;
  readonly maxConnRatePerIpMin: number;
  readonly maxPayloadBytes: number;
  readonly maxBufferedBytes: number;
  readonly heartbeatIntervalMs?: number;
  readonly perMessageDeflate?: boolean;
  readonly logger: FastifyBaseLogger;
  readonly metrics: HubMetricsCollector;
  readonly getSnapshot: () => { serialized: string; bytes: number; patches: AircraftPatch[] };
  readonly getAircraftCoord: (hex: string) => { lat: number; lon: number } | undefined;
  readonly getStatus: () => WsStatusPayload;
  readonly getStats: () => LiveStatsPayload;
  readonly onFirstClientConnected?: () => void;
}

function extractClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim().length > 0) {
    return xff.split(',')[0]?.trim() || 'unknown';
  }
  return req.socket.remoteAddress || 'unknown';
}

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  socket.write(
    `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${reason}`,
  );
  socket.destroy();
}

function insideViewportWithMargin(
  lat: number | undefined,
  lon: number | undefined,
  bbox: [number, number, number, number],
  marginDeg = 1.5,
): boolean {
  if (lat === undefined || lon === undefined) return true;
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return (
    lon >= minLon - marginDeg &&
    lon <= maxLon + marginDeg &&
    lat >= minLat - marginDeg &&
    lat <= maxLat + marginDeg
  );
}

/**
 * Hardened WebSocket fan-out server:
 * - Pre-serializes delta frames once for all non-viewport-filtered viewers
 * - Enforces Origin allow-list, global & per-IP limits, per-IP upgrade rate limits, and max payload
 * - Disconnects slow consumers whose send buffer exceeds maxBufferedBytes without stalling peers
 */
export class HubWsServer {
  private readonly wss: WebSocketServer;
  private readonly clients = new Map<WebSocket, WsClientMeta>();
  private readonly ipConnections = new Map<string, number>();
  private readonly ipUpgradeHistory = new Map<string, number[]>();
  private readonly heartbeatTimer: ReturnType<typeof setInterval>;

  private readonly allowedOriginsSet: Set<string>;
  private readonly allowMissingOrigin: boolean;
  private readonly maxClients: number;
  private readonly maxClientsPerIp: number;
  private readonly maxConnRatePerIpMin: number;
  private readonly maxBufferedBytes: number;
  private readonly logger: FastifyBaseLogger;
  private readonly metrics: HubMetricsCollector;
  private readonly getSnapshot: HubWsServerOptions['getSnapshot'];
  private readonly getAircraftCoord: HubWsServerOptions['getAircraftCoord'];
  private readonly getStatus: HubWsServerOptions['getStatus'];
  private readonly getStats: HubWsServerOptions['getStats'];
  private readonly onFirstClientConnected?: () => void;

  constructor(options: HubWsServerOptions) {
    this.allowedOriginsSet = new Set(options.allowedOrigins.map((o) => o.toLowerCase()));
    this.allowMissingOrigin = options.allowMissingOrigin ?? false;
    this.maxClients = options.maxClients;
    this.maxClientsPerIp = options.maxClientsPerIp;
    this.maxConnRatePerIpMin = options.maxConnRatePerIpMin;
    this.maxBufferedBytes = options.maxBufferedBytes;
    this.logger = options.logger;
    this.metrics = options.metrics;
    this.getSnapshot = options.getSnapshot;
    this.getAircraftCoord = options.getAircraftCoord;
    this.getStatus = options.getStatus;
    this.getStats = options.getStats;
    this.onFirstClientConnected = options.onFirstClientConnected;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: options.maxPayloadBytes,
      perMessageDeflate:
        options.perMessageDeflate === false
          ? false
          : {
              zlibDeflateOptions: { level: 3 },
              threshold: 512,
              concurrencyLimit: 16,
            },
    });

    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));

    const heartbeatMs = options.heartbeatIntervalMs ?? 25_000;
    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), heartbeatMs);
    this.heartbeatTimer.unref();
  }

  getClientCount(): number {
    return this.clients.size;
  }

  attach(server: HttpServer, path = '/ws'): void {
    server.on('upgrade', (req, socket, head) => {
      const reqPath = (req.url ?? '').split('?')[0];
      if (reqPath !== path) {
        rejectUpgrade(socket, 404, 'Not Found');
        return;
      }

      const originHeader = req.headers.origin;
      if (originHeader) {
        if (!this.allowedOriginsSet.has(originHeader.toLowerCase())) {
          this.logger.warn({ origin: originHeader }, 'Rejected WS upgrade from disallowed origin');
          rejectUpgrade(socket, 403, 'Forbidden Origin');
          return;
        }
      } else if (!this.allowMissingOrigin) {
        this.logger.warn('Rejected WS upgrade with missing Origin header');
        rejectUpgrade(socket, 403, 'Origin Required');
        return;
      }

      if (this.clients.size >= this.maxClients) {
        rejectUpgrade(socket, 503, 'Server Busy');
        return;
      }

      const ip = extractClientIp(req);
      const currentIpCount = this.ipConnections.get(ip) ?? 0;
      if (currentIpCount >= this.maxClientsPerIp) {
        rejectUpgrade(socket, 429, 'Too Many Connections');
        return;
      }

      if (!this.allowIpUpgradeRate(ip)) {
        rejectUpgrade(socket, 429, 'Connection Rate Exceeded');
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });
  }

  private allowIpUpgradeRate(ip: string): boolean {
    const now = Date.now();
    const cutoff = now - 60_000;
    const timestamps = this.ipUpgradeHistory.get(ip) ?? [];
    while (timestamps.length > 0 && (timestamps[0] ?? 0) < cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= this.maxConnRatePerIpMin) {
      this.ipUpgradeHistory.set(ip, timestamps);
      return false;
    }
    timestamps.push(now);
    this.ipUpgradeHistory.set(ip, timestamps);
    return true;
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const wasEmpty = this.clients.size === 0;
    const ip = extractClientIp(req);
    const connId = crypto.randomUUID().slice(0, 8);
    const meta: WsClientMeta = {
      connId,
      ip,
      alive: true,
      viewport: null,
    };

    this.clients.set(ws, meta);
    this.ipConnections.set(ip, (this.ipConnections.get(ip) ?? 0) + 1);
    this.metrics.recordClientCount(this.clients.size);
    this.logger.debug({ connId, ip, clients: this.clients.size }, 'WS client connected');

    if (wasEmpty) {
      this.onFirstClientConnected?.();
    }

    // Send initial snapshot, status, and latest stats immediately
    this.sendSnapshotTo(ws, meta);
    this.safeSend(ws, meta, JSON.stringify(this.getStatus()));
    this.safeSend(ws, meta, JSON.stringify(this.getStats()));

    ws.on('pong', () => {
      meta.alive = true;
    });

    ws.on('message', (data) => {
      meta.alive = true;
      this.handleClientMessage(ws, meta, data.toString('utf8'));
    });

    ws.on('close', () => {
      this.cleanupClient(ws, meta);
    });

    ws.on('error', (err) => {
      this.logger.debug({ connId, err: err.message }, 'WS client socket error');
      this.cleanupClient(ws, meta);
    });
  }

  private handleClientMessage(ws: WebSocket, meta: WsClientMeta, raw: string): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return;
    }

    const result = WsClientMessageSchema.safeParse(parsedJson);
    if (!result.success) return;

    const msg = result.data;
    if (msg.t === 'resync') {
      this.logger.debug({ connId: meta.connId, lastSeq: msg.lastSeq }, 'WS client resync');
      this.sendSnapshotTo(ws, meta);
    } else if (msg.t === 'viewport') {
      meta.viewport = msg.bbox;
    } else if (msg.t === 'ping') {
      this.safeSend(ws, meta, JSON.stringify({ t: 'pong', ts: Date.now() }));
    }
  }

  private sendSnapshotTo(ws: WebSocket, meta: WsClientMeta): void {
    const snap = this.getSnapshot();
    if (!meta.viewport) {
      this.safeSend(ws, meta, snap.serialized);
      return;
    }
    const vp = meta.viewport;
    const filtered = snap.patches.filter((p) => insideViewportWithMargin(p.la, p.lo, vp));
    const parsed = JSON.parse(snap.serialized) as Record<string, unknown>;
    parsed.ac = filtered;
    this.safeSend(ws, meta, JSON.stringify(parsed));
  }

  /**
   * Safe send with slow-client backpressure protection.
   * Returns bytes queued on this socket, or 0 if dropped/disconnected.
   */
  private safeSend(ws: WebSocket, meta: WsClientMeta, serialized: string): number {
    if (ws.readyState !== WebSocket.OPEN) return 0;

    if (ws.bufferedAmount > this.maxBufferedBytes) {
      this.logger.warn(
        { connId: meta.connId, bufferedAmount: ws.bufferedAmount },
        'Disconnecting slow WebSocket consumer due to backpressure',
      );
      this.metrics.recordSlowClientDisconnect();
      ws.close(1008, 'Slow consumer');
      this.cleanupClient(ws, meta);
      return 0;
    }

    ws.send(serialized);
    return Buffer.byteLength(serialized, 'utf8');
  }

  broadcastDelta(delta: WsDeltaPayload, preSerialized: string): void {
    if (this.clients.size === 0) return;
    const start = performance.now();
    let totalBytes = 0;

    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.viewport) {
        totalBytes += this.safeSend(ws, meta, preSerialized);
        continue;
      }

      const vp = meta.viewport;
      const filteredUpserts = delta.u.filter((p) => {
        const coord = this.getAircraftCoord(p.h);
        const lat = p.la ?? coord?.lat;
        const lon = p.lo ?? coord?.lon;
        return insideViewportWithMargin(lat, lon, vp);
      });
      if (filteredUpserts.length === 0 && delta.r.length === 0) continue;
      const custom = JSON.stringify({
        t: 'd',
        seq: delta.seq,
        ts: delta.ts,
        u: filteredUpserts,
        r: delta.r,
      });
      totalBytes += this.safeSend(ws, meta, custom);
    }

    const elapsedMs = performance.now() - start;
    this.metrics.recordBroadcast(elapsedMs, totalBytes);
  }

  broadcastControl(payload: WsStatusPayload | LiveStatsPayload): void {
    if (this.clients.size === 0) return;
    const serialized = JSON.stringify(payload);
    for (const [ws, meta] of this.clients.entries()) {
      this.safeSend(ws, meta, serialized);
    }
  }

  private runHeartbeat(): void {
    const pingPayload = JSON.stringify({ t: 'ping', ts: Date.now() });
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.alive) {
        ws.terminate();
        this.cleanupClient(ws, meta);
        continue;
      }
      meta.alive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
        this.safeSend(ws, meta, pingPayload);
      }
    }
  }

  private cleanupClient(ws: WebSocket, meta: WsClientMeta): void {
    if (!this.clients.delete(ws)) return;
    const remaining = (this.ipConnections.get(meta.ip) ?? 1) - 1;
    if (remaining <= 0) {
      this.ipConnections.delete(meta.ip);
    } else {
      this.ipConnections.set(meta.ip, remaining);
    }
  }

  async closeAll(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    for (const [ws, meta] of this.clients.entries()) {
      try {
        ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore already-closed sockets
      }
      this.cleanupClient(ws, meta);
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
