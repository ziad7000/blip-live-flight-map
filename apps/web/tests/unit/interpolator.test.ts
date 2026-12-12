import { describe, expect, it } from 'vitest';
import { InterpolatorEngine } from '@/features/map/interpolator';

describe('InterpolatorEngine (dead reckoning + smooth blend)', () => {
  it('advances aircraft smoothly via great-circle dead reckoning and caps extrapolation at 18s', () => {
    const engine = new InterpolatorEngine({ blendDurationMs: 450, maxExtrapolationSec: 18 });

    engine.applySnapshot(
      [
        {
          h: '4BA101',
          cs: 'THY101',
          la: 41.0,
          lo: 29.0,
          ab: 30000,
          gs: 360, // 0.1 NM/s north
          tr: 0,
          vr: 600, // +10 ft/s
          og: false,
          sp: 0.4,
          ts: 1_734_000_000_000,
        },
      ],
      1000,
    );

    const at5s = engine.sampleOne('4BA101', 6000);
    expect(at5s).not.toBeNull();
    expect(at5s?.lat).toBeGreaterThan(41.0);
    expect(at5s?.altBaroFt).toBe(30050);
    expect(at5s?.isStale).toBe(false);

    // At 25s (> 18s cap): flagged stale and frozen at 18s position
    const at18s = engine.sampleOne('4BA101', 19000);
    const at25s = engine.sampleOne('4BA101', 26000);
    expect(at25s?.isStale).toBe(true);
    expect(at25s?.lat).toBeCloseTo(at18s?.lat ?? 0, 6);
  });

  it('blends new fixes smoothly over 450ms instead of snapping and wraps heading across 355 -> 5 deg', () => {
    const engine = new InterpolatorEngine({ blendDurationMs: 400, maxExtrapolationSec: 18 });

    engine.applySnapshot(
      [
        {
          h: '4BA202',
          la: 30.0,
          lo: 31.0,
          ab: 20000,
          gs: 300,
          tr: 355,
          vr: 0,
          og: false,
          sp: 0.2,
          ts: 1_734_000_000_000,
        },
      ],
      1000,
    );

    // Arrive with a slightly displaced fix + heading across north (5 deg) at t=2000ms
    engine.applyDelta(
      [{ h: '4BA202', la: 30.5, lo: 31.0, tr: 5 }],
      [],
      2000,
    );

    // Immediately at t=2000ms (0% blend): still near pre-fix position (no instant snap to 30.5)
    const atStart = engine.sampleOne('4BA202', 2000);
    expect(atStart?.lat).toBeLessThan(30.2);

    // Mid-blend at t=2100ms: heading crosses 355 -> 0 -> 5 (never 180 deg backwards!)
    const atMid = engine.sampleOne('4BA202', 2100);
    expect(atMid).not.toBeNull();
    const hdg = atMid?.trackDeg ?? 180;
    expect(hdg >= 354 || hdg <= 6).toBe(true);

    // After blend completes at t=2500ms: converged onto new fix trajectory (>= 30.5)
    const atDone = engine.sampleOne('4BA202', 2500);
    expect(atDone?.lat).toBeGreaterThanOrEqual(30.5);
  });
});
