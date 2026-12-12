'use client';

import {
  AIRPORTS,
  AirportStatsResponseSchema,
  HeatmapResponseSchema,
  type AirportStatsResponse,
} from '@blip/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { ColdStartBanner } from '@/components/ui/ColdStartBanner';
import { DataState } from '@/components/ui/DataState';
import { Icon } from '@/components/ui/Icon';
import { RollingNumber } from '@/components/ui/RollingNumber';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { acquireLiveConnection, useLiveStore } from '@/features/live/live-store';
import type { CameraTarget } from '@/features/map/FlightMap';
import { getHubHttpUrl } from '@/lib/env';
import { formatAgeSeconds } from '@/lib/format';
import '@/styles/editorial.css';

const FlightMap = dynamic(
  () => import('@/features/map/FlightMap').then((m) => m.FlightMap),
  {
    ssr: false,
    loading: () => (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'grid',
          placeItems: 'center',
          color: 'var(--text-secondary)',
          backgroundColor: '#070b10',
        }}
      >
        Loading live airspace radar...
      </div>
    ),
  },
);

const HourlyActivityChart = dynamic(
  () =>
    import('@/features/insights/HourlyActivityChart').then(
      (m) => m.HourlyActivityChart,
    ),
  { ssr: false },
);

type ChapterId = 'now' | 'airports' | 'corridors' | 'architecture';
type FeaturedCode = 'IST' | 'ATH' | 'DXB' | 'CAI';

const CHAPTER_ORDER: readonly ChapterId[] = ['now', 'airports', 'corridors', 'architecture'];
const CHAPTER_LABELS: Record<ChapterId, string> = {
  now: 'Right now',
  airports: 'The airports',
  corridors: 'The corridors',
  architecture: 'Architecture',
};
const SNAP_COOLDOWN_MS = 650;

const FEATURED_CODES: readonly FeaturedCode[] = ['IST', 'ATH', 'DXB', 'CAI'];

const AIRPORT_CAMERAS: Record<FeaturedCode, CameraTarget> = {
  IST: { lon: 28.75, lat: 41.27, zoom: 7.4 },
  ATH: { lon: 23.94, lat: 37.94, zoom: 7.5 },
  DXB: { lon: 55.36, lat: 25.25, zoom: 7.4 },
  CAI: { lon: 31.41, lat: 30.12, zoom: 6.4 },
};

