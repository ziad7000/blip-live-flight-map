import type { Aircraft } from '@blip/shared';
import { describe, expect, it } from 'vitest';
import {
  countActiveFilters,
  DEFAULT_EXPLORE_FILTERS,
  matchesAircraftFilters,
  parseExploreUrlState,
  serializeExploreUrlState,
} from '@/features/aircraft/url-state';

const sample: Aircraft = {
  hex: '4BA123',
  callsign: 'THY123',
  lat: 41.2,
  lon: 28.8,
  altBaroFt: 36000,
  altGeomFt: 36200,
  groundSpeedKt: 450,
  trackDeg: 180,
  vertRateFpm: 0,
  squawk: '2100',
  onGround: false,
  category: 'A3',
  typeCode: 'A321',
  registration: 'TC-JSA',
  airline: 'Turkish Airlines',
  originIata: 'LHR',
  destIata: 'IST',
  seenPosSec: 0.4,
  ts: Date.now(),
};

describe('Explore URL state & filters', () => {
  it('round-trips URL search parameters cleanly and sanitizes invalid inputs', () => {
    const query = serializeExploreUrlState({
      lat: 30.1234,
      lon: 31.4056,
      zoom: 6.45,
      selectedHex: '4BA123',
      filters: {
        alt: 'cruise',
        airline: 'Turkish Airlines',
        category: 'A3',
        phase: 'airborne',
        query: 'THY',
      },
      showHeatmap: true,
      showTerminator: false,
      enable3D: true,
      showReplay: false,
      showList: true,
    });

    const parsed = parseExploreUrlState(new URLSearchParams(query));
    expect(parsed.lat).toBe(30.12);
    expect(parsed.lon).toBe(31.41);
    expect(parsed.zoom).toBe(6.5);
    expect(parsed.selectedHex).toBe('4BA123');
    expect(parsed.filters.alt).toBe('cruise');
    expect(parsed.filters.airline).toBe('Turkish Airlines');
    expect(parsed.filters.phase).toBe('airborne');
    expect(parsed.showHeatmap).toBe(true);
    expect(parsed.showTerminator).toBe(false);
    expect(parsed.enable3D).toBe(true);
    expect(parsed.showList).toBe(true);
    expect(countActiveFilters(parsed.filters)).toBe(5);

    // Invalid hex & coordinates are safely dropped
    const bad = parseExploreUrlState(new URLSearchParams('lat=999&sel=not-hex&alt=bogus'));
    expect(bad.lat).toBeNull();
    expect(bad.selectedHex).toBeNull();
    expect(bad.filters.alt).toBe('all');
  });

  it('filters aircraft by altitude band, phase, airline, category, and free-text query', () => {
    expect(matchesAircraftFilters(sample, DEFAULT_EXPLORE_FILTERS)).toBe(true);
    expect(matchesAircraftFilters(sample, { ...DEFAULT_EXPLORE_FILTERS, phase: 'ground' })).toBe(false);
    expect(matchesAircraftFilters(sample, { ...DEFAULT_EXPLORE_FILTERS, alt: 'cruise' })).toBe(true);
    expect(matchesAircraftFilters(sample, { ...DEFAULT_EXPLORE_FILTERS, alt: 'low' })).toBe(false);
    expect(matchesAircraftFilters(sample, { ...DEFAULT_EXPLORE_FILTERS, query: 'TC-JSA' })).toBe(true);
    expect(matchesAircraftFilters(sample, { ...DEFAULT_EXPLORE_FILTERS, query: 'MSR' })).toBe(false);
  });
});
