'use client';

import {
  MetricsResponseSchema,
  type MetricsResponse,
} from '@blip/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { ColdStartBanner } from '@/components/ui/ColdStartBanner';
import { DataState } from '@/components/ui/DataState';
import { RollingNumber } from '@/components/ui/RollingNumber';
import { getHubHttpUrl } from '@/lib/env';
import { formatAgeSeconds, formatBytes, formatUptime } from '@/lib/format';
import '@/styles/editorial.css';

export function StatusDashboard() {
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempts, setAttempts] = useState(0);
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    let active = true;
    const hubUrl = getHubHttpUrl();

    const poll = () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      void fetch(`${hubUrl}/api/metrics`, { signal: controller.signal, cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((json: unknown) => {
          if (!active) return;
          const parsed = MetricsResponseSchema.safeParse(json);
          if (parsed.success) {
            setMetrics(parsed.data);
            setUnreachable(false);
          }
        })
        .catch(() => {
          if (!active) return;
          setAttempts((a) => a + 1);
          setUnreachable(true);
        })
        .finally(() => {
          clearTimeout(timer);
          if (active) setLoading(false);
        });
    };

    poll();
    const interval = window.setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const mode = metrics
    ? 'live'
    : unreachable
      ? 'fallback'
      : 'connecting';

  return (
    <>
      <SiteHeader
        connectionMode={mode}
        activeSource={metrics?.activeSource}
        degraded={metrics?.degraded}
        demoMode={metrics?.demoMode}
        statusDetail={metrics ? `up ${formatUptime(metrics.uptimeSec)}` : undefined}
      />

      <main id="main-content" className="page-container">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: 16,
            marginBottom: 28,
          }}
        >
          <div>
            <h1>Hub Status & Engineering Telemetry</h1>
            <p style={{ marginTop: 8, color: 'var(--text-secondary)' }}>
              Live operational proof from <span className="mono">GET /api/metrics</span> on blip-hub. Refreshing every 5 seconds.
            </p>
          </div>

          <Link href="/explore" className="btn btn-primary">
            Open live explorer
          </Link>
        </div>

        {unreachable && !metrics ? (
          <div style={{ marginBottom: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <ColdStartBanner attempt={attempts} hasFallbackPositions={false} />
            <DataState
              icon="wifi-off"
              tone="warn"
              title="Hub metrics endpoint is waking or offline"
              description="The standalone Node.js WebSocket hub may be waking from Render free-tier sleep. This page retries automatically every 5 seconds; meanwhile, the Explorer continues serving aircraft via Vercel CDN fallback."
            />
          </div>
        ) : loading && !metrics ? (
          <p style={{ color: 'var(--text-secondary)' }}>Connecting to hub telemetry...</p>
        ) : metrics ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 36 }}>
            {/* Top hairline telemetry strip */}
            <section className="status-grid" aria-label="Core hub metrics">
              <div className="status-cell">
                <div className="metric-value">
                  <RollingNumber value={metrics.aircraftTracked} />
                </div>
                <div className="metric-label">
                  Aircraft tracked ({metrics.activeSource})
                </div>
              </div>
              <div className="status-cell">
                <div className="metric-value">
                  <RollingNumber value={metrics.connectedClients} />
                </div>
                <div className="metric-label">
                  Live WS clients (peak {metrics.peakClients})
                </div>
              </div>
              <div className="status-cell">
                <div className="metric-value mono">
                  {metrics.broadcastLatencyMs.p50.toFixed(1)} ms
                </div>
                <div className="metric-label">
                  Broadcast latency p50 (p95: {metrics.broadcastLatencyMs.p95.toFixed(1)} ms)
                </div>
              </div>
              <div className="status-cell">
                <div className="metric-value mono">
                  -{metrics.wireEfficiency.reductionPct.toFixed(1)}%
                </div>
                <div className="metric-label">
                  Delta vs snapshot bytes ({formatBytes(metrics.wireEfficiency.avgDeltaBytes)} / {formatBytes(metrics.wireEfficiency.avgSnapshotBytes)})
                </div>
              </div>
            </section>

            {/* Upstream sources table */}
            <section>
              <h2 style={{ fontSize: '1.25rem', marginBottom: 12 }}>
                Upstream ADS-B sources & circuit breakers
              </h2>
              {metrics.sources.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                  Running in local recorded-fixture demo mode (no external ADS-B requests).
                </p>
              ) : (
                <div className="blip-table-wrap">
                  <table className="blip-table">
                    <thead>
                      <tr>
                        <th>Source</th>
                        <th>Circuit</th>
                        <th>Req / min</th>
                        <th>Total req</th>
                        <th>Error rate</th>
                        <th>Last latency</th>
                        <th>Last success</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.sources.map((src) => (
                        <tr key={src.id}>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {src.id}
                            {src.id === metrics.activeSource ? ' (active)' : ''}
                          </td>
                          <td>
                            <span
                              className="status-pill"
                              data-tone={
                                src.circuitState === 'closed'
                                  ? 'live'
                                  : src.circuitState === 'half-open'
                                    ? 'warn'
                                    : 'error'
                              }
                            >
                              <span className="status-dot" aria-hidden="true" />
                              <span>{src.circuitState}</span>
                            </span>
                          </td>
                          <td className="mono">{src.requestsLastMin}</td>
                          <td className="mono">{src.totalRequests}</td>
                          <td className="mono">{src.errorRatePct}%</td>
                          <td className="mono">
                            {src.lastLatencyMs !== null ? `${src.lastLatencyMs} ms` : 'N/A'}
                          </td>
                          <td className="mono">{formatAgeSeconds(src.lastSuccessAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Runtime, Discards & Enrichment breakdown */}
            <section className="airport-split">
              <div>
                <h2 style={{ fontSize: '1.25rem', marginBottom: 12 }}>
                  Process, backpressure & storage
                </h2>
                <div className="blip-table-wrap">
                  <table className="blip-table">
                    <tbody>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Poll mode / cadence</td>
                        <td className="mono">
                          {metrics.pollMode} ({Math.round(metrics.pollIntervalMs / 1000)}s)
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Redis persistence</td>
                        <td className="mono">
                          {metrics.redisConnected ? 'Connected (Upstash/Redis)' : 'In-memory fallback'}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Bytes sent (last 60s)</td>
                        <td className="mono">{formatBytes(metrics.wireEfficiency.bytesSentLastMin)}</td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Slow clients evicted</td>
                        <td className="mono">{metrics.slowClientsDisconnected}</td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Memory (RSS / Heap)</td>
                        <td className="mono">
                          {metrics.memoryMb.rss} MB / {metrics.memoryMb.heapUsed} MB
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Hub uptime</td>
                        <td className="mono">{formatUptime(metrics.uptimeSec)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h2 style={{ fontSize: '1.25rem', marginBottom: 12 }}>
                  Bad-data discards & route enrichment
                </h2>
                <div className="blip-table-wrap">
                  <table className="blip-table">
                    <tbody>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Discarded: stale position (&gt;30s)</td>
                        <td className="mono">{metrics.discards.stalePos}</td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Discarded: outside region bbox</td>
                        <td className="mono">{metrics.discards.outsideRegion}</td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Discarded: missing coords / impossible alt / speed</td>
                        <td className="mono">
                          {metrics.discards.missingCoords} / {metrics.discards.impossibleAlt} /{' '}
                          {metrics.discards.impossibleSpeed}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>adsbdb cache hits / misses</td>
                        <td className="mono">
                          {metrics.enrichment.cacheHits} / {metrics.enrichment.cacheMisses}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>adsbdb resolved / 404 / 429</td>
                        <td className="mono">
                          {metrics.enrichment.lookupsSucceeded} / {metrics.enrichment.lookupsNotFound} /{' '}
                          {metrics.enrichment.rateLimitedCount}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: 'var(--text-secondary)' }}>Enrichment queue depth</td>
                        <td className="mono">{metrics.enrichment.queueDepth}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        ) : null}
      </main>

      <SiteFooter />
    </>
  );
}
