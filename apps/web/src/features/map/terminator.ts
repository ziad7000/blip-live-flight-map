/**
 * Pure astronomical day/night solar terminator polygon generator.
 * Computes the subsolar point for a UTC timestamp and outputs a smooth
 * GeoJSON FeatureCollection covering the night hemisphere.
 */
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function getSubsolarPoint(date: Date): { lat: number; lon: number } {
  // Julian date from Unix ms
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  const n = jd - 2451545.0;
  const meanLon = (280.46 + 0.9856474 * n) % 360;
  const meanAnomaly = ((357.528 + 0.9856003 * n) % 360) * DEG_TO_RAD;
  const eclipticLon =
    (meanLon + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * DEG_TO_RAD;
  const obliquity = (23.439 - 0.0000004 * n) * DEG_TO_RAD;

  const declinationRad = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLon));
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  // Subsolar longitude is ~180 - 15*UTC (approximate equation of time within ~4 deg)
  let subsolarLon = 180 - utcHours * 15;
  if (subsolarLon > 180) subsolarLon -= 360;
  if (subsolarLon < -180) subsolarLon += 360;

  return {
    lat: declinationRad * RAD_TO_DEG,
    lon: subsolarLon,
  };
}

export function buildNightTerminatorGeoJson(date = new Date()): GeoJSON.FeatureCollection {
  const sun = getSubsolarPoint(date);
  const decRad = sun.lat * DEG_TO_RAD;
  const tanDec = Math.tan(decRad);

  const ring: [number, number][] = [];
  for (let lon = -180; lon <= 180; lon += 4) {
    const haRad = (lon - sun.lon) * DEG_TO_RAD;
    let latDeg: number;
    if (Math.abs(tanDec) < 1e-5) {
      latDeg = Math.cos(haRad) >= 0 ? 85 : -85;
    } else {
      latDeg = Math.atan(-Math.cos(haRad) / tanDec) * RAD_TO_DEG;
    }
    ring.push([lon, Math.max(-85, Math.min(85, Number(latDeg.toFixed(2))))]);
  }

  // Close the polygon across the winter pole (night hemisphere)
  const nightPoleLat = sun.lat >= 0 ? -85 : 85;
  ring.push([180, nightPoleLat]);
  ring.push([-180, nightPoleLat]);
  const first = ring[0];
  if (first) ring.push(first);

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          subsolarLat: Number(sun.lat.toFixed(2)),
          subsolarLon: Number(sun.lon.toFixed(2)),
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      },
    ],
  };
}

/** Returns true if a coordinate is currently in daylight (used for subtle sunlit altitude highlights). */
export function isDaylightAt(lat: number, lon: number, date = new Date()): boolean {
  const sun = getSubsolarPoint(date);
  const lat1 = lat * DEG_TO_RAD;
  const lat2 = sun.lat * DEG_TO_RAD;
  const dLon = (lon - sun.lon) * DEG_TO_RAD;
  const cosZenith =
    Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return cosZenith > 0;
}
