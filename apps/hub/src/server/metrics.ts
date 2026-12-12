import type { MetricHistoryPoint } from '@blip/shared';

interface TimedBytes {
  readonly ts: number;
  readonly bytes: number;
}

/**
 * Tracks hub observability metrics: broadcast latency histogram (p50/p95),
 * rolling bytes sent per minute, peak concurrent clients, and slow-client evictions.
 */
export class HubMetricsCollector {
  private readonly startedAtMs = Date.now();
  private readonly latenciesMs: number[] = [];
  private readonly maxLatencySamples = 500;
  private readonly bytesHistory: TimedBytes[] = [];
  private readonly snapshotHistory: MetricHistoryPoint[] = [];
  private readonly maxHistoryPoints = 30;
  private peakClients = 0;
  private slowClientsDisconnected = 0;

  getStartedAtMs(): number {
    return this.startedAtMs;
  }

  getUptimeSec(nowMs = Date.now()): number {
    return Math.max(0, Math.floor((nowMs - this.startedAtMs) / 1000));
  }

  recordClientCount(count: number): void {
    if (count > this.peakClients) this.peakClients = count;
  }

  getPeakClients(): number {
    return this.peakClients;
  }

  recordSlowClientDisconnect(): void {
    this.slowClientsDisconnected += 1;
  }

  getSlowClientsDisconnected(): number {
    return this.slowClientsDisconnected;
  }

  recordBroadcast(latencyMs: number, totalBytesSent: number, nowMs = Date.now()): void {
    this.latenciesMs.push(Number(latencyMs.toFixed(2)));
    if (this.latenciesMs.length > this.maxLatencySamples) {
      this.latenciesMs.shift();
    }
    if (totalBytesSent > 0) {
      this.bytesHistory.push({ ts: nowMs, bytes: totalBytesSent });
      this.pruneBytes(nowMs);
    }
  }

  private pruneBytes(nowMs: number): void {
    const cutoff = nowMs - 60_000;
    while (this.bytesHistory.length > 0 && (this.bytesHistory[0]?.ts ?? 0) < cutoff) {
      this.bytesHistory.shift();
    }
  }

  getBytesSentLastMin(nowMs = Date.now()): number {
    this.pruneBytes(nowMs);
    return this.bytesHistory.reduce((sum, item) => sum + item.bytes, 0);
  }

  getBroadcastLatencyPercentiles(): { p50: number; p95: number } {
    if (this.latenciesMs.length === 0) return { p50: 0, p95: 0 };
    const sorted = [...this.latenciesMs].sort((a, b) => a - b);
    const p50 = sorted[Math.min(sorted.length - 1, Math.floor(0.5 * sorted.length))] ?? 0;
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))] ?? 0;
    return { p50, p95 };
  }

  recordSnapshotPoint(point: MetricHistoryPoint): void {
    this.snapshotHistory.push(point);
    if (this.snapshotHistory.length > this.maxHistoryPoints) {
      this.snapshotHistory.shift();
    }
  }

  getHistory(): MetricHistoryPoint[] {
    return [...this.snapshotHistory];
  }

  getMemoryMb(): { rss: number; heapUsed: number } {
    const usage = process.memoryUsage();
    return {
      rss: Number((usage.rss / (1024 * 1024)).toFixed(1)),
      heapUsed: Number((usage.heapUsed / (1024 * 1024)).toFixed(1)),
    };
  }
}
