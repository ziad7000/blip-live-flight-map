import {
  destinationPoint,
  haversineNm,
  initialBearingDeg,
  interpolateGreatCircle,
  normalizeHeadingDeg,
  shortestAngleDeltaDeg,
} from '@blip/shared';
import type { RenderedAircraft } from './interpolator';
import { lookupWorldAirportCoords } from './world-airports';

export const INTRO_TARGET_COUNT = 20;
export const INTRO_FLIGHT_END_MS = 2600;
export const INTRO_TOTAL_MS = 3000;
export const INTRO_MAX_STAGGER_MS = 350;

export interface IntroFlightPlan {
  readonly hex: string;
  readonly originLat: number;
  readonly originLon: number;
  readonly hasRealOrigin: boolean;
  readonly delayMs: number;
  readonly durationMs: number;
  readonly fallbackLat: number;
  readonly fallbackLon: number;
  readonly fallbackTrackDeg: number;
}

export interface IntroTrailSegment {
  readonly path: [number, number][];
  readonly color: [number, number, number, number];
}

type CorridorBucket = 'istanbul' | 'athens' | 'eastmed' | 'gulf' | 'other';

function classifyCorridor(lat: number, lon: number): CorridorBucket {
  if (lon >= 43) return 'gulf';
  if (lat >= 38.5 && lon >= 25.5) return 'istanbul';
  if (lat >= 34 && lon < 27.5) return 'athens';
  if (lat < 38.5 && lon >= 25.5 && lon < 43) return 'eastmed';
  return 'other';
}

function resolveRealOrigin(ac: RenderedAircraft): readonly [number, number] | null {
  if (
    typeof ac.originLat === 'number' &&
    typeof ac.originLon === 'number' &&
    Number.isFinite(ac.originLat) &&
    Number.isFinite(ac.originLon)
  ) {
    return [ac.originLat, ac.originLon];
  }
  return lookupWorldAirportCoords(ac.originIata);
}

/**
 * Deterministically select up to 20 real airborne flights distributed evenly across
 * Istanbul, Athens/Aegean, East Med/Egypt, and Dubai/Gulf corridors.
 * Prefers flights with resolved real origin airport coordinates; fills any remainder
 * via spherical back-projection (250–450 NM behind reverse heading).
 */
export function selectIntroFlights(
  liveAircraft: readonly RenderedAircraft[],
  targetCount = INTRO_TARGET_COUNT,
): IntroFlightPlan[] {
  const airborne = liveAircraft.filter((ac) => !ac.onGround);
  if (airborne.length === 0) return [];

  const buckets: Record<CorridorBucket, RenderedAircraft[]> = {
    istanbul: [],
    athens: [],
    eastmed: [],
    gulf: [],
    other: [],
  };

  for (const ac of airborne) {
    buckets[classifyCorridor(ac.lat, ac.lon)].push(ac);
  }

  // Within each regional corridor, prioritize flights with real resolved origins,
  // then higher cruising flights so trajectories read clearly across the map.
  const sortCorridor = (list: RenderedAircraft[]) =>
    list.sort((a, b) => {
      const aReal = resolveRealOrigin(a) !== null ? 1 : 0;
      const bReal = resolveRealOrigin(b) !== null ? 1 : 0;
      if (aReal !== bReal) return bReal - aReal;
      return (b.altBaroFt ?? 0) - (a.altBaroFt ?? 0);
    });

  sortCorridor(buckets.istanbul);
  sortCorridor(buckets.athens);
  sortCorridor(buckets.eastmed);
  sortCorridor(buckets.gulf);
  sortCorridor(buckets.other);

  const order: CorridorBucket[] = ['istanbul', 'eastmed', 'gulf', 'athens', 'other'];
  const cursors: Record<CorridorBucket, number> = {
    istanbul: 0,
    athens: 0,
    eastmed: 0,
    gulf: 0,
    other: 0,
  };

  const chosen: RenderedAircraft[] = [];
  const chosenHex = new Set<string>();

  while (chosen.length < targetCount) {
    let pickedAny = false;
    for (const key of order) {
      if (chosen.length >= targetCount) break;
      const list = buckets[key];
      while (cursors[key] < list.length) {
        const candidate = list[cursors[key]];
        cursors[key] += 1;
        if (candidate && !chosenHex.has(candidate.hex)) {
          chosenHex.add(candidate.hex);
          chosen.push(candidate);
          pickedAny = true;
          break;
        }
      }
    }
    if (!pickedAny) break;
  }

  const count = chosen.length;
  return chosen.map((ac, idx) => {
    const realOrigin = resolveRealOrigin(ac);
    let originLat: number;
    let originLon: number;
    let hasRealOrigin = false;

    if (realOrigin && haversineNm(realOrigin[0], realOrigin[1], ac.lat, ac.lon) >= 25) {
      originLat = realOrigin[0];
      originLon = realOrigin[1];
      hasRealOrigin = true;
    } else {
      const reverseHeading = normalizeHeadingDeg((ac.trackDeg ?? 90) + 180);
      const backDistanceNm = 250 + ((idx * 37) % 201); // 250–450 NM spread
      const back = destinationPoint(ac.lat, ac.lon, reverseHeading, backDistanceNm);
      originLat = back.lat;
      originLon = back.lon;
    }

    const delayMs =
      count > 1 ? Math.round((idx / (count - 1)) * INTRO_MAX_STAGGER_MS) : 0;
    const durationMs = Math.max(1200, INTRO_FLIGHT_END_MS - delayMs);

    return {
      hex: ac.hex,
      originLat,
      originLon,
      hasRealOrigin,
      delayMs,
      durationMs,
      fallbackLat: ac.lat,
      fallbackLon: ac.lon,
      fallbackTrackDeg: ac.trackDeg,
    };
  });
}

