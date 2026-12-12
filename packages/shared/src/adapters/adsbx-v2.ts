import { lookupAirlineFromCallsign, type QueryCircle } from '../constants.js';
import { validateAndFilterAircraft, type RawCandidateAircraft } from './filter.js';
import type { AdsbSourceAdapter, FilterOptions, NormalizeResult } from './types.js';

interface AdsbxRawAircraft {
  hex?: unknown;
  flight?: unknown;
  lat?: unknown;
  lon?: unknown;
  alt_baro?: unknown;
  alt_geom?: unknown;
  gs?: unknown;
  track?: unknown;
  baro_rate?: unknown;
  geom_rate?: unknown;
  squawk?: unknown;
  ground?: unknown;
  category?: unknown;
  t?: unknown;
  r?: unknown;
  seen_pos?: unknown;
  seen?: unknown;
}

interface AdsbxPayload {
  now?: unknown;
  ac?: unknown;
  aircraft?: unknown;
}

function asFiniteNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function asTrimmedString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Normalize readsb / ADS-B Exchange v2/v3 payloads (adsb.fi, adsb.lol, airplanes.live). */
export function normalizeAdsbxV2(
  payload: unknown,
  nowMs = Date.now(),
  options: FilterOptions = {},
): NormalizeResult {
  const obj = (payload ?? {}) as AdsbxPayload;
  const list = Array.isArray(obj.ac)
    ? obj.ac
    : Array.isArray(obj.aircraft)
      ? obj.aircraft
      : [];

  const payloadNowMs =
    typeof obj.now === 'number' && Number.isFinite(obj.now)
      ? obj.now > 1e12
        ? Math.round(obj.now)
        : Math.round(obj.now * 1000)
      : nowMs;

  const candidates: RawCandidateAircraft[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as AdsbxRawAircraft;
    const hex = asTrimmedString(raw.hex);
    if (!hex || hex.length < 4 || hex.length > 8) continue;

    const callsign = asTrimmedString(raw.flight);
    const onGround = raw.alt_baro === 'ground' || raw.ground === true;
    const altBaroFt = raw.alt_baro === 'ground' ? 0 : asFiniteNumber(raw.alt_baro);
    const altGeomFt = asFiniteNumber(raw.alt_geom);
    const vertRateFpm = asFiniteNumber(raw.baro_rate) ?? asFiniteNumber(raw.geom_rate);
    const seenPosSec = asFiniteNumber(raw.seen_pos) ?? asFiniteNumber(raw.seen) ?? 0;

    candidates.push({
      hex: hex.toUpperCase(),
      callsign,
      lat: asFiniteNumber(raw.lat),
      lon: asFiniteNumber(raw.lon),
      altBaroFt,
      altGeomFt,
      groundSpeedKt: asFiniteNumber(raw.gs),
      trackDeg: asFiniteNumber(raw.track),
      vertRateFpm,
      squawk: asTrimmedString(raw.squawk),
      onGround,
      category: asTrimmedString(raw.category),
      typeCode: asTrimmedString(raw.t),
      registration: asTrimmedString(raw.r),
      airline: lookupAirlineFromCallsign(callsign),
      seenPosSec: Math.max(0, seenPosSec),
      ts: payloadNowMs - Math.round(Math.max(0, seenPosSec) * 1000),
    });
  }

  return validateAndFilterAircraft(candidates, options);
}

export function createAdsbFiAdapter(): AdsbSourceAdapter {
  return {
    id: 'adsb-fi',
    name: 'adsb.fi',
    mode: 'circles',
    minSpacingMs: 1250,
    buildCircleUrl: (c: QueryCircle) =>
      `https://opendata.adsb.fi/api/v3/lat/${c.lat}/lon/${c.lon}/dist/${c.radiusNm}`,
    fallbackCircleUrl: (c: QueryCircle) =>
      `https://opendata.adsb.fi/api/v2/lat/${c.lat}/lon/${c.lon}/dist/${c.radiusNm}`,
    normalize: normalizeAdsbxV2,
  };
}

export function createAdsbLolAdapter(): AdsbSourceAdapter {
  return {
    id: 'adsb-lol',
    name: 'adsb.lol',
    mode: 'circles',
    minSpacingMs: 1200,
    buildCircleUrl: (c: QueryCircle) =>
      `https://api.adsb.lol/v2/point/${c.lat}/${c.lon}/${c.radiusNm}`,
    normalize: normalizeAdsbxV2,
  };
}

export function createAirplanesLiveAdapter(): AdsbSourceAdapter {
  return {
    id: 'airplanes-live',
    name: 'airplanes.live',
    mode: 'circles',
    minSpacingMs: 1250,
    buildCircleUrl: (c: QueryCircle) =>
      `https://api.airplanes.live/v2/point/${c.lat}/${c.lon}/${c.radiusNm}`,
    normalize: normalizeAdsbxV2,
  };
}
