import { describe, expect, it, vi } from 'vitest';
import { LiveRadarClient, type SocketLike } from '@/features/live/ws-client';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }

  triggerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

describe('LiveRadarClient', () => {
  it('detects seq gaps and sends a resync request over WebSocket', async () => {
    const fakeWs = new FakeSocket();
    const onSnapshot = vi.fn();
    const onDelta = vi.fn();
    const onConnectionChange = vi.fn();

    const fakeFetch = vi.fn(async () => new Response('down', { status: 503 }));

    const client = new LiveRadarClient({
      hubHttpUrl: 'http://localhost:4000',
      hubWsUrl: 'ws://localhost:4000/ws',
      createWebSocket: () => fakeWs,
      fetchImpl: fakeFetch as unknown as typeof fetch,
      onSnapshot,
      onDelta,
      onStatus: vi.fn(),
      onStats: vi.fn(),
      onConnectionChange,
    });

    client.start();
    fakeWs.triggerOpen();

    // Receive initial snapshot at seq=10
    fakeWs.triggerMessage({
      t: 'snap',
      seq: 10,
      ts: Date.now(),
      src: 'adsb-fi',
      deg: false,
      ac: [{ h: '4BA111', la: 41.2, lo: 28.8 }],
    });
    expect(onSnapshot).toHaveBeenCalledTimes(1);

    // Receive contiguous seq=11 -> accepted
    fakeWs.triggerMessage({
      t: 'd',
      seq: 11,
      ts: Date.now(),
      u: [{ h: '4BA111', la: 41.21 }],
      r: [],
    });
    expect(onDelta).toHaveBeenCalledTimes(1);

    // Receive gapped seq=14 -> rejected and triggers { t: 'resync', lastSeq: 11 }
    fakeWs.triggerMessage({
      t: 'd',
      seq: 14,
      ts: Date.now(),
      u: [{ h: '4BA111', la: 41.25 }],
      r: [],
    });
    expect(onDelta).toHaveBeenCalledTimes(1);
    expect(fakeWs.sent).toContain(JSON.stringify({ t: 'resync', lastSeq: 11 }));

    client.stop();
  });

  it('activates CDN fallback snapshot when hub /api/snapshot is unreachable (Render cold start)', async () => {
    const fakeWs = new FakeSocket();
    const onSnapshot = vi.fn();
    const onConnectionChange = vi.fn();

    const fakeFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('/api/fallback/snapshot')) {
        return new Response(
          JSON.stringify({
            seq: 0,
            ts: Date.now(),
            activeSource: 'adsb-lol (CDN fallback)',
            degraded: true,
            demoMode: false,
            fallbackOnly: true,
            aircraft: [{ h: '896101', la: 25.3, lo: 55.4 }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('hub sleeping', { status: 503 });
    });

    const client = new LiveRadarClient({
      hubHttpUrl: 'http://localhost:4000',
      hubWsUrl: 'ws://localhost:4000/ws',
      fallbackIntervalMs: 60_000,
      createWebSocket: () => fakeWs,
      fetchImpl: fakeFetch as unknown as typeof fetch,
      onSnapshot,
      onDelta: vi.fn(),
      onStatus: vi.fn(),
      onStats: vi.fn(),
      onConnectionChange,
    });

    client.start();
    await new Promise((r) => setTimeout(r, 30));

    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot.mock.calls[0]?.[1]).toBe(true); // isFallback = true
    expect(
      onConnectionChange.mock.calls.some((c) => c[0]?.mode === 'fallback'),
    ).toBe(true);

    client.stop();
  });
});
