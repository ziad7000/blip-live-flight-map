'use client';

import {
  getCountryName,
  getFlagDataUri,
  resolveAircraftCountryCode,
} from '@/lib/airline-country';

export interface CallsignBadgeProps {
  readonly callsign?: string | null;
  readonly hex?: string | null;
  readonly label?: string | null;
  readonly airline?: string | null;
  readonly registration?: string | null;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly className?: string;
}

const FLAG_DIMENSIONS = {
  sm: { width: 15, height: 10 },
  md: { width: 17, height: 12 },
  lg: { width: 20, height: 14 },
} as const;

/**
 * Reusable inline badge that renders the airline/registration's crisp 3:2 SVG
 * country flag immediately to the left of a flight callsign.
 */
export function CallsignBadge({
  callsign,
  hex,
  label: labelOverride,
  airline,
  registration,
  size = 'md',
  className,
}: CallsignBadgeProps) {
  const label = labelOverride?.trim() || callsign?.trim() || hex?.trim() || 'Unknown';
  const code = resolveAircraftCountryCode(callsign, airline, registration);
  const flagUri = getFlagDataUri(code);
  const countryName = getCountryName(code);
  const dims = FLAG_DIMENSIONS[size];

  return (
    <span
      className={className ? `callsign-badge ${className}` : 'callsign-badge'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: size === 'lg' ? 7 : 5,
        minWidth: 0,
      }}
    >
      {flagUri ? (
        <img
          src={flagUri}
          alt=""
          aria-hidden="true"
          title={countryName ?? undefined}
          width={dims.width}
          height={dims.height}
          decoding="async"
          style={{
            display: 'block',
            width: dims.width,
            height: dims.height,
            borderRadius: 2,
            border: '1px solid rgba(255, 255, 255, 0.16)',
            flexShrink: 0,
            objectFit: 'cover',
          }}
        />
      ) : null}
      <span
        style={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
    </span>
  );
}
