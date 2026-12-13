'use client';

import type { Aircraft } from '@blip/shared';
import { useMemo, useState } from 'react';
import { CallsignBadge } from '@/components/ui/CallsignBadge';
import { DataState } from '@/components/ui/DataState';
import { Sheet } from '@/components/ui/Sheet';
import { formatAltitudeCompact, formatSpeed } from '@/lib/format';

type SortKey = 'callsign' | 'altitude' | 'speed';

interface AircraftListViewProps {
  readonly aircraft: readonly Aircraft[];
  readonly selectedHex: string | null;
  readonly hasActiveFilters: boolean;
  readonly presenceState?: 'entering' | 'open' | 'exiting';
  readonly onResetFilters: () => void;
  readonly onSelectAircraft: (hex: string) => void;
  readonly onClose: () => void;
}

/**
 * Keyboard-navigable, screen-reader accessible live aircraft list offering
 * complete selection parity with the WebGL radar canvas.
 */
export function AircraftListView({
  aircraft,
  selectedHex,
  hasActiveFilters,
  presenceState = 'open',
  onResetFilters,
  onSelectAircraft,
  onClose,
}: AircraftListViewProps) {
  const [sortBy, setSortBy] = useState<SortKey>('altitude');

  const sorted = useMemo(() => {
    const copy = [...aircraft];
    copy.sort((a, b) => {
      if (sortBy === 'callsign') {
        return (a.callsign || a.hex).localeCompare(b.callsign || b.hex);
      }
      if (sortBy === 'speed') {
        return (b.groundSpeedKt ?? -1) - (a.groundSpeedKt ?? -1);
      }
      return (b.altBaroFt ?? -1) - (a.altBaroFt ?? -1);
    });
    return copy.slice(0, 150);
  }, [aircraft, sortBy]);

  return (
    <Sheet
      title={`Visible aircraft (${aircraft.length})`}
      subtitle="Keyboard-accessible flight list"
      onClose={onClose}
      className="explore-list-sheet"
      presenceState={presenceState}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 12,
        }}
      >
        <label
          htmlFor="blip-list-sort"
          style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}
        >
          Sort by
        </label>
        <select
          id="blip-list-sort"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortKey)}
          className="explore-select"
        >
          <option value="altitude">Highest altitude</option>
          <option value="speed">Fastest ground speed</option>
          <option value="callsign">Callsign (A-Z)</option>
        </select>
      </div>

      {sorted.length === 0 ? (
        <DataState
          icon="filter"
          title="No aircraft match these filters"
          description="Try broadening the altitude band, clearing the airline filter, or searching another callsign."
          action={
            hasActiveFilters ? (
              <button type="button" className="btn btn-sm" onClick={onResetFilters}>
                Reset all filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          {sorted.map((ac) => {
            const isSelected = ac.hex === selectedHex;
            return (
              <li key={ac.hex}>
                <button
                  type="button"
                  onClick={() => onSelectAircraft(ac.hex)}
                  aria-pressed={isSelected}
                  className="aircraft-list-row"
                  data-selected={isSelected ? 'true' : 'false'}
                >
                  <div style={{ minWidth: 0, textAlign: 'left' }}>
                    <div className="mono" style={{ fontWeight: 600, fontSize: '0.875rem' }}>
                      <CallsignBadge
                        callsign={ac.callsign}
                        hex={ac.hex}
                        airline={ac.airline}
                        registration={ac.registration}
                        size="sm"
                      />
                    </div>
                    <div
                      style={{
                        fontSize: '0.75rem',
                        color: 'var(--text-secondary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ac.airline || ac.typeCode || 'Unknown airline'}
                      {ac.originIata && ac.destIata ? ` · ${ac.originIata}→${ac.destIata}` : ''}
                    </div>
                  </div>
                  <div className="mono" style={{ textAlign: 'right', fontSize: '0.8125rem', flexShrink: 0 }}>
                    <div>{formatAltitudeCompact(ac.altBaroFt, ac.onGround)}</div>
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                      {formatSpeed(ac.groundSpeedKt)}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
