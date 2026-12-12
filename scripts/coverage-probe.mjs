#!/usr/bin/env node
/**
 * Milestone 0: Polite Eastern Med & MENA ADS-B coverage & source evaluation script.
 *
 * After our initial Egypt-only probe proved free terrestrial ADS-B receivers inside
 * Egypt yield only 4-9 high-altitude aircraft and 0 low-altitude airport fixes at
 * CAI/HRG/SSH, this script measures the expanded Eastern Med & MENA Corridors
 * footprint (Istanbul, Athens, East Med / Egypt, Red Sea / Sinai, Dubai / Gulf).
 *
 * Usage:
 *   node scripts/coverage-probe.mjs --max-cycles 1 --save-fixtures fixtures/upstreams --out /tmp/sanity.json
 *   node scripts/coverage-probe.mjs --duration-min 60 --interval-sec 60 --out /tmp/full-60m.json
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const USER_AGENT =
  'BlipFlightMap/0.1 (Eastern Med & MENA ADS-B coverage experiment; https://github.com/ziad7000/blip-live-flight-map)';

// 5 overlapping/regional circles <= 250 NM each covering Eastern Med, Egypt/Red Sea, and Gulf
const CIRCLES = [
  { id: 'istanbul-marmara', name: 'Istanbul & Marmara', lat: 41.0, lon: 29.0, radiusNm: 220 },
  { id: 'athens-aegean', name: 'Athens & Aegean', lat: 37.6, lon: 24.5, radiusNm: 220 },
  { id: 'eastmed-egypt', name: 'East Med, Cyprus & Nile Delta', lat: 32.5, lon: 32.5, radiusNm: 250 },
  { id: 'redsea-sinai', name: 'Red Sea, Sinai & Upper Egypt', lat: 28.0, lon: 34.0, radiusNm: 220 },
  { id: 'gulf-dubai', name: 'Arabian Gulf (DXB/DOH/AUH)', lat: 25.25, lon: 55.36, radiusNm: 220 },
];

// Full Eastern Med + Egypt + Gulf bounding box
const REGION_BBOX = { minLat: 22.0, maxLat: 43.5, minLon: 20.5, maxLon: 58.5 };
const EGYPT_BBOX = { minLat: 22.0, maxLat: 32.0, minLon: 24.5, maxLon: 37.0 };

const MAJOR_AIRPORTS = [
  { icao: 'LTFM', iata: 'IST', lat: 41.2753, lon: 28.7519, elevFt: 325 },
  { icao: 'LGAV', iata: 'ATH', lat: 37.9364, lon: 23.9445, elevFt: 308 },
  { icao: 'OMDB', iata: 'DXB', lat: 25.2528, lon: 55.3644, elevFt: 62 },
  { icao: 'HECA', iata: 'CAI', lat: 30.1219, lon: 31.4056, elevFt: 382 },
  { icao: 'OTHH', iata: 'DOH', lat: 25.2731, lon: 51.6081, elevFt: 13 },
  { icao: 'OJAI', iata: 'AMM', lat: 31.7226, lon: 35.9932, elevFt: 2395 },
  { icao: 'HEGN', iata: 'HRG', lat: 27.1783, lon: 33.7994, elevFt: 52 },
  { icao: 'HESH', iata: 'SSH', lat: 27.9773, lon: 34.395, elevFt: 143 },
];

const SOURCES = [
  {
    id: 'adsb-lol',
    name: 'adsb.lol',
    minSpacingMs: 1300,
    mode: 'circles',
    buildUrl: (c) => `https://api.adsb.lol/v2/point/${c.lat}/${c.lon}/${c.radiusNm}`,
    parse: parseAdsbxV2,
  },
  {
    id: 'adsb-fi',
    name: 'adsb.fi',
    minSpacingMs: 1400,
    mode: 'circles',
    buildUrl: (c) =>
      `https://opendata.adsb.fi/api/v3/lat/${c.lat}/lon/${c.lon}/dist/${c.radiusNm}`,
    fallbackUrl: (c) =>
      `https://opendata.adsb.fi/api/v2/lat/${c.lat}/lon/${c.lon}/dist/${c.radiusNm}`,
    parse: parseAdsbxV2,
  },
  {
    id: 'airplanes-live',
    name: 'airplanes.live',
    minSpacingMs: 1400,
    mode: 'circles',
    // Skip after consecutive timeouts in a single run so it doesn't stall cycles
    maxConsecutiveTimeouts: 2,
    buildUrl: (c) => `https://api.airplanes.live/v2/point/${c.lat}/${c.lon}/${c.radiusNm}`,
    parse: parseAdsbxV2,
  },
  {
    id: 'opensky',
    name: 'OpenSky Network',
    minSpacingMs: 10000,
    mode: 'bbox',
    everyNCycles: 5,
    buildUrl: () =>
      `https://opensky-network.org/api/states/all?lamin=${REGION_BBOX.minLat}&lomin=${REGION_BBOX.minLon}&lamax=${REGION_BBOX.maxLat}&lomax=${REGION_BBOX.maxLon}`,
    parse: parseOpenSky,
  },
];

function parseArgs(argv) {
  const args = {
    durationMin: 3,
    intervalSec: 60,
    out: null,
    saveFixtures: null,
    checkAdsbdb: true,
    maxCycles: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--duration-min' && v) {
      args.durationMin = Number(v);
      i++;
    } else if (k === '--interval-sec' && v) {
      args.intervalSec = Number(v);
      i++;
    } else if (k === '--max-cycles' && v) {
      args.maxCycles = Number(v);
      i++;
    } else if (k === '--out' && v) {
      args.out = v;
      i++;
    } else if (k === '--save-fixtures' && v) {
      args.saveFixtures = v;
      i++;
    } else if (k === '--no-adsbdb') {
      args.checkAdsbdb = false;
    }
  }
  return args;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function haversineNm(lat1, lon1, lat2, lon2) {
  const R_NM = 3440.065;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function insideBox(lat, lon, box) {
  return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;
}

function classifyRegion(lat, lon) {
  if (lon >= 48.0 && lat <= 30.5) return 'arabian-gulf';
  if (lat >= 38.8 && lon >= 25.0 && lon <= 36.0) return 'istanbul-anatolia';
  if (lat >= 34.5 && lat < 40.5 && lon >= 20.5 && lon < 28.5) return 'athens-aegean';
  if (insideBox(lat, lon, EGYPT_BBOX)) return 'egypt-red-sea';
  if (lat >= 31.0 && lat < 37.5 && lon >= 28.5 && lon <= 38.0) return 'eastmed-levant';
  return 'other-mena';
}

function classifyAltitude(altFt, onGround) {
  if (onGround) return 'on_ground';
  if (altFt == null || Number.isNaN(altFt)) return 'unknown';
  if (altFt < 5000) return 'low_0_5k';
  if (altFt < 20000) return 'mid_5k_20k';
  if (altFt < 35000) return 'high_20k_35k';
  return 'cruise_35k_plus';
}

function parseAdsbxV2(json) {
  const list = Array.isArray(json?.ac)
    ? json.ac
    : Array.isArray(json?.aircraft)
      ? json.aircraft
      : [];
  const out = [];
  for (const raw of list) {
    if (typeof raw?.hex !== 'string') continue;
    const lat = typeof raw.lat === 'number' ? raw.lat : null;
    const lon = typeof raw.lon === 'number' ? raw.lon : null;
    if (lat === null || lon === null) continue;
    const onGround = raw.alt_baro === 'ground' || raw.ground === true;
    const altBaroFt =
      typeof raw.alt_baro === 'number'
        ? raw.alt_baro
        : typeof raw.alt_geom === 'number'
          ? raw.alt_geom
          : null;
    out.push({
      hex: raw.hex.trim().toUpperCase(),
      callsign: typeof raw.flight === 'string' ? raw.flight.trim() || null : null,
      lat,
      lon,
      altFt: altBaroFt,
      onGround,
      gsKt: typeof raw.gs === 'number' ? raw.gs : null,
      seenPosSec:
        typeof raw.seen_pos === 'number'
          ? raw.seen_pos
          : typeof raw.seen === 'number'
            ? raw.seen
            : 0,
    });
  }
  return out;
}

function parseOpenSky(json) {
  const states = Array.isArray(json?.states) ? json.states : [];
  const out = [];
  for (const s of states) {
    if (!Array.isArray(s) || typeof s[0] !== 'string') continue;
    const lon = typeof s[5] === 'number' ? s[5] : null;
    const lat = typeof s[6] === 'number' ? s[6] : null;
    if (lat === null || lon === null) continue;
    const baroM = typeof s[7] === 'number' ? s[7] : typeof s[13] === 'number' ? s[13] : null;
    out.push({
      hex: s[0].trim().toUpperCase(),
      callsign: typeof s[1] === 'string' ? s[1].trim() || null : null,
      lat,
      lon,
      altFt: baroM !== null ? Math.round(baroM * 3.28084) : null,
      onGround: Boolean(s[8]),
      gsKt: typeof s[9] === 'number' ? Number((s[9] * 1.94384).toFixed(1)) : null,
      seenPosSec:
        typeof s[3] === 'number' && typeof json?.time === 'number'
          ? Math.max(0, json.time - s[3])
          : 0,
    });
  }
  return out;
}

async function fetchJsonWithTiming(url, timeoutMs = 10000) {
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    const rateHeaders = {};
    for (const [k, v] of res.headers.entries()) {
      if (/rate|limit|retry|remaining/i.test(k)) rateHeaders[k] = v;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, latencyMs, rateHeaders, error: text.slice(0, 200) };
    }
    const json = await res.json();
    return { ok: true, status: res.status, latencyMs, rateHeaders, json };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: false,
      status: 0,
      latencyMs,
      rateHeaders: {},
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function initSourceStats(src) {
  return {
    id: src.id,
    name: src.name,
    requests: 0,
    successes: 0,
    errors: 0,
    consecutiveTimeouts: 0,
    skippedDueToTimeouts: false,
    rateLimited429: 0,
    statusCounts: {},
    rateHeadersObserved: [],
    latenciesMs: [],
    cycleCountsRegion: [],
    cycleCountsEgypt: [],
    uniqueHexesRegion: new Set(),
    uniqueHexesEgypt: new Set(),
    uniqueByRegion: {
      'istanbul-anatolia': new Set(),
      'athens-aegean': new Set(),
      'eastmed-levant': new Set(),
      'egypt-red-sea': new Set(),
      'arabian-gulf': new Set(),
      'other-mena': new Set(),
    },
    uniqueByAltBand: {
      on_ground: new Set(),
      low_0_5k: new Set(),
      mid_5k_20k: new Set(),
      high_20k_35k: new Set(),
      cruise_35k_plus: new Set(),
      unknown: new Set(),
    },
    airportLowAltUnique: Object.fromEntries(MAJOR_AIRPORTS.map((a) => [a.iata, new Set()])),
    seenPosSamplesSec: [],
    sampleCallsigns: new Set(),
    dropouts: 0,
    lastCycleHexes: null,
    resolvedEndpoint: null,
    savedFixtures: new Set(),
  };
}

function serializeReport(startedAt, statsMap, adsbdbResult, cyclesCompleted) {
  const sources = {};
  for (const [id, st] of Object.entries(statsMap)) {
    const avg = (arr) =>
      arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : 0;

    sources[id] = {
      name: st.name,
      resolvedEndpoint: st.resolvedEndpoint,
      skippedDueToTimeouts: st.skippedDueToTimeouts,
      requests: st.requests,
      successes: st.successes,
      errors: st.errors,
      rateLimited429: st.rateLimited429,
      statusCounts: st.statusCounts,
      rateHeadersObserved: st.rateHeadersObserved.slice(0, 5),
      latencyMs: {
        p50: percentile(st.latenciesMs, 50),
        p95: percentile(st.latenciesMs, 95),
        max: st.latenciesMs.length ? Math.max(...st.latenciesMs) : null,
      },
      seenPosSecP50: percentile(st.seenPosSamplesSec, 50),
      seenPosSecP95: percentile(st.seenPosSamplesSec, 95),
      regionAircraftPerCycle: {
        avg: avg(st.cycleCountsRegion),
        min: st.cycleCountsRegion.length ? Math.min(...st.cycleCountsRegion) : 0,
        max: st.cycleCountsRegion.length ? Math.max(...st.cycleCountsRegion) : 0,
      },
      egyptAircraftPerCycle: {
        avg: avg(st.cycleCountsEgypt),
        min: st.cycleCountsEgypt.length ? Math.min(...st.cycleCountsEgypt) : 0,
        max: st.cycleCountsEgypt.length ? Math.max(...st.cycleCountsEgypt) : 0,
      },
      uniqueHexesRegion: st.uniqueHexesRegion.size,
      uniqueHexesEgypt: st.uniqueHexesEgypt.size,
      uniqueByRegion: Object.fromEntries(
        Object.entries(st.uniqueByRegion).map(([k, set]) => [k, set.size]),
      ),
      uniqueByAltBand: Object.fromEntries(
        Object.entries(st.uniqueByAltBand).map(([k, set]) => [k, set.size]),
      ),
      airportLowAltWithin15Nm: Object.fromEntries(
        Object.entries(st.airportLowAltUnique).map(([k, set]) => [k, set.size]),
      ),
      dropoutsObserved: st.dropouts,
      sampleCallsigns: [...st.sampleCallsigns].slice(0, 20),
    };
  }

  return {
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    elapsedMin: Number(((Date.now() - startedAt) / 60000).toFixed(2)),
    cyclesCompleted,
    circles: CIRCLES,
    regionBbox: REGION_BBOX,
    egyptBbox: EGYPT_BBOX,
    sources,
    adsbdbSample: adsbdbResult,
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const startedAt = Date.now();
  const endAt = startedAt + args.durationMin * 60 * 1000;

  if (args.saveFixtures) {
    await fs.mkdir(args.saveFixtures, { recursive: true });
  }

  const statsMap = Object.fromEntries(SOURCES.map((s) => [s.id, initSourceStats(s)]));
  let cyclesCompleted = 0;

  console.log(
    `[coverage-probe] Eastern Med & MENA: duration=${args.durationMin}m, interval=${args.intervalSec}s, maxCycles=${args.maxCycles ?? 'none'}`,
  );

  while (true) {
    if (args.maxCycles !== null && cyclesCompleted >= args.maxCycles) break;
    if (cyclesCompleted > 0 && Date.now() >= endAt) break;

    const cycleStart = Date.now();
    cyclesCompleted++;

    for (const src of SOURCES) {
      const st = statsMap[src.id];
      if (st.skippedDueToTimeouts) continue;
      if (src.everyNCycles && (cyclesCompleted - 1) % src.everyNCycles !== 0) continue;

      const merged = new Map();
      let cycleHadSuccess = false;

      if (src.mode === 'circles') {
        for (let ci = 0; ci < CIRCLES.length; ci++) {
          const circle = CIRCLES[ci];
          let url = src.buildUrl(circle);
          let res = await fetchJsonWithTiming(url);
          if (!res.ok && res.status === 404 && src.fallbackUrl) {
            url = src.fallbackUrl(circle);
            res = await fetchJsonWithTiming(url);
          }

          st.requests++;
          st.statusCounts[String(res.status)] = (st.statusCounts[String(res.status)] ?? 0) + 1;
          st.latenciesMs.push(res.latencyMs);
          if (res.status === 429) st.rateLimited429++;
          if (Object.keys(res.rateHeaders).length && st.rateHeadersObserved.length < 5) {
            st.rateHeadersObserved.push(res.rateHeaders);
          }

          if (res.ok) {
            st.successes++;
            st.consecutiveTimeouts = 0;
            cycleHadSuccess = true;
            if (!st.resolvedEndpoint) st.resolvedEndpoint = url;

            if (
              args.saveFixtures &&
              !st.savedFixtures.has(circle.id) &&
              (circle.id === 'istanbul-marmara' || circle.id === 'gulf-dubai' || circle.id === 'eastmed-egypt')
            ) {
              const fixturePath = path.join(args.saveFixtures, `${src.id}-${circle.id}.json`);
              await fs.writeFile(fixturePath, JSON.stringify(res.json, null, 2));
              st.savedFixtures.add(circle.id);
            }

            for (const ac of src.parse(res.json)) {
              const prev = merged.get(ac.hex);
              if (!prev || ac.seenPosSec < prev.seenPosSec) {
                merged.set(ac.hex, ac);
              }
            }
          } else {
            st.errors++;
            if (res.status === 0) {
              st.consecutiveTimeouts++;
              if (src.maxConsecutiveTimeouts && st.consecutiveTimeouts >= src.maxConsecutiveTimeouts) {
                st.skippedDueToTimeouts = true;
                break;
              }
            }
          }

          if (ci < CIRCLES.length - 1) {
            await sleep(src.minSpacingMs);
          }
        }
      } else {
        const url = src.buildUrl();
        const res = await fetchJsonWithTiming(url, 12000);
        st.requests++;
        st.statusCounts[String(res.status)] = (st.statusCounts[String(res.status)] ?? 0) + 1;
        st.latenciesMs.push(res.latencyMs);
        if (res.status === 429) st.rateLimited429++;
        if (Object.keys(res.rateHeaders).length && st.rateHeadersObserved.length < 5) {
          st.rateHeadersObserved.push(res.rateHeaders);
        }

        if (res.ok) {
          st.successes++;
          cycleHadSuccess = true;
          if (!st.resolvedEndpoint) st.resolvedEndpoint = url;
          if (args.saveFixtures && !st.savedFixtures.has('mena')) {
            const fixturePath = path.join(args.saveFixtures, `${src.id}-mena.json`);
            await fs.writeFile(fixturePath, JSON.stringify(res.json, null, 2));
            st.savedFixtures.add('mena');
          }
          for (const ac of src.parse(res.json)) {
            merged.set(ac.hex, ac);
          }
        } else {
          st.errors++;
        }
      }

      if (cycleHadSuccess) {
        let regionCount = 0;
        let egyptCount = 0;
        const currentRegionHexes = new Set();

        for (const ac of merged.values()) {
          if (ac.seenPosSec != null && st.seenPosSamplesSec.length < 25000) {
            st.seenPosSamplesSec.push(ac.seenPosSec);
          }
          if (!insideBox(ac.lat, ac.lon, REGION_BBOX)) continue;
          regionCount++;
          currentRegionHexes.add(ac.hex);
          st.uniqueHexesRegion.add(ac.hex);
          if (insideBox(ac.lat, ac.lon, EGYPT_BBOX)) {
            egyptCount++;
            st.uniqueHexesEgypt.add(ac.hex);
          }
          const region = classifyRegion(ac.lat, ac.lon);
          st.uniqueByRegion[region].add(ac.hex);
          const altBand = classifyAltitude(ac.altFt, ac.onGround);
          st.uniqueByAltBand[altBand].add(ac.hex);
          if (ac.callsign && st.sampleCallsigns.size < 40) {
            st.sampleCallsigns.add(ac.callsign);
          }

          for (const ap of MAJOR_AIRPORTS) {
            const distNm = haversineNm(ac.lat, ac.lon, ap.lat, ap.lon);
            const aglFt = ac.altFt !== null ? ac.altFt - ap.elevFt : null;
            if (distNm <= 15 && (ac.onGround || (aglFt !== null && aglFt <= 5000))) {
              st.airportLowAltUnique[ap.iata].add(ac.hex);
            }
          }
        }

        if (st.lastCycleHexes) {
          let dropped = 0;
          for (const h of st.lastCycleHexes) {
            if (!currentRegionHexes.has(h)) dropped++;
          }
          st.dropouts += dropped;
        }
        st.lastCycleHexes = currentRegionHexes;
        st.cycleCountsRegion.push(regionCount);
        st.cycleCountsEgypt.push(egyptCount);
      }
    }

    const summaryLine = SOURCES.map((s) => {
      const st = statsMap[s.id];
      const latest = st.cycleCountsRegion.at(-1) ?? '-';
      return `${s.id}=${latest}(uniq:${st.uniqueHexesRegion.size},err:${st.errors},429:${st.rateLimited429})`;
    }).join(' | ');
    console.log(`[cycle ${cyclesCompleted}] ${new Date().toISOString()} ${summaryLine}`);

    if (args.out) {
      const intermediate = serializeReport(startedAt, statsMap, null, cyclesCompleted);
      await fs.mkdir(path.dirname(args.out), { recursive: true });
      await fs.writeFile(args.out, JSON.stringify(intermediate, null, 2));
    }

    if (args.maxCycles !== null && cyclesCompleted >= args.maxCycles) break;
    const remainingMs = endAt - Date.now();
    if (remainingMs <= 0) break;
    const elapsedCycle = Date.now() - cycleStart;
    const waitMs = Math.min(remainingMs, Math.max(2000, args.intervalSec * 1000 - elapsedCycle));
    await sleep(waitMs);
  }

  let adsbdbResult = null;
  if (args.checkAdsbdb) {
    const candidateCallsigns = new Set();
    for (const st of Object.values(statsMap)) {
      for (const cs of st.sampleCallsigns) {
        if (/^[A-Z]{3}[0-9A-Z]{1,4}$/.test(cs)) candidateCallsigns.add(cs);
        if (candidateCallsigns.size >= 8) break;
      }
    }
    const lookups = [];
    for (const cs of candidateCallsigns) {
      const res = await fetchJsonWithTiming(
        `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(cs)}`,
      );
      const route = res.ok ? res.json?.response?.flightroute ?? null : null;
      if (args.saveFixtures && route && lookups.every((l) => !l.matched)) {
        await fs.writeFile(
          path.join(args.saveFixtures, 'adsbdb-callsign.json'),
          JSON.stringify(res.json, null, 2),
        );
      }
      lookups.push({
        callsign: cs,
        status: res.status,
        latencyMs: res.latencyMs,
        matched: Boolean(route?.origin?.iata_code && route?.destination?.iata_code),
        origin: route?.origin?.iata_code ?? null,
        destination: route?.destination?.iata_code ?? null,
      });
      await sleep(1000);
    }
    adsbdbResult = {
      tested: lookups.length,
      matched: lookups.filter((l) => l.matched).length,
      lookups,
    };
  }

  const finalReport = serializeReport(startedAt, statsMap, adsbdbResult, cyclesCompleted);
  if (args.out) {
    await fs.mkdir(path.dirname(args.out), { recursive: true });
    await fs.writeFile(args.out, JSON.stringify(finalReport, null, 2));
    console.log(`[coverage-probe] Saved report to ${args.out}`);
  } else {
    console.log(JSON.stringify(finalReport, null, 2));
  }
}

main().catch((err) => {
  console.error('[coverage-probe] Fatal:', err);
  process.exit(1);
});
