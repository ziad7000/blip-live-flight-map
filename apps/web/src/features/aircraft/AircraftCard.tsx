'use client';

import {
  AircraftDetailResponseSchema,
  clamp,
  EMERGENCY_SQUAWKS,
  haversineNm,
  type Aircraft,
  type AircraftDetailResponse,
  type TrailPoint,
} from '@blip/shared';
import { useEffect, useMemo, useState } from 'react';
import { CallsignBadge } from '@/components/ui/CallsignBadge';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import type { SelectedRouteOverlay } from '@/features/map/FlightMap';
import { lookupWorldAirportCoords } from '@/features/map/world-airports';
import { getHubHttpUrl } from '@/lib/env';
import {
  altitudeToRgb,
  formatAgeSeconds,
  formatAltitude,
  formatAltitudeCompact,
  formatHeading,
  formatSpeed,
  formatVertRate,
} from '@/lib/format';

interface AircraftCardProps {
  readonly aircraft: Aircraft;
  readonly fallbackOnly: boolean;
  readonly trailPoints: readonly TrailPoint[];
  readonly isFollowing: boolean;
  readonly presenceState?: 'entering' | 'open' | 'exiting';
  readonly onRouteResolved?: (route: SelectedRouteOverlay | null) => void;
  readonly onToggleFollow: () => void;
  readonly onClose: () => void;
}

function formatRemainingDuration(hours: number): string {
  const totalMin = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `~${m}m left`;
  return `~${h}h ${m.toString().padStart(2, '0')}m left`;
}

function AltitudeSparkline({
  hex,
  trailPoints,
}: {
  readonly hex: string;
  readonly trailPoints: readonly TrailPoint[];
}) {
  const valid = useMemo(
    () => trailPoints.filter((p): p is TrailPoint & { altFt: number } => p.altFt !== null),
    [trailPoints],
  );

  if (valid.length < 2) return null;

  const width = 308;
  const height = 74;
  const padL = 8;
  const padR = 12;
  const padT = 12;
  const padB = 18;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const alts = valid.map((p) => p.altFt);
  const minAlt = Math.min(...alts);
  const maxAlt = Math.max(...alts);
  const span = Math.max(1000, maxAlt - minAlt);
  const domainMin = Math.max(0, minAlt - span * 0.12);
  const domainMax = maxAlt + span * 0.12;
  const domainSpan = Math.max(1, domainMax - domainMin);

  const coords = valid.map((p, i) => {
    const x = padL + (i / (valid.length - 1)) * plotW;
    const y = padT + plotH - ((p.altFt - domainMin) / domainSpan) * plotH;
    return { x, y, altFt: p.altFt };
  });

  const lineD = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ');
  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaD =
    first && last
      ? `${lineD} L${last.x.toFixed(1)},${(padT + plotH).toFixed(1)} L${first.x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  const [r, g, b] = altitudeToRgb(last?.altFt ?? null, false, false);
  const strokeColor = `rgb(${r}, ${g}, ${b})`;

  return (
    <div
      style={{
        padding: '10px 12px 8px',
        borderRadius: 'var(--radius-sm)',
        backgroundColor: 'var(--bg-surface-2)',
        border: '1px solid var(--border-subtle)',
        marginBottom: 14,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '0.72rem',
          color: 'var(--text-muted)',
          marginBottom: 4,
        }}
      >
        <span>Observed altitude profile</span>
        <span className="mono" style={{ color: 'var(--text-secondary)' }}>
          {formatAltitudeCompact(minAlt, false)} – {formatAltitudeCompact(maxAlt, false)}
        </span>
      </div>
      <svg
        key={`spark-${hex}-${valid.length > 2 ? 'ready' : 'init'}`}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Observed altitude sparkline ranging from ${formatAltitudeCompact(minAlt, false)} to ${formatAltitudeCompact(maxAlt, false)}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        <defs>
          <linearGradient id={`alt-fill-${hex}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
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
        {areaD ? <path d={areaD} fill={`url(#alt-fill-${hex})`} /> : null}
        <path
          d={lineD}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="svg-draw-line"
          style={{ ['--stroke-len' as string]: '420' }}
        />
        {last ? (
          <g>
            <circle
              cx={last.x}
              cy={last.y}
              r="5"
              fill={strokeColor}
              opacity="0.4"
              className="svg-live-pulse"
            />
            <circle cx={last.x} cy={last.y} r="3" fill={strokeColor} />
          </g>
        ) : null}
        <text
          x={padL}
          y={height - 3}
          fill="#78899d"
          fontSize="9"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {valid.length} pts
        </text>
        <text
          x={width - padR}
          y={height - 3}
          textAnchor="end"
          fill="#eef2f6"
          fontSize="9"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          Now {formatAltitudeCompact(last?.altFt ?? null, false)}
        </text>
      </svg>
    </div>
  );
}