export function HomeExperience() {
  const [activeChapter, setActiveChapter] = useState<ChapterId>('now');
  const [selectedAirport, setSelectedAirport] = useState<FeaturedCode>('IST');
  const [airportStats, setAirportStats] = useState<AirportStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [heatmapCells, setHeatmapCells] = useState<[number, number, number][]>([]);
  const [heatmapHours, setHeatmapHours] = useState(0);

  const storyContainerRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const activeChapterRef = useRef<ChapterId>('now');
  const lastSnapMsRef = useRef(0);

  const chapterRefs = useRef<Record<ChapterId, HTMLElement | null>>({
    now: null,
    airports: null,
    corridors: null,
    architecture: null,
  });

  useEffect(() => {
    activeChapterRef.current = activeChapter;
  }, [activeChapter]);

  const connectionMode = useLiveStore((s) => s.connectionMode);
  const coldStartAttempt = useLiveStore((s) => s.coldStartAttempt);
  const hasFallbackPositions = useLiveStore((s) => s.hasFallbackPositions);
  const activeSource = useLiveStore((s) => s.activeSource);
  const degraded = useLiveStore((s) => s.degraded);
  const demoMode = useLiveStore((s) => s.demoMode);
  const fallbackOnly = useLiveStore((s) => s.fallbackOnly);
  const lastSuccessAt = useLiveStore((s) => s.lastSuccessAt);
  const aircraftCount = useLiveStore((s) => s.aircraftCount);
  const airborneCount = useLiveStore((s) => s.airborneCount);
  const egyptCount = useLiveStore((s) => s.egyptCount);
  const topAirlines = useLiveStore((s) => s.topAirlines);
  const records = useLiveStore((s) => s.records);

  useEffect(() => acquireLiveConnection(), []);

  const scrollToChapter = useCallback((chapterId: ChapterId) => {
    const el = chapterRefs.current[chapterId];
    const container = storyContainerRef.current;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';

    lastSnapMsRef.current = performance.now();
    activeChapterRef.current = chapterId;
    setActiveChapter(chapterId);

    if (!el) return;
    if (window.innerWidth > 1024 && container) {
      container.scrollTo({ top: el.offsetTop, behavior });
    } else {
      el.scrollIntoView({ behavior, block: 'start' });
    }
  }, []);

  const scrollToFooter = useCallback(() => {
    const container = storyContainerRef.current;
    if (!container || window.innerWidth <= 1024) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    lastSnapMsRef.current = performance.now();
    container.scrollTo({
      top: Math.max(0, container.scrollHeight - container.clientHeight),
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, []);

  // Scroll-linked chapter observer anchored to storyContainerRef on desktop (> 1024px)
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 1025px)');
    let observer: IntersectionObserver | null = null;

    const setupObserver = () => {
      observer?.disconnect();
      const entries = Object.entries(chapterRefs.current) as [ChapterId, HTMLElement | null][];
      const nodes = entries.filter((e): e is [ChapterId, HTMLElement] => e[1] !== null);
      if (nodes.length === 0) return;

      const isDesktop = mql.matches;
      observer = new IntersectionObserver(
        (observed) => {
          // Avoid intermediate chapter flashes during programmatic snap glide
          if (performance.now() - lastSnapMsRef.current < SNAP_COOLDOWN_MS + 50) return;

          let bestId: ChapterId | null = null;
          let bestRatio = 0;
          for (const item of observed) {
            if (item.isIntersecting && item.intersectionRatio >= bestRatio) {
              const id = item.target.getAttribute('data-chapter') as ChapterId | null;
              if (id) {
                bestId = id;
                bestRatio = item.intersectionRatio;
              }
            }
          }
          if (bestId) {
            activeChapterRef.current = bestId;
            setActiveChapter(bestId);
          }
        },
        {
          root: isDesktop ? storyContainerRef.current : null,
          rootMargin: isDesktop ? '-25% 0px -25% 0px' : '-35% 0px -45% 0px',
          threshold: [0.1, 0.4, 0.7],
        },
      );

      for (const [, el] of nodes) observer.observe(el);
    };

    setupObserver();
    mql.addEventListener('change', setupObserver);
    return () => {
      observer?.disconnect();
      mql.removeEventListener('change', setupObserver);
    };
  }, []);

  // Deliberate chapter-by-chapter wheel + keyboard snapping on desktop (> 1024px)
  useEffect(() => {
    const container = storyContainerRef.current;
    if (!container) return;

    const handleBoundaryStep = (dir: 1 | -1, prevent: () => void) => {
      if (window.innerWidth <= 1024) return;

      const now = performance.now();
      if (now - lastSnapMsRef.current < SNAP_COOLDOWN_MS) {
        prevent();
        return;
      }

      const currentId = activeChapterRef.current;
      const currentEl = chapterRefs.current[currentId];
      if (!currentEl) return;

      const viewTop = container.scrollTop;
      const viewBottom = viewTop + container.clientHeight;
      const elTop = currentEl.offsetTop;
      const elBottom = elTop + currentEl.offsetHeight;
      const archTop = chapterRefs.current.architecture?.offsetTop ?? elTop;

      const atFooter =
        footerRef.current !== null &&
        currentId === 'architecture' &&
        viewTop > archTop + 16 &&
        viewBottom >= container.scrollHeight - 24;

      // Returning upward from the footer lands cleanly on the Architecture chapter
      if (dir < 0 && atFooter) {
        prevent();
        scrollToChapter('architecture');
        return;
      }

      // If a chapter genuinely overflows the viewport, let the user scroll to its edge before snapping
      const chapterOverflows = currentEl.offsetHeight > container.clientHeight + 36;
      if (chapterOverflows) {
        if (dir > 0 && viewBottom < elBottom - 20) return;
        if (dir < 0 && viewTop > elTop + 20) return;
      }

      const idx = CHAPTER_ORDER.indexOf(currentId);
      if (dir > 0) {
        if (idx < CHAPTER_ORDER.length - 1) {
          const nextId = CHAPTER_ORDER[idx + 1];
          if (nextId) {
            prevent();
            scrollToChapter(nextId);
          }
        } else if (viewBottom < container.scrollHeight - 8) {
          prevent();
          scrollToFooter();
        }
      } else if (idx > 0) {
        const prevId = CHAPTER_ORDER[idx - 1];
        if (prevId) {
          prevent();
          scrollToChapter(prevId);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (window.innerWidth <= 1024) return;
      // Ignore horizontal gestures or micro-jitter
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX) || Math.abs(e.deltaY) < 4) return;
      handleBoundaryStep(e.deltaY > 0 ? 1 : -1, () => e.preventDefault());
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (window.innerWidth <= 1024) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[role="tablist"]') !== null)
      ) {
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        handleBoundaryStep(1, () => e.preventDefault());
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        handleBoundaryStep(-1, () => e.preventDefault());
      }
    };

    container.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [scrollToChapter, scrollToFooter]);

  // Fetch selected featured airport stats from hub
  useEffect(() => {
    if (fallbackOnly) {
      setAirportStats(null);
      return;
    }
    const controller = new AbortController();
    setStatsLoading(true);
    void fetch(`${getHubHttpUrl()}/api/airports/${selectedAirport}/stats?hours=24`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json) return;
        const parsed = AirportStatsResponseSchema.safeParse(json);
        if (parsed.success) setAirportStats(parsed.data);
      })
      .catch(() => {
        // Hub might be cold starting
      })
      .finally(() => setStatsLoading(false));

    return () => controller.abort();
  }, [selectedAirport, fallbackOnly, connectionMode]);

  // Fetch 24h corridor heatmap from hub
  useEffect(() => {
    if (fallbackOnly) return;
    const controller = new AbortController();
    void fetch(`${getHubHttpUrl()}/api/heatmap?hours=24`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json) return;
        const parsed = HeatmapResponseSchema.safeParse(json);
        if (parsed.success) {
          setHeatmapCells(parsed.data.cells);
          setHeatmapHours(parsed.data.hoursCovered);
        }
      })
      .catch(() => {
        // Non-blocking
      });
    return () => controller.abort();
  }, [fallbackOnly, connectionMode]);

  const cameraTarget = useMemo<CameraTarget>(() => {
    if (activeChapter === 'airports') return AIRPORT_CAMERAS[selectedAirport];
    if (activeChapter === 'corridors') return { lon: 38.0, lat: 31.8, zoom: 3.7 };
    if (activeChapter === 'architecture') return { lon: 39.0, lat: 33.2, zoom: 3.6 };
    return { lon: 39.2, lat: 32.8, zoom: 3.55 };
  }, [activeChapter, selectedAirport]);

  const currentAirportDef = useMemo(
    () => AIRPORTS.find((a) => a.iata === selectedAirport),
    [selectedAirport],
  );

  const chapterCaption =
    activeChapter === 'airports'
      ? `Terminal airspace: ${currentAirportDef?.name ?? selectedAirport}`
      : activeChapter === 'corridors'
        ? '24-hour observed ADS-B corridor density'
        : activeChapter === 'architecture'
          ? 'Single-poll WebSocket fan-out across 5 overlapping circles'
          : 'Eastern Med, Egypt, Red Sea, and Arabian Gulf live radar';

  const maxAirlineCount = Math.max(1, topAirlines[0]?.count ?? 1);

  return (
    <div className="editorial-shell">
      <SiteHeader
        connectionMode={connectionMode}
        activeSource={activeSource}
        degraded={degraded}
        demoMode={demoMode}
        statusDetail={lastSuccessAt ? formatAgeSeconds(lastSuccessAt) : undefined}
      />

      <div className="editorial-layout">
        {/* Left snap-scrolling editorial column + minimal chapter rail */}
        <div className="editorial-story-column">
          <nav className="chapter-rail" aria-label="Story chapters">
            {CHAPTER_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                className="chapter-rail-btn"
                aria-label={`Jump to ${CHAPTER_LABELS[id]}`}
                aria-current={activeChapter === id ? 'step' : undefined}
                title={CHAPTER_LABELS[id]}
                onClick={() => scrollToChapter(id)}
              >
                <span className="chapter-rail-dot" aria-hidden="true" />
              </button>
            ))}
          </nav>

          <div ref={storyContainerRef} className="editorial-story">
            <main id="main-content">
          {/* Chapter 1: Right now (Hero fits first viewport with primary CTA visible) */}
          <section
            ref={(el) => {
              chapterRefs.current.now = el;
            }}
            data-chapter="now"
            className="editorial-chapter editorial-hero"
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <h1>Every flight crossing the Eastern Med, Egypt, and the Gulf, live.</h1>
              <p className="editorial-lead">
                Blip polls open ADS-B feeds once per cycle and fans compact WebSocket deltas out to every viewer. Client-side great-circle dead reckoning turns coarse fixes into smooth 60 fps flight paths.
              </p>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Link href="/explore" className="btn btn-primary">
                Open live explorer
                <Icon name="arrow-up-right" size={16} />
              </Link>
              <Link href="/status" className="btn">
                <Icon name="activity" size={16} />
                Hub telemetry
              </Link>
            </div>

            {connectionMode === 'fallback' || connectionMode === 'reconnecting' ? (
              <ColdStartBanner
                attempt={coldStartAttempt}
                hasFallbackPositions={hasFallbackPositions}
              />
            ) : null}

            <div className="metric-strip" aria-label="Live airspace totals">
              <div className="metric-cell">
                <div className="metric-value">
                  <RollingNumber value={aircraftCount} />
                </div>
                <div className="metric-label">Tracked right now</div>
              </div>
              <div className="metric-cell">
                <div className="metric-value">
                  <RollingNumber value={airborneCount} />
                </div>
                <div className="metric-label">Airborne</div>
              </div>
              <div className="metric-cell">
                <div className="metric-value">
                  <RollingNumber value={egyptCount} />
                </div>
                <div className="metric-label">Over Egypt bbox</div>
              </div>
            </div>

            {topAirlines.length > 0 ? (
              <div>
                <h2
                  style={{
                    marginBottom: 12,
                    fontSize: '0.9375rem',
                    fontFamily: 'var(--font-sans)',
                    fontWeight: 600,
                    letterSpacing: 0,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Busiest airlines in the sky right now
                </h2>
                <div className="bar-list">
                  {topAirlines.slice(0, 5).map((item) => (
                    <div key={item.airline} className="bar-row">
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: '0.875rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.airline}
                        </div>
                        <div className="bar-track" aria-hidden="true">
                          <div
                            className="bar-fill"
                            style={{
                              transform: `scaleX(${Math.max(0.06, item.count / maxAirlineCount)})`,
                            }}
                          />
                        </div>
                      </div>
                      <span className="mono" style={{ textAlign: 'right', fontSize: '0.875rem' }}>
                        {item.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          {/* Chapter 2: The airports (Interactive segmented hub switcher + hourly SVG chart + approaching board) */}
          <section
            ref={(el) => {
              chapterRefs.current.airports = el;
            }}
            data-chapter="airports"
            className="editorial-chapter"
            style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            <div>
              <h2>The airports</h2>
              <p style={{ marginTop: 10, color: 'var(--text-secondary)' }}>
                Select a hub to fly the radar into its terminal zone. Arrivals and departures are inferred in process from noisy ADS-B altitude and speed tracks using hysteresis to filter out go-arounds.
              </p>
            </div>

            <SegmentedControl<FeaturedCode>
              ariaLabel="Featured airports"
              value={selectedAirport}
              onChange={(code) => {
                setSelectedAirport(code);
                setActiveChapter('airports');
              }}
              options={FEATURED_CODES.map((c) => ({ value: c, label: c }))}
            />

            {currentAirportDef?.coverageQuality === 'limited-low-alt' ? (
              <DataState
                icon="alert"
                tone="warn"
                title={`Low-altitude receiver blind spot at ${currentAirportDef.iata}`}
                description={currentAirportDef.coverageNote}
              />
            ) : null}

            {fallbackOnly ? (
              <DataState
                icon="clock"
                tone="warn"
                title="Hourly airport boards resume once the hub wakes"
                description="CDN fallback streams live aircraft coordinates while the Render free-tier hub wakes from sleep. Observed arrivals, hourly charts, and approaching-now ETAs load automatically on WebSocket handoff."
              />
            ) : statsLoading && !airportStats ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                Loading observed movements for {selectedAirport}...
              </p>
            ) : airportStats ? (
              <>
                <HourlyActivityChart
                  buckets={airportStats.hourly}
                  airportIata={airportStats.iata}
                />

                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      gap: 12,
                      marginBottom: 8,
                    }}
                  >
                    <h3>Approaching {airportStats.iata} now</h3>
                    <Link
                      href={`/airport/${airportStats.iata}`}
                      style={{ fontSize: '0.875rem', color: 'var(--accent)', fontWeight: 500 }}
                    >
                      Full {airportStats.iata} board →
                    </Link>
                  </div>

                  {airportStats.approachingNow.length === 0 ? (
                    <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                      No descending inbound aircraft currently detected within {currentAirportDef?.approachRadiusNm ?? 80} NM of {airportStats.iata}.
                    </p>
                  ) : (
                    <div className="blip-table-wrap">
                      <table className="blip-table">
                        <thead>
                          <tr>
                            <th>Flight</th>
                            <th>Origin</th>
                            <th>Dist</th>
                            <th>Alt</th>
                            <th>Est. ETA</th>
                          </tr>
                        </thead>
                        <tbody>
                          {airportStats.approachingNow.slice(0, 4).map((f) => (
                            <tr key={f.hex}>
                              <td className="mono">
                                <Link
                                  href={`/explore?sel=${f.hex}`}
                                  style={{ color: 'var(--accent)' }}
                                >
                                  {f.callsign || f.hex}
                                </Link>
                              </td>
                              <td className="mono">{f.originIata || 'Unknown'}</td>
                              <td className="mono">{f.distanceNm} NM</td>
                              <td className="mono">
                                {f.altBaroFt !== null ? `${f.altBaroFt.toLocaleString('en-US')} ft` : 'N/A'}
                              </td>
                              <td className="mono">
                                {f.etaMinutes !== null ? `~${f.etaMinutes} min` : 'N/A'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {airportStats.topOrigins.length > 0 ? (
                  <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                    <strong style={{ color: 'var(--text-primary)' }}>Busiest observed origins: </strong>
                    {airportStats.topOrigins
                      .slice(0, 5)
                      .map((r) => `${r.iata} (${r.count})`)
                      .join(', ')}{' '}
                    · Route coverage {airportStats.routeCoveragePct}%
                  </div>
                ) : null}
              </>
            ) : null}
          </section>

          {/* Chapter 3: The corridors (Heatmap fade-in + live session records) */}
          <section
            ref={(el) => {
              chapterRefs.current.corridors = el;
            }}
            data-chapter="corridors"
            className="editorial-chapter"
            style={{ display: 'flex', flexDirection: 'column', gap: 18 }}
          >
            <div>
              <h2>The corridors</h2>
              <p style={{ marginTop: 10, color: 'var(--text-secondary)' }}>
                Each minute, Blip increments a 0.1 degree geospatial cell at most once per airborne aircraft across 24 rolling hourly Redis buckets. The result reveals trunk channels over the Aegean, Anatolia, Red Sea, and Persian Gulf without needing PostGIS.
              </p>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                fontSize: '0.875rem',
                color: 'var(--text-secondary)',
              }}
            >
              <strong style={{ color: 'var(--text-primary)' }}>Observed density, not published airways.</strong>{' '}
              {heatmapCells.length > 0
                ? `Currently rendering ${heatmapCells.length.toLocaleString('en-US')} populated grid cells across ${heatmapHours} tracked hour(s).`
                : 'Density grid accumulates as the hub polls regional traffic.'}
            </div>

            {records.highest || records.fastest ? (
              <div>
                <h3 style={{ marginBottom: 10 }}>Records in the air right now</h3>
                <div className="blip-table-wrap">
                  <table className="blip-table">
                    <tbody>
                      {records.highest ? (
                        <tr>
                          <td style={{ color: 'var(--text-secondary)' }}>Highest altitude</td>
                          <td className="mono">
                            <Link href={`/explore?sel=${records.highest.hex}`} style={{ color: 'var(--accent)' }}>
                              {records.highest.callsign || records.highest.hex}
                            </Link>
                          </td>
                          <td className="mono" style={{ textAlign: 'right' }}>
                            {records.highest.value.toLocaleString('en-US')} ft
                          </td>
                        </tr>
                      ) : null}
                      {records.fastest ? (
                        <tr>
                          <td style={{ color: 'var(--text-secondary)' }}>Fastest ground speed</td>
                          <td className="mono">
                            <Link href={`/explore?sel=${records.fastest.hex}`} style={{ color: 'var(--accent)' }}>
                              {records.fastest.callsign || records.fastest.hex}
                            </Link>
                          </td>
                          <td className="mono" style={{ textAlign: 'right' }}>
                            {records.fastest.value} kt
                          </td>
                        </tr>
                      ) : null}
                      {records.slowestDescent ? (
                        <tr>
                          <td style={{ color: 'var(--text-secondary)' }}>Gentlest descent</td>
                          <td className="mono">
                            <Link href={`/explore?sel=${records.slowestDescent.hex}`} style={{ color: 'var(--accent)' }}>
                              {records.slowestDescent.callsign || records.slowestDescent.hex}
                            </Link>
                          </td>
                          <td className="mono" style={{ textAlign: 'right' }}>
                            {records.slowestDescent.value} fpm
                          </td>
                        </tr>
                      ) : null}
                      {records.longestTracked ? (
                        <tr>
                          <td style={{ color: 'var(--text-secondary)' }}>Longest tracked</td>
                          <td className="mono">
                            <Link href={`/explore?sel=${records.longestTracked.hex}`} style={{ color: 'var(--accent)' }}>
                              {records.longestTracked.callsign || records.longestTracked.hex}
                            </Link>
                          </td>
                          <td className="mono" style={{ textAlign: 'right' }}>
                            {records.longestTracked.value} min
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </section>

          {/* Chapter 4: Engineering summary & explorer CTA */}
          <section
            ref={(el) => {
              chapterRefs.current.architecture = el;
            }}
            data-chapter="architecture"
            className="editorial-chapter"
            style={{ display: 'flex', flexDirection: 'column', gap: 18, borderBottom: 0 }}
          >
            <div>
              <h2>Engineered for real traffic and honest telemetry</h2>
              <p style={{ marginTop: 10, color: 'var(--text-secondary)' }}>
                Built as a backend-first architecture: a standalone Fastify and WebSocket fan-out hub paired with a sleep-tolerant Vercel frontend and CDN fallback.
              </p>
            </div>

            <div className="blip-table-wrap">
              <table className="blip-table">
                <tbody>
                  <tr>
                    <td style={{ color: 'var(--text-secondary)' }}>Fan-out protocol</td>
                    <td>Single upstream poll, compact JSON deltas, permessage-deflate, seq resync</td>
                  </tr>
                  <tr>
                    <td style={{ color: 'var(--text-secondary)' }}>Source resilience</td>
                    <td>Token-bucket limiter, circuit breakers, adsb.fi / adsb.lol / OpenSky failover</td>
                  </tr>
                  <tr>
                    <td style={{ color: 'var(--text-secondary)' }}>Client motion</td>
                    <td>Zero-React-render rAF dead reckoning with 450 ms blend and 18 s stale cap</td>
                  </tr>
                  <tr>
                    <td style={{ color: 'var(--text-secondary)' }}>Persistence</td>
                    <td>In-memory live store + Upstash Redis 48h airport counters and 24h grid</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', paddingTop: 6 }}>
              <Link href="/explore" className="btn btn-primary">
                Launch full map explorer
                <Icon name="arrow-up-right" size={16} />
              </Link>
              <Link href="/explore?mode3d=1" className="btn">
                <Icon name="cube-3d" size={16} />
                Open in 3D view
              </Link>
              <Link href="/status" className="btn btn-ghost">
                Inspect live hub metrics
              </Link>
            </div>
          </section>
            </main>

            <div ref={footerRef} className="editorial-footer-snap">
              <SiteFooter />
            </div>
          </div>
        </div>

        {/* Right fixed living radar centerpiece */}
        <div className="editorial-map-column">
          <div className="map-caption-bar">
            <div className="map-caption-chip">
              <Icon name="blip" size={15} style={{ color: 'var(--accent)' }} />
              <span>{chapterCaption}</span>
            </div>
            <Link href="/explore" className="btn btn-sm" style={{ pointerEvents: 'auto' }}>
              Explore full screen
            </Link>
          </div>

          <FlightMap
            initialCenter={[39.2, 32.8]}
            initialZoom={3.55}
            cameraTarget={cameraTarget}
            interactive={false}
            introAnimation={true}
            introCancel={activeChapter !== 'now'}
            showPlanes={activeChapter !== 'corridors'}
            showHeatmap={activeChapter === 'corridors'}
            heatmapCells={heatmapCells}
            showTerminator={false}
            highlightAirportCode={activeChapter === 'airports' ? selectedAirport : null}
            showAltitudeLegend={activeChapter !== 'corridors'}
          />
        </div>
      </div>
    </div>
  );
}
