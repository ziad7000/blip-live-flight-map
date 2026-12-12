#!/usr/bin/env node
/**
 * Runs the 1,000+ concurrent WebSocket fan-out benchmark locally against a real
 * blip-hub process backed by a local fake ADS-B upstream server that counts
 * exact upstream HTTP requests per minute (proving O(1) upstream polls as viewers scale).
 *
 * Usage:
 *   node loadtest/run-benchmark.mjs
 *   TARGET_VUS=1000 HOLD_SEC=25 node loadtest/run-benchmark.mjs
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const TARGET_VUS = Number(process.env.TARGET_VUS || 1000);
const HOLD_SEC = Number(process.env.HOLD_SEC || 25);
const HUB_PORT = Number(process.env.HUB_PORT || 4099);

// Load a real recorded fixture so payload sizes match production (~230 aircraft)
const istFixture = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'fixtures/upstreams/adsb-fi-istanbul-marmara.json'), 'utf8'),
);
const dxbFixture = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'fixtures/upstreams/adsb-fi-gulf-dubai.json'), 'utf8'),
);
const egFixture = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'fixtures/upstreams/adsb-fi-eastmed-egypt.json'), 'utf8'),
);

async function run() {
  const { createHubServer } = await import(
    path.join(rootDir, 'apps/hub/dist/server/app.js')
  );
  const { SourceManager } = await import(
    path.join(rootDir, 'apps/hub/dist/sources/source-manager.js')
  );
  const { createAdsbFiAdapter } = await import(
    path.join(rootDir, 'packages/shared/dist/index.js')
  );

  let upstreamRequests = 0;
  let tick = 0;

  const fakeUpstream = http.createServer((req, res) => {
    upstreamRequests += 1;
    const url = req.url ?? '';
    const base = url.includes('istanbul')
      ? istFixture
      : url.includes('gulf')
        ? dxbFixture
        : egFixture;

    // Slightly perturb lat/lon on every cycle so realistic delta patches are generated
    const ac = (base.aircraft ?? base.ac ?? []).map((item) => ({
      ...item,
      lat: typeof item.lat === 'number' ? item.lat + tick * 0.002 : item.lat,
      lon: typeof item.lon === 'number' ? item.lon + tick * 0.0015 : item.lon,
      seen_pos: 0.4,
    }));

    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ now: Date.now(), ac }));
  });

  await new Promise((resolve) => fakeUpstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = fakeUpstream.address().port;

  const baseAdapter = createAdsbFiAdapter();
  const localAdapter = {
    ...baseAdapter,
    minSpacingMs: 50,
    buildCircleUrl: (circle) => `http://127.0.0.1:${upstreamPort}/${circle.id}`,
    fallbackCircleUrl: undefined,
  };

  const sourceManager = new SourceManager({
    adapters: [localAdapter],
    circles: [
      { id: 'istanbul', name: 'Istanbul', lat: 41.0, lon: 29.0, radiusNm: 220 },
      { id: 'eastmed', name: 'EastMed', lat: 32.5, lon: 32.5, radiusNm: 250 },
      { id: 'gulf', name: 'Gulf', lat: 25.25, lon: 55.36, radiusNm: 220 },
    ],
    paceBetweenCircles: false,
  });

  const hub = await createHubServer({
    config: {
      port: HUB_PORT,
      host: '127.0.0.1',
      logLevel: 'silent',
      demoMode: false,
      allowedOrigins: ['http://localhost:3000'],
      activePollIntervalMs: 5000,
      maxClients: Math.max(2000, TARGET_VUS + 200),
      maxClientsPerIp: Math.max(2000, TARGET_VUS + 200),
      maxConnRatePerIpMin: 10000,
    },
    sourceManager,
    autoStartPollLoop: false,
    allowMissingOrigin: true,
    perMessageDeflate: true,
  });

  await hub.triggerPollNow();
  await hub.app.listen({ port: HUB_PORT, host: '127.0.0.1' });

  const startedAt = Date.now();
  const pollTimer = setInterval(() => {
    tick += 1;
    void hub.triggerPollNow();
  }, 5000);

  console.log(
    `[benchmark] Hub listening on ws://127.0.0.1:${HUB_PORT}/ws (${hub.store.size()} real-fixture aircraft). Launching k6 with ${TARGET_VUS} VUs...`,
  );

  let peakRssMb = 0;
  let lastMetrics = null;
  const metricsSampler = setInterval(async () => {
    const res = await fetch(`http://127.0.0.1:${HUB_PORT}/api/metrics`);
    if (res.ok) {
      lastMetrics = await res.json();
      peakRssMb = Math.max(peakRssMb, lastMetrics.memoryMb.rss);
    }
  }, 2000);

  const k6Exit = await new Promise((resolve) => {
    const child = spawn(
      'k6',
      [
        'run',
        '-e',
        `WS_URL=ws://127.0.0.1:${HUB_PORT}/ws`,
        '-e',
        `TARGET_VUS=${TARGET_VUS}`,
        '-e',
        `HOLD_SEC=${HOLD_SEC}`,
        path.join(__dirname, 'ws-fanout.js'),
      ],
      { stdio: 'inherit' },
    );
    child.on('exit', (code) => resolve(code ?? 1));
  });

  clearInterval(pollTimer);
  clearInterval(metricsSampler);

  const finalMetricsRes = await fetch(`http://127.0.0.1:${HUB_PORT}/api/metrics`);
  const finalMetrics = finalMetricsRes.ok ? await finalMetricsRes.json() : lastMetrics;
  const elapsedMin = (Date.now() - startedAt) / 60_000;
  const upstreamRpm = Number((upstreamRequests / elapsedMin).toFixed(1));

  console.log('\n=== BLIP FAN-OUT BENCHMARK SUMMARY ===');
  console.log(
    JSON.stringify(
      {
        targetVUs: TARGET_VUS,
        peakConnectedClients: finalMetrics?.peakClients ?? 0,
        aircraftTracked: finalMetrics?.aircraftTracked ?? 0,
        totalUpstreamRequests: upstreamRequests,
        upstreamRequestsPerMin: upstreamRpm,
        broadcastLatencyMs: finalMetrics?.broadcastLatencyMs,
        wireEfficiency: finalMetrics?.wireEfficiency,
        slowClientsDisconnected: finalMetrics?.slowClientsDisconnected ?? 0,
        peakHubRssMb: peakRssMb,
        k6ExitCode: k6Exit,
      },
      null,
      2,
    ),
  );

  await hub.shutdown();
  await new Promise((resolve) => fakeUpstream.close(resolve));
  process.exit(k6Exit === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
