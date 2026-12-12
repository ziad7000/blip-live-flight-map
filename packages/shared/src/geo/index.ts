import { HEATMAP_CELL_DEG, type BBox } from '../constants.js';

const EARTH_RADIUS_NM = 3440.065;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeHeadingDeg(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/** Signed shortest angular difference from `fromDeg` to `toDeg` in (-180, 180]. */
export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  const diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return diff === -180 ? 180 : diff;
}

/** Unsigned smallest angular separation in [0, 180]. */
export function angleDiffDeg(aDeg: number, bDeg: number): number {
  return Math.abs(shortestAngleDeltaDeg(aDeg, bDeg));
}

/** Great-circle Haversine distance in nautical miles. */
export function haversineNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dPhi = (lat2 - lat1) * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const sinHalfLat = Math.sin(dPhi / 2);
  const sinHalfLon = Math.sin(dLambda / 2);
  const a = sinHalfLat * sinHalfLat + Math.cos(phi1) * Math.cos(phi2) * sinHalfLon * sinHalfLon;
  return 2 * EARTH_RADIUS_NM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/** Initial forward great-circle bearing from point 1 to point 2 in [0, 360). */
export function initialBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return normalizeHeadingDeg(Math.atan2(y, x) * RAD_TO_DEG);
}

/** Great-circle destination point given origin, true bearing (deg), and distance (NM). */
export function destinationPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceNm: number,
): { lat: number; lon: number } {
  if (distanceNm === 0) return { lat, lon };
  const angularDist = distanceNm / EARTH_RADIUS_NM;
  const theta = bearingDeg * DEG_TO_RAD;
  const phi1 = lat * DEG_TO_RAD;
  const lambda1 = lon * DEG_TO_RAD;

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const sinAd = Math.sin(angularDist);
  const cosAd = Math.cos(angularDist);

  const sinPhi2 = clamp(sinPhi1 * cosAd + cosPhi1 * sinAd * Math.cos(theta), -1, 1);
  const phi2 = Math.asin(sinPhi2);
  const lambda2 =
    lambda1 +
    Math.atan2(Math.sin(theta) * sinAd * cosPhi1, cosAd - sinPhi1 * sinPhi2);

  let nextLon = lambda2 * RAD_TO_DEG;
  if (nextLon > 180) nextLon -= 360;
  if (nextLon < -180) nextLon += 360;

  return {
    lat: phi2 * RAD_TO_DEG,
    lon: nextLon,
  };
}

/**
 * Spherical linear interpolation (slerp) along the shortest great-circle arc
 * between (lat1, lon1) and (lat2, lon2) for fraction in [0, 1].
 */
export function interpolateGreatCircle(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  fraction: number,
): { lat: number; lon: number } {
  const f = clamp(fraction, 0, 1);
  if (f <= 0) return { lat: lat1, lon: lon1 };
  if (f >= 1) return { lat: lat2, lon: lon2 };

  const phi1 = lat1 * DEG_TO_RAD;
  const lambda1 = lon1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const lambda2 = lon2 * DEG_TO_RAD;

  const cosPhi1 = Math.cos(phi1);
  const cosPhi2 = Math.cos(phi2);

  const x1 = cosPhi1 * Math.cos(lambda1);
  const y1 = cosPhi1 * Math.sin(lambda1);
  const z1 = Math.sin(phi1);

  const x2 = cosPhi2 * Math.cos(lambda2);
  const y2 = cosPhi2 * Math.sin(lambda2);
  const z2 = Math.sin(phi2);

  const dot = clamp(x1 * x2 + y1 * y2 + z1 * z2, -1, 1);
  const omega = Math.acos(dot);

  if (omega < 1e-6) {
    return {
      lat: lat1 + (lat2 - lat1) * f,
      lon: lon1 + (lon2 - lon1) * f,
    };
  }

  const sinOmega = Math.sin(omega);
  const a = Math.sin((1 - f) * omega) / sinOmega;
  const b = Math.sin(f * omega) / sinOmega;

  const x = a * x1 + b * x2;
  const y = a * y1 + b * y2;
  const z = a * z1 + b * z2;

  return {
    lat: Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD_TO_DEG,
    lon: Math.atan2(y, x) * RAD_TO_DEG,
  };
}

export interface DeadReckonInput {
  readonly lat: number;
  readonly lon: number;
  readonly trackDeg: number | null;
  readonly groundSpeedKt: number | null;
  readonly altBaroFt: number | null;
  readonly vertRateFpm: number | null;
  readonly onGround: boolean;
}

export interface DeadReckonResult {
  readonly lat: number;
  readonly lon: number;
  readonly altBaroFt: number | null;
}

/**
 * Advance aircraft position along its great-circle track and vertical rate.
 * Caps dtSec at maxExtrapolationSec so stale tracks never drift indefinitely.
 */
export function deadReckon(
  input: DeadReckonInput,
  dtSec: number,
  maxExtrapolationSec = 18,
): DeadReckonResult {
  const clampedDt = clamp(dtSec, 0, maxExtrapolationSec);
  if (clampedDt <= 0) {
    return { lat: input.lat, lon: input.lon, altBaroFt: input.altBaroFt };
  }

  let lat = input.lat;
  let lon = input.lon;
  if (
    input.groundSpeedKt !== null &&
    input.groundSpeedKt > 2 &&
    input.trackDeg !== null
  ) {
    const distNm = (input.groundSpeedKt * clampedDt) / 3600;
    const next = destinationPoint(input.lat, input.lon, input.trackDeg, distNm);
    lat = next.lat;
    lon = next.lon;
  }

  let altBaroFt = input.altBaroFt;
  if (!input.onGround && altBaroFt !== null && input.vertRateFpm !== null && input.vertRateFpm !== 0) {
    altBaroFt = Math.max(0, Math.round(altBaroFt + (input.vertRateFpm * clampedDt) / 60));
  }

  return { lat, lon, altBaroFt };
}

export function isInsideBbox(lat: number, lon: number, bbox: BBox): boolean {
  return lat >= bbox.minLat && lat <= bbox.maxLat && lon >= bbox.minLon && lon <= bbox.maxLon;
}

/** Convert (lat, lon) to a deterministic integer grid key for corridor heatmaps. */
export function heatmapCellForCoord(
  lat: number,
  lon: number,
  cellDeg = HEATMAP_CELL_DEG,
): string {
  const latIdx = Math.floor(lat / cellDeg);
  const lonIdx = Math.floor(lon / cellDeg);
  return `${latIdx}:${lonIdx}`;
}

/** Return center (lat, lon) of a heatmap grid cell key. */
export function coordForHeatmapCell(
  cellKey: string,
  cellDeg = HEATMAP_CELL_DEG,
): { lat: number; lon: number } | null {
  const parts = cellKey.split(':');
  if (parts.length !== 2) return null;
  const latIdx = Number(parts[0]);
  const lonIdx = Number(parts[1]);
  if (!Number.isInteger(latIdx) || !Number.isInteger(lonIdx)) return null;
  return {
    lat: Number(((latIdx + 0.5) * cellDeg).toFixed(3)),
    lon: Number(((lonIdx + 0.5) * cellDeg).toFixed(3)),
  };
}
