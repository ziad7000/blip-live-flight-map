'use client';

import type { HourlyBucket } from '@blip/shared';

interface HourlyActivityChartProps {
  readonly buckets: readonly HourlyBucket[];
  readonly airportIata: string;
}

/**
 * Custom zero-library SVG hourly arrivals & departures chart matched to Blip's
 * Marine Obsidian & Signal Amber palette. Renders diagonal hatching behind low-coverage
 * hours so hub sleep or receiver gaps are never mistaken for zero flights.
 */
export function HourlyActivityChart({ buckets, airportIata }: HourlyActivityChartProps) {
  const slice = buckets.slice(-24);
  if (slice.length === 0) {
    return (
      <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', padding: '12px 0' }}>
        Hourly buckets will populate as the hub records observed traffic.
      </div>
    );
  }

  const width = 620;
  const height = 180;
  const padL = 34;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = Math.max(
    4,
    ...slice.map((b) => Math.max(b.arrivals, b.departures)),
  );
  const slotW = plotW / slice.length;
  const barW = Math.max(3, Math.min(10, (slotW - 4) / 2));

  const gridTicks = [0, Math.ceil(maxVal / 2), maxVal];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 8,
          fontSize: '0.8125rem',
          color: 'var(--text-secondary)',
        }}
      >
        <span>Observed movements per UTC hour at {airportIata}</span>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              aria-hidden="true"
              style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: 'var(--accent)' }}
            />
            Arrivals
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              aria-hidden="true"
              style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: 'var(--alt-high)' }}
            />
            Departures
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              aria-hidden="true"
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                border: '1px dashed var(--border-strong)',
                background:
                  'repeating-linear-gradient(-45deg, transparent, transparent 2px, rgba(158,171,186,0.22) 2px, rgba(158,171,186,0.22) 4px)',
              }}
            />
            Partial coverage
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Observed hourly arrivals and departures for ${airportIata} over the last ${slice.length} hours`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        <defs>
          <pattern
            id={`gap-hatch-${airportIata}`}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="6"
              stroke="rgba(158, 171, 186, 0.16)"
              strokeWidth="2"
            />
          </pattern>
        </defs>

        {/* Horizontal gridlines */}
        {gridTicks.map((tick) => {
          const y = padT + plotH - (tick / maxVal) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="#1f2a38"
                strokeWidth="1"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fill="#78899d"
                fontSize="10"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Bars & coverage hatching */}
        {slice.map((b, i) => {
          const x0 = padL + i * slotW;
          const arrH = (b.arrivals / maxVal) * plotH;
          const depH = (b.departures / maxVal) * plotH;
          const centerOffset = (slotW - barW * 2 - 2) / 2;
          const hourLabel = b.hourIso.slice(11, 13);

          return (
            <g key={b.hourIso}>
              {b.coverageRatio < 0.75 ? (
                <rect
                  x={x0 + 1}
                  y={padT}
                  width={Math.max(2, slotW - 2)}
                  height={plotH}
                  fill={`url(#gap-hatch-${airportIata})`}
                >
                  <title>
                    {`${hourLabel}:00 UTC: tracking coverage ${Math.round(b.coverageRatio * 100)}%`}
                  </title>
                </rect>
              ) : null}

              <rect
                key={`arr-${airportIata}-${b.hourIso}`}
                x={x0 + centerOffset}
                y={padT + plotH - arrH}
                width={barW}
                height={Math.max(b.arrivals > 0 ? 2 : 0, arrH)}
                rx="1.5"
                fill="#e5993e"
                className="hourly-bar-rise"
                style={{
                  transformOrigin: `${x0 + centerOffset + barW / 2}px ${padT + plotH}px`,
                  animationDelay: `${i * 20}ms`,
                }}
              >
                <title>{`${hourLabel}:00 UTC: ${b.arrivals} observed arrivals`}</title>
              </rect>

              <rect
                key={`dep-${airportIata}-${b.hourIso}`}
                x={x0 + centerOffset + barW + 2}
                y={padT + plotH - depH}
                width={barW}
                height={Math.max(b.departures > 0 ? 2 : 0, depH)}
                rx="1.5"
                fill="#5ec2b7"
                className="hourly-bar-rise"
                style={{
                  transformOrigin: `${x0 + centerOffset + barW + 2 + barW / 2}px ${padT + plotH}px`,
                  animationDelay: `${i * 20 + 10}ms`,
                }}
              >
                <title>{`${hourLabel}:00 UTC: ${b.departures} observed departures`}</title>
              </rect>

              {i % 4 === 0 || i === slice.length - 1 ? (
                <text
                  x={x0 + slotW / 2}
                  y={height - 8}
                  textAnchor="middle"
                  fill="#78899d"
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  {hourLabel}z
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
