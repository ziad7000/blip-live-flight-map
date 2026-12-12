import { REGION_BBOX } from '../constants.js';
import { isInsideBbox } from '../geo/index.js';
import type { Aircraft } from '../schemas/aircraft.js';
import {
  createEmptyDiscardCounts,
  type FilterOptions,
  type NormalizeResult,
} from './types.js';

const MIN_ALT_FT = -1500;
const MAX_ALT_FT = 65000;
const MAX_GROUND_SPEED_KT = 750;
const DEFAULT_MAX_SEEN_POS_SEC = 30;

export interface RawCandidateAircraft {
  readonly hex: string;
  readonly callsign: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
  readonly altBaroFt: number | null;
  readonly altGeomFt: number | null;
  readonly groundSpeedKt: number | null;
  readonly trackDeg: number | null;
  readonly vertRateFpm: number | null;
  readonly squawk: string | null;
  readonly onGround: boolean;
  readonly category: string | null;
  readonly typeCode: string | null;
  readonly registration: string | null;
  readonly airline: string | null;
  readonly seenPosSec: number;
  readonly ts: number;
}

export function validateAndFilterAircraft(
  candidates: readonly RawCandidateAircraft[],
  options: FilterOptions = {},
): NormalizeResult {
  const maxSeenPosSec = options.maxSeenPosSec ?? DEFAULT_MAX_SEEN_POS_SEC;
  const bbox = options.bbox ?? REGION_BBOX;
  const discards = createEmptyDiscardCounts();
  const aircraft: Aircraft[] = [];

  for (const c of candidates) {
    if (
      c.lat === null ||
      c.lon === null ||
      !Number.isFinite(c.lat) ||
      !Number.isFinite(c.lon) ||
      c.lat < -90 ||
      c.lat > 90 ||
      c.lon < -180 ||
      c.lon > 180
    ) {
      discards.missingCoords++;
      continue;
    }

    if (!Number.isFinite(c.seenPosSec) || c.seenPosSec < 0 || c.seenPosSec > maxSeenPosSec) {
      discards.stalePos++;
      continue;
    }

    if (
      (c.altBaroFt !== null &&
        (!Number.isFinite(c.altBaroFt) || c.altBaroFt < MIN_ALT_FT || c.altBaroFt > MAX_ALT_FT)) ||
      (c.altGeomFt !== null &&
        (!Number.isFinite(c.altGeomFt) || c.altGeomFt < MIN_ALT_FT || c.altGeomFt > MAX_ALT_FT))
    ) {
      discards.impossibleAlt++;
      continue;
    }

    if (
      c.groundSpeedKt !== null &&
      (!Number.isFinite(c.groundSpeedKt) ||
        c.groundSpeedKt < 0 ||
        c.groundSpeedKt > MAX_GROUND_SPEED_KT)
    ) {
      discards.impossibleSpeed++;
      continue;
    }

    if (!isInsideBbox(c.lat, c.lon, bbox)) {
      discards.outsideRegion++;
      continue;
    }

    const normalizedTrack =
      c.trackDeg !== null && Number.isFinite(c.trackDeg)
        ? ((c.trackDeg % 360) + 360) % 360
        : null;

    aircraft.push({
      hex: c.hex.trim().toUpperCase(),
      callsign: c.callsign,
      lat: c.lat,
      lon: c.lon,
      altBaroFt: c.altBaroFt !== null ? Math.round(c.altBaroFt) : null,
      altGeomFt: c.altGeomFt !== null ? Math.round(c.altGeomFt) : null,
      groundSpeedKt:
        c.groundSpeedKt !== null ? Number(c.groundSpeedKt.toFixed(1)) : null,
      trackDeg: normalizedTrack !== null ? Number(normalizedTrack.toFixed(1)) : null,
      vertRateFpm:
        c.vertRateFpm !== null && Number.isFinite(c.vertRateFpm)
          ? Math.round(c.vertRateFpm)
          : null,
      squawk: c.squawk,
      onGround: c.onGround,
      category: c.category,
      typeCode: c.typeCode,
      registration: c.registration,
      airline: c.airline,
      originIata: null,
      destIata: null,
      seenPosSec: Number(c.seenPosSec.toFixed(2)),
      ts: c.ts,
    });
  }

  return { aircraft, discards };
}
