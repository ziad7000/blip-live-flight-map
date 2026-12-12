import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AIRLINES,
  AIRPORTS,
  applyAircraftPatch,
  diffAircraftPatch,
  encodeAircraftFull,
  findAirportByCode,
  lookupAirlineFromCallsign,
  WsServerMessageSchema,
  type Aircraft,
} from '../src/index.js';

const sampleAircraft: Aircraft = {
  hex: '4BA9C1',
  callsign: 'THY1140',
  lat: 41.123456,
  lon: 28.987654,
  altBaroFt: 12012,
  altGeomFt: 12210,
  groundSpeedKt: 312.44,
  trackDeg: 164.88,
  vertRateFpm: -1020,
  squawk: '2145',
  onGround: false,
  category: 'A3',
  typeCode: 'A321',
  registration: 'TC-JSA',
  airline: 'Turkish Airlines',
  originIata: 'MJI',
  destIata: 'IST',
  seenPosSec: 0.42,
  ts: 1734000000000,
};

describe('shared schemas & compact delta codec', () => {
  it('encodes, diffs, and reconstructs Aircraft patches without losing unchanged fields', () => {
    const full = encodeAircraftFull(sampleAircraft);
    const decoded = applyAircraftPatch(undefined, full);
    expect(decoded.hex).toBe('4BA9C1');
    expect(decoded.lat).toBe(41.12346);
    expect(decoded.altBaroFt).toBe(12000); // 25ft quantized

    const moved: Aircraft = {
      ...sampleAircraft,
      lat: 41.119,
      lon: 28.991,
      altBaroFt: 11800,
      seenPosSec: 0.3,
      ts: 1734000006000,
    };

    const patch = diffAircraftPatch(decoded, moved);
    expect(patch).not.toBeNull();
    if (!patch) throw new Error('Expected non-null delta patch');
    // Unchanged fields are omitted from the delta patch
    expect(patch.cs).toBeUndefined();
    expect(patch.tc).toBeUndefined();
    expect(patch.rg).toBeUndefined();
    expect(patch.la).toBe(41.119);
    expect(patch.ab).toBe(11800);

    const rebuilt = applyAircraftPatch(decoded, patch);
    expect(rebuilt.callsign).toBe('THY1140');
    expect(rebuilt.registration).toBe('TC-JSA');
    expect(rebuilt.lat).toBe(41.119);
    expect(rebuilt.altBaroFt).toBe(11800);
  });

  it('returns null diff when quantized fields have not changed', () => {
    const full = encodeAircraftFull(sampleAircraft);
    const decoded = applyAircraftPatch(undefined, full);
    const tinyNoise: Aircraft = {
      ...decoded,
      altBaroFt: 12005, // rounds to same 12000
      ts: decoded.ts + 1000,
    };
    expect(diffAircraftPatch(decoded, tinyNoise)).toBeNull();
  });

  it('validates WsServerMessage union with Zod', () => {
    const parsed = WsServerMessageSchema.parse({
      t: 'd',
      seq: 7,
      ts: Date.now(),
      u: [{ h: '4BA9C1', la: 41.1, lo: 28.9 }],
      r: ['AABBCC'],
    });
    expect(parsed.t).toBe('d');
  });

  it('resolves airlines and airports and stays synced with /data JSON files', () => {
    expect(lookupAirlineFromCallsign('MSR777')).toBe('EgyptAir');
    expect(lookupAirlineFromCallsign('THY2DC')).toBe('Turkish Airlines');
    expect(lookupAirlineFromCallsign('12345')).toBeNull();

    expect(findAirportByCode('cai')?.icao).toBe('HECA');
    expect(findAirportByCode('LTFM')?.iata).toBe('IST');

    const rootDir = path.resolve(import.meta.dirname, '../../..');
    const airportsJson = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'data/airports.json'), 'utf8'),
    );
    const airlinesJson = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'data/airlines.json'), 'utf8'),
    );
    expect(AIRPORTS).toEqual(airportsJson);
    expect(Object.keys(AIRLINES).length).toBeGreaterThanOrEqual(Object.keys(airlinesJson).length - 5);
  });
});
