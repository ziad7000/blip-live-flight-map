'use client';

import { Icon } from './Icon';

interface ColdStartBannerProps {
  readonly attempt: number;
  readonly hasFallbackPositions: boolean;
}

/**
 * Authored staged progress sequence shown while the Render Free hub spins up
 * from idle sleep, while Vercel's CDN fallback route keeps live aircraft gliding.
 */
export function ColdStartBanner({ attempt, hasFallbackPositions }: ColdStartBannerProps) {
  const stageIndex = hasFallbackPositions ? (attempt >= 2 ? 2 : 1) : 0;
  const stages = [
    'Waking the WebSocket hub from sleep',
    'CDN fallback active: positions updating every 12s',
    'Connecting to live delta stream (trails and hourly stats loading next)',
  ];
  const progress = stageIndex === 0 ? 0.34 : stageIndex === 1 ? 0.68 : 0.88;

  return (
    <div className="cold-start-banner" role="status" aria-live="polite">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Icon name="blip" size={18} style={{ color: 'var(--accent)' }} />
        <div>
          <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            {stages[stageIndex]}
          </div>
          <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
            {hasFallbackPositions
              ? 'Live positions are streaming via Vercel CDN fallback. Trails, replay, and hourly airport boards resume as soon as the hub finishes waking.'
              : 'Free-tier hub cold starts take around 30 to 50 seconds. Loading CDN fallback snapshot now.'}
          </div>
        </div>
      </div>
      <div className="cold-start-track" aria-hidden="true">
        <div
          className="cold-start-fill"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
    </div>
  );
}
