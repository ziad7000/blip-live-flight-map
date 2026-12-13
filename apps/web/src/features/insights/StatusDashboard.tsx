'use client';

import {
  MetricsResponseSchema,
  type MetricHistoryPoint,
  type MetricsResponse,
} from '@blip/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { ColdStartBanner } from '@/components/ui/ColdStartBanner';
import { DataState } from '@/components/ui/DataState';
import { Icon } from '@/components/ui/Icon';
import { RollingNumber } from '@/components/ui/RollingNumber';
import { acquireLiveConnection, useLiveStore } from '@/features/live/live-store';
import { getHubHttpUrl } from '@/lib/env';
import { formatAgeSeconds, formatBytes, formatUptime } from '@/lib/format';
import '@/styles/editorial.css';

interface SparklineCardProps {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly currentLabel: string;
  readonly values: readonly number[];
  readonly secondaryValues?: readonly number[];
  readonly stroke: string;
  readonly secondaryStroke?: string;
  readonly minFloor?: number;
  readonly unitSuffix?: string;
}

function TelemetrySparkline({
  id,
  title,
  subtitle,
  currentLabel,
  values,
  secondaryValues,
  stroke,
  secondaryStroke,
  minFloor = 0,
  unitSuffix = '',
}: SparklineCardProps) {
  const width = 320;
  const height = 82;
  const padL = 6;
  const padR = 10;
  const padT = 12;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const series = values.length > 0 ? values : [0];
  const allVals = secondaryValues ? [...series, ...secondaryValues] : [...series];
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const lo = Math.min(minFloor, rawMin);
  const hi = Math.max(lo + 1, rawMax * 1.12);
  const span = Math.max(0.01, hi - lo);

  const toPoints = (arr: readonly number[]) =>
    arr.map((v, i) => {
      const x = arr.length <= 1 ? padL + plotW : padL + (i / (arr.length - 1)) * plotW;
      const y = padT + plotH - ((v - lo) / span) * plotH;
      return { x, y, v };
    });

  const primaryPts = toPoints(series);
  const secondaryPts = secondaryValues && secondaryValues.length > 0 ? toPoints(secondaryValues) : [];

  const pathFor = (pts: readonly { x: number; y: number }[]) =>
    pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');

  const primaryD = pathFor(primaryPts);
  const secondaryD = secondaryPts.length >= 2 ? pathFor(secondaryPts) : '';
  const first = primaryPts[0];
  const last = primaryPts[primaryPts.length - 1];
  const areaD =
    first && last && primaryPts.length >= 2
      ? `${primaryD} L${last.x.toFixed(1)},${(padT + plotH).toFixed(1)} L${first.x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  return (
    <div className="sparkline-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <div>
          <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            {title}
          </div>
          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{subtitle}</div>
        </div>
        <div className="mono" style={{ fontSize: '0.95rem', fontWeight: 600, color: stroke }}>
          {currentLabel}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${title} rolling trend, currently ${currentLabel}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        <defs>
          <linearGradient id={`spark-grad-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>

        <line
          x1={padL}
          y1={padT + plotH}
          x2={width - padR}
          y2={padT + plotH}
          stroke="#1f2a38"
          strokeWidth="1"
        />

        {areaD ? <path d={areaD} fill={`url(#spark-grad-${id})`} /> : null}

        {secondaryD && secondaryStroke ? (
          <path
            d={secondaryD}
            fill="none"
            stroke={secondaryStroke}
            strokeWidth="1.4"
            strokeDasharray="3 3"
            strokeLinecap="round"
          />
        ) : null}

        {primaryPts.length >= 2 ? (
          <path
            d={primaryD}
            fill="none"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="svg-draw-line"
            style={{ ['--stroke-len' as string]: '460' }}
          />
        ) : null}

        {last ? (
          <g>
            <circle cx={last.x} cy={last.y} r="5.5" fill={stroke} opacity="0.38" className="svg-live-pulse" />
            <circle cx={last.x} cy={last.y} r="3" fill={stroke} />
          </g>
        ) : null}

        <text
          x={padL}
          y={height - 3}
          fill="#78899d"
          fontSize="9"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {series.length} samples
        </text>
        <text
          x={width - padR}
          y={height - 3}
          textAnchor="end"
          fill="#78899d"
          fontSize="9"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          peak {Number.isInteger(rawMax) ? rawMax : rawMax.toFixed(1)}
          {unitSuffix}
        </text>
      </svg>
    </div>
  );
}

