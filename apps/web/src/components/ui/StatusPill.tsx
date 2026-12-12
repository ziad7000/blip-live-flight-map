'use client';

export type ConnectionMode =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'fallback'
  | 'offline';

interface StatusPillProps {
  readonly mode: ConnectionMode;
  readonly activeSource?: string;
  readonly degraded?: boolean;
  readonly demoMode?: boolean;
  readonly detail?: string;
  /** Monotonic tick incremented on each real incoming WS delta/snapshot to emit a sonar ring. */
  readonly pulseKey?: number;
}

export function StatusPill({
  mode,
  activeSource,
  degraded,
  demoMode,
  detail,
  pulseKey = 0,
}: StatusPillProps) {
  let tone: 'live' | 'warn' | 'error' | 'idle' = 'idle';
  let label = 'Connecting';

  if (mode === 'live') {
    if (demoMode) {
      tone = 'live';
      label = 'Demo replay';
    } else if (degraded) {
      tone = 'warn';
      label = `Failover (${activeSource || 'backup'})`;
    } else {
      tone = 'live';
      label = 'Live radar';
    }
  } else if (mode === 'fallback') {
    tone = 'warn';
    label = 'Fallback mode';
  } else if (mode === 'reconnecting') {
    tone = 'warn';
    label = 'Reconnecting';
  } else if (mode === 'offline') {
    tone = 'error';
    label = 'Feed unavailable';
  }

  return (
    <span className="status-pill" data-tone={tone} role="status" aria-label={label} title={label}>
      <span className="status-dot-wrap" aria-hidden="true">
        <span className="status-dot" />
        {tone === 'live' && pulseKey > 0 ? (
          <span key={pulseKey} className="status-sonar-ring" />
        ) : null}
      </span>
      <span className="status-label">{label}</span>
      {detail ? <span className="status-detail mono">{detail}</span> : null}
    </span>
  );
}
