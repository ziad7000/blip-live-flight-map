'use client';

import {
  AirportStatsResponseSchema,
  type AirportDefinition,
  type AirportStatsResponse,
  type AirportSummary,
} from '@blip/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { RollingNumber } from '@/components/ui/RollingNumber';
import { Sheet } from '@/components/ui/Sheet';
import { getHubHttpUrl } from '@/lib/env';

interface AirportQuickCardProps {
  readonly airport: AirportDefinition;
  readonly summary: AirportSummary | null;
  readonly fallbackOnly: boolean;
  readonly presenceState?: 'entering' | 'open' | 'exiting';
  readonly onZoomToHub: (ap: AirportDefinition) => void;
  readonly onClose: () => void;
}

/**
 * Compact animated popover shown when clicking any airport dot on /explore.
 * Displays real approaching count, observed 24h movements, receiver coverage note,
 * and 1-click navigation to /airport/[icao].
 */
export function AirportQuickCard({
  airport,
  summary,
  fallbackOnly,
  presenceState = 'open',
  onZoomToHub,
  onClose,
}: AirportQuickCardProps) {
  const [stats, setStats] = useState<AirportStatsResponse | null>(null);

  useEffect(() => {
    setStats(null);
    if (fallbackOnly) return;
    const controller = new AbortController();
    void fetch(`${getHubHttpUrl()}/api/airports/${airport.iata}/stats?hours=24`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!json) return;
        const parsed = AirportStatsResponseSchema.safeParse(json);
        if (parsed.success) setStats(parsed.data);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => controller.abort();
  }, [airport.iata, fallbackOnly]);

  const movements24h = stats
    ? stats.hourly.reduce((sum, b) => sum + b.arrivals + b.departures, 0)
    : summary
      ? summary.arrivalsLastHour + summary.departuresLastHour
      : 0;
  const approachingCount = stats?.approachingNow.length ?? summary?.approachingCount ?? 0;

  return (
    <Sheet
      title={`${airport.name} (${airport.iata})`}
      subtitle={`${airport.icao} · ${airport.city}, ${airport.country} · ${airport.elevationFt} ft`}
      onClose={onClose}
      className="explore-inspector-sheet"
      presenceState={presenceState}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--bg-surface-2)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            <RollingNumber value={approachingCount} />
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            Approaching now
          </div>
        </div>
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: 'var(--bg-surface-2)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            <RollingNumber value={movements24h} />
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            {stats ? 'Observed moves (24h)' : 'Observed moves (1h)'}
          </div>
        </div>
      </div>

      <div
        style={{
          padding: '10px 12px',
          borderRadius: 'var(--radius-sm)',
          backgroundColor:
            airport.coverageQuality === 'limited-low-alt'
              ? 'var(--accent-soft)'
              : 'var(--bg-surface-2)',
          border:
            airport.coverageQuality === 'limited-low-alt'
              ? '1px solid var(--accent-border)'
              : '1px solid var(--border-subtle)',
          fontSize: '0.8125rem',
          color: 'var(--text-secondary)',
          marginBottom: 14,
        }}
      >
        <strong style={{ color: 'var(--text-primary)' }}>
          Coverage ({airport.coverageQuality}):{' '}
        </strong>
        {airport.coverageNote}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Link href={`/airport/${airport.iata}`} className="btn btn-primary btn-sm" style={{ flex: 1 }}>
          Open {airport.iata} board
          <Icon name="arrow-up-right" size={14} />
        </Link>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onZoomToHub(airport)}
        >
          <Icon name="crosshair" size={14} />
          Radar rings
        </button>
      </div>
    </Sheet>
  );
}
