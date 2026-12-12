import { describe, expect, it } from 'vitest';
import {
  buildNightTerminatorGeoJson,
  getSubsolarPoint,
  isDaylightAt,
} from '@/features/map/terminator';

describe('solar day/night terminator', () => {
  it('computes realistic subsolar point and closed GeoJSON polygon', () => {
    // Noon UTC on June 21 -> sun overhead near Tropic of Cancer (~23.4N) and prime meridian (~0E)
    const juneNoon = new Date('2026-06-21T12:00:00Z');
    const sun = getSubsolarPoint(juneNoon);
    expect(sun.lat).toBeGreaterThan(22);
    expect(sun.lat).toBeLessThan(24.5);
    expect(Math.abs(sun.lon)).toBeLessThan(5);

    expect(isDaylightAt(30.05, 31.25, juneNoon)).toBe(true); // Cairo is in daylight at 12:00 UTC
    expect(isDaylightAt(30.05, 31.25, new Date('2026-06-21T23:00:00Z'))).toBe(false);

    const geojson = buildNightTerminatorGeoJson(juneNoon);
    expect(geojson.features).toHaveLength(1);
    const geom = geojson.features[0]?.geometry;
    expect(geom?.type).toBe('Polygon');
    if (geom?.type === 'Polygon') {
      const ring = geom.coordinates[0];
      expect(ring?.length).toBeGreaterThan(50);
      expect(ring?.[0]).toEqual(ring?.at(-1));
    }
  });
});
