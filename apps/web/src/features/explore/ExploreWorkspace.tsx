'use client';

import {
  AIRPORTS,
  HeatmapResponseSchema,
  TrailResponseSchema,
  type Aircraft,
  type AirportDefinition,
  type ReplayFrame,
  type TrailPoint,
} from '@blip/shared';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { CallsignBadge } from '@/components/ui/CallsignBadge';
import { ColdStartBanner } from '@/components/ui/ColdStartBanner';
import { DataState } from '@/components/ui/DataState';
import { Icon } from '@/components/ui/Icon';
import { RollingNumber } from '@/components/ui/RollingNumber';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Sheet } from '@/components/ui/Sheet';
import { AircraftCard } from '@/features/aircraft/AircraftCard';
import { AircraftListView } from '@/features/aircraft/AircraftListView';
import {
  countActiveFilters,
  DEFAULT_EXPLORE_FILTERS,
  matchesAircraftFilters,
  parseExploreUrlState,
  serializeExploreUrlState,
  type ExploreFilters,
  type FlightPhaseFilter,
} from '@/features/aircraft/url-state';
import { AirportQuickCard } from '@/features/explore/AirportQuickCard';
import {
  acquireLiveConnection,
  liveInterpolator,
  useLiveStore,
} from '@/features/live/live-store';
import { InterpolatorEngine } from '@/features/map/interpolator';
import type { CameraTarget, SelectedRouteOverlay } from '@/features/map/FlightMap';
import { ReplayBar } from '@/features/replay/ReplayBar';
import { getHubHttpUrl } from '@/lib/env';
import { ALTITUDE_BANDS, formatAgeSeconds, type AltitudeBand } from '@/lib/format';
import { usePresence } from '@/lib/use-presence';
import '@/styles/explore.css';

const CommandPalette = dynamic(
  () => import('@/features/explore/CommandPalette').then((m) => m.CommandPalette),
  { ssr: false },
);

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
          backgroundColor: 'var(--bg-canvas)',
          color: 'var(--text-secondary)',
        }}
      >
        Initializing night-chart vector canvas...
      </div>
    ),
  },
);

const CATEGORIES = [
  { value: '', label: 'All categories' },
  { value: 'A1', label: 'A1 · Light' },
  { value: 'A2', label: 'A2 · Small' },
  { value: 'A3', label: 'A3 · Large' },
  { value: 'A4', label: 'A4 · High vortex' },
  { value: 'A5', label: 'A5 · Heavy widebody' },
  { value: 'A7', label: 'A7 · Rotorcraft' },
];

