import { AIRLINES } from '@blip/shared';
import { describe, expect, it } from 'vitest';
import {
  getCountryName,
  getFlagDataUri,
  getFlagSvgString,
  resolveAircraftCountryCode,
} from '../../src/lib/airline-country';

describe('resolveAircraftCountryCode', () => {
  it('resolves every ICAO airline in @blip/shared AIRLINES to a valid SVG flag and country name', () => {
    const codes = Object.keys(AIRLINES);
    expect(codes.length).toBeGreaterThanOrEqual(160);
    for (const icao of codes) {
      const country = resolveAircraftCountryCode(`${icao}123`, AIRLINES[icao], null);
      expect(country, `Missing country mapping for ${icao} (${AIRLINES[icao]})`).not.toBeNull();
      expect(getCountryName(country)).toBeTruthy();
      expect(getFlagSvgString(country)).toContain('<svg');
      expect(getFlagDataUri(country)).toMatch(/^data:image\/svg\+xml;utf8,/);
    }
  });

  it('resolves common MENA, European, Asian, and US ICAO callsign prefixes', () => {
    expect(resolveAircraftCountryCode('THY6040')).toBe('TR');
    expect(resolveAircraftCountryCode('MSR777')).toBe('EG');
    expect(resolveAircraftCountryCode('UAE2V')).toBe('AE');
    expect(resolveAircraftCountryCode('QTR103')).toBe('QA');
    expect(resolveAircraftCountryCode('SVA374')).toBe('SA');
    expect(resolveAircraftCountryCode('AEE420')).toBe('GR');
    expect(resolveAircraftCountryCode('PGT651')).toBe('TR');
    expect(resolveAircraftCountryCode('FDB912')).toBe('AE');
    expect(resolveAircraftCountryCode('DLH900')).toBe('DE');
    expect(resolveAircraftCountryCode('BAW117')).toBe('GB');
    expect(resolveAircraftCountryCode('AIC131')).toBe('IN');
    expect(resolveAircraftCountryCode('RJA821')).toBe('JO');
    expect(resolveAircraftCountryCode('KAC101')).toBe('KW');
    expect(resolveAircraftCountryCode('GFA205')).toBe('BH');
  });

  it('falls back to airline name when callsign prefix is non-standard', () => {
    expect(resolveAircraftCountryCode('12345', 'Turkish Airlines', null)).toBe('TR');
    expect(resolveAircraftCountryCode(null, 'EgyptAir', null)).toBe('EG');
    expect(resolveAircraftCountryCode('', 'Saudia', null)).toBe('SA');
  });

  it('falls back to standard aircraft registration prefixes for private/charter flights', () => {
    expect(resolveAircraftCountryCode('PRIVATE', null, 'TC-JSA')).toBe('TR');
    expect(resolveAircraftCountryCode(null, null, 'SU-GDL')).toBe('EG');
    expect(resolveAircraftCountryCode(null, null, 'A6-EEU')).toBe('AE');
    expect(resolveAircraftCountryCode(null, null, 'A7-BAA')).toBe('QA');
    expect(resolveAircraftCountryCode(null, null, 'HZ-AK28')).toBe('SA');
    expect(resolveAircraftCountryCode(null, null, 'SX-DNA')).toBe('GR');
    expect(resolveAircraftCountryCode(null, null, 'G-XWBA')).toBe('GB');
    expect(resolveAircraftCountryCode(null, null, 'D-AIMA')).toBe('DE');
    expect(resolveAircraftCountryCode(null, null, 'F-GSQD')).toBe('FR');
    expect(resolveAircraftCountryCode(null, null, 'VT-ANA')).toBe('IN');
    expect(resolveAircraftCountryCode(null, null, 'A9C-AA')).toBe('BH');
    expect(resolveAircraftCountryCode(null, null, 'A4O-SB')).toBe('OM');
    expect(resolveAircraftCountryCode(null, null, 'N123AB')).toBe('US');
    expect(resolveAircraftCountryCode(null, null, 'HB-JNA')).toBe('CH');
  });

  it('returns null cleanly for unknown or blank inputs without guessing', () => {
    expect(resolveAircraftCountryCode(null, null, null)).toBeNull();
    expect(resolveAircraftCountryCode('', '', '')).toBeNull();
    expect(resolveAircraftCountryCode('010290', null, null)).toBeNull();
    expect(resolveAircraftCountryCode('ZZZ999', 'Unknown Operator', 'XX-999')).toBeNull();
  });
});
