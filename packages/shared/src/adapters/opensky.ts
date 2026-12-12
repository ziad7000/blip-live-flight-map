import { lookupAirlineFromCallsign, type BBox } from '../constants.js';
import { validateAndFilterAircraft, type RawCandidateAircraft } from './filter.js';
import type { AdsbSourceAdapter, FilterOptions, NormalizeResult } from './types.js';

const METERS_TO_FEET = 3.28084;
const MS_TO_KNOTS = 1.943844;
const MS_TO_FPM = 196.850394;

const OPENSKY_CATEGORY_MAP: Readonly<Record<number, string>> = {
  2: 'A1',
  3: 'A2',
  4: 'A3',
  5: 'A4',
  6: 'A5',
  7: 'A6',
  8: 'A7',
  9: 'B1',
};

interface OpenSkyPayload {
  time?: unknown;
  states?: unknown;
}

function asNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Normalize OpenSky Network `/api/states/all` response. */
export function normalizeOpenSky(
  payload: unknown,
  nowMs = Date.now(),
  options: FilterOptions = {},
): NormalizeResult {
  const obj = (payload ?? {}) as OpenSkyPayload;
  const states = Array.isArray(obj.states) ? obj.states : [];
  const serverTimeSec = asNum(obj.time) ?? Math.floor(nowMs / 1000);
  const candidates: RawCandidateAircraft[] = [];

  for (const row of states) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const hex = row[0].trim().toUpperCase();
    if (hex.length < 4 || hex.length > 8) continue;

    const callsign = typeof row[1] === 'string' && row[1].trim() ? row[1].trim() : null;
    const timePosSec = asNum(row[3]) ?? asNum(row[4]) ?? serverTimeSec;
    const lon = asNum(row[5]);
    const lat = asNum(row[6]);
    const baroAltM = asNum(row[7]);
    const onGround = Boolean(row[8]);
    const velMs = asNum(row[9]);
    const trackDeg = asNum(row[10]);
    const vertRateMs = asNum(row[11]);
    const geoAltM = asNum(row[13]);
    const squawk = typeof row[14] === 'string' && row[14].trim() ? row[14].trim() : null;
    const catNum = asNum(row[17]);

    const seenPosSec = Math.max(0, serverTimeSec - timePosSec);

    candidates.push({
      hex,
      callsign,
      lat,
      lon,
      altBaroFt: onGround ? 0 : baroAltM !== null ? baroAltM * METERS_TO_FEET : null,
      altGeomFt: geoAltM !== null ? geoAltM * METERS_TO_FEET : null,
      groundSpeedKt: velMs !== null ? velMs * MS_TO_KNOTS : null,
      trackDeg,
      vertRateFpm: vertRateMs !== null ? vertRateMs * MS_TO_FPM : null,
      squawk,
      onGround,
      category: catNum !== null ? (OPENSKY_CATEGORY_MAP[catNum] ?? null) : null,
      typeCode: null,
      registration: null,
      airline: lookupAirlineFromCallsign(callsign),
      seenPosSec,
      ts: timePosSec * 1000,
    });
  }

  return validateAndFilterAircraft(candidates, options);
}

export function createOpenSkyAdapter(): AdsbSourceAdapter {
  return {
    id: 'opensky',
    name: 'OpenSky Network',
    mode: 'bbox',
    minSpacingMs: 10000,
    buildBboxUrl: (bbox: BBox) =>
      `https://opensky-network.org/api/states/all?lamin=${bbox.minLat}&lomin=${bbox.minLon}&lamax=${bbox.maxLat}&lomax=${bbox.maxLon}`,
    normalize: normalizeOpenSky,
  };
}
