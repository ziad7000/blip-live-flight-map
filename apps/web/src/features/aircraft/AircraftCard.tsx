'use client';

import {
  AircraftDetailResponseSchema,
  EMERGENCY_SQUAWKS,
  type Aircraft,
  type AircraftDetailResponse,
} from '@blip/shared';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Sheet } from '@/components/ui/Sheet';
import { getHubHttpUrl } from '@/lib/env';
import {
  formatAgeSeconds,
  formatAltitude,
  formatHeading,
  formatSpeed,
  formatVertRate,
} from '@/lib/format';

interface AircraftCardProps {
  readonly aircraft: Aircraft;
  readonly fallbackOnly: boolean;
  readonly trailPointCount: number;
  readonly isFollowing: boolean;
  readonly onToggleFollow: () => void;
  readonly onClose: () => void;
}

export function AircraftCard({
  aircraft,
  fallbackOnly,
  trailPointCount,
  isFollowing,
  onToggleFollow,
  onClose,
}: AircraftCardProps) {
  const [detail, setDetail] = useState<AircraftDetailResponse | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDetail(null);
    if (fallbackOnly) return;

    const controller = new AbortController();
    void fetch(`${getHubHttpUrl()}/api/aircraft/${encodeURIComponent(aircraft.hex)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json) return;
        const parsed = AircraftDetailResponseSchema.safeParse(json);
        if (parsed.success) setDetail(parsed.data);
      })
      .catch(() => {
        // Detail enrichment is best-effort
      });

    return () => controller.abort();
  }, [aircraft.hex, fallbackOnly]);

  const route = detail?.route ?? null;
  const originIata = route?.originIata ?? aircraft.originIata;
  const destIata = route?.destIata ?? aircraft.destIata;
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
      subtitle={[aircraft.airline || 'Unknown operator', aircraft.typeCode, aircraft.registration]
        .filter(Boolean)
        .join(' · ')}
      onClose={onClose}
      className="explore-inspector-sheet"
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

      {/* Route banner */}
      <div
        style={{
          padding: '12px 14px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor: 'var(--bg-surface-2)',
          border: '1px solid var(--border-subtle)',
          marginBottom: 14,
        }}
      >
        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 4 }}>
          Route
        </div>
        {originIata || destIata ? (
          <div>
            <div
              className="mono"
              style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text-primary)' }}
            >
              {originIata || '???'} → {destIata || '???'}
            </div>
            {route?.originCity || route?.destCity ? (
              <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                {[route.originCity, route.destCity].filter(Boolean).join(' to ')}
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
          {fallbackOnly ? 'Trail off' : `${trailPointCount} trail pts`}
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
        <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyShare}>
          {copied ? 'Link copied' : 'Share link'}
        </button>
      </div>
    </Sheet>
  );
}
