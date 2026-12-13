# Blip — Live Airspace Radar for Egypt, Eastern Med & MENA

> A backend-led real-time air-traffic radar and aviation analytics platform built with **Node.js 22**, **Fastify 5**, **WebSockets (`ws`)**, **Redis**, **Next.js 15**, **MapLibre GL**, and **deck.gl**. Polls open ADS-B feeds **once** per cycle and fans compact, `permessage-deflate`-compressed deltas out to **1,000+ concurrent viewers** while a zero-React-render `requestAnimationFrame` great-circle dead-reckoning engine renders smooth 60 fps flight paths, terminal activity boards, a 24-hour corridor heatmap, 30-minute replay, and a lazy-loaded 3D altitude view.

[![CI](https://github.com/ziad7000/blip-live-flight-map/actions/workflows/ci.yml/badge.svg)](https://github.com/ziad7000/blip-live-flight-map/actions/workflows/ci.yml)
[![Playwright E2E](https://github.com/ziad7000/blip-live-flight-map/actions/workflows/e2e.yml/badge.svg)](https://github.com/ziad7000/blip-live-flight-map/actions/workflows/e2e.yml)
[![Live App](https://img.shields.io/badge/Live-blip--byziad.vercel.app-E5993E?logo=vercel&logoColor=white)](https://blip-byziad.vercel.app)
[![Live Radar](https://blip-hub.onrender.com/api/badge.svg)](https://blip-byziad.vercel.app/explore)
![Node.js](https://img.shields.io/badge/Node.js-22_LTS-339933?logo=node.js&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=next.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9_Strict-3178C6?logo=typescript&logoColor=white)
![MapLibre](https://img.shields.io/badge/MapLibre_GL_+_deck.gl-WebGL-2496ED)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Live Deployment

- **Live Web App (Vercel):** [https://blip-byziad.vercel.app](https://blip-byziad.vercel.app)
- **Live WebSocket & REST Hub (Render + Upstash Redis):** [https://blip-hub.onrender.com/api/health](https://blip-hub.onrender.com/api/health)
- **Full-Screen Live Explorer:** [https://blip-byziad.vercel.app/explore](https://blip-byziad.vercel.app/explore)
- **Airport Boards:** [Istanbul (`IST`)](https://blip-byziad.vercel.app/airport/IST) · [Athens (`ATH`)](https://blip-byziad.vercel.app/airport/ATH) · [Dubai (`DXB`)](https://blip-byziad.vercel.app/airport/DXB) · [Riyadh (`RUH`)](https://blip-byziad.vercel.app/airport/RUH) · [Cairo (`CAI`)](https://blip-byziad.vercel.app/airport/CAI)
- **Hub Telemetry Dashboard:** [https://blip-byziad.vercel.app/status](https://blip-byziad.vercel.app/status)
- **Vercel CDN Fallback Endpoint:** [https://blip-byziad.vercel.app/api/fallback/snapshot](https://blip-byziad.vercel.app/api/fallback/snapshot)

> **Sleep-tolerant architecture:** The Next.js frontend runs on **Vercel Hobby** while the stateful WebSocket fan-out hub (`blip-hub`) runs on **Render Free** via [`render.yaml`](render.yaml) backed by **Upstash Redis**. Whenever the hub is asleep or waking (~30–50 s cold start), Blip immediately activates its CDN-cached `/api/fallback/snapshot` route (`s-maxage=12`, `stale-while-revalidate=24`) and an authored *"Waking the radar"* progress banner so live aircraft stay smoothly animated at 60 fps and hand off seamlessly once the WebSocket opens.

---

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Editorial Overview &amp; Sticky Radar (<code>/</code>)</strong><br /><br />
      <img src="docs/screenshots/front-page.png" alt="Editorial front page showing live Eastern Med, Egypt, Saudi Arabia, and Gulf aircraft with chapter progress rail and live airline bars" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>Live Explorer &amp; Flight Inspector (<code>/explore</code>)</strong><br /><br />
      <img src="docs/screenshots/explorer.png" alt="Explorer showing live flight inspector with airline country flags, altitude profile sparkline, sonar ping, and flight trail" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Lazy-Loaded 3D Altitude Curtains (<code>/explore?mode3d=1</code>)</strong><br /><br />
      <img src="docs/screenshots/explorer-3d.png" alt="3D pitched airspace view over Istanbul with vertical altitude stems, translucent 3D altitude curtain, runway axes, and radar sweep" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>Airport Radar Scope &amp; Hourly Chart (<code>/airport/IST</code>)</strong><br /><br />
      <img src="docs/screenshots/airport-ist.png" alt="Istanbul Airport page showing ATC 10 NM and 25 NM range rings, runway axes, rotating sweep, and custom SVG hourly chart" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>30-Minute Replay &amp; <code>⌘K</code> Quick Search (<code>/explore?replay=1</code>)</strong><br /><br />
      <img src="docs/screenshots/replay.png" alt="30-minute in-memory ring buffer replay scrubber over live aircraft with ⌘K command palette search trigger" width="100%" />
    </td>
    <td width="50%" valign="top">
      <strong>Engineering Control Room &amp; WS Inspector (<code>/status</code>)</strong><br /><br />
      <img src="docs/screenshots/status.png" alt="Hub status page showing 30-sample rolling SVG sparklines and live streaming compact WebSocket JSON delta frames" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary>Mobile responsive view (375px)</summary>

![Mobile overview layout at 375px width with single-row altitude legend and zero sideways scroll](docs/screenshots/mobile.png)

</details>

---

## Features & Engineering Highlights

### Backend (`apps/hub` + `packages/shared`)
- **Multi-Feed ADS-B Sensor Fusion & Single-Poll Fan-Out (`O(1)` Upstream Scaling):** Partitions **8 overlapping regional circles (`≤ 250 NM` each)** covering Eastern Med, Egypt, Saudi Arabia (`RUH`/`DMM`), Kuwait (`KWI`), Bahrain (`BAH`), Doha (`DOH`), and UAE concurrently across `adsb.fi` + `adsb.lol` (with dual-network overlap on Cairo/Egypt and automatic partner backfill), optionally blends a credit-aware `60s` `OpenSky` bbox supplement, deduplicates by ICAO hex keeping the freshest fix, and fans compact `permessage-deflate` deltas out to 1,000+ concurrent viewers (`8s` active / `60s` idle).
- **Compact Delta Protocol & `seq` Resync:** Quantizes noisy coordinates (`5` decimals ≈ `1.1 m`), altitude (`25 ft`), and vertical rate (`32 fpm`) into short-key `AircraftPatch` diffs shared via strict Zod schemas in `@blip/shared`. Clients detect sequence gaps and request `{ t: "resync" }` automatically.
- **Multi-Source Resilience & Rate-Limit Discipline:** Per-source token-bucket rate limiter (honoring `Retry-After`), jittered exponential-backoff circuit breakers, ordered failover (`adsb.fi` → `adsb.lol` → `airplanes.live` → `OpenSky`), and typed bad-data discard metrics (`seenPosSec > 30s`, missing coordinates, impossible altitudes/speeds).
- **Hardened WebSocket Edge:** Strict `Origin` allow-list, global `MAX_CLIENTS`, per-IP connection and upgrade rate limits, `4 KB` payload cap, optional viewport filtering, heartbeat dead-socket eviction, and **slow-client backpressure protection** (`ws.bufferedAmount > 256 KB` disconnects stalled consumers cleanly with close code `1008` without impacting healthy peers).
- **In-Process Geospatial Insights + Lightweight Redis:** Hysteresis-based arrival/departure detector (filters go-arounds, touch-and-goes, and cruise dropouts while catching low-altitude runway horizon drop-offs), approaching-now ETA estimator, `0.1°` 24-hour corridor density grid (deduplicated per aircraft per minute), 48h hourly Redis aggregates with tracking-coverage fraction, and graceful in-memory fallback when Redis is unavailable.
- **Polite Transient Route Enrichment:** Background FIFO queue to `adsbdb.com` (`≤ 1.6 req/s`) forwarding real origin & destination IATA codes plus airport coordinates (`originLat`/`originLon`/`destLat`/`destLon`) through a transient in-memory LRU cache (`6h` positive / `1h` negative TTL) — never persisted permanently or bulk-exported.
- **30-Minute Replay, Rolling Telemetry History & Live Badge:** In-memory 180-frame ring buffer (`GET /api/replay`), on-demand per-aircraft trails (`GET /api/aircraft/:hex/trail`), 30-sample rolling telemetry history in `GET /api/metrics` for `/status` sparklines, and an embeddable shields-style SVG badge (`GET /api/badge.svg`).

### Frontend (`apps/web`)
- **Living 60 fps Zero-React-Render Radar Canvas:** One `requestAnimationFrame` loop drives spherical great-circle dead reckoning + `450 ms` cubic fix blending (`18 s` staleness cap), 4 emitter-category aircraft silhouettes (`heavy`, `narrowbody`, `light`, `rotorcraft`), smooth `350 ms` entry fade-ins, expanding amber sonar pings on selected flights, pulsing crimson emergency beacons (`7500`/`7600`/`7700`), new-arrival ripples, concentric `10 NM`/`25 NM` ATC range rings with real runway axes and a rotating radar sweep sector around highlighted hubs, flowing `Origin → Aircraft → Destination` great-circle arcs, and a GPU-native MapLibre GL corridor heatmap — all updated outside React state.
- **Editorial Scroll-Driven Overview (`/`):** Opens with a 3-second intro sweep animating 20 real aircraft along great-circle arcs from their origin airports to live dead-reckoned positions, paired with weighted tactile chapter scroll snapping (`85 px` wheel resistance + `920 ms` cubic `rAF` glide + real-time chapter progress rail), live Left↔Right map highlighting on airline/record hover, and rolling counters with amber update flashes.
- **Accessible Cockpit Explorer (`/explore`) & Lazy 3D Altitude Curtains:** URL-synced shareable filters, lazy-loaded glass-obsidian **`⌘K` Command Palette** searching live flights and all 13 airports, clickable airport quick-cards, rich flight inspector with live great-circle route progress bar + ETA and self-drawing SVG altitude profile sparkline, **"Follow flight"** camera lock, lazy-loaded **3D altitude view** with animated growing vertical stems and translucent 3D altitude curtains, keyboard-driven 30-minute replay (`Space`, `←`/`→`), and a full-parity accessible flight table.
- **Live Engineering Control Room (`/status`):** Three zero-library rolling 30-sample SVG sparklines (broadcast latency `p50`/`p95`, delta wire savings, live tracked aircraft) with pulsing live head dots, plus a collapsible **Live WebSocket Delta Frame Inspector** streaming real compact JSON deltas off `wss://` with exact `seq`, patch counts, and byte savings.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Upstreams["Free Open ADS-B & Enrichment APIs"]
        FI["adsb.fi v3/v2\n(Primary · 5 circles <= 250 NM)"]
        LOL["adsb.lol v2\n(ODbL Secondary)"]
        APL["airplanes.live v2\n(Optional Failover)"]
        OSK["OpenSky Network\n(BBox Last Resort)"]
        ADSBDB["adsbdb.com\n(Transient Route Lookup)"]
    end

    subgraph Hub["blip-hub (Node 22 · Fastify 5 + ws · Docker / Render)"]
        Mgr["SourceManager\n(Token Bucket + Circuit Breakers + Dedupe)"]
        Loop["Adaptive PollLoop\n(8s Active / 60s Idle)"]
        Store["In-Memory AircraftStore\n(60s Air / 25s Ground Eviction)"]
        Delta["DeltaEngine\n(Quantized Field Diffs + seq)"]
        Trails["TrailStore (15m/plane) &\nReplayBuffer (30m Ring)"]
        Insights["InsightsEngine\n(Hysteresis Arr/Dep, ETAs,\n0.1° Corridor Grid, Airlines)"]
        Enrich["AdsbdbEnrichmentClient\n(FIFO <= 1.6 req/s · 6h/1h LRU)"]
        WS["HubWsServer\n(permessage-deflate, Origin/IP/Rate,\nViewport Filter, Backpressure)"]
        HTTP["REST API\n(/snapshot, /aircraft/:hex, /trail,\n/airports/:icao/stats, /heatmap,\n/replay, /health, /metrics, /badge.svg)"]
    end

    Redis[("Upstash Redis Free\n48h Airport Hourly Counters\n25h Corridor Heatmap Buckets")]

    subgraph Web["blip-web (Next.js 15 App Router · Vercel Hobby)"]
        UI["Routes: /, /explore, /airport/[icao], /status"]
        FB["/api/fallback/snapshot\n(CDN s-maxage=12, SWR=24)"]
        Client["LiveRadarClient\n(First Paint, seq Resync,\nCold-Start Fallback Switch)"]
        Map["MapLibre GL + deck.gl\n60fps rAF Dead-Reckoning Loop\n+ Lazy 3D Altitude Stems"]
    end

    Tiles["OpenFreeMap Vector Tiles\n(OSM / OpenMapTiles)"]

    FI & LOL & APL & OSK --> Mgr --> Loop --> Store
    Store --> Delta --> WS
    Store --> Trails --> HTTP
    Store --> Insights <--> Redis
    Insights --> HTTP
    Store -.-> Enrich <--> ADSBDB
    Enrich -.-> Store
    Store --> HTTP

    WS <-->|"Compact Deltas (wss://)"| Client
    HTTP --> UI
    Client --> Map
    Tiles --> Map
    LOL & FI -.->|"Hub asleep / cold start"| FB --> Client
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the WebSocket resync & cold-start sequence diagram and protocol details.

---

## Quick Start

### Prerequisites
- **Node.js 22+** and **pnpm 10+** (`corepack enable`)
- Optional: **Docker** for local Redis (`docker compose up -d` — the hub degrades gracefully to in-memory aggregates if Redis is not running)

### Run Locally (Offline Demo Mode — Zero External API Calls)

Blip ships with real Milestone 0 recorded fixtures so anyone can evaluate the entire real-time stack offline:

```bash
git clone https://github.com/ziad7000/blip-live-flight-map.git
cd blip-live-flight-map
cp .env.example .env
pnpm install
pnpm build

# Terminal 1: Start hub in recorded-fixture demo mode (http://localhost:4000)
pnpm dev:demo

# Terminal 2: Start Next.js frontend (http://localhost:3000)
pnpm dev:web
```

### Run Against Live ADS-B Feeds

```bash
# Optional: start local Redis 7 on port 6380
docker compose up -d

# Terminal 1: Live hub (polls adsb.fi -> adsb.lol -> airplanes.live -> OpenSky)
pnpm dev:hub

# Terminal 2: Next.js frontend
pnpm dev:web
```

---

## Measurements & Quality

All benchmarks below were measured on an **Apple M1 (8-core CPU, 8 GB RAM, macOS)** using reproducible scripts in this repository.

| Metric | Measured Result | Methodology / Notes |
| --- | --- | --- |
| **WebSocket Fan-Out (`k6`)** | **`1,001` concurrent viewers** served from **`39 req/min`** flat upstream polling | [`loadtest/run-benchmark.mjs`](loadtest/run-benchmark.mjs) (`2,444 / 2,444` checks passed, `0.00%` errors, `194` real-fixture aircraft, `5s` poll cycle) |
| **Broadcast Fan-Out Latency (1,001 clients)** | **`20.55 ms` p50 · `26.10 ms` p95** (`2 ms` p95 WS connect) | Time from upstream ingest to last client socket `send()` completion; peak hub RSS **`143.3 MB`** |
| **Wire Efficiency (Snapshot vs. Delta)** | **`-66.8%`** under 100% simultaneous aircraft movement (`45.3 KB → 15.1 KB`) · **`-97.5%`** avg live tick (`56.2 KB → 1.4 KB`) | Raw JSON byte reduction measured before `permessage-deflate` compression |
| **Rendering Frame Rate** | **`60 fps`** desktop (`1440×900`, `/` settled, `Corridors` heatmap & `/explore`, `226–232` planes) · **`60 fps`** mobile (`375×812`, 4× CPU throttle, `226` planes, `0 px` overflow) | Measured live on production via `requestAnimationFrame` window (`window.__BLIP_FPS__`) in Chromium with hardware WebGL |
| **60-Min Coverage Experiment (Milestone 0)** | **`adsb.fi`: `698` unique aircraft** (`155/155` OK, `140 ms` p50) · `adsb.lol`: `672` (`152/155` OK) · `OpenSky`: `860` | Full 60.4-minute empirical study across 5 regional circles; documented in [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) |
| **Arrival/Departure Detector Spot-Check** | **`17 / 20` (`85.0%`)** exact matches against independent `adsbdb.com` flight plans | `22` live detections across `IST`, `ATH`, `DXB`, `SAW`, `AUH`, `AMM` (`2` had no route entry); failure modes documented in [ADR-007](docs/DECISIONS.md) |
| **Lighthouse Audit (Production Build, `/`)** | **Performance `97` · Accessibility `100` · Best Practices `96` · SEO `100`** | Desktop preset with live WebGL radar (`FCP 256 ms`, `LCP 256 ms`, `CLS 0.014`) |
| **First-Load JS Bundle** | **`140 kB`** (`/`) · **`146 kB`** (`/explore`) · **`136 kB`** (`/airport/[icao]`) · **`136 kB`** (`/status`) | MapLibre, deck.gl, 3D altitude curtains, and the `⌘K` Command Palette are strictly code-split and lazy-loaded |
| **Automated Test Suite** | **`65` unit & integration tests + `6` Playwright E2E / `axe-core` tests** | Covers geo math, radar geometry, airline/registration country resolution, Zod schemas, fixture adapters, multi-feed sensor fusion, failover, WS backpressure, detector replay harness, interpolation, `⌘K` palette, `/status` sparklines, and WCAG AA accessibility (`0` critical/serious violations) |

---

## Design Decisions & Documentation

- **[Architecture Decision Records (`docs/DECISIONS.md`)](docs/DECISIONS.md):** Why Milestone 0 pivoted from Egypt-only to Eastern Med & MENA Corridors (ADR-001), separate hub vs. Vercel Hobby + CDN fallback (ADR-002), shared stateless adapters & failover rules (ADR-003), compact delta protocol & in-memory state (ADR-004), in-process geo math + Redis vs. PostGIS (ADR-005), arrival/departure hysteresis heuristics (ADR-006), and live detector spot-check error modes (ADR-007).
- **[Coverage Experiment & Data Sources (`docs/DATA_SOURCES.md`)](docs/DATA_SOURCES.md):** Full 60-minute empirical comparison across `adsb.fi`, `adsb.lol`, `airplanes.live`, `OpenSky Network`, and `adsbdb.com`.
- **[Visual & Interaction Design (`docs/DESIGN.md`)](docs/DESIGN.md):** Marine Obsidian & Signal Amber system, typography pairing, calibrated altitude ramp, motion curves, and authored async states.
- **[System Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md):** Component architecture, protocol sequence diagrams, and 60 fps interpolation loop design.

---

## Known Limitations

- **Egypt low-altitude ADS-B blind spot:** Volunteer 1090 MHz SDR receivers are legally restricted in Egypt, so community feeds only observe flights above ~`18,000–22,000 ft` via distant Mediterranean and Levant receivers. Cairo (`CAI`), Hurghada (`HRG`), and Sharm El Sheikh (`SSH`) show honest low-coverage notices and under-count low-altitude arrivals/departures.
- **Observed vs. official counts:** Arrivals, departures, and approaching-now ETAs are inferred kinematically from ADS-B telemetry (not official ATC radar or airline schedules). Closely spaced dual-airport zones (such as `IST` and `SAW`, ~`30 NM` apart) can occasionally cause low-altitude cross-zone detections.
- **Route enrichment coverage:** ADS-B transponders do not broadcast origin/destination. Best-effort `adsbdb.com` lookups are cached transiently in memory only and may be unavailable for private/charter flights or turnaround callsigns.
- **Free-tier sleep & ephemeral replay:** On Render Free, `blip-hub` spins down after 15 minutes of inactivity. The 30-minute replay ring buffer is in-memory only and resets on hub restart, while hourly airport charts shade partial-coverage hours explicitly so sleep gaps never appear as zero flights.

---

## Running Tests, Linters & Load Tests

```bash
# Lint, strict TypeScript check, all 57 unit & integration tests, and production builds
pnpm build
pnpm lint
pnpm typecheck
pnpm test

# Playwright E2E + @axe-core/playwright accessibility suite (starts demo hub + Next.js automatically)
pnpm --filter @blip/web test:e2e

# k6 1,000-client WebSocket fan-out load test (requires k6 installed)
node loadtest/run-benchmark.mjs
```

---

## Attribution & License

Blip never redistributes raw upstream feeds as a public API and credits every open data provider:

- **ADS-B Telemetry:** [adsb.fi](https://adsb.fi) (non-commercial open data), [adsb.lol](https://www.adsb.lol) (ODbL v1.0), [airplanes.live](https://airplanes.live) (non-commercial open data), and [OpenSky Network](https://opensky-network.org) (CC BY-NC-SA 4.0).
- **Transient Route Lookup:** [adsbdb.com](https://www.adsbdb.com) (in-memory transient cache only; never persisted permanently).
- **Vector Map Tiles:** [OpenFreeMap](https://openfreemap.org) © [OpenMapTiles](https://openmaptiles.org), Data from [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
- **Static Reference Datasets:** [OurAirports](https://ourairports.com) (Public Domain), [OpenFlights](https://openflights.org) (ODbL), [Natural Earth](https://www.naturalearthdata.com) (Public Domain). See [`data/ATTRIBUTION.md`](data/ATTRIBUTION.md).

Licensed under the **MIT License** — see [`LICENSE`](LICENSE).
