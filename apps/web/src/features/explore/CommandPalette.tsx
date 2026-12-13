'use client';

import { AIRPORTS, type Aircraft, type AirportDefinition } from '@blip/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CallsignBadge } from '@/components/ui/CallsignBadge';
import { Icon } from '@/components/ui/Icon';
import { formatAltitudeCompact, formatSpeed } from '@/lib/format';

interface CommandPaletteProps {
  readonly presenceState: 'entering' | 'open' | 'exiting';
  readonly aircraft: readonly Aircraft[];
  readonly onSelectAircraft: (ac: Aircraft) => void;
  readonly onSelectAirport: (ap: AirportDefinition) => void;
  readonly onClose: () => void;
}

type CommandResult =
  | { readonly kind: 'airport'; readonly id: string; readonly airport: AirportDefinition }
  | { readonly kind: 'aircraft'; readonly id: string; readonly aircraft: Aircraft };

const ITEM_HEIGHT_PX = 50;

/**
 * Lazy-loaded glass-obsidian keyboard command palette (⌘K / /) searching live
 * aircraft and all 13 regional airports with an animated sliding active highlight.
 */
export function CommandPalette({
  presenceState,
  aircraft,
  onSelectAircraft,
  onSelectAirport,
  onClose,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo<CommandResult[]>(() => {
    const q = query.trim().toUpperCase();
    const out: CommandResult[] = [];

    const matchedAirports = AIRPORTS.filter((ap) => {
      if (!q) return ap.featured;
      return (
        ap.iata.toUpperCase().includes(q) ||
        ap.icao.toUpperCase().includes(q) ||
        ap.name.toUpperCase().includes(q) ||
        ap.city.toUpperCase().includes(q) ||
        ap.country.toUpperCase().includes(q)
      );
    }).slice(0, q ? 5 : 4);

    for (const ap of matchedAirports) {
      out.push({ kind: 'airport', id: `ap-${ap.icao}`, airport: ap });
    }

    const matchedFlights = aircraft
      .filter((ac) => {
        if (!q) return !ac.onGround && Boolean(ac.callsign);
        return (
          (ac.callsign ?? '').toUpperCase().includes(q) ||
          (ac.registration ?? '').toUpperCase().includes(q) ||
          (ac.airline ?? '').toUpperCase().includes(q) ||
          (ac.originIata ?? '').toUpperCase().includes(q) ||
          (ac.destIata ?? '').toUpperCase().includes(q) ||
          ac.hex.toUpperCase().includes(q)
        );
      })
      .sort((a, b) => (b.altBaroFt ?? -1) - (a.altBaroFt ?? -1))
      .slice(0, q ? 8 : 6);

    for (const ac of matchedFlights) {
      out.push({ kind: 'aircraft', id: `ac-${ac.hex}`, aircraft: ac });
    }

    return out;
  }, [aircraft, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, results.length]);

  const commitSelection = (item: CommandResult | undefined) => {
    if (!item) return;
    if (item.kind === 'airport') {
      onSelectAirport(item.airport);
    } else {
      onSelectAircraft(item.aircraft);
    }
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length === 0 ? 0 : (prev - 1 + results.length) % results.length,
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        commitSelection(results[activeIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div
      className="cmd-backdrop"
      data-state={presenceState}
      role="dialog"
      aria-modal="true"
      aria-label="Quick flight and airport search"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmd-modal" data-state={presenceState}>
        <div className="cmd-input-row">
          <Icon name="search" size={17} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="search"
            className="cmd-input"
            placeholder="Jump to callsign, airline, route (ZRH, IST), or airport..."
            aria-label="Search live flights and airports"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="kbd-chip">ESC</kbd>
        </div>

        <div className="cmd-results" role="listbox" aria-label="Search results">
          {results.length === 0 ? (
            <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
              No live aircraft or tracked airports match “{query}”.
            </div>
          ) : (
            <div className="cmd-list-inner">
              <div
                className="cmd-active-slider"
                aria-hidden="true"
                style={{
                  height: ITEM_HEIGHT_PX,
                  transform: `translate3d(0, ${activeIndex * ITEM_HEIGHT_PX}px, 0)`,
                }}
              />
              {results.map((item, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className="cmd-item"
                    style={{ height: ITEM_HEIGHT_PX }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => commitSelection(item)}
                  >
                    {item.kind === 'airport' ? (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <span className="cmd-kind-badge mono">{item.airport.iata}</span>
                          <div style={{ minWidth: 0, textAlign: 'left' }}>
                            <div
                              style={{
                                fontSize: '0.875rem',
                                fontWeight: 500,
                                color: 'var(--text-primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.airport.name}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                              {item.airport.city}, {item.airport.country} · {item.airport.icao}
                            </div>
                          </div>
                        </div>
                        <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                          Airport
                        </span>
                      </>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <Icon name="plane" size={15} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <div style={{ minWidth: 0, textAlign: 'left' }}>
                            <div
                              className="mono"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                fontSize: '0.875rem',
                                fontWeight: 600,
                                color: 'var(--text-primary)',
                              }}
                            >
                              <CallsignBadge
                                callsign={item.aircraft.callsign}
                                hex={item.aircraft.hex}
                                airline={item.aircraft.airline}
                                registration={item.aircraft.registration}
                                size="sm"
                              />
                              {item.aircraft.originIata || item.aircraft.destIata ? (
                                <span style={{ color: 'var(--accent)', fontWeight: 500 }}>
                                  {item.aircraft.originIata || '?'}→{item.aircraft.destIata || '?'}
                                </span>
                              ) : null}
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
                              {[item.aircraft.airline || 'Unknown operator', item.aircraft.typeCode, item.aircraft.registration]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                        </div>
                        <div className="mono" style={{ textAlign: 'right', fontSize: '0.78rem', color: 'var(--text-secondary)', flexShrink: 0 }}>
                          <div>{formatAltitudeCompact(item.aircraft.altBaroFt, item.aircraft.onGround)}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            {formatSpeed(item.aircraft.groundSpeedKt)}
                          </div>
                        </div>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="cmd-footer">
          <span>
            <kbd className="kbd-chip">↑</kbd> <kbd className="kbd-chip">↓</kbd> navigate
          </span>
          <span>
            <kbd className="kbd-chip">↵</kbd> fly to target
          </span>
          <span>
            <kbd className="kbd-chip">ESC</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
