# Architecture Decision Records (ADRs)

This document captures non-obvious engineering trade-offs made while building **Blip**, formatted for quick reference and technical interviews.

---

## ADR-001: Airspace Scope Pivot & Source Selection (Milestone 0 Empirical Evidence)

- **Context:** The original concept focused exclusively on Egyptian airspace (`22°N–32°N, 24.5°E–37°E`) and live arrival/departure analytics at Cairo (`CAI`), Hurghada (`HRG`), and Sharm El Sheikh (`SSH`). Before writing application code, Milestone 0 ran a live empirical probe across `adsb.lol`, `adsb.fi`, `airplanes.live`, and `OpenSky Network`.
- **Empirical Finding:**
  - Inside Egypt alone, free community ADS-B feeds returned only **4–9 aircraft** at any moment — all cruising above `22,000 ft` near the Mediterranean coast or Sinai — and **0 low-altitude or on-ground fixes** within `15 NM` of `CAI`, `HRG`, or `SSH`.
  - Why: community ADS-B networks rely on volunteer 1090 MHz SDR receivers. Because private radio/SDR receivers are heavily restricted in Egypt, distant feeders in Cyprus, Greece, Jordan, and Saudi Arabia only see high-altitude jets above the radio horizon.
  - Meanwhile, querying the immediately adjacent Eastern Mediterranean and Arabian Gulf hubs on the *exact same* free APIs returned **220–238 live aircraft** (`adsb.lol` / `adsb.fi`) and **450 live aircraft** (`OpenSky`) with **40–60 on-ground and low-altitude flights** across Istanbul (`IST`), Athens (`ATH`), and Dubai (`DXB`).
- **Decision:** Expand Blip's tracked footprint to **Eastern Med & MENA Corridors** (`22°N–43.5°N, 20.5°E–58.5°E`) using 5 overlapping circles (≤ 250 NM each: Istanbul/Marmara, Athens/Aegean, East Med/Cyprus/Nile Delta, Red Sea/Sinai, Arabian Gulf/Dubai). Keep Egypt (`CAI`, `HRG`, `SSH`) prominently featured on the map and airport pages with an explicit, honest receiver-coverage caveat while powering live arrival/departure boards, approaching-now ETAs, and corridor density heatmaps across well-covered regional hubs (`IST`, `ATH`, `DXB`) and Egyptian transit corridors.
- **Primary / Failover Source Order:** `adsb.fi` (`v3`, `158 ms` p50, 238 aircraft) ↔ `adsb.lol` (`v2`, `170 ms` p50, 220 aircraft) → `airplanes.live` (adapter implemented for hosts where reachable; timed out from Egypt ISP during Milestone 0) → `OpenSky Network` (slower credit-limited bounding-box last resort).
- **Trade-offs:**
  - *Pros:* 100% genuine live data (never fabricated); 200–350+ smoothly moving aircraft at 60 fps; verifiable live arrivals/departures at `IST`, `ATH`, and `DXB`; honest storytelling about ADS-B physics and Egypt's terrestrial receiver blind spot.
  - *Cons:* 5 circles per cycle require ~`6.5s` of politely spaced upstream calls (`1.3s` inter-request delay) instead of 4 circles (~`5.2s`), and `CAI`/`HRG`/`SSH` observed counts remain honestly sparse.

---

## ADR-002: Separate Node WebSocket Hub (`blip-hub`) + Vercel CDN Fallback Route

- **Context:** The frontend deploys on Vercel Hobby (`blip-byziad.vercel.app`). However, Vercel Functions are serverless with bounded execution duration (~5 minutes on Hobby) and do not share mutable in-memory state across invocations. They cannot host a continuous single-poll ADS-B loop or long-lived WebSocket fan-out connections.
- **Decision:** Split the backend into a standalone Node.js 22 + Fastify 5 + `ws` service (`apps/hub`) deployed on Render Free Web Service, backed by Upstash Redis free tier for 48h airport aggregates and 24h corridor heatmap grids. Pair it with a Next.js route handler (`/api/fallback/snapshot`) on Vercel that reuses `@blip/shared` adapters with `Cache-Control: public, s-maxage=10, stale-while-revalidate=20`.
- **Trade-offs:**
  - *Pros:* $0/month hosting; single upstream poll serves 1,000+ concurrent WebSocket viewers; Vercel CDN collapses concurrent fallback viewers during Render's ~45–60s cold-start wake-up so the map is never blank or dead.
  - *Cons:* During Render idle spin-down, historical insights/trails/replay are temporarily labelled unavailable until the WebSocket handoff completes, and hourly aggregates accurately report partial tracking coverage via a `coverageRatio` fraction.

---

## ADR-003: Shared Stateless Adapters, Bad-Data Discard Thresholds & Failover Policy

