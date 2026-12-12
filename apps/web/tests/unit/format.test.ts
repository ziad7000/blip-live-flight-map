import { describe, expect, it } from 'vitest';
import {
  altitudeToRgb,
  classifyAltitudeBand,
  formatAltitude,
  formatBytes,
  formatHeading,
  formatSpeed,
  formatVertRate,
} from '@/lib/format';

describe('format helpers & altitude color ramp', () => {
  it('classifies altitude bands and highlights emergency squawks in red', () => {
    expect(classifyAltitudeBand(0, true)).toBe('ground');
    expect(classifyAltitudeBand(2500, false)).toBe('low');
    expect(classifyAltitudeBand(14000, false)).toBe('mid');
    expect(classifyAltitudeBand(28000, false)).toBe('high');
    expect(classifyAltitudeBand(38000, false)).toBe('cruise');
    expect(altitudeToRgb(38000, false, true)).toEqual([232, 93, 93]);
  });

  it('formats aviation telemetry cleanly', () => {
    expect(formatAltitude(36000, false)).toBe('FL360 (36,000 ft)');
    expect(formatAltitude(4200, false)).toBe('4,200 ft');
    expect(formatAltitude(0, true)).toBe('GND');
    expect(formatSpeed(445.7)).toBe('446 kt');
    expect(formatHeading(5)).toBe('005°');
    expect(formatVertRate(1250)).toBe('+1,250 fpm');
    expect(formatVertRate(32)).toBe('Level');
    expect(formatBytes(15360)).toBe('15.0 KB');
  });
});
