import { findAirportByCode } from '@blip/shared';
import { describe, expect, it } from 'vitest';
import { categoryToIconName } from '@/features/map/plane-atlas';
import {
  buildDestinationPulseArc,
  buildRadarSweepSector,
  getAirportRadarGeometry,
  sampleGreatCirclePath,
} from '@/features/map/radar-geometry';

describe('radar geometry & type-aware plane icon mapping', () => {
  it('maps ADS-B emitter categories to distinct sprite silhouettes', () => {
    expect(categoryToIconName('A5')).toBe('heavy');
    expect(categoryToIconName('A3')).toBe('narrowbody');
    expect(categoryToIconName('A4')).toBe('narrowbody');
    expect(categoryToIconName('A1')).toBe('light');
    expect(categoryToIconName('A2')).toBe('light');
    expect(categoryToIconName('A7')).toBe('rotorcraft');
    expect(categoryToIconName(null)).toBe('narrowbody');
  });

  it('builds cached 10 NM & 25 NM ATC range rings, runway axes, and sweep sectors', () => {
    const ist = findAirportByCode('IST');
    if (!ist) throw new Error('IST airport expected');

    const geo1 = getAirportRadarGeometry(ist);
    const geo2 = getAirportRadarGeometry(ist);
    expect(geo1).toBe(geo2); // memoized per ICAO
    expect(geo1.rangeRings.some((r) => r.radiusNm === 10)).toBe(true);
    expect(geo1.rangeRings.some((r) => r.radiusNm === 25)).toBe(true);
    expect(geo1.runwayTicks.length).toBeGreaterThanOrEqual(2);

    const sweep = buildRadarSweepSector(ist.lat, ist.lon, 90, 25);
    expect(sweep.sector.length).toBeGreaterThan(5);
    expect(sweep.beam).toHaveLength(2);
  });

  it('generates great-circle route arcs and marching destination energy pulses', () => {
    const path = sampleGreatCirclePath(41.28, 28.75, 25.25, 55.36, 36);
    expect(path.length).toBeGreaterThan(10);

    const { basePath, pulses } = buildDestinationPulseArc(41.28, 28.75, 25.25, 55.36, 0.45, 1);
    expect(basePath.length).toBeGreaterThan(10);
    expect(pulses.length).toBeGreaterThan(0);
  });
});
