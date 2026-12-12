'use client';

import { useEffect, useState } from 'react';

/**
 * Lightweight GPU-friendly mount/unmount presence hook so sheets, popovers,
 * modals, and bars animate cleanly on BOTH enter and exit without abrupt pops.
 */
export function usePresence(visible: boolean, exitDurationMs = 220): {
  readonly shouldRender: boolean;
  readonly state: 'entering' | 'open' | 'exiting';
} {
  const [shouldRender, setShouldRender] = useState(visible);
  const [state, setState] = useState<'entering' | 'open' | 'exiting'>(
    visible ? 'open' : 'exiting',
  );

  useEffect(() => {
    if (visible) {
      setShouldRender(true);
      setState('entering');
      const raf = requestAnimationFrame(() => {
        setState('open');
      });
      return () => cancelAnimationFrame(raf);
    }

    if (!shouldRender) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setShouldRender(false);
      setState('exiting');
      return;
    }

    setState('exiting');
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, exitDurationMs);
    return () => clearTimeout(timer);
  }, [visible, exitDurationMs, shouldRender]);

  return { shouldRender, state };
}
