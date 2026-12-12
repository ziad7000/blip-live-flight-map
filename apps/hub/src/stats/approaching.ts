import {
  angleDiffDeg,
  haversineNm,
  initialBearingDeg,
  type Aircraft,
  type AirportDefinition,
  type ApproachingFlight,
} from '@blip/shared';

/**
 * Identifies aircraft currently inbound/approaching an airport based on distance,
 * track bearing alignment, altitude, and descent profile, with an explicitly
 * estimated time of arrival computed from distance and ground speed.
 */
export function computeApproachingNow(
  aircraftList: readonly Aircraft[],
  airport: AirportDefinition,
  maxResults = 15,
): ApproachingFlight[] {
  const results: ApproachingFlight[] = [];

  for (const ac of aircraftList) {
    if (ac.onGround || ac.trackDeg === null) continue;

    const distNm = haversineNm(ac.lat, ac.lon, airport.lat, airport.lon);
    if (distNm < 1.5 || distNm > airport.approachRadiusNm) continue;

    const aglFt =
      ac.altBaroFt !== null ? Math.max(0, ac.altBaroFt - airport.elevationFt) : null;
    if (aglFt === null || aglFt > 24_000 || aglFt < 150) continue;

    const bearingToAirport = initialBearingDeg(ac.lat, ac.lon, airport.lat, airport.lon);
    const headingError = angleDiffDeg(ac.trackDeg, bearingToAirport);
    if (headingError > 35) continue;

    // Must be actively descending OR already low on final/base approach (< 8,000 ft within 25 NM)
    const isDescending = ac.vertRateFpm !== null && ac.vertRateFpm <= -150;
    const isLowFinal = distNm <= 25 && aglFt <= 8_000 && (ac.vertRateFpm ?? 0) <= 150;
    if (!isDescending && !isLowFinal) continue;

    // Exclude aircraft explicitly known from route enrichment to be bound elsewhere
    if (ac.destIata && ac.destIata !== airport.iata && distNm > 12) continue;

    const gs = ac.groundSpeedKt;
    const etaMinutes =
      gs !== null && gs >= 60 ? Math.max(1, Math.round((distNm / gs) * 60)) : null;

    results.push({
      hex: ac.hex,
      callsign: ac.callsign,
      airline: ac.airline,
      typeCode: ac.typeCode,
      originIata: ac.originIata,
      distanceNm: Number(distNm.toFixed(1)),
      altBaroFt: ac.altBaroFt,
      groundSpeedKt: gs,
      etaMinutes,
      lat: Number(ac.lat.toFixed(3)),
      lon: Number(ac.lon.toFixed(3)),
    });
  }

  return results
    .sort((a, b) => a.distanceNm - b.distanceNm)
    .slice(0, maxResults);
}
