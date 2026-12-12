'use client';

import { ReplayResponseSchema, type ReplayFrame } from '@blip/shared';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { getHubHttpUrl } from '@/lib/env';

interface ReplayBarProps {
  readonly fallbackOnly: boolean;
  readonly presenceState?: 'entering' | 'open' | 'exiting';
  readonly onApplyFrame: (frame: ReplayFrame) => void;
  readonly onExitReplay: () => void;
}

const SPEEDS = [1, 2, 5, 10] as const;

export function ReplayBar({
  fallbackOnly,
  presenceState = 'open',
  onApplyFrame,
  onExitReplay,
}: ReplayBarProps) {
  const [frames, setFrames] = useState<ReplayFrame[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(2);

  useEffect(() => {
    if (fallbackOnly) {
      setLoading(false);
      setError('Replay requires the WebSocket hub (unavailable during CDN fallback).');
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void fetch(`${getHubHttpUrl()}/api/replay`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((json: unknown) => {
        const parsed = ReplayResponseSchema.safeParse(json);
        if (!parsed.success) throw new Error('Invalid replay payload');
        setFrames(parsed.data.frames);
        setIndex(0);
        if (parsed.data.frames[0]) {
          onApplyFrame(parsed.data.frames[0]);
          setPlaying(parsed.data.frames.length > 1);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError('Could not load replay buffer from hub.');
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
    // Load buffer once on entering replay
  }, [fallbackOnly]);

  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    // Frames are captured every 10s; at 1x play 1 frame/2s so movement feels brisk, scaling with speed
    const stepMs = Math.max(180, Math.round(1600 / speed));
    const timer = window.setInterval(() => {
      setIndex((prev) => {
        const next = (prev + 1) % frames.length;
        const frame = frames[next];
        if (frame) onApplyFrame(frame);
        return next;
      });
    }, stepMs);
    return () => clearInterval(timer);
  }, [playing, frames, speed, onApplyFrame]);

  // Keyboard shortcuts: Space play/pause, Left/Right step single replay frames
  useEffect(() => {
    if (frames.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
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
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        setIndex((prev) => {
          const next = (prev + dir + frames.length) % frames.length;
          const frame = frames[next];
          if (frame) onApplyFrame(frame);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [frames, onApplyFrame]);

  const currentFrame = frames[index];
  const currentTimeLabel = currentFrame
    ? new Date(currentFrame.ts).toISOString().slice(11, 19) + ' UTC'
    : '--:--:-- UTC';

  return (
    <div
      className="replay-bar"
      data-state={presenceState}
      role="region"
      aria-label="30-minute traffic replay scrubber"
    >
      <div className="replay-top">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="status-pill" data-tone="warn">
            <span className="status-dot" aria-hidden="true" />
            <span>Replay mode</span>
          </span>
          <span className="mono" style={{ fontSize: '0.875rem', fontWeight: 600 }}>
            {currentTimeLabel}
          </span>
          <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
            {loading
              ? 'Loading ring buffer...'
              : error
                ? error
                : frames.length === 0
                  ? 'Buffer warming up (captures a frame every 10s, resets on hub restart).'
                  : `${frames.length} frames in memory (resets on hub restart)`}
          </span>
        </div>

        <button type="button" className="btn btn-sm" onClick={onExitReplay}>
          Return to live
        </button>
      </div>

      {frames.length > 0 ? (
        <div className="replay-controls">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? 'Pause replay' : 'Play replay'}
            disabled={frames.length <= 1}
          >
            <Icon name={playing ? 'pause' : 'play'} size={15} />
            {playing ? 'Pause' : 'Play'}
          </button>

          <input
            type="range"
            min={0}
            max={Math.max(0, frames.length - 1)}
            value={index}
            aria-label="Replay timeline position"
            onChange={(e) => {
              const nextIdx = Number(e.target.value);
              setIndex(nextIdx);
              const frame = frames[nextIdx];
              if (frame) onApplyFrame(frame);
            }}
            style={{ flex: 1, accentColor: 'var(--accent)', minHeight: 32 }}
          />

          <div style={{ display: 'flex', gap: 4 }}>
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                className={speed === s ? 'btn btn-primary btn-sm mono' : 'btn btn-ghost btn-sm mono'}
                onClick={() => setSpeed(s)}
                aria-pressed={speed === s}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
