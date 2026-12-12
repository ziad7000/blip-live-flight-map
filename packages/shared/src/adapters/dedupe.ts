import type { Aircraft } from '../schemas/aircraft.js';

function metadataCompleteness(ac: Aircraft): number {
  let score = 0;
  if (ac.callsign) score += 2;
  if (ac.registration) score += 1;
  if (ac.typeCode) score += 1;
  if (ac.altBaroFt !== null) score += 1;
  if (ac.trackDeg !== null) score += 1;
  if (ac.groundSpeedKt !== null) score += 1;
  return score;
}

/**
 * Deduplicate aircraft across overlapping query circles by ICAO hex,
 * keeping the freshest fix (lowest seenPosSec) while preserving richer metadata.
 */
export function dedupeAircraftByHex(batches: readonly (readonly Aircraft[])[]): Aircraft[] {
  const byHex = new Map<string, Aircraft>();

  for (const batch of batches) {
    for (const ac of batch) {
      const existing = byHex.get(ac.hex);
      if (!existing) {
        byHex.set(ac.hex, ac);
        continue;
      }

      const incomingIsFresher =
        ac.seenPosSec < existing.seenPosSec - 0.05 ||
        (Math.abs(ac.seenPosSec - existing.seenPosSec) <= 0.05 &&
          metadataCompleteness(ac) > metadataCompleteness(existing));

      const primary = incomingIsFresher ? ac : existing;
      const secondary = incomingIsFresher ? existing : ac;

      byHex.set(ac.hex, {
        ...primary,
        callsign: primary.callsign ?? secondary.callsign,
        registration: primary.registration ?? secondary.registration,
        typeCode: primary.typeCode ?? secondary.typeCode,
        category: primary.category ?? secondary.category,
        airline: primary.airline ?? secondary.airline,
        squawk: primary.squawk ?? secondary.squawk,
        altBaroFt: primary.altBaroFt ?? secondary.altBaroFt,
        altGeomFt: primary.altGeomFt ?? secondary.altGeomFt,
        groundSpeedKt: primary.groundSpeedKt ?? secondary.groundSpeedKt,
        trackDeg: primary.trackDeg ?? secondary.trackDeg,
        vertRateFpm: primary.vertRateFpm ?? secondary.vertRateFpm,
        originIata: primary.originIata ?? secondary.originIata,
        destIata: primary.destIata ?? secondary.destIata,
      });
    }
  }

  return Array.from(byHex.values());
}