export function StatusDashboard() {
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [history, setHistory] = useState<MetricHistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempts, setAttempts] = useState(0);
  const [unreachable, setUnreachable] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);

  const recentFrames = useLiveStore((s) => s.recentFrames);
  const wsMode = useLiveStore((s) => s.connectionMode);
  const aircraftRevision = useLiveStore((s) => s.aircraftRevision);

  useEffect(() => acquireLiveConnection(), []);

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
            const livePoint: MetricHistoryPoint = {
              ts: parsed.data.ts,
              p50Ms: parsed.data.broadcastLatencyMs.p50,
              p95Ms: parsed.data.broadcastLatencyMs.p95,
              reductionPct: parsed.data.wireEfficiency.reductionPct,
              aircraftTracked: parsed.data.aircraftTracked,
              connectedClients: parsed.data.connectedClients,
            };
            setHistory((prev) => {
              if (parsed.data.history && parsed.data.history.length >= prev.length) {
                return parsed.data.history.slice(-30);
              }
              return [...prev, livePoint].slice(-30);
            });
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

  const p50Series = history.map((h) => h.p50Ms);
  const p95Series = history.map((h) => h.p95Ms);
  const reductionSeries = history.map((h) => h.reductionPct);
  const aircraftSeries = history.map((h) => h.aircraftTracked);

  return (
    <>
      <SiteHeader
        connectionMode={mode}
        activeSource={metrics?.activeSource}
        degraded={metrics?.degraded}
        demoMode={metrics?.demoMode}
        statusDetail={metrics ? `up ${formatUptime(metrics.uptimeSec)}` : undefined}
        pulseKey={aircraftRevision}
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
              Live operational proof from <span className="mono">GET /api/metrics</span> and the active WebSocket delta stream on blip-hub. Refreshing every 5 seconds.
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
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

            {/* Rolling live SVG telemetry sparklines (last 30 snapshots) */}
            <section aria-label="Live telemetry sparklines" className="sparkline-grid">
              <TelemetrySparkline
                id="latency"
                title="Broadcast latency"
                subtitle="p50 solid · p95 dashed"
                currentLabel={`${metrics.broadcastLatencyMs.p50.toFixed(1)} ms`}
                values={p50Series}
                secondaryValues={p95Series}
                stroke="#e5993e"
                secondaryStroke="#9eabba"
                unitSuffix=" ms"
              />
              <TelemetrySparkline
                id="wire"
                title="Delta wire savings"
                subtitle="Bytes saved vs full snapshot"
                currentLabel={`-${metrics.wireEfficiency.reductionPct.toFixed(1)}%`}
                values={reductionSeries}
                stroke="#5ec2b7"
                minFloor={0}
                unitSuffix="%"
              />
              <TelemetrySparkline
                id="aircraft"
                title="Live tracked aircraft"
                subtitle={`Active feed: ${metrics.activeSource}`}
                currentLabel={`${metrics.aircraftTracked}`}
                values={aircraftSeries}
                stroke="#7ab3ef"
              />
            </section>

            {/* Collapsible Live WebSocket Delta Frame Inspector */}
            <section className="ws-inspector-panel" aria-label="Live WebSocket delta frame inspector">
              <button
                type="button"
                className="ws-inspector-toggle"
                aria-expanded={inspectorOpen}
                onClick={() => setInspectorOpen((v) => !v)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="terminal" size={17} style={{ color: 'var(--accent)' }} />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>
                      Inspect live WebSocket frames
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Watch real compact JSON deltas arriving on your open <span className="mono">wss://</span> stream ({recentFrames.length} captured)
                    </div>
                  </div>
                </div>
                <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--accent)' }}>
                  {inspectorOpen ? 'Hide' : 'Expand'}
                </span>
              </button>

              <div className="ws-inspector-body" data-open={inspectorOpen ? 'true' : 'false'}>
                <div className="ws-inspector-inner">
                  <div className="ws-frame-feed" aria-live="off">
                    {recentFrames.length === 0 ? (
                      <div style={{ padding: '14px 10px', color: 'var(--text-secondary)', fontSize: '0.82rem' }}>
                        {wsMode === 'live'
                          ? 'Connected — waiting for the next 8-second poll delta frame...'
                          : 'Waiting for WebSocket stream connection to capture compact delta frames...'}
                      </div>
                    ) : (
                      recentFrames.map((f) => {
                        const savedPct =
                          f.type === 'delta' && f.snapshotBytes > 0
                            ? Math.max(0, ((f.snapshotBytes - f.bytes) / f.snapshotBytes) * 100)
                            : 0;
                        const timeStr = new Date(f.ts).toISOString().slice(11, 19);
                        return (
                          <div key={f.id} className="ws-frame-row mono">
                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                marginBottom: 4,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span
                                  style={{
                                    padding: '1px 6px',
                                    borderRadius: 3,
                                    fontSize: '0.68rem',
                                    fontWeight: 700,
                                    backgroundColor:
                                      f.type === 'delta' ? 'var(--accent-soft)' : 'var(--bg-surface-2)',
                                    color:
                                      f.type === 'delta' ? 'var(--accent)' : 'var(--alt-high)',
                                    border: '1px solid var(--border-subtle)',
                                  }}
                                >
                                  {f.type === 'delta' ? 'DELTA' : 'SNAP'}
                                </span>
                                <span style={{ color: 'var(--text-primary)' }}>seq #{f.seq}</span>
                                <span style={{ color: 'var(--text-secondary)' }}>
                                  +{f.upsertCount} upd
                                  {f.removedCount > 0 ? ` / -${f.removedCount} rem` : ''}
                                </span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span style={{ color: 'var(--alt-high)' }}>
                                  {formatBytes(f.bytes)}
                                  {f.type === 'delta'
                                    ? ` vs ${formatBytes(f.snapshotBytes)} (-${savedPct.toFixed(1)}%)`
                                    : ' initial'}
                                </span>
                                <span style={{ color: 'var(--text-secondary)' }}>{timeStr}Z</span>
                              </div>
                            </div>
                            <div
                              style={{
                                color: 'var(--text-secondary)',
                                fontSize: '0.72rem',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {f.preview}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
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
                            {metrics.activeSource.split('+').includes(src.id) ? ' (active)' : ''}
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
