# Blip — System Architecture

Blip separates real-time ADS-B ingestion and WebSocket fan-out (`apps/hub`) from the static/edge-served Next.js frontend (`apps/web`), sharing strict Zod wire schemas, spherical geometry math, and stateless upstream adapters through `packages/shared`.

## 1. End-to-End Topology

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

## 2. WebSocket Delta, Resync & Cold-Start Fallback Protocol

```mermaid
sequenceDiagram
    actor Browser
    participant Fallback as Vercel /api/fallback/snapshot
    participant Hub as blip-hub (Render)

    par Fast First Paint + WebSocket Handshake
        Browser->>Hub: GET /api/snapshot (3.5s timeout)
        Browser->>Hub: WS Upgrade (/ws, Origin checked)
    end

    alt Hub is warm
        Hub-->>Browser: 200 Snapshot (fast first paint)
        Hub-->>Browser: WS { t: "snap", seq: 42, ac: [...] }
        loop Every active poll cycle (8s)
            Hub-->>Browser: WS { t: "d", seq: 43, u: [...], r: [...] }
        end
        Note over Browser: If seq jumps (e.g. 43 -> 46)
        Browser->>Hub: WS { t: "resync", lastSeq: 43 }
        Hub-->>Browser: WS { t: "snap", seq: 46, ac: [...] }
    else Hub is waking from Render free-tier sleep (~30-50s)
        Hub--xBrowser: Timeout / 502
        Browser->>Fallback: GET /api/fallback/snapshot (CDN cached 12s)
        Fallback-->>Browser: 200 Positions-only snapshot
        Note over Browser: Authored "Waking the radar" banner while<br/>dead-reckoning keeps planes gliding smoothly
        loop Exponential backoff with jitter
            Browser->>Hub: WS reconnect attempt
        end
        Hub-->>Browser: WS open + fresh snap (seamless live handoff)
    end
```

## 3. Wire Protocol & Compression

Every aircraft telemetry record is quantized prior to diffing (`5` decimal places for lat/lon ≈ `1.1 m`, `25 ft` altitude steps, `32 fpm` vertical rate) and encoded with short JSON field names (`h`, `cs`, `la`, `lo`, `ab`, `gs`, `tr`, `vr`, `sq`, `og`, `oi`, `di`, `sp`, `ts`). On each poll tick:
- Unchanged fields are omitted from `AircraftPatch`.
- The delta frame is serialized **once** in `O(1)` before fanning out across all non-viewport-filtered clients over `permessage-deflate`.
- Clients that fall behind (`ws.bufferedAmount > 256 KB`) are disconnected with close code `1008 Slow consumer` so one degraded mobile link never adds tail latency to healthy viewers.

## 4. Client-Side 60 fps Interpolation

To keep React completely off the animation hot path:
- Live aircraft tracks reside in a plain mutable `InterpolatorEngine` outside Zustand/React.
- One `requestAnimationFrame` loop advances each flight via spherical great-circle dead reckoning (`destinationPoint`) and vertical rate, capped at `18s` (after which markers dim and display a stale indicator).
- When a fresh upstream fix arrives, the engine blends from the current extrapolated coordinate to the new trajectory over `450 ms` using cubic ease-out and shortest-angle heading interpolation, eliminating visible jumping across the `355° → 005°` wrap boundary.
- React state updates are throttled strictly to poll ticks for counters, cards, and filter summaries.
