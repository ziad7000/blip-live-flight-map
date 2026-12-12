import {
  destinationPoint,
  haversineNm,
  interpolateGreatCircle,
  type AirportDefinition,
} from '@blip/shared';

export interface RangeRingSegment {
  readonly path: [number, number][];
  readonly radiusNm: number;
}

export interface RunwayTickSegment {
  readonly path: [number, number][];
}

export interface AirportRadarGeometry {
  readonly icao: string;
  readonly rangeRings: RangeRingSegment[];
  readonly runwayTicks: RunwayTickSegment[];
}

const airportGeoCache = new Map<string, AirportRadarGeometry>();

/**
 * Build cached dashed concentric 10 NM and 25 NM ATC range rings plus oriented
 * runway axis ticks from real `runwayHeadingsDeg` for a highlighted airport hub.
 */
export function getAirportRadarGeometry(airport: AirportDefinition): AirportRadarGeometry {
  const cached = airportGeoCache.get(airport.icao);
  if (cached) return cached;

  const rangeRings: RangeRingSegment[] = [];
  for (const radiusNm of [10, 25]) {
    // 36 dashed arcs around the 360° perimeter
    const dashCount = radiusNm === 10 ? 28 : 40;
    const stepDeg = 360 / dashCount;
    for (let i = 0; i < dashCount; i++) {
      const startDeg = i * stepDeg;
      const endDeg = startDeg + stepDeg * 0.58;
      const p1 = destinationPoint(airport.lat, airport.lon, startDeg, radiusNm);
      const p2 = destinationPoint(airport.lat, airport.lon, (startDeg + endDeg) / 2, radiusNm);
      const p3 = destinationPoint(airport.lat, airport.lon, endDeg, radiusNm);
      rangeRings.push({
        radiusNm,
        path: [
          [p1.lon, p1.lat],
          [p2.lon, p2.lat],
          [p3.lon, p3.lat],
        ],
      });
    }
  }

  // Deduplicate reciprocal runway headings (e.g. 165 and 345 share one axis)
  const seenAxes = new Set<number>();
  const runwayTicks: RunwayTickSegment[] = [];
  for (const hdg of airport.runwayHeadingsDeg) {
    const axis = Math.round(((hdg % 180) + 180) % 180);
    if (seenAxes.has(axis)) continue;
    seenAxes.add(axis);

    const endA = destinationPoint(airport.lat, airport.lon, axis, 3.8);
    const endB = destinationPoint(airport.lat, airport.lon, axis + 180, 3.8);
    runwayTicks.push({
      path: [
        [endA.lon, endA.lat],
        [endB.lon, endB.lat],
      ],
    });
  }

  const result: AirportRadarGeometry = {
    icao: airport.icao,
    rangeRings,
    runwayTicks,
  };
  airportGeoCache.set(airport.icao, result);
  return result;
}

/** Build a subtle 26° rotating radar sweep sector polygon + leading sweep beam around an airport. */
export function buildRadarSweepSector(
  lat: number,
  lon: number,
  angleDeg: number,
  radiusNm = 25,
): {
  readonly sector: [number, number][];
  readonly beam: [number, number][];
} {
  const sector: [number, number][] = [[lon, lat]];
  const sweepWidth = 26;
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const a = angleDeg - sweepWidth + (sweepWidth * i) / steps;
    const pt = destinationPoint(lat, lon, a, radiusNm);
    sector.push([pt.lon, pt.lat]);
  }
  sector.push([lon, lat]);

  const tip = destinationPoint(lat, lon, angleDeg, radiusNm);
  return {
    sector,
    beam: [
      [lon, lat],
      [tip.lon, tip.lat],
    ],
  };
}

/** Sample a smooth spherical great-circle path between two coordinates. */
export function sampleGreatCirclePath(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  segments = 36,
): [number, number][] {
  const distNm = haversineNm(lat1, lon1, lat2, lon2);
  if (distNm < 1) return [];
  const count = Math.max(8, Math.min(segments, Math.ceil(distNm / 35)));
  const path: [number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const pt = interpolateGreatCircle(lat1, lon1, lat2, lon2, i / count);
    path.push([pt.lon, pt.lat]);
  }
  return path;
}

export interface FlowingPulseSegment {
  readonly path: [number, number][];
  readonly color: [number, number, number, number];
}

/**
 * Build subtle marching Signal Amber energy pulses flowing from an aircraft's
 * live position toward its destination airport along the great-circle arc.
 */
export function buildDestinationPulseArc(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  phase01: number,
  alphaScale = 1,
): {
  readonly basePath: [number, number][];
  readonly pulses: FlowingPulseSegment[];
} {
  const basePath = sampleGreatCirclePath(lat1, lon1, lat2, lon2, 42);
  if (basePath.length < 2) return { basePath: [], pulses: [] };

  const pulses: FlowingPulseSegment[] = [];
  const pulseCount = 3;
  const pulseSpan = 0.14;

  for (let p = 0; p < pulseCount; p++) {
    const head = (phase01 + p / pulseCount) % 1;
    const tail = Math.max(0, head - pulseSpan);
    if (head - tail < 0.015) continue;

    const subSteps = 6;
    let prev = interpolateGreatCircle(lat1, lon1, lat2, lon2, tail);
    for (let s = 1; s <= subSteps; s++) {
      const f = tail + ((head - tail) * s) / subSteps;
      const next = interpolateGreatCircle(lat1, lon1, lat2, lon2, f);
      // Taper cleanly at endpoints & head
      const edgeFade = Math.min(1, head * 6) * Math.min(1, (1 - tail) * 5);
      const alpha = Math.round((30 + (s / subSteps) * 195) * edgeFade * alphaScale);
      if (alpha > 4) {
        pulses.push({
          path: [
            [prev.lon, prev.lat],
            [next.lon, next.lat],
          ],
          color: [229, 153, 62, alpha],
        });
      }
      prev = next;
    }
  }

  return { basePath, pulses };
}
