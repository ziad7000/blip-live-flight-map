# Data Sources & Milestone 0 Empirical Coverage Experiment

Before writing application code, Milestone 0 measured real-world ADS-B coverage, update freshness, latency, and rate-limit behavior across free, keyless upstream providers using [`scripts/coverage-probe.mjs`](../scripts/coverage-probe.mjs).

---

## 1. Initial Egypt-Only Probe (Stop-Gate Finding)

An initial probe targeted Egyptian airspace exclusively (`22°N–32°N, 24.5°E–37°E`) using 4 overlapping 200–220 NM circles centered on Cairo/Delta, Red Sea/Sinai, Upper Egypt, and the Mediterranean/Western approach:

| Source | Live Aircraft Inside Egypt | Low-Alt / Ground (`< 5,000 ft` within `15 NM` of `CAI` / `HRG` / `SSH`) | Median Latency | Observation |
| --- | ---: | ---: | ---: | --- |
| `adsb.lol` | `4` | **`0`** (`0 / 0 / 0`) | `149 ms` | All 4 at `22,000–39,000 ft` along Med coast |
| `adsb.fi` | `6` | **`0`** (`0 / 0 / 0`) | `253 ms` | All 6 at `33,000–39,000 ft` near borders |
| `OpenSky Network` | `5` (`9` in rect bbox) | **`0`** (`0 / 0 / 0`) | `514 ms` | Remaining 4 inside bbox were over Jordan/Israel |
| `airplanes.live` | `0` (timed out) | — | `10,000 ms+` | Connection timed out from test ISP |
| `adsb.one` | `0` (HTML challenge) | — | — | Returned anti-bot HTML instead of JSON |

**Root cause:** Volunteer community ADS-B networks rely on ground-based 1090 MHz SDR receivers. Because private SDR receivers are tightly restricted in Egypt, distant feeders in Cyprus, Crete, Jordan, Israel, and Saudi Arabia only detect aircraft above the radio horizon (~`18,000–22,000 ft`). Under Blip's strict *"never invent data"* rule, an Egypt-only deployment would show 4–10 dots and zero observed landings/takeoffs at `CAI`, `HRG`, and `SSH`.

---

## 2. Full 60-Minute Eastern Med & MENA Corridors Experiment

Following the Milestone 0 stop-gate decision ([ADR-001](DECISIONS.md)), we expanded the tracked region to **Eastern Med & MENA Corridors** (`22°N–43.5°N, 20.5°E–58.5°E`) — keeping Egypt (`CAI`, `HRG`, `SSH`) prominently on the map with explicit receiver-coverage disclosures while adding the adjacent well-covered trunk hubs (`IST`, `ATH`, `DXB`, `SAW`, `AUH`, `DOH`, `AMM`, `LCA`).

**Experiment window:** `2026-12-12 19:52:10 UTC` to `20:52:35 UTC` (**`60.42 min`**, **`31` polite poll cycles** every `2 min`, `≥ 1.3s` inter-request spacing, descriptive `User-Agent`).

### Final Query Circles (All ≤ 250 NM)

| Circle ID | Coverage Area | Center (Lat, Lon) | Radius |
| --- | --- | --- | ---: |
| `istanbul-marmara` | Istanbul (`IST`, `SAW`), Marmara, Thrace | `41.00°N, 29.00°E` | `220 NM` |
| `athens-aegean` | Athens (`ATH`), Aegean Sea, Crete | `37.60°N, 24.50°E` | `220 NM` |
| `eastmed-egypt` | Cyprus (`LCA`), Nile Delta, Cairo (`CAI`), Levant (`AMM`) | `32.50°N, 32.50°E` | `250 NM` |
| `redsea-sinai` | Hurghada (`HRG`), Sharm (`SSH`), Red Sea trunk, Sinai | `28.00°N, 34.00°E` | `220 NM` |
| `gulf-dubai` | Dubai (`DXB`), Abu Dhabi (`AUH`), Doha (`DOH`), Persian Gulf | `25.25°N, 55.36°E` | `220 NM` |

### 60-Minute Source Comparison

