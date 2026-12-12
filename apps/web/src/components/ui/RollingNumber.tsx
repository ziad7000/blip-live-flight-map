'use client';

import { useEffect, useRef, useState } from 'react';

interface RollingNumberProps {
  readonly value: number;
  readonly durationMs?: number;
  readonly format?: (n: number) => string;
  readonly className?: string;
}

/**
 * Smooth tabular-nums numeric counter with ease-out interpolation.
 * Snaps immediately when prefers-reduced-motion is active.
 */
export function RollingNumber({
  value,
  durationMs = 360,
  format = (n) => Math.round(n).toLocaleString('en-US'),
  className,
}: RollingNumberProps) {
  const [displayed, setDisplayed] = useState(value);
  const currentRef = useRef(value);

  useEffect(() => {
    const startVal = currentRef.current;
    if (startVal === value) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      currentRef.current = value;
      setDisplayed(value);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      // Cubic ease-out
      const eased = 1 - (1 - progress) ** 3;
      const next = startVal + (value - startVal) * eased;
      currentRef.current = next;
      setDisplayed(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        currentRef.current = value;
        setDisplayed(value);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  return (
    <span className={className ? `tabular ${className}` : 'tabular'}>
      {format(displayed)}
    </span>
  );
}
