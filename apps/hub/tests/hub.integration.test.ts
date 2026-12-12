import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createAdsbFiAdapter,
  createAdsbLolAdapter,
  WsServerMessageSchema,
  type AdsbSourceAdapter,
  type QueryCircle,
  type WsServerMessage,
} from '@blip/shared';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createHubServer, type HubInstance } from '../src/server/app.js';
import { SourceManager } from '../src/sources/source-manager.js';

interface FakeUpstream {
  readonly server: http.Server;
  readonly baseUrl: string;
  primaryFail: boolean;
  tick: number;
  primaryHits: number;
  secondaryHits: number;
  close: () => Promise<void>;
}

async function startFakeUpstream(): Promise<FakeUpstream> {
  const state = {
    primaryFail: false,
    tick: 0,
    primaryHits: 0,
    secondaryHits: 0,
  };

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    res.setHeader('content-type', 'application/json');

    if (url.startsWith('/primary')) {
      state.primaryHits += 1;
      if (state.primaryFail) {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: 'primary unavailable' }));
        return;
      }
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          now: Date.now(),
          ac: [
            {
              hex: '4ba111',
              flight: 'THY111 ',
              lat: 41.2 + state.tick * 0.02,
              lon: 28.8 + state.tick * 0.01,
              alt_baro: 16000 + state.tick * 250,
              gs: 340,
              track: 155,
              baro_rate: 512,
              r: 'TC-JSA',
              t: 'A321',
              seen_pos: 0.4,
            },
            {
              hex: '896222',
              flight: 'UAE222 ',
              lat: 25.3 + state.tick * 0.01,
              lon: 55.4,
              alt_baro: 24000,
              gs: 430,
              track: 305,
              r: 'A6-EEU',
              t: 'A388',
              seen_pos: 0.6,
            },
          ],
        }),
      );
      return;
    }

    if (url.startsWith('/secondary')) {
      state.secondaryHits += 1;
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          now: Date.now(),
          ac: [
            {
              hex: '4ba111',
              flight: 'THY111 ',
              lat: 41.25 + state.tick * 0.02,
              lon: 28.85,
              alt_baro: 17000,
              gs: 345,
              track: 155,
              seen_pos: 0.5,
            },
          ],
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    get primaryFail() {
      return state.primaryFail;
    },
    set primaryFail(v: boolean) {
      state.primaryFail = v;
    },
    get tick() {
      return state.tick;
    },
    set tick(v: number) {
      state.tick = v;
    },
    get primaryHits() {
      return state.primaryHits;
    },
    get secondaryHits() {
      return state.secondaryHits;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function createMessageQueue(ws: WebSocket) {
  const queue: WsServerMessage[] = [];
  const waiters: Array<(msg: WsServerMessage) => void> = [];

  ws.on('message', (data) => {
    const parsed = WsServerMessageSchema.parse(JSON.parse(data.toString('utf8')));
    const nextWaiter = waiters.shift();
    if (nextWaiter) {
      nextWaiter(parsed);
    } else {
      queue.push(parsed);
    }
  });

  return {
    nextMessage(timeoutMs = 3000): Promise<WsServerMessage> {
      const queued = queue.shift();
      if (queued) return Promise.resolve(queued);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
    async waitForType<T extends WsServerMessage['t']>(
      type: T,
      timeoutMs = 3000,
    ): Promise<Extract<WsServerMessage, { t: T }>> {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const msg = await this.nextMessage(Math.max(100, deadline - Date.now()));
        if (msg.t === type) return msg as Extract<WsServerMessage, { t: T }>;
      }
      throw new Error(`Timed out waiting for message type "${type}"`);
    },
  };
}

function makeLocalAdapters(baseUrl: string): AdsbSourceAdapter[] {
  const baseFi = createAdsbFiAdapter();
  const baseLol = createAdsbLolAdapter();
  return [
    {
      ...baseFi,
      minSpacingMs: 50,
      buildCircleUrl: (c: QueryCircle) => `${baseUrl}/primary/${c.id}`,
      fallbackCircleUrl: undefined,
    },
    {
      ...baseLol,
      minSpacingMs: 50,
      buildCircleUrl: (c: QueryCircle) => `${baseUrl}/secondary/${c.id}`,
    },
  ];
}

describe('Hub WebSocket integration against fake upstream', () => {
  const activeHubs: HubInstance[] = [];
  const activeUpstreams: FakeUpstream[] = [];
  const activeSockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of activeSockets.splice(0)) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    for (const hub of activeHubs.splice(0)) {
      await hub.shutdown();
    }
    for (const up of activeUpstreams.splice(0)) {
      await up.close();
    }
  });

  it('fans out snapshots and deltas, handles failover, resync, and viewport filtering', async () => {
    const upstream = await startFakeUpstream();
    activeUpstreams.push(upstream);

    const sourceManager = new SourceManager({
      adapters: makeLocalAdapters(upstream.baseUrl),
      circles: [{ id: 'single', name: 'Test', lat: 41, lon: 29, radiusNm: 200 }],
      paceBetweenCircles: false,
    });

    const hub = await createHubServer({
      config: {
        allowedOrigins: ['https://blip-byziad.vercel.app'],
        logLevel: 'silent',
        demoMode: false,
      },
      sourceManager,
      autoStartPollLoop: false,
      allowMissingOrigin: false,
    });
    activeHubs.push(hub);

    await hub.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = hub.app.server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    // Initial poll populates store before clients connect
    await hub.triggerPollNow();

    const ws1 = new WebSocket(wsUrl, { headers: { Origin: 'https://blip-byziad.vercel.app' } });
    const ws2 = new WebSocket(wsUrl, { headers: { Origin: 'https://blip-byziad.vercel.app' } });
    activeSockets.push(ws1, ws2);

    const q1 = createMessageQueue(ws1);
    const q2 = createMessageQueue(ws2);

    const snap1 = await q1.waitForType('snap');
    const snap2 = await q2.waitForType('snap');
    expect(snap1.ac).toHaveLength(2);
    expect(snap2.ac).toHaveLength(2);

    // Client 2 restricts viewport to Istanbul only (excludes Dubai 896222)
    ws2.send(JSON.stringify({ t: 'viewport', bbox: [26, 39, 32, 43] }));
    await new Promise((r) => setTimeout(r, 30));

    // Next tick -> single poll fans out delta to both clients
    const hitsBefore = upstream.primaryHits;
    upstream.tick = 1;
    await hub.triggerPollNow();
    expect(upstream.primaryHits - hitsBefore).toBe(1);

    const d1 = await q1.waitForType('d');
    const d2 = await q2.waitForType('d');
    expect(d1.u).toHaveLength(2);
    expect(d2.u).toHaveLength(1);
    expect(d2.u[0]?.h).toBe('4BA111');

    // Client 1 requests resync after a hypothetical seq gap
    ws1.send(JSON.stringify({ t: 'resync', lastSeq: 0 }));
    const resyncSnap = await q1.waitForType('snap');
    expect(resyncSnap.seq).toBe(d1.seq);
    expect(resyncSnap.ac).toHaveLength(2);

    // Fail primary -> hub fails over to secondary and broadcasts status degraded=true
    upstream.primaryFail = true;
    upstream.tick = 2;
    await hub.triggerPollNow();
    const failoverStatus = await q1.waitForType('status');
    expect(failoverStatus.activeSource).toBe('adsb-lol');
    expect(failoverStatus.degraded).toBe(true);
    expect(upstream.secondaryHits).toBeGreaterThanOrEqual(1);
  });

  it('enforces Origin allow-list, per-IP connection limits, and global MAX_CLIENTS', async () => {
    const hub = await createHubServer({
      config: {
        demoMode: true,
        logLevel: 'silent',
        allowedOrigins: ['https://blip-byziad.vercel.app'],
        maxClients: 2,
        maxClientsPerIp: 2,
      },
      autoStartPollLoop: false,
      allowMissingOrigin: false,
    });
    activeHubs.push(hub);

    await hub.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = hub.app.server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    // 1. Disallowed origin -> 403
    const evilStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: 'https://evil.example' } });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    });
    expect(evilStatus).toBe(403);

    // 2. Missing origin -> 403
    const missingOriginStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    });
    expect(missingOriginStatus).toBe(403);

    // 3. Connect 2 allowed clients (reaches maxClients=2)
    const ok1 = new WebSocket(wsUrl, { headers: { Origin: 'https://blip-byziad.vercel.app' } });
    const ok2 = new WebSocket(wsUrl, { headers: { Origin: 'https://blip-byziad.vercel.app' } });
    activeSockets.push(ok1, ok2);
    await Promise.all([
      new Promise<void>((r) => ok1.once('open', () => r())),
      new Promise<void>((r) => ok2.once('open', () => r())),
    ]);

    // 4. Third connection -> 503 Server Busy
    const overflowStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: 'https://blip-byziad.vercel.app' } });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    });
    expect(overflowStatus).toBe(503);
  });

  it('disconnects slow consumers on backpressure without affecting healthy peers', async () => {
    const hub = await createHubServer({
      config: {
        demoMode: true,
        logLevel: 'silent',
        allowedOrigins: ['http://localhost:3000'],
        // Very low buffer threshold so a paused socket trips backpressure immediately
        maxWsBufferedBytes: 16384,
      },
      autoStartPollLoop: false,
      allowMissingOrigin: true,
      perMessageDeflate: false,
    });
    activeHubs.push(hub);

    await hub.triggerPollNow();
    await hub.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = hub.app.server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    const healthy = new WebSocket(wsUrl, { headers: { Origin: 'http://localhost:3000' } });
    const slow = new WebSocket(wsUrl, { headers: { Origin: 'http://localhost:3000' } });
    activeSockets.push(healthy, slow);

    const healthyQueue = createMessageQueue(healthy);
    await Promise.all([
      healthyQueue.waitForType('snap'),
      new Promise<void>((r) => slow.once('open', () => r())),
    ]);

    // Pause the slow client's underlying TCP socket so server send buffer builds up
    const rawSlowSocket = (slow as unknown as { _socket?: { pause?: () => void } })._socket;
    rawSlowSocket?.pause?.();

    const slowClosedPromise = new Promise<number>((resolve) => {
      slow.once('close', (code) => resolve(code));
    });

    // Blast large synthetic deltas with a short event-loop yield so the healthy
    // client drains smoothly while the paused slow socket fills its buffer past 16KB
    const bigPayload = JSON.stringify({
      t: 'd',
      seq: 99,
      ts: Date.now(),
      u: [{ h: '4BA999', cs: 'X'.repeat(131_072) }],
      r: [],
    });
    const fakeDelta = {
      t: 'd' as const,
      seq: 99,
      ts: Date.now(),
      u: [{ h: '4BA999', cs: 'THY999' }],
      r: [],
    };

    for (let i = 0; i < 80 && hub.metrics.getSlowClientsDisconnected() === 0; i++) {
      hub.wsServer.broadcastDelta(fakeDelta, bigPayload);
      await new Promise((r) => setTimeout(r, 5));
    }

    // Resume slow socket briefly so TCP FIN/close frame can be observed cleanly
    (slow as unknown as { _socket?: { resume?: () => void } })._socket?.resume?.();
    const closeCode = await Promise.race([
      slowClosedPromise,
      new Promise<number>((r) => setTimeout(() => r(-1), 2000)),
    ]);

    expect(hub.metrics.getSlowClientsDisconnected()).toBeGreaterThanOrEqual(1);
    expect([1008, 1006, 1005]).toContain(closeCode);
    expect(healthy.readyState).toBe(WebSocket.OPEN);

    // Healthy peer continues receiving normal deltas
    await hub.triggerPollNow();
    const nextDelta = await healthyQueue.waitForType('d');
    expect(nextDelta.u.length).toBeGreaterThan(0);
  });
});
