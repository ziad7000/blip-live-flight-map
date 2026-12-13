'use client';

import {
  AIRPORTS,
  AirportStatsResponseSchema,
  type AirportDefinition,
  type AirportStatsResponse,
} from '@blip/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { CallsignBadge } from '@/components/ui/CallsignBadge';
import { ColdStartBanner } from '@/components/ui/ColdStartBanner';
import { DataState } from '@/components/ui/DataState';
import { Icon } from '@/components/ui/Icon';
import { RollingNumber } from '@/components/ui/RollingNumber';
import { acquireLiveConnection, useLiveStore } from '@/features/live/live-store';
import { getHubHttpUrl } from '@/lib/env';
import { formatAgeSeconds } from '@/lib/format';
import '@/styles/editorial.css';

const FlightMap = dynamic(
  () => import('@/features/map/FlightMap').then((m) => m.FlightMap),
  { ssr: false },
);

const HourlyActivityChart = dynamic(
  () =>
    import('@/features/insights/HourlyActivityChart').then(
      (m) => m.HourlyActivityChart,
    ),
  { ssr: false },
);

interface AirportDetailViewProps {
  readonly airport: AirportDefinition;
}

export function AirportDetailView({ airport }: AirportDetailViewProps) {
  const router = useRouter();
  const [stats, setStats] = useState<AirportStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const connectionMode = useLiveStore((s) => s.connectionMode);
  const coldStartAttempt = useLiveStore((s) => s.coldStartAttempt);
  const hasFallbackPositions = useLiveStore((s) => s.hasFallbackPositions);
  const activeSource = useLiveStore((s) => s.activeSource);
  const degraded = useLiveStore((s) => s.degraded);
  const demoMode = useLiveStore((s) => s.demoMode);
  const fallbackOnly = useLiveStore((s) => s.fallbackOnly);
  const lastSuccessAt = useLiveStore((s) => s.lastSuccessAt);

  useEffect(() => acquireLiveConnection(), []);

  useEffect(() => {
    if (fallbackOnly) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const fetchStats = () => {
      void fetch(`${getHubHttpUrl()}/api/airports/${airport.iata}/stats?hours=24`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((json: unknown) => {
          const parsed = AirportStatsResponseSchema.safeParse(json);
          if (parsed.success) {
            setStats(parsed.data);
            setError(null);
          }
        })
        .catch((err) => {
          if (err instanceof Error && err.name === 'AbortError') return;
          setError('Airport statistics are temporarily unavailable while the hub wakes.');
        })
        .finally(() => setLoading(false));
    };

    fetchStats();
    const timer = window.setInterval(fetchStats, 15_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [airport.iata, fallbackOnly, connectionMode]);

  const total24hArr = stats ? stats.hourly.reduce((s, b) => s + b.arrivals, 0) : 0;
  const total24hDep = stats ? stats.hourly.reduce((s, b) => s + b.departures, 0) : 0;

  return (
    <>
      <SiteHeader
        connectionMode={connectionMode}
        activeSource={activeSource}
        degraded={degraded}
        demoMode={demoMode}
        statusDetail={lastSuccessAt ? formatAgeSeconds(lastSuccessAt) : undefined}
      />

      <main id="main-content" className="page-container">
        {/* Airport quick switcher */}
        <nav className="airport-pills" aria-label="Tracked airports">
          {AIRPORTS.map((ap) => (
            <Link
              key={ap.icao}
              href={`/airport/${ap.iata}`}
              className="airport-pill"
              aria-current={ap.icao === airport.icao ? 'page' : undefined}
            >
              <strong className="mono">{ap.iata}</strong>
              <span>{ap.city}</span>
            </Link>
          ))}
        </nav>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: 16,
            marginBottom: 24,
          }}
        >
          <div>
            <h1>
              {airport.name} ({airport.iata})
            </h1>
            <p style={{ marginTop: 8, color: 'var(--text-secondary)' }}>
              <span className="mono">{airport.icao}</span> · {airport.city}, {airport.country} · Elevation{' '}
              <span className="mono">{airport.elevationFt} ft</span> · Detection zone{' '}
              <span className="mono">{airport.zoneRadiusNm} NM</span>
            </p>
          </div>

          <Link
            href={`/explore?lat=${airport.lat.toFixed(2)}&lon=${airport.lon.toFixed(2)}&z=8.0`}
            className="btn btn-primary"
          >
            Inspect on live map
            <Icon name="arrow-up-right" size={16} />
          </Link>
        </div>

        {connectionMode === 'fallback' || connectionMode === 'reconnecting' ? (
          <div style={{ marginBottom: 20 }}>
            <ColdStartBanner
              attempt={coldStartAttempt}
              hasFallbackPositions={hasFallbackPositions}
            />
          </div>
        ) : null}

        {airport.coverageQuality !== 'high' ? (
          <div style={{ marginBottom: 24 }}>
            <DataState
              icon="alert"
              tone="warn"
              title={
                airport.coverageQuality === 'limited-low-alt'
                  ? `Low-altitude 1090 MHz receiver horizon (${airport.iata})`
                  : `Receiver coverage notice (${airport.coverageQuality})`
              }
              description={
                airport.coverageQuality === 'limited-low-alt'
                  ? `${airport.coverageNote} Open ADS-B networks rely on ground line-of-sight receivers (~1.23 × √altitude ft), unlike commercial trackers that use proprietary airport boxes and paid satellite ADS-B.`
                  : airport.coverageNote
              }
            />
          </div>
        ) : null}

        <div className="airport-split">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
            <div className="metric-strip">
              <div className="metric-cell">
                <div className="metric-value">
                  <RollingNumber value={total24hArr} />
                </div>
                <div className="metric-label">Observed arrivals (24h)</div>
              </div>
              <div className="metric-cell">
                <div className="metric-value">
                  <RollingNumber value={total24hDep} />
                </div>
                <div className="metric-label">Observed departures (24h)</div>
              </div>
              <div className="metric-cell">
                <div className="metric-value">
                  <RollingNumber value={stats?.approachingNow.length ?? 0} />
                </div>
                <div className="metric-label">Approaching now</div>
              </div>
            </div>

            {error && !stats ? (
              <DataState
                icon="clock"
                tone="warn"
                title="Waiting for hub aggregates"
                description={error}
              />
            ) : loading && !stats ? (
              <p style={{ color: 'var(--text-secondary)' }}>Loading hourly activity...</p>
            ) : stats ? (
              <>
                <HourlyActivityChart buckets={stats.hourly} airportIata={airport.iata} />

                <section>
                  <h2 style={{ fontSize: '1.25rem', marginBottom: 12 }}>
                    Approaching {airport.iata} now
                  </h2>
                  {stats.approachingNow.length === 0 ? (
                    <DataState
                      icon="compass"
                      title="No inbound approaches detected right now"
                      description={`No airborne aircraft are currently descending toward ${airport.iata} within ${airport.approachRadiusNm} NM.`}
                    />
                  ) : (
                    <div className="blip-table-wrap">
                      <table className="blip-table">
                        <thead>
                          <tr>
                            <th>Callsign</th>
                            <th>Airline</th>
                            <th>Origin</th>
                            <th>Distance</th>
                            <th>Altitude</th>
                            <th>Est. ETA</th>
                            <th aria-label="Inspect on map" />
                          </tr>
                        </thead>
                        <tbody>
                          {stats.approachingNow.map((f) => {
                            const targetLat = (f.lat ?? airport.lat).toFixed(2);
                            const targetLon = (f.lon ?? airport.lon).toFixed(2);
                            const href = `/explore?sel=${f.hex}&lat=${targetLat}&lon=${targetLon}&z=8`;
                            return (
                              <tr
                                key={f.hex}
                                className="clickable-row"
                                onClick={() => router.push(href)}
                              >
                                <td className="mono">
                                  <Link
                                    href={href}
                                    style={{ color: 'var(--accent)', fontWeight: 600 }}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <CallsignBadge
                                      callsign={f.callsign}
                                      hex={f.hex}
                                      airline={f.airline}
                                      size="sm"
                                    />
                                  </Link>
                                </td>
                                <td>{f.airline || f.typeCode || 'Unknown'}</td>
                                <td className="mono">{f.originIata || 'Unknown'}</td>
                                <td className="mono">{f.distanceNm} NM</td>
                                <td className="mono">
                                  {f.altBaroFt !== null ? `${f.altBaroFt.toLocaleString('en-US')} ft` : 'N/A'}
                                </td>
                                <td className="mono">
                                  {f.etaMinutes !== null ? `~${f.etaMinutes} min` : 'N/A'}
                                </td>
                                <td style={{ textAlign: 'right', paddingRight: 4 }}>
                                  <span className="row-arrow" aria-hidden="true">
                                    <Icon name="chevron-right" size={15} />
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            ) : null}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            <div className="airport-map-box">
              <FlightMap
                initialCenter={[airport.lon, airport.lat]}
                initialZoom={7.6}
                cameraTarget={{ lon: airport.lon, lat: airport.lat, zoom: 7.6, instant: true }}
                interactive={true}
                highlightAirportCode={airport.iata}
                showTerminator={false}
              />
            </div>

            {stats ? (
              <section
                style={{
                  padding: 18,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 16,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <h3>Busiest routes (24h observed)</h3>
                  <span className="mono" style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                    Route coverage: {stats.routeCoveragePct}%
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                  <div>
                    <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginBottom: 8 }}>
                      Top origins
                    </div>
                    {stats.topOrigins.length === 0 ? (
                      <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                        No enriched arrival origins yet.
                      </div>
                    ) : (
                      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {stats.topOrigins.map((r) => (
                          <li key={r.iata} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem' }}>
                            <span className="mono">{r.iata}</span>
                            <span className="mono" style={{ color: 'var(--text-secondary)' }}>{r.count}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginBottom: 8 }}>
                      Top destinations
                    </div>
                    {stats.topDestinations.length === 0 ? (
                      <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                        No enriched departure destinations yet.
                      </div>
                    ) : (
                      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {stats.topDestinations.map((r) => (
                          <li key={r.iata} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem' }}>
                            <span className="mono">{r.iata}</span>
                            <span className="mono" style={{ color: 'var(--text-secondary)' }}>{r.count}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}
