import {
  SnapshotResponseSchema,
  WsServerMessageSchema,
  type LiveStatsPayload,
  type SnapshotResponse,
  type WsDeltaPayload,
  type WsSnapshotPayload,
  type WsStatusPayload,
} from '@blip/shared';
import type { ConnectionMode } from '@/components/ui/StatusPill';

export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
}

export interface LiveRadarClientOptions {
  readonly hubHttpUrl: string;
  readonly hubWsUrl: string;
  readonly fallbackUrl?: string;
  readonly fallbackIntervalMs?: number;
  readonly createWebSocket?: (url: string) => SocketLike;
  readonly fetchImpl?: typeof fetch;
  readonly onSnapshot: (snap: WsSnapshotPayload, isFallback: boolean, rawBytes?: number) => void;
  readonly onDelta: (delta: WsDeltaPayload, rawBytes?: number, rawText?: string) => void;
  readonly onStatus: (status: WsStatusPayload) => void;
  readonly onStats: (stats: LiveStatsPayload) => void;
  readonly onConnectionChange: (state: {
    mode: ConnectionMode;
    attempt: number;
    hasFallbackPositions: boolean;
  }) => void;
}

const WS_OPEN = 1;

/**
 * Resilient live connection state machine:
 * 1. Fast first-paint via GET /api/snapshot (with 3.5s timeout -> CDN /api/fallback/snapshot).
 * 2. WebSocket delta stream with monotonic `seq` gap detection & automatic `{ t: "resync" }`.
 * 3. Exponential backoff with jitter on disconnect, activating CDN fallback polling while
 *    the Render free-tier hub wakes from idle sleep.
 */
export class LiveRadarClient {
  private readonly hubHttpUrl: string;
  private readonly hubWsUrl: string;
  private readonly fallbackUrl: string;
  private readonly fallbackIntervalMs: number;
  private readonly createWebSocket: (url: string) => SocketLike;
  private readonly fetchImpl: typeof fetch;
  private readonly callbacks: Pick<
    LiveRadarClientOptions,
    'onSnapshot' | 'onDelta' | 'onStatus' | 'onStats' | 'onConnectionChange'
  >;

