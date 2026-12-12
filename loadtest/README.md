# WebSocket Fan-Out Load Test (`k6`)

Proves Blip's core backend architecture claim: **upstream ADS-B requests per minute stay flat while concurrent WebSocket viewers scale to 1,000+.**

## Prerequisites
- Built workspace: `pnpm build`
- [`k6`](https://k6.io/) installed (`brew install k6` on macOS)

## Run the Automated 1,000-Client Benchmark

```bash
pnpm build
node loadtest/run-benchmark.mjs
```

This script:
1. Starts a local fake ADS-B upstream server serving real Milestone 0 fixtures (~220 aircraft) while counting exact upstream HTTP requests.
2. Starts `blip-hub` with `permessage-deflate` enabled and a 5-second poll interval.
3. Ramps `k6` (`loadtest/ws-fanout.js`) to **1,000 concurrent WebSocket clients** holding open connections and receiving snapshots + compact deltas.
4. Prints peak concurrent clients, flat upstream requests/min, p50/p95 broadcast latency, snapshot-vs-delta byte reduction %, and hub RSS memory.

## Customizing Load Parameters

```bash
TARGET_VUS=1200 HOLD_SEC=30 node loadtest/run-benchmark.mjs
```
