import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AircraftSchema,
  createAdsbFiAdapter,
  createAdsbLolAdapter,
  createAirplanesLiveAdapter,
  createOpenSkyAdapter,
  dedupeAircraftByHex,
  normalizeAdsbxV2,
  normalizeOpenSky,
  QUERY_CIRCLES,
  REGION_BBOX,
} from '../src/index.js';

const fixturesDir = path.resolve(import.meta.dirname, '../../../fixtures/upstreams');

function readFixture(name: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(fixturesDir, name), 'utf8'));
}

describe('ADS-B source adapters (recorded fixture contract tests)', () => {
  it('normalizes real adsb.fi v3 fixtures into schema-valid Aircraft records', () => {
    const adapter = createAdsbFiAdapter();
    const ist = adapter.normalize(readFixture('adsb-fi-istanbul-marmara.json'));
    const dxb = adapter.normalize(readFixture('adsb-fi-gulf-dubai.json'));
    const eg = adapter.normalize(readFixture('adsb-fi-eastmed-egypt.json'));

    const merged = dedupeAircraftByHex([ist.aircraft, dxb.aircraft, eg.aircraft]);
    expect(merged.length).toBeGreaterThan(100);
    for (const ac of merged.slice(0, 25)) {
      expect(() => AircraftSchema.parse(ac)).not.toThrow();
    }
  });

  it('normalizes real adsb.lol v2 fixtures and deduplicates overlapping circles cleanly', () => {
    const adapter = createAdsbLolAdapter();
    const ist = adapter.normalize(readFixture('adsb-lol-istanbul-marmara.json'));
    const dxb = adapter.normalize(readFixture('adsb-lol-gulf-dubai.json'));
    const eg = adapter.normalize(readFixture('adsb-lol-eastmed-egypt.json'));

    const rawTotal = ist.aircraft.length + dxb.aircraft.length + eg.aircraft.length;
    const merged = dedupeAircraftByHex([ist.aircraft, dxb.aircraft, eg.aircraft]);
    expect(merged.length).toBeGreaterThan(100);
    expect(merged.length).toBeLessThanOrEqual(rawTotal);

    const uniqueHexes = new Set(merged.map((a) => a.hex));
    expect(uniqueHexes.size).toBe(merged.length);
  });

  it('normalizes real OpenSky MENA fixture and filters stale positions (>30s)', () => {
    const adapter = createOpenSkyAdapter();
    const result = adapter.normalize(readFixture('opensky-mena.json'));
    expect(result.aircraft.length).toBeGreaterThan(250);
    // OpenSky includes older states (>30s) which our bad-data filter must discard
    expect(result.discards.stalePos).toBeGreaterThan(0);
    for (const ac of result.aircraft.slice(0, 25)) {
      expect(() => AircraftSchema.parse(ac)).not.toThrow();
      expect(ac.seenPosSec).toBeLessThanOrEqual(30);
    }
  });

  it('normalizes airplanes.live schema and handles ground altitude + discards bad data', () => {
    const adapter = createAirplanesLiveAdapter();
    const url = adapter.buildCircleUrl?.({
      id: 'cairo',
      name: 'Cairo',
      lat: 30.05,
      lon: 31.25,
      radiusNm: 200,
    });
    expect(url).toBe('https://api.airplanes.live/v2/point/30.05/31.25/200');

    const result = normalizeAdsbxV2({
      now: 1734000000000,
      ac: [
        // Valid on-ground aircraft at IST
        {
          hex: '4ba101',
          flight: 'THY123  ',
          lat: 41.275,
          lon: 28.751,
          alt_baro: 'ground',
          gs: 14.2,
          track: 165,
          seen_pos: 1.2,
          r: 'TC-JSA',
          t: 'A321',
        },
        // Missing coordinates -> discard
        { hex: '4ba102', flight: 'MSR777', alt_baro: 32000, seen_pos: 1 },
        // Stale position (>30s) -> discard
        { hex: '4ba103', lat: 30.1, lon: 31.4, alt_baro: 35000, seen_pos: 45 },
        // Impossible altitude -> discard
        { hex: '4ba104', lat: 30.1, lon: 31.4, alt_baro: 92000, seen_pos: 1 },
        // Impossible speed -> discard
        { hex: '4ba105', lat: 30.1, lon: 31.4, alt_baro: 35000, gs: 1100, seen_pos: 1 },
        // Outside region bbox -> discard
        { hex: '4ba106', lat: 51.47, lon: -0.45, alt_baro: 10000, gs: 250, seen_pos: 1 },
      ],
    });

    expect(result.aircraft).toHaveLength(1);
    expect(result.aircraft[0]?.hex).toBe('4BA101');
    expect(result.aircraft[0]?.onGround).toBe(true);
    expect(result.aircraft[0]?.airline).toBe('Turkish Airlines');
    expect(result.discards).toEqual({
      missingCoords: 1,
      stalePos: 1,
      impossibleAlt: 1,
      impossibleSpeed: 1,
      outsideRegion: 1,
    });
  });

  it('prefers fresher fix while merging richer metadata during multi-circle deduplication', () => {
    const staleRich = normalizeAdsbxV2({
      ac: [
        {
          hex: '0101ab',
          flight: 'MSR777',
          lat: 30.1,
          lon: 31.4,
          alt_baro: 34000,
          r: 'SU-GDL',
          t: 'B789',
          seen_pos: 5.0,
        },
      ],
    }).aircraft;

    const freshSparse = normalizeAdsbxV2({
      ac: [
        {
          hex: '0101ab',
          lat: 30.15,
          lon: 31.42,
          alt_baro: 34025,
          seen_pos: 0.4,
        },
      ],
    }).aircraft;

    const merged = dedupeAircraftByHex([staleRich, freshSparse]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.lat).toBe(30.15); // fresher position
    expect(merged[0]?.callsign).toBe('MSR777'); // preserved metadata
    expect(merged[0]?.registration).toBe('SU-GDL');
    expect(merged[0]?.airline).toBe('EgyptAir');
  });

  it('builds OpenSky bbox URL cleanly and keeps all query circles <= 250 NM', () => {
    const opensky = createOpenSkyAdapter();
    expect(opensky.buildBboxUrl?.(REGION_BBOX)).toContain('lamin=20.5');
    expect(QUERY_CIRCLES.length).toBeGreaterThanOrEqual(8);
    for (const circle of QUERY_CIRCLES) {
      expect(circle.radiusNm).toBeLessThanOrEqual(250);
    }
    const empty = normalizeOpenSky({ time: 1734000000, states: null });
    expect(empty.aircraft).toEqual([]);
  });
});