| Metric | **`adsb.fi`** *(Chosen Primary)* | **`adsb.lol`** *(Secondary)* | **`OpenSky Network`** *(Last Resort)* | `airplanes.live` |
| --- | ---: | ---: | ---: | ---: |
| **HTTP Requests / Successes** | **`155 / 155` (`100.0%`)** | `155 / 152` (`98.1%`) | `7 / 7` (`100.0%`) | `2 / 0` (timed out) |
| **HTTP `429` Rate Limits** | **`0`** | **`0`** | **`0`** (`384 → 368` credits) | `0` |
| **Latency p50 / p95** | **`140 ms` / `531 ms`** | `179 ms` / `2,297 ms` | `438 ms` / `730 ms` | `10,003 ms` |
| **Position Age (`seen_pos`) p50 / p95** | **`0.55 s` / `35.5 s`** | `0.52 s` / `37.1 s` | `1.0 s` / `1,355 s` | — |
| **Avg Live Aircraft / Cycle** | **`236.2`** (`196–263`) | `206.2` (`123–243`) | `445.3` (`397–462`, wider bbox) | `0` |
| **Avg Inside Egypt BBox / Cycle** | **`10.1`** (`7–14`) | `8.5` (`4–14`) | `11.9` (`8–15`) | `0` |
| **Unique Aircraft Observed (60 min)** | **`698`** (`70` in Egypt) | `672` (`61` in Egypt) | `860` (`59` in Egypt) | `0` |

### Unique Aircraft by Region & Altitude Band (`adsb.fi`, 60-Minute Run)

| Sub-Region | Unique Aircraft (60m) | Altitude Band | Unique Aircraft (60m) |
| --- | ---: | --- | ---: |
| Arabian Gulf (`DXB`/`AUH`/`DOH`) | `260` | On ground | `195` |
| Istanbul & Anatolia (`IST`/`SAW`) | `227` | Low (`0 – 5,000 ft`) | `238` |
| Athens & Aegean (`ATH`) | `123` | Mid (`5,000 – 20,000 ft`) | `322` |
| East Med & Levant (`LCA`/`AMM`) | `105` | High (`20,000 – 35,000 ft`) | `389` |
| Egypt & Red Sea (`CAI`/`HRG`/`SSH`) | `70` | Cruise (`35,000+ ft`) | `282` |
| Other MENA transit | `120` | Unknown | `0` |

### Low-Altitude (`< 5,000 ft AGL` or On-Ground) Unique Aircraft Within `15 NM` (60-Minute Run)

| Airport | `adsb.fi` | `adsb.lol` | `OpenSky` | Coverage Rating in Blip |
| --- | ---: | ---: | ---: | --- |
| **Istanbul (`IST`)** | **`70`** | `69` | `62` | `high` |
| **Dubai (`DXB`)** | **`35`** | `34` | `12` | `high` |
| **Athens (`ATH`)** | **`31`** | `22` | `32` | `high` |
| **Amman (`AMM`)** | **`10`** | `10` | `10` | `moderate` |
| **Doha (`DOH`)** | `2` | `1` | `49` | `moderate` |
| **Cairo (`CAI`)** | **`0`** | **`0`** | **`0`** | `limited-low-alt` *(disclosed honestly in UI)* |
| **Hurghada (`HRG`)** | **`0`** | **`0`** | **`0`** | `limited-low-alt` *(disclosed honestly in UI)* |
| **Sharm El Sheikh (`SSH`)** | **`0`** | **`0`** | **`0`** | `limited-low-alt` *(disclosed honestly in UI)* |

### Route Enrichment Spot-Check (`adsbdb.com`)
- Tested `9` real airline callsigns observed during the 60-minute window (`EZY25ZX`, `PGT651`, `THY4YK`, `THY4DE`, `THY80S`, `THY2DC`, `THY3ZL`, `THY8DR`, `IGO1307`).
- **`9 / 9` matched (`100%`)** in `103–588 ms` (`p50: 136 ms`), `0` errors.

---

## 3. Chosen Failover Order & Source Terms