- **Context:** Both `apps/hub` (primary continuous poller) and `apps/web`'s `/api/fallback/snapshot` (Vercel CDN cold-start fallback) need to parse the exact same ADS-B upstream formats (`adsb.fi` v3/v2, `adsb.lol` v2, `airplanes.live` v2, and `OpenSky`) without code duplication or schema drift.
- **Decision:** Keep stateless normalizers, validation filters, and multi-circle deduplication inside `@blip/shared/adapters`, while keeping stateful orchestration (`TokenBucketLimiter`, `CircuitBreaker`, `SourceManager`) in `apps/hub/src/sources`.
  - **Bad-data discard rules:** reject records with missing/out-of-range coordinates, `seenPosSec > 30s`, altitude outside `[-1,500 ft, 65,000 ft]`, ground speed outside `[0, 750 kt]`, or positions outside the regional bounding box. Every discard category is counted in `GET /api/metrics`.
  - **Multi-circle deduplication:** merge overlapping 220–250 NM circles by uppercase ICAO `hex`, selecting the freshest `seenPosSec` while backfilling missing metadata (`callsign`, `registration`, `typeCode`, `airline`) from the secondary observation.
  - **Failover & politeness:** per-source token bucket enforces `≥ 1.2s` inter-request spacing and honors `Retry-After` headers; per-source circuit breaker trips after 3 failures (2 for `airplanes-live`) using exponential backoff with 50–100% jitter (`10s` base, `180s` cap) and automatically probes recovery in `half-open` state.
- **Trade-offs:**
  - *Pros:* Zero schema drift between hub and Vercel fallback; strict fixture-backed contract tests cover every source; polite pacing protects free community APIs.
  - *Cons:* Rejecting `seenPosSec > 30s` drops older OpenSky states during last-resort fallback, intentionally trading raw count for position freshness and accurate interpolation.

---

## ADR-004: Compact JSON Delta Protocol + `permessage-deflate` & In-Memory Live State

- **Context:** Broadcasting full JSON snapshots of 250–350 aircraft every 8 seconds to 1,000+ concurrent WebSocket viewers wastes bandwidth and serialization CPU. At the same time, introducing a bespoke binary wire format adds client/server decoding complexity and makes browser DevTools inspection harder.
- **Decision:** Keep live aircraft state in a single-process in-memory `Map<string, TrackedAircraft>` (avoiding per-tick Redis round-trips on the hot path), quantize noisy telemetry (`5` decimal places for lat/lon ≈ `1.1 m`, `25 ft` for altitude, `32 fpm` for vertical rate), send only changed short-key fields (`AircraftPatch`) with monotonic `seq` numbers, pre-serialize the delta string once per broadcast tick, and enable WebSocket `permessage-deflate` (`level: 3`, `threshold: 512 B`).
- **Trade-offs:**
  - *Pros:* Human-inspectable JSON with strict shared Zod boundary validation; typically `55–75%` smaller than full snapshots even before `permessage-deflate` compression; O(1) JSON serialization cost across 1,000+ viewers; zero live-state DB bottleneck.
  - *Cons:* Live aircraft state resets on hub restart, mitigated cleanly because the hub rebuilds the entire airspace on its first poll cycle (~6s) while clients fall back to `/api/fallback/snapshot`.

---

## ADR-005: In-Process Geospatial Math + Lightweight Redis (No Postgres/PostGIS)