  private ws: SocketLike | null = null;
  private started = false;
  private stopped = false;
  private lastSeq = 0;
  private reconnectAttempt = 0;
  private hasFallbackPositions = false;
  private mode: ConnectionMode = 'connecting';
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: LiveRadarClientOptions) {
    this.hubHttpUrl = options.hubHttpUrl.replace(/\/$/, '');
    this.hubWsUrl = options.hubWsUrl;
    this.fallbackUrl = options.fallbackUrl ?? '/api/fallback/snapshot';
    this.fallbackIntervalMs = options.fallbackIntervalMs ?? 12_000;
    this.createWebSocket =
      options.createWebSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.callbacks = {
      onSnapshot: options.onSnapshot,
      onDelta: options.onDelta,
      onStatus: options.onStatus,
      onStats: options.onStats,
      onConnectionChange: options.onConnectionChange,
    };
  }

  start(): void {
    if (this.started && !this.stopped) return;
    this.started = true;
    this.stopped = false;
    this.emitMode('connecting');
    void this.fetchFirstPaintSnapshot();
    this.connectWebSocket();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client closed');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  sendViewport(bbox: [number, number, number, number] | null): void {
    if (this.ws && this.ws.readyState === WS_OPEN) {
      this.ws.send(JSON.stringify({ t: 'viewport', bbox }));
    }
  }

  private emitMode(next: ConnectionMode): void {
    this.mode = next;
    this.callbacks.onConnectionChange({
      mode: this.mode,
      attempt: this.reconnectAttempt,
      hasFallbackPositions: this.hasFallbackPositions,
    });
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private async fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<SnapshotResponse | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal });
      if (!res.ok) return null;
      const json: unknown = await res.json();
      const parsed = SnapshotResponseSchema.safeParse(json);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private isLive(): boolean {
    return this.mode === 'live';
  }

  private async fetchFirstPaintSnapshot(): Promise<void> {
    if (this.stopped) return;
    const hubSnap = await this.fetchJsonWithTimeout(`${this.hubHttpUrl}/api/snapshot`, 3500);
    if (this.stopped || this.isLive()) return;

    if (hubSnap) {
      this.lastSeq = hubSnap.seq;
      this.callbacks.onSnapshot(
        {
          t: 'snap',
          seq: hubSnap.seq,
          ts: hubSnap.ts,
          src: hubSnap.activeSource,
          deg: hubSnap.degraded,
          demo: hubSnap.demoMode,
          ac: hubSnap.aircraft,
        },
        false,
      );
      return;
    }

    // Hub did not answer quickly (likely Render cold start) -> immediately activate CDN fallback
    await this.pollFallbackOnce();
    if (!this.stopped && !this.isLive()) {
      this.startFallbackPolling();
    }
  }

  private async pollFallbackOnce(): Promise<void> {
    if (this.stopped || this.isLive()) return;
    const fbSnap = await this.fetchJsonWithTimeout(this.fallbackUrl, 9000);
    if (this.stopped || this.isLive()) return;

    if (fbSnap) {
      this.hasFallbackPositions = true;
      this.emitMode('fallback');
      this.callbacks.onSnapshot(
        {
          t: 'snap',
          seq: 0,
          ts: fbSnap.ts,
          src: fbSnap.activeSource,
          deg: true,
          ac: fbSnap.aircraft,
        },
        true,
      );
    } else if (!this.hasFallbackPositions && this.reconnectAttempt >= 2) {
      this.emitMode('offline');
    }
  }

  private startFallbackPolling(): void {
    if (this.fallbackTimer || this.stopped || this.isLive()) return;
    if (this.hasFallbackPositions) {
      this.emitMode('fallback');
    }
    this.fallbackTimer = setInterval(() => {
      void this.pollFallbackOnce();
    }, this.fallbackIntervalMs);
  }

  private stopFallbackPolling(): void {
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private connectWebSocket(): void {
    if (this.stopped) return;
    try {
      const ws = this.createWebSocket(this.hubWsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.stopped) {
          ws.close();
          return;
        }
        this.reconnectAttempt = 0;
        this.stopFallbackPolling();
        this.emitMode('live');
      };

      ws.onmessage = (event) => {
        if (this.stopped) return;
        const text = typeof event.data === 'string' ? event.data : '';
        if (!text) return;
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          return;
        }
        const parsed = WsServerMessageSchema.safeParse(json);
        if (!parsed.success) return;

        const msg = parsed.data;
        if (msg.t === 'snap') {
          this.lastSeq = msg.seq;
          this.stopFallbackPolling();
          if (this.mode !== 'live') this.emitMode('live');
          this.callbacks.onSnapshot(msg, false, text.length);
        } else if (msg.t === 'd') {
          if (this.lastSeq > 0 && msg.seq > this.lastSeq + 1) {
            // Sequence gap detected -> request clean resync snapshot
            if (ws.readyState === WS_OPEN) {
              ws.send(JSON.stringify({ t: 'resync', lastSeq: this.lastSeq }));
            }
            return;
          }
          this.lastSeq = msg.seq;
          this.callbacks.onDelta(msg, text.length, text);
        } else if (msg.t === 'status') {
          this.callbacks.onStatus(msg);
        } else if (msg.t === 'stats') {
          this.callbacks.onStats(msg);
        } else if (msg.t === 'ping') {
          if (ws.readyState === WS_OPEN) {
            ws.send(JSON.stringify({ t: 'pong', ts: Date.now() }));
          }
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        if (!this.stopped) this.scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose handles backoff & fallback transition
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectAttempt += 1;

    if (this.reconnectAttempt >= 2) {
      if (!this.fallbackTimer) {
        void this.pollFallbackOnce();
        this.startFallbackPolling();
      }
      if (!this.hasFallbackPositions) {
        this.emitMode('reconnecting');
      } else {
        this.emitMode('fallback');
      }
    } else {
      this.emitMode('reconnecting');
    }

    const expMs = Math.min(15_000, 1500 * 2 ** Math.min(4, this.reconnectAttempt - 1));
    const jitteredMs = Math.round(expMs * (0.65 + Math.random() * 0.35));

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWebSocket();
    }, jitteredMs);
  }
}