1. **Primary:** `adsb.fi` (`/api/v3/lat/{lat}/lon/{lon}/dist/{dist}`, v2 fallback) — highest reliability (`100%` over 60m), lowest p50/p95 latency (`140 / 531 ms`), richest low-altitude airport count (`IST`, `DXB`, `ATH`), `1 req/s` public limit, non-commercial open data with attribution.
2. **Secondary:** `adsb.lol` (`/v2/point/{lat}/{lon}/{dist}`) — ODbL v1.0 open data, fast median (`179 ms`), slight tail jitter (`3` timeouts in 155 calls). Also primary on Vercel's CDN fallback route.
3. **Tertiary:** `airplanes.live` (`/v2/point/{lat}/{lon}/{radius}`) — non-commercial `1 req/s` adapter implemented and circuit-broken cleanly when unreachable from specific hosting regions.
4. **Last Resort:** `OpenSky Network` (`/api/states/all` bbox) — credit-limited (`~4` credits per wider MENA bbox query; anonymous daily budget `400` credits), older tail `seen_pos` (`p95: 1,355 s`, filtered strictly by our `> 30s` discard gate). Supports optional OAuth2 client credentials via `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET`.
5. **Transient Route Enrichment:** `adsbdb.com` (`/v0/callsign/{cs}`) — rolling 60s rate limits (`512+` req/60s blocks). Paced strictly to `≤ 1.6 req/s` in a background FIFO queue with **transient in-memory LRU cache only (`6h` positive / `1h` negative TTL)**; route mappings are never persisted permanently or bulk-exported.
6. **Vector Map Tiles:** `OpenFreeMap` (`https://tiles.openfreemap.org/planet`) — free, keyless OpenMapTiles vector tiles with required attribution (`OpenFreeMap © OpenMapTiles, Data from OpenStreetMap`).
7. **Static Datasets:** See [`data/ATTRIBUTION.md`](../data/ATTRIBUTION.md) (OurAirports Public Domain, OpenFlights ODbL, Natural Earth Public Domain).

---

## 4. Follow-Up Saudi Arabia & Multi-Feed Fusion Probe

A follow-up probe measured coverage across the previously unpolled Saudi Arabia, Upper Gulf, and Central Anatolia corridors (`2026-12-12 23:18 UTC`, overnight trough):

- **Riyadh (`RUH`, `24.96°N, 46.70°E`, `250 NM`):** `25` live aircraft on `adsb.fi` (`5` `< 5,000 ft`), `24` on `adsb.lol` (`5` `< 5,000 ft`).
- **Dammam / Bahrain / Doha (`26.47°N, 50.10°E`, `250 NM`):** `68` live aircraft on `adsb.fi` (`6` `< 5,000 ft`), `66` on `adsb.lol` (`6` `< 5,000 ft`), plus **`+32` unique fresh (`≤ 30s`) aircraft** visible on `OpenSky Network` that were absent from `adsb.fi` and `adsb.lol`.
- **Kuwait & Northern KSA (`29.23°N, 47.97°E`, `250 NM`):** `38` live aircraft on `adsb.fi` (`6` `< 5,000 ft`), `39` on `adsb.lol`.
- **Central / Southern Turkey (`38.5°N, 34.5°E`, `250 NM`):** `43` live aircraft bridging the Istanbul ↔ Cyprus corridor.
- **Western Saudi (`JED`/`MED`) & Interior Egypt (`CAI`/`HRG`/`SSH`/`LXR`):** `0` low-altitude fixes across all free community networks (`adsb.fi`, `adsb.lol`, `OpenSky`), confirming a physical local-receiver gap (line-of-sight horizon $d_{\text{NM}} \approx 1.23\sqrt{h_{\text{ft}}}$).

Per [ADR-008](DECISIONS.md), Blip expanded to **8 optimized circles (`≤ 250 NM`)**, added `RUH`, `DMM`, `KWI`, `BAH`, and `JED` (`18` tracked airports), and introduced parallel `adsb.fi` + `adsb.lol` + credit-aware `OpenSky` multi-feed sensor fusion.