export function ExploreWorkspace() {
  const searchParams = useSearchParams();
  const initialState = useMemo(() => parseExploreUrlState(searchParams), [searchParams]);

  const [filters, setFilters] = useState<ExploreFilters>(initialState.filters);
  const [selectedHex, setSelectedHex] = useState<string | null>(initialState.selectedHex);
  const [selectedRoute, setSelectedRoute] = useState<SelectedRouteOverlay | null>(null);
  const [selectedAirportIata, setSelectedAirportIata] = useState<string | null>(null);
  const [pulseHex, setPulseHex] = useState<string | null>(null);
  const [followHex, setFollowHex] = useState<string | null>(null);
  const [showHeatmap, setShowHeatmap] = useState(initialState.showHeatmap);
  const [enable3D, setEnable3D] = useState(initialState.enable3D);
  const [showReplay, setShowReplay] = useState(initialState.showReplay);
  const [showList, setShowList] = useState(initialState.showList);
  const [showFiltersDrawer, setShowFiltersDrawer] = useState(false);
  const [showCmdPalette, setShowCmdPalette] = useState(false);

  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);
  const viewRef = useRef<{ lat: number | null; lon: number | null; zoom: number | null }>({
    lat: initialState.lat,
    lon: initialState.lon,
    zoom: initialState.zoom,
  });

  const [trailPoints, setTrailPoints] = useState<TrailPoint[]>([]);
  const [heatmapCells, setHeatmapCells] = useState<[number, number, number][]>([]);
  const [heatmapNote, setHeatmapNote] = useState<string | null>(null);
  const replayInterpolatorRef = useRef<InterpolatorEngine | null>(null);
  if (!replayInterpolatorRef.current) {
    replayInterpolatorRef.current = new InterpolatorEngine({ blendDurationMs: 350 });
  }

  // Subscribe to throttled live telemetry store
  const connectionMode = useLiveStore((s) => s.connectionMode);
  const coldStartAttempt = useLiveStore((s) => s.coldStartAttempt);
  const hasFallbackPositions = useLiveStore((s) => s.hasFallbackPositions);
  const activeSource = useLiveStore((s) => s.activeSource);
  const degraded = useLiveStore((s) => s.degraded);
  const demoMode = useLiveStore((s) => s.demoMode);
  const fallbackOnly = useLiveStore((s) => s.fallbackOnly);
  const lastSuccessAt = useLiveStore((s) => s.lastSuccessAt);
  const aircraftCount = useLiveStore((s) => s.aircraftCount);
  const emergencyCount = useLiveStore((s) => s.emergencyCount);
  const airportSummaries = useLiveStore((s) => s.airports);
  const records = useLiveStore((s) => s.records);
  const aircraftRevision = useLiveStore((s) => s.aircraftRevision);

  useEffect(() => acquireLiveConnection(), []);

  // Global ⌘K / Ctrl+K / `/` shortcut to open Command Palette on /explore
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCmdPalette((v) => !v);
        return;
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        setShowCmdPalette(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync URL query params cleanly (URL is the shareable source of truth)
  const syncUrl = useCallback(
    (overrides?: Partial<{
      filters: ExploreFilters;
      selectedHex: string | null;
      showHeatmap: boolean;
      enable3D: boolean;
      showReplay: boolean;
      showList: boolean;
    }>) => {
      const nextQuery = serializeExploreUrlState({
        lat: viewRef.current.lat,
        lon: viewRef.current.lon,
        zoom: viewRef.current.zoom,
        selectedHex: overrides?.selectedHex !== undefined ? overrides.selectedHex : selectedHex,
        filters: overrides?.filters ?? filters,
        showHeatmap: overrides?.showHeatmap ?? showHeatmap,
        enable3D: overrides?.enable3D ?? enable3D,
        showReplay: overrides?.showReplay ?? showReplay,
        showList: overrides?.showList ?? showList,
      });
      const href = nextQuery ? `/explore?${nextQuery}` : '/explore';
      window.history.replaceState(null, '', href);
    },
    [enable3D, filters, selectedHex, showHeatmap, showList, showReplay],
  );

  useEffect(() => {
    syncUrl();
  }, [syncUrl]);

  // Load 24h corridor heatmap on demand
  useEffect(() => {
    if (!showHeatmap || fallbackOnly) return;
    const controller = new AbortController();
    void fetch(`${getHubHttpUrl()}/api/heatmap?hours=24`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json) return;
        const parsed = HeatmapResponseSchema.safeParse(json);
        if (parsed.success) {
          setHeatmapCells(parsed.data.cells);
          setHeatmapNote(parsed.data.note);
        }
      })
      .catch(() => {
        // Non-blocking
      });
    return () => controller.abort();
  }, [showHeatmap, fallbackOnly]);

  // Fetch selected aircraft trail on demand (never streamed for everyone)
  useEffect(() => {
    setTrailPoints([]);
    if (!selectedHex || fallbackOnly || showReplay) return;

    const controller = new AbortController();
    const loadTrail = () => {
      void fetch(`${getHubHttpUrl()}/api/aircraft/${encodeURIComponent(selectedHex)}/trail`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: unknown) => {
          if (!json) return;
          const parsed = TrailResponseSchema.safeParse(json);
          if (parsed.success) setTrailPoints(parsed.data.points);
        })
        .catch(() => {
          // Ignore abort/transient errors
        });
    };

    loadTrail();
    const interval = window.setInterval(loadTrail, 10_000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [selectedHex, fallbackOnly, showReplay]);

  const filterPredicate = useCallback(
    (ac: Aircraft) => matchesAircraftFilters(ac, filters),
    [filters],
  );

  const allAircraft = useMemo(() => {
    void aircraftRevision;
    return liveInterpolator.getAllAircraft();
  }, [aircraftRevision]);

  const filteredAircraft = useMemo(
    () => allAircraft.filter(filterPredicate),
    [allAircraft, filterPredicate],
  );

  const availableAirlines = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ac of allAircraft) {
      if (ac.airline) counts.set(ac.airline, (counts.get(ac.airline) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [allAircraft]);

  const selectedAircraft = useMemo(() => {
    void aircraftRevision;
    if (!selectedHex) return null;
    return liveInterpolator.getAircraft(selectedHex) ?? null;
  }, [selectedHex, aircraftRevision]);

  const selectedAirport = useMemo(
    () =>
      selectedAirportIata
        ? AIRPORTS.find((a) => a.iata === selectedAirportIata || a.icao === selectedAirportIata) ??
          null
        : null,
    [selectedAirportIata],
  );

  // Preserve last content during exit animation so sheets fade out smoothly
  const lastAircraftRef = useRef<Aircraft | null>(null);
  if (selectedAircraft) lastAircraftRef.current = selectedAircraft;
  const lastAirportRef = useRef<AirportDefinition | null>(null);
  if (selectedAirport) lastAirportRef.current = selectedAirport;

  const filtersPresence = usePresence(showFiltersDrawer);
  const listPresence = usePresence(showList);
  const cardPresence = usePresence(Boolean(selectedAircraft));
  const airportPresence = usePresence(Boolean(selectedAirport && !selectedAircraft));
  const replayPresence = usePresence(showReplay);
  const cmdPresence = usePresence(showCmdPalette, 180);

  const activeFilterCount = countActiveFilters(filters);

  const handleJumpToAircraft = useCallback((hex: string) => {
    setSelectedAirportIata(null);
    setSelectedHex(hex);
    const ac = liveInterpolator.getAircraft(hex);
    if (ac) {
      setCameraTarget({ lon: ac.lon, lat: ac.lat, zoom: 7.2 });
    }
  }, []);

  const handleSelectAirportDot = useCallback((iata: string) => {
    setSelectedHex(null);
    setFollowHex(null);
    setSelectedRoute(null);
    setSelectedAirportIata(iata);
  }, []);

  const handleZoomToAirport = useCallback((ap: AirportDefinition) => {
    setSelectedHex(null);
    setFollowHex(null);
    setSelectedRoute(null);
    setSelectedAirportIata(ap.iata);
    setCameraTarget({ lon: ap.lon, lat: ap.lat, zoom: 8.1 });
  }, []);

  const handleApplyReplayFrame = useCallback((frame: ReplayFrame) => {
    replayInterpolatorRef.current?.applySnapshot(frame.ac, performance.now());
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(DEFAULT_EXPLORE_FILTERS);
  }, []);

  return (
    <>
      <SiteHeader
        connectionMode={connectionMode}
        activeSource={activeSource}
        degraded={degraded}
        demoMode={demoMode}
        statusDetail={lastSuccessAt ? formatAgeSeconds(lastSuccessAt) : undefined}
      />

      <main id="main-content" className="explore-shell">
        <h1 className="sr-only">Blip Live Airspace Explorer</h1>

        {/* Primary instrument toolbar */}
        <div className="explore-toolbar">
          <div className="explore-toolbar-group" style={{ flex: '1 1 320px' }}>
            <div className="explore-search-wrap" style={{ flex: '0 1 240px' }}>
              <Icon name="search" size={16} className="explore-search-icon" />
              <label htmlFor="blip-search-flight" className="sr-only">
                Search by callsign, registration, or airline
              </label>
              <input
                id="blip-search-flight"
                type="search"
                className="explore-input explore-input-with-kbd"
                placeholder="Callsign, reg, airline..."
                value={filters.query}
                onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
              />
              <button
                type="button"
                className="kbd-trigger"
                aria-label="Open quick command palette ⌘K"
                title="Quick search (⌘K or /)"
                onClick={() => setShowCmdPalette(true)}
              >
                ⌘K
              </button>
            </div>

            <SegmentedControl<FlightPhaseFilter>
              ariaLabel="Flight phase filter"
              value={filters.phase}
              onChange={(phase) => setFilters((f) => ({ ...f, phase }))}
              options={[
                { value: 'all', label: 'All' },
                { value: 'airborne', label: 'Airborne' },
                { value: 'ground', label: 'Ground' },
              ]}
            />

            <button
              type="button"
              className={showFiltersDrawer || activeFilterCount > 0 ? 'btn btn-sm' : 'btn btn-ghost btn-sm'}
              onClick={() => {
                setShowFiltersDrawer((v) => !v);
                setShowList(false);
              }}
              aria-expanded={showFiltersDrawer}
            >
              <Icon name="filter" size={15} />
              <span>Filters</span>
              {activeFilterCount > 0 ? (
                <span className="filter-badge mono">{activeFilterCount}</span>
              ) : null}
            </button>

            <span
              className="mono"
              aria-live="polite"
              style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', padding: '0 4px' }}
            >
              <RollingNumber value={filteredAircraft.length} />
              {activeFilterCount > 0 ? ` / ${aircraftCount}` : ''} tracked
            </span>
          </div>

          <div className="explore-toolbar-group">
            <button
              type="button"
              className={showList ? 'btn btn-active btn-sm' : 'btn btn-ghost btn-sm'}
              onClick={() => {
                setShowList((v) => !v);
                setShowFiltersDrawer(false);
              }}
              aria-pressed={showList}
            >
              <Icon name="list" size={15} />
              <span>List</span>
            </button>

            <button
              type="button"
              className={showHeatmap ? 'btn btn-active btn-sm' : 'btn btn-ghost btn-sm'}
              onClick={() => setShowHeatmap((v) => !v)}
              aria-pressed={showHeatmap}
              disabled={fallbackOnly}
              title={fallbackOnly ? 'Corridor heatmap requires hub connection' : 'Toggle 24h corridor heatmap'}
            >
              <Icon name="layers" size={15} />
              <span>Corridors</span>
            </button>

            <button
              type="button"
              className={enable3D ? 'btn btn-active btn-sm' : 'btn btn-ghost btn-sm'}
              onClick={() => setEnable3D((v) => !v)}
              aria-pressed={enable3D}
            >
              <Icon name="cube-3d" size={15} />
              <span>3D</span>
            </button>

            <button
              type="button"
              className={showReplay ? 'btn btn-active btn-sm' : 'btn btn-ghost btn-sm'}
              onClick={() => setShowReplay((v) => !v)}
              aria-pressed={showReplay}
              disabled={fallbackOnly}
            >
              <Icon name="clock" size={15} />
              <span>Replay</span>
            </button>
          </div>
        </div>

        {/* Live Records right now + Emergency squawk display strip */}
        {records.highest || records.fastest || emergencyCount > 0 ? (
          <div className="records-strip" aria-label="Live records right now">
            <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Records now:</span>

            {records.highest ? (
              <button
                type="button"
                className="record-chip"
                onMouseEnter={() => setPulseHex(records.highest?.hex ?? null)}
                onMouseLeave={() => setPulseHex(null)}
                onClick={() => {
                  if (records.highest) handleJumpToAircraft(records.highest.hex);
                }}
              >
                <span>Highest</span>
                <strong className="mono" style={{ color: 'var(--text-primary)' }}>
                  <CallsignBadge
                    callsign={records.highest.callsign}
                    hex={records.highest.hex}
                    size="sm"
                  />
                </strong>
                <span className="mono">{records.highest.value.toLocaleString('en-US')} ft</span>
              </button>
            ) : null}

            {records.fastest ? (
              <button
                type="button"
                className="record-chip"
                onMouseEnter={() => setPulseHex(records.fastest?.hex ?? null)}
                onMouseLeave={() => setPulseHex(null)}
                onClick={() => {
                  if (records.fastest) handleJumpToAircraft(records.fastest.hex);
                }}
              >
                <span>Fastest</span>
                <strong className="mono" style={{ color: 'var(--text-primary)' }}>
                  <CallsignBadge
                    callsign={records.fastest.callsign}
                    hex={records.fastest.hex}
                    size="sm"
                  />
                </strong>
                <span className="mono">{records.fastest.value} kt</span>
              </button>
            ) : null}

            {records.slowestDescent ? (
              <button
                type="button"
                className="record-chip"
                onMouseEnter={() => setPulseHex(records.slowestDescent?.hex ?? null)}
                onMouseLeave={() => setPulseHex(null)}
                onClick={() => {
                  if (records.slowestDescent) handleJumpToAircraft(records.slowestDescent.hex);
                }}
              >
                <span>Gentlest descent</span>
                <strong className="mono" style={{ color: 'var(--text-primary)' }}>
                  <CallsignBadge
                    callsign={records.slowestDescent.callsign}
                    hex={records.slowestDescent.hex}
                    size="sm"
                  />
                </strong>
                <span className="mono">{records.slowestDescent.value} fpm</span>
              </button>
            ) : null}

            {records.longestTracked ? (
              <button
                type="button"
                className="record-chip"
                onMouseEnter={() => setPulseHex(records.longestTracked?.hex ?? null)}
                onMouseLeave={() => setPulseHex(null)}
                onClick={() => {
                  if (records.longestTracked) handleJumpToAircraft(records.longestTracked.hex);
                }}
              >
                <span>Longest tracked</span>
                <strong className="mono" style={{ color: 'var(--text-primary)' }}>
                  <CallsignBadge
                    callsign={records.longestTracked.callsign}
                    hex={records.longestTracked.hex}
                    size="sm"
                  />
                </strong>
                <span className="mono">{records.longestTracked.value} min</span>
              </button>
            ) : null}

            {emergencyCount > 0 ? (
              <span className="status-pill" data-tone="error">
                <span className="status-dot" aria-hidden="true" />
                <span>
                  {emergencyCount} emergency squawk active (7500/7600/7700)
                </span>
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Map stage */}
        <div className="explore-stage">
          <FlightMap
            interpolator={
              showReplay && replayInterpolatorRef.current
                ? replayInterpolatorRef.current
                : liveInterpolator
            }
            initialCenter={[
              initialState.lon ?? 35.5,
              initialState.lat ?? 33.0,
            ]}
            initialZoom={initialState.zoom ?? 4.5}
            cameraTarget={cameraTarget}
            filterPredicate={filterPredicate}
            selectedHex={selectedHex}
            selectedRoute={selectedRoute}
            followHex={followHex}
            pulseHex={pulseHex}
            highlightAirportCode={selectedAirportIata}
            trailPoints={trailPoints}
            showHeatmap={showHeatmap}
            heatmapCells={heatmapCells}
            showTerminator={false}
            enable3D={enable3D}
            showAltitudeLegend={!showReplay}
            activeAltBand={filters.alt}
            onSelectAltBand={(alt: AltitudeBand) => setFilters((f) => ({ ...f, alt }))}
            onSelectAircraft={(hex) => {
              setSelectedAirportIata(null);
              setSelectedHex(hex);
              if (!hex) {
                setFollowHex(null);
                setSelectedRoute(null);
              }
            }}
            onSelectAirport={handleSelectAirportDot}
            onMoveEnd={(v) => {
              viewRef.current = v;
              syncUrl();
            }}
            onCancelFollow={() => setFollowHex(null)}
          />

          {/* Status banners (cold-start fallback, heatmap caveat, empty filters) */}
          <div className="explore-banner-stack">
            {connectionMode === 'fallback' || connectionMode === 'reconnecting' ? (
              <ColdStartBanner
                attempt={coldStartAttempt}
                hasFallbackPositions={hasFallbackPositions}
              />
            ) : null}

            {connectionMode === 'offline' ? (
              <DataState
                icon="wifi-off"
                tone="error"
                title="Live ADS-B feeds temporarily unavailable"
                description="Both the WebSocket hub and CDN fallback sources could not be reached. Blip never fabricates aircraft; retry once network connectivity resumes."
              />
            ) : null}

            {showHeatmap && heatmapNote ? (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'rgba(15, 20, 27, 0.92)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: '0.8125rem',
                  color: 'var(--text-secondary)',
                }}
              >
                {heatmapNote}
              </div>
            ) : null}

            {aircraftCount > 0 && filteredAircraft.length === 0 && !showList ? (
              <DataState
                icon="filter"
                title="No aircraft match your current filters"
                description={`${aircraftCount} aircraft are live in the region, but none match your active filter criteria.`}
                action={
                  <button type="button" className="btn btn-sm" onClick={handleResetFilters}>
                    Reset filters
                  </button>
                }
              />
            ) : null}
          </div>

          {/* Filters drawer */}
          {filtersPresence.shouldRender ? (
            <Sheet
              title="Filter airspace"
              subtitle="State syncs to the page URL for sharing"
              onClose={() => setShowFiltersDrawer(false)}
              className="explore-filter-drawer"
              presenceState={filtersPresence.state}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <label
                    htmlFor="blip-filter-alt"
                    style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--text-secondary)', marginBottom: 6 }}
                  >
                    Altitude band
                  </label>
                  <select
                    id="blip-filter-alt"
                    className="explore-select"
                    style={{ width: '100%' }}
                    value={filters.alt}
                    onChange={(e) =>
                      setFilters((f) => ({ ...f, alt: e.target.value as AltitudeBand }))
                    }
                  >
                    <option value="all">All altitudes</option>
                    {ALTITUDE_BANDS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label} ({b.rangeText})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="blip-filter-airline"
                    style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--text-secondary)', marginBottom: 6 }}
                  >
                    Airline
                  </label>
                  <select
                    id="blip-filter-airline"
                    className="explore-select"
                    style={{ width: '100%' }}
                    value={filters.airline}
                    onChange={(e) => setFilters((f) => ({ ...f, airline: e.target.value }))}
                  >
                    <option value="">All airlines</option>
                    {availableAirlines.map((a) => (
                      <option key={a.name} value={a.name}>
                        {a.name} ({a.count})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="blip-filter-cat"
                    style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--text-secondary)', marginBottom: 6 }}
                  >
                    Emitter category
                  </label>
                  <select
                    id="blip-filter-cat"
                    className="explore-select"
                    style={{ width: '100%' }}
                    value={filters.category}
                    onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {activeFilterCount > 0 ? (
                  <button type="button" className="btn btn-sm" onClick={handleResetFilters}>
                    <Icon name="reset" size={14} />
                    Reset all filters ({activeFilterCount})
                  </button>
                ) : null}
              </div>
            </Sheet>
          ) : null}

          {/* Accessible aircraft list */}
          {listPresence.shouldRender ? (
            <AircraftListView
              aircraft={filteredAircraft}
              selectedHex={selectedHex}
              hasActiveFilters={activeFilterCount > 0}
              presenceState={listPresence.state}
              onResetFilters={handleResetFilters}
              onSelectAircraft={(hex) => handleJumpToAircraft(hex)}
              onClose={() => setShowList(false)}
            />
          ) : null}

          {/* Selected aircraft detail card / mobile bottom sheet */}
          {cardPresence.shouldRender && (selectedAircraft ?? lastAircraftRef.current) ? (
            <AircraftCard
              aircraft={(selectedAircraft ?? lastAircraftRef.current) as Aircraft}
              fallbackOnly={fallbackOnly}
              trailPoints={trailPoints}
              isFollowing={followHex === (selectedAircraft ?? lastAircraftRef.current)?.hex}
              presenceState={cardPresence.state}
              onRouteResolved={setSelectedRoute}
              onToggleFollow={() => {
                const hex = (selectedAircraft ?? lastAircraftRef.current)?.hex;
                if (!hex) return;
                setFollowHex((prev) => (prev === hex ? null : hex));
              }}
              onClose={() => {
                setSelectedHex(null);
                setFollowHex(null);
                setSelectedRoute(null);
              }}
            />
          ) : null}

          {/* Clicked airport quick-card popover */}
          {airportPresence.shouldRender && (selectedAirport ?? lastAirportRef.current) ? (
            <AirportQuickCard
              airport={(selectedAirport ?? lastAirportRef.current) as AirportDefinition}
              summary={
                airportSummaries.find(
                  (s) => s.icao === (selectedAirport ?? lastAirportRef.current)?.icao,
                ) ?? null
              }
              fallbackOnly={fallbackOnly}
              presenceState={airportPresence.state}
              onZoomToHub={handleZoomToAirport}
              onClose={() => setSelectedAirportIata(null)}
            />
          ) : null}

          {/* 30-minute Replay Scrubber */}
          {replayPresence.shouldRender ? (
            <ReplayBar
              fallbackOnly={fallbackOnly}
              presenceState={replayPresence.state}
              onApplyFrame={handleApplyReplayFrame}
              onExitReplay={() => setShowReplay(false)}
            />
          ) : null}

          {/* Lazy-loaded ⌘K Command Palette */}
          {cmdPresence.shouldRender ? (
            <CommandPalette
              presenceState={cmdPresence.state}
              aircraft={allAircraft}
              onSelectAircraft={(ac) => handleJumpToAircraft(ac.hex)}
              onSelectAirport={handleZoomToAirport}
              onClose={() => setShowCmdPalette(false)}
            />
          ) : null}
        </div>
      </main>
    </>
  );
}