- **Context:** Computing airport proximity zones, inbound approach alignment, great-circle distances, and `0.1°` corridor grid cells could use Postgres + PostGIS, or run directly in Node.js with a thin Redis layer for persistence across restarts.
- **Decision:** Perform all geospatial computations in-process using unit-tested spherical geometry helpers (`@blip/shared/geo`) over our 200–400 live aircraft and 13 configured airports (~`5,000` trivial arithmetic ops per 8s poll cycle, `< 1 ms` CPU). Persist only compact rolling aggregates in Upstash Redis free tier: 48h TTL airport hourly hashes (`blip:ap:{icao}:{YYYYMMDDHH}`), 48h TTL route origin/dest counters, and 25h TTL sparse `0.1°` heatmap hashes (`blip:hm:{YYYYMMDDHH}`). Degrade cleanly to in-memory shadow maps if Redis is unavailable.
- **Trade-offs:**
  - *Pros:* Zero database schema migrations or PostGIS operational footprint; fits effortlessly inside Upstash's free tier (~a few hundred KB total); survives Render restarts while remaining sleep-tolerant.
  - *Cons:* No multi-month historical flight SQL queries (explicitly out of scope for Blip's rolling 24–48h live intelligence window).

---

## ADR-006: Arrival/Departure Detection Heuristic, Hysteresis & Known Blind Spots

- **Context:** Raw ADS-B position streams do not emit explicit "landed" or "departed" events; telemetry contains barometric jitter, missing surface transponders, go-arounds, and receiver horizon drop-offs.
- **Decision:** Track each aircraft across poll cycles (`ArrivalDepartureDetector`) requiring a minimum of `3` observations before classifying events:
  - **Arrival:** previously observed airborne (`≥ 1,500 ft AGL`) inside the airport zone, then either transitions to `onGround === true`, slows below `75 kt` under `850 ft AGL`, or disappears from tracking while descending (`≤ -200 fpm`) below `1,200 ft AGL` within `6 NM` of the airport (catching low-altitude receiver horizon drop-offs without miscounting cruise dropouts).
  - **Departure:** first seen on-ground or `< 1,000 ft AGL` inside the airport zone, then climbs past `1,500 ft AGL` at `≥ 110 kt` with positive climb rate (`≥ +250 fpm`).
  - **Hysteresis:** 20-minute cooldown per `(hex, airportIcao, eventType)` prevents go-arounds, touch-and-goes, and altitude flicker from double-counting.
- **Known Blind Spots (communicated honestly in UI):**
  - Airports with sparse terrestrial receivers (notably Cairo `CAI`, Hurghada `HRG`, and Sharm El Sheikh `SSH`) lose ADS-B contact above ~`18,000–22,000 ft`, so observed arrivals/departures will under-count true traffic; all counts are explicitly labelled **"observed"** alongside hourly **tracking coverage %** (`polls / expectedPolls`).
  - Route enrichment (`adsbdb.com`) is strictly transient in-memory (`6h` positive / `1h` negative TTL) to respect non-redistribution terms; route origin/destination lists therefore report explicit **route coverage %**.

---

## ADR-007: Live Detector Spot-Check Validation & Error Modes

- **Context:** Synthetic fixture tests verify deterministic edge cases (go-around, touch-and-go, runway dropout), but real-world ADS-B streams introduce overlapping multi-airport terminal areas and imperfect external route databases.
- **Verification Method:** Ran `ArrivalDepartureDetector` continuously against live `adsb.fi` / `adsb.lol` feeds for `9.6` minutes, capturing `22` detected events across `IST`, `ATH`, `DXB`, `SAW`, `AUH`, and `AMM`, and independently cross-checked each event with an airline callsign against `adsbdb.com`'s flight plan (`arrival => route.destination === airport`, `departure => route.origin === airport`).
- **Observed Result:** **`17 / 20` exact matches (`85.0%`)** (`2` events had no `adsbdb` route entry).
- **Documented Failure Modes (the 3 mismatches):**
  1. **Turnaround callsign reuse (`THY6543` at `IST`):** `adsbdb` returned the outbound leg (`IST → STN`) while the aircraft was arriving into `IST`.
  2. **Overlapping closely spaced terminal zones (`THY33A` `BLQ → IST` near `SAW`):** Istanbul Airport (`IST`) and Sabiha Gökçen (`SAW`) lie only ~`30 NM` apart, so low-altitude downwind/vectoring approaches occasionally pass through the neighboring `12 NM` zone.
  3. **Stale callsign mapping / diversion (`QTR69C` near `AMM`):** `adsbdb` mapped the callsign to a different scheduled route (`DOH → DUB`).
- **Decision:** Keep the heuristic lightweight and deterministic rather than overfitting airport polygons, report the exact `85.0%` spot-check match rate honestly in `README.md`, and label every count **"observed"** in the UI.

---

## ADR-008: 8-Circle MENA Coverage Expansion & Multi-Feed ADS-B Sensor Fusion

- **Context:** Live regional probes revealed that Blip's original 5 query circles left a ~1,300 km blind gap across Central & Eastern Saudi Arabia (`RUH`, `DMM`), Kuwait (`KWI`), Bahrain (`BAH`), and western Doha (`DOH`) where free open feeders already track `80–130+` live aircraft (including low-altitude approaches), while `eastmed-egypt` sat `155 NM` NE of Cairo and clipped Western Nile Delta traffic. Simultaneously, `OpenSky Network` observed `+32–41` unique fresh aircraft across Eastern Saudi/Doha not present on `adsb.fi` or `adsb.lol`.
- **Decision:**
  1. Expand `QUERY_CIRCLES` to **8 overlapping circles (`≤ 250 NM` each)** covering Central/Eastern Saudi Arabia, Upper Gulf, Central Anatolia, and recentered Cairo/Nile Delta, and add `RUH`, `DMM`, `KWI`, `BAH`, and `JED` (`18` total airports).
  2. Implement **Multi-Feed ADS-B Sensor Fusion** in `SourceManager`: partition the 8 circles concurrently across `adsb.fi` and `adsb.lol` (with dual-network overlap on the sparse `cairo-eastmed` circle) to cut wall-clock sweep time in half (`~5s`) with automatic single-partner backfill on failure, plus a credit-aware `60s` `OpenSky` bbox fusion supplement when `OPENSKY_CLIENT_ID`/`SECRET` are configured.
  3. Keep Blip 100% pure live ADS-B telemetry (no commercial ToS scraping, no invented radar tracks) while transparently explaining the 1090 MHz ground radio horizon (`~1.23 × √altitude ft`) on `CAI` and `JED` boards.
- **Consequences:** Immediate `+80–130+` real aircraft across Saudi Arabia, Kuwait, Bahrain, Doha, and Central Turkey at `$0` cost, faster poll sweeps, and resilient freshness-weighted multi-feed deduplication.