export function AircraftCard({
  aircraft,
  fallbackOnly,
  trailPoints,
  isFollowing,
  presenceState = 'open',
  onRouteResolved,
  onToggleFollow,
  onClose,
}: AircraftCardProps) {
  const [detail, setDetail] = useState<AircraftDetailResponse | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDetail(null);
    onRouteResolved?.(null);
    if (fallbackOnly) return;

    const controller = new AbortController();
    void fetch(`${getHubHttpUrl()}/api/aircraft/${encodeURIComponent(aircraft.hex)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json) return;
        const parsed = AircraftDetailResponseSchema.safeParse(json);
        if (parsed.success) {
          setDetail(parsed.data);
          if (parsed.data.route) {
            onRouteResolved?.({
              originIata: parsed.data.route.originIata,
              originLat: parsed.data.route.originLat ?? null,
              originLon: parsed.data.route.originLon ?? null,
              destIata: parsed.data.route.destIata,
              destLat: parsed.data.route.destLat ?? null,
              destLon: parsed.data.route.destLon ?? null,
            });
          }
        }
      })
      .catch(() => {
        // Detail enrichment is best-effort
      });

    return () => controller.abort();
  }, [aircraft.hex, fallbackOnly, onRouteResolved]);

  const route = detail?.route ?? null;
  const originIata = route?.originIata ?? aircraft.originIata;
  const destIata = route?.destIata ?? aircraft.destIata;

  // Real great-circle route progress & ETA remaining
  const routeProgress = useMemo(() => {
    const oLat =
      route?.originLat ??
      aircraft.originLat ??
      lookupWorldAirportCoords(originIata)?.[0] ??
      null;
    const oLon =
      route?.originLon ??
      aircraft.originLon ??
      lookupWorldAirportCoords(originIata)?.[1] ??
      null;
    const dLat =
      route?.destLat ??
      aircraft.destLat ??
      lookupWorldAirportCoords(destIata)?.[0] ??
      null;
    const dLon =
      route?.destLon ??
      aircraft.destLon ??
      lookupWorldAirportCoords(destIata)?.[1] ??
      null;

    if (oLat === null || oLon === null || dLat === null || dLon === null) return null;
    const totalNm = haversineNm(oLat, oLon, dLat, dLon);
    if (totalNm < 20) return null;
    const remainingNm = haversineNm(aircraft.lat, aircraft.lon, dLat, dLon);
    const flownNm = Math.max(0, totalNm - remainingNm);
    const pct = clamp(Math.round((flownNm / totalNm) * 100), 1, 99);
    const gs = aircraft.groundSpeedKt;
    const etaText =
      !aircraft.onGround && gs !== null && gs >= 80
        ? formatRemainingDuration(remainingNm / gs)
        : null;

    return {
      totalNm: Math.round(totalNm),
      flownNm: Math.round(flownNm),
      remainingNm: Math.round(remainingNm),
      pct,
      etaText,
    };
  }, [aircraft, destIata, originIata, route]);

  const sq = aircraft.squawk;
  const emergencyLabel =
    detail?.emergencyLabel ?? (sq && sq in EMERGENCY_SQUAWKS ? EMERGENCY_SQUAWKS[sq] : null);
  const ageSec = Math.max(0, Math.round((Date.now() - aircraft.ts) / 1000));
  const isStale = ageSec > 18;

  const handleCopyShare = () => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <Sheet
      title={aircraft.callsign || aircraft.hex}
      titleNode={
        <CallsignBadge
          callsign={aircraft.callsign}
          hex={aircraft.hex}
          airline={aircraft.airline}
          registration={aircraft.registration}
          size="lg"
        />
      }
      subtitle={[aircraft.airline || 'Unknown operator', aircraft.typeCode, aircraft.registration]
        .filter(Boolean)
        .join(' · ')}
      onClose={onClose}
      className="explore-inspector-sheet"
      presenceState={presenceState}
    >
      {emergencyLabel ? (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 12px',
            marginBottom: 14,
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--status-emergency-soft)',
            border: '1px solid rgba(232, 93, 93, 0.48)',
            color: 'var(--text-primary)',
            fontSize: '0.875rem',
          }}
        >
          <Icon name="alert" size={16} style={{ color: 'var(--status-emergency)', flexShrink: 0 }} />
          <span>
            <strong className="mono">Squawk {aircraft.squawk}</strong>: {emergencyLabel} (display only)
          </span>
        </div>
      ) : null}

      {/* Route banner + animated great-circle progress bar */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor: 'var(--bg-surface-2)',
          border: '1px solid var(--border-subtle)',
          marginBottom: 14,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '0.75rem',
            color: 'var(--text-muted)',
            marginBottom: 4,
          }}
        >
          <span>Route</span>
          {routeProgress ? (
            <span className="mono" style={{ color: 'var(--accent)' }}>
              {routeProgress.pct}%{routeProgress.etaText ? ` · ${routeProgress.etaText}` : ''}
            </span>
          ) : null}
        </div>
        {originIata || destIata ? (
          <div>
            <div
              className="mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: '1.15rem',
                fontWeight: 600,
                color: 'var(--text-primary)',
              }}
            >
              <span>{originIata || '???'}</span>
              {routeProgress ? (
                <div className="route-progress-track" aria-hidden="true">
                  <div
                    className="route-progress-fill"
                    style={{ transform: `scaleX(${routeProgress.pct / 100})` }}
                  />
                  <span
                    className="route-progress-plane"
                    style={{ left: `${routeProgress.pct}%` }}
                  >
                    <Icon name="plane" size={13} style={{ transform: 'rotate(90deg)' }} />
                  </span>
                </div>
              ) : (
                <span style={{ color: 'var(--text-muted)', fontSize: '0.95rem' }}>→</span>
              )}
              <span>{destIata || '???'}</span>
            </div>

            {route?.originCity || route?.destCity ? (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '0.78rem',
                  color: 'var(--text-secondary)',
                  marginTop: 4,
                  gap: 8,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {[route.originCity, route.destCity].filter(Boolean).join(' to ')}
                </span>
                {routeProgress ? (
                  <span className="mono" style={{ color: 'var(--text-muted)', flexShrink: 0 }}>
                    {routeProgress.remainingNm.toLocaleString('en-US')} NM left
                  </span>
                ) : null}
              </div>
            ) : routeProgress ? (
              <div
                className="mono"
                style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}
              >
                {routeProgress.flownNm.toLocaleString('en-US')} /{' '}
                {routeProgress.totalNm.toLocaleString('en-US')} NM
              </div>
            ) : null}
          </div>
        ) : (
          <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
            Route unknown{' '}
            <span style={{ color: 'var(--text-muted)' }}>
              {fallbackOnly
                ? '(enrichment paused during CDN fallback)'
                : '(ADS-B does not broadcast routes; adsbdb lookup pending or unavailable)'}
            </span>
          </div>
        )}
      </div>

      {/* Self-drawing SVG altitude profile sparkline */}
      <AltitudeSparkline hex={aircraft.hex} trailPoints={trailPoints} />

      {/* Primary telemetry grid */}
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '12px 14px',
          margin: '0 0 16px',
        }}
      >
        <div>
          <dt style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Altitude (baro)</dt>
          <dd className="mono" style={{ margin: '2px 0 0', fontSize: '0.95rem', fontWeight: 500 }}>
            {formatAltitude(aircraft.altBaroFt, aircraft.onGround)}
          </dd>
        </div>
        <div>
          <dt style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Ground speed</dt>
          <dd className="mono" style={{ margin: '2px 0 0', fontSize: '0.95rem', fontWeight: 500 }}>
            {formatSpeed(aircraft.groundSpeedKt)}
          </dd>
        </div>
        <div>
          <dt style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Track</dt>
          <dd className="mono" style={{ margin: '2px 0 0', fontSize: '0.95rem', fontWeight: 500 }}>
            {formatHeading(aircraft.trackDeg)}
          </dd>
        </div>
        <div>
          <dt style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Vertical rate</dt>
          <dd className="mono" style={{ margin: '2px 0 0', fontSize: '0.95rem', fontWeight: 500 }}>
            {formatVertRate(aircraft.vertRateFpm)}
          </dd>
        </div>
        <div>
          <dt style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Squawk / ICAO hex</dt>
          <dd className="mono" style={{ margin: '2px 0 0', fontSize: '0.875rem' }}>
            {aircraft.squawk || 'N/A'} · {aircraft.hex}
          </dd>
        </div>
        <div>
          <dt style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Position age</dt>
          <dd
            className="mono"
            style={{
              margin: '2px 0 0',
              fontSize: '0.875rem',
              color: isStale ? 'var(--status-warn)' : 'var(--text-primary)',
            }}
          >
            {formatAgeSeconds(aircraft.ts)}
            {isStale ? ' (stale)' : ''}
          </dd>
        </div>
      </dl>

      <div
        style={{
          fontSize: '0.8125rem',
          color: 'var(--text-secondary)',
          paddingTop: 10,
          borderTop: '1px solid var(--border-subtle)',
          marginBottom: 14,
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span>
          Coordinates:{' '}
          <span className="mono">
            {aircraft.lat.toFixed(3)}°, {aircraft.lon.toFixed(3)}°
          </span>
        </span>
        <span className="mono">
          {fallbackOnly ? 'Trail off' : `${trailPoints.length} trail pts`}
        </span>
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={isFollowing ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
          onClick={onToggleFollow}
          aria-pressed={isFollowing}
          style={{ flex: 1 }}
        >
          <Icon name="crosshair" size={15} />
          {isFollowing ? 'Following flight' : 'Follow flight'}
        </button>
        <button
          type="button"
          className={copied ? 'btn btn-active btn-sm' : 'btn btn-ghost btn-sm'}
          onClick={handleCopyShare}
        >
          <span className="morph-icon-wrap" aria-hidden="true">
            <Icon name={copied ? 'check' : 'arrow-up-right'} size={14} />
          </span>
          <span>{copied ? 'Copied' : 'Share link'}</span>
        </button>
      </div>
    </Sheet>
  );
}