/**
 * Evaluate animated position and great-circle bearing for a single intro flight at `elapsedMs`,
 * targeting the aircraft's LIVE dead-reckoned coordinates so handoff has zero snap.
 */
export function evaluateIntroFlight(
  plan: IntroFlightPlan,
  liveAc: RenderedAircraft | undefined,
  elapsedMs: number,
): {
  lat: number;
  lon: number;
  trackDeg: number;
  eased: number;
  started: boolean;
} {
  const targetLat = liveAc?.lat ?? plan.fallbackLat;
  const targetLon = liveAc?.lon ?? plan.fallbackLon;
  const targetTrack = liveAc?.trackDeg ?? plan.fallbackTrackDeg;

  const localMs = elapsedMs - plan.delayMs;
  if (localMs <= 0) {
    const startBearing = initialBearingDeg(plan.originLat, plan.originLon, targetLat, targetLon);
    return {
      lat: plan.originLat,
      lon: plan.originLon,
      trackDeg: startBearing,
      eased: 0,
      started: false,
    };
  }

  const u = Math.min(1, localMs / plan.durationMs);
  const eased = 1 - Math.pow(1 - u, 3); // cubic ease-out

  if (eased >= 0.9999) {
    return {
      lat: targetLat,
      lon: targetLon,
      trackDeg: targetTrack,
      eased: 1,
      started: true,
    };
  }

  const pos = interpolateGreatCircle(plan.originLat, plan.originLon, targetLat, targetLon, eased);
  const arcBearing = initialBearingDeg(pos.lat, pos.lon, targetLat, targetLon);

  // Smoothly blend bearing into actual live heading during the last 12% of arrival
  let trackDeg = arcBearing;
  if (eased > 0.88) {
    const blend = (eased - 0.88) / 0.12;
    trackDeg = normalizeHeadingDeg(
      arcBearing + shortestAngleDeltaDeg(arcBearing, targetTrack) * blend,
    );
  }

  return {
    lat: pos.lat,
    lon: pos.lon,
    trackDeg,
    eased,
    started: true,
  };
}

/**
 * Build sweeping low-opacity trail segments from each flight's origin to its current
 * animated position, smoothly fading trails out as flights settle into live mode.
 */
export function buildIntroTrailSegments(
  plans: readonly IntroFlightPlan[],
  liveByHex: ReadonlyMap<string, RenderedAircraft>,
  elapsedMs: number,
  colorForAc: (ac: RenderedAircraft | undefined) => readonly [number, number, number],
): IntroTrailSegment[] {
  if (elapsedMs >= 2900) return [];
  // Fade out smoothly from 2.05s -> 2.85s as planes arrive
  const globalFade =
    elapsedMs <= 2050 ? 1 : Math.max(0, 1 - (elapsedMs - 2050) / 800);
  if (globalFade <= 0.01) return [];

  const segments: IntroTrailSegment[] = [];
  const steps = 10;

  for (const plan of plans) {
    const liveAc = liveByHex.get(plan.hex);
    const localMs = elapsedMs - plan.delayMs;
    if (localMs <= 0) continue;

    const u = Math.min(1, localMs / plan.durationMs);
    const eased = 1 - Math.pow(1 - u, 3);
    if (eased <= 0.02) continue;

    const targetLat = liveAc?.lat ?? plan.fallbackLat;
    const targetLon = liveAc?.lon ?? plan.fallbackLon;
    const [r, g, b] = colorForAc(liveAc);
    // Subtle blend toward Signal Amber (#E5993E) so arcs feel cohesive with the radar
    const cr = Math.round(r * 0.65 + 229 * 0.35);
    const cg = Math.round(g * 0.65 + 153 * 0.35);
    const cb = Math.round(b * 0.65 + 62 * 0.35);

    let prev = interpolateGreatCircle(plan.originLat, plan.originLon, targetLat, targetLon, 0);
    for (let i = 1; i <= steps; i++) {
      const frac = (i / steps) * eased;
      const next = interpolateGreatCircle(
        plan.originLat,
        plan.originLon,
        targetLat,
        targetLon,
        frac,
      );
      const segProgress = i / steps;
      const alpha = Math.round((14 + segProgress * 104) * globalFade);
      if (alpha > 2) {
        segments.push({
          path: [
            [prev.lon, prev.lat],
            [next.lon, next.lat],
          ],
          color: [cr, cg, cb, alpha],
        });
      }
      prev = next;
    }
  }

  return segments;
}
