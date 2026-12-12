# Blip — Visual & Interaction Design Specification

> **Direction read:** Editorial live-telemetry aviation observatory and map explorer for backend engineering recruiters, software engineers, and aviation enthusiasts, in a precision night-chart editorial language, built on **Space Grotesk + Plus Jakarta Sans (+ JetBrains Mono strictly for telemetry)**, a **Marine Obsidian & Signal Amber palette**, and **one living signature centerpiece: a sticky full-bleed radar map whose smoothly gliding aircraft, altitude colors, and corridor layers carry continuity across every section**.

## 1. Dials

| Surface | Variance | Motion | Density | Notes |
| --- | :---: | :---: | :---: | --- |
| Front page (`/`) | 7 | 5 | 4 | Editorial showcase over a sticky living radar map; distinct layout per chapter |
| Explorer (`/explore`) | 4 | 4 | 6 | Full-bleed instrument canvas with crisp docked rails / mobile bottom sheet |
| Airport & Status (`/airport/[icao]`, `/status`) | 4 | 3 | 6 | Hairline telemetry strips, custom SVG charts, honest coverage disclosures |

## 2. Typography

Loaded via `next/font/google` with self-hosted subsetting and zero system/Inter display fallbacks:

| Role | Family | Weights | Scale & Rules |
| --- | --- | --- | --- |
| Display / Headings | `Space Grotesk` | 500, 600, 700 | H1 `clamp(2.25rem, 4.6vw, 3.85rem)` (`-0.03em`, line-height `1.06`, `text-wrap: balance`); H2 `clamp(1.5rem, 2.6vw, 2.25rem)` (`-0.025em`) |
| UI & Body | `Plus Jakarta Sans` | 400, 500, 600 | Body `16px` (`1.55` line-height, max measure `65ch`); compact UI controls `13–14px`; nothing under `12px` on mobile |
| Telemetry Data | `JetBrains Mono` | 400, 500 | Callsigns, ICAO/IATA codes, squawk codes, coordinates, and live numeric readouts only (`font-variant-numeric: tabular-nums`) |

## 3. Color System & Contrast

One neutral family (**Marine Obsidian**) and one disciplined accent (**Signal Amber**, saturation `< 80%`). Secondary text is tinted from the dark oceanic surface rather than neutral gray. All text meets WCAG AA (`>= 4.5:1` normal, `>= 3:1` large).

| Token | Hex | Usage | Contrast vs. Canvas |
| --- | --- | --- | ---: |
| `--bg-canvas` | `#090c10` | Page canvas and deep sea map base | — |
| `--bg-surface` | `#0f141b` | Docked panels, sheets, tables | — |
| `--bg-surface-2` | `#161d27` | Interactive hover/active surfaces, inputs | — |
| `--border-subtle` | `#1f2a38` | Crisp 1px structural hairlines | — |
| `--border-strong` | `#324357` | Control edges, active dividers | — |
| `--text-primary` | `#eef2f6` | Primary headlines, data values | `17.2:1` |
| `--text-secondary` | `#9eabba` | Supporting copy, table labels | `8.2:1` |
| `--text-muted` | `#748599` | Footnotes, timestamps, chart axes | `5.0:1` |
| `--accent` | `#e5993e` | Primary CTA, active tab indicator, selected blip | `8.5:1` |
| `--accent-ink` | `#090c10` | Text on `--accent` buttons | `8.5:1` |
| `--status-live` | `#34c77b` | Healthy live WebSocket indicator | `9.4:1` |
| `--status-warn` | `#e5993e` | Fallback, degraded, stale or low-coverage notice | `8.5:1` |
| `--status-emergency` | `#e85d5d` | Emergency squawk (`7500` / `7600` / `7700`) highlight | `5.9:1` |

### Altitude Color Ramp (Map & Legend)

Calibrated to remain legible against dark night-chart vector tiles (`#0b1118` water, `#131a24` land) and ordered from warm low-altitude activity to cool high-altitude cruise:

| Band | Range | Hex | Visual Intent |
| --- | --- | --- | --- |
| Ground | On ground | `#8c9aa8` | Quiet taxi/apron aircraft |
| Low | `0 – 5,000 ft` | `#e5993e` | Approaches and departures pop immediately |
| Mid | `5,000 – 20,000 ft` | `#d8c56d` | Climb and descent transitions |
| High | `20,000 – 35,000 ft` | `#5ec2b7` | Regional trunk corridors |
| Cruise | `35,000+ ft` | `#7ab3ef` | High-altitude intercontinental overflights |

## 4. Spacing, Radii & Layout Craft

- **Spacing scale:** `4 / 8 / 12 / 16 / 24 / 32 / 48 / 72 px`. Tighter inside related groups (`8–12px`), generous between distinct groups (`32–72px`).
- **Corner radius rule:** `--radius-sm: 4px` (inputs, compact badges), `--radius-md: 6px` (buttons, panels, sheets), `--radius-pill: 999px` (status pills and segmented controls only).
- **Anti-slop discipline:** No eyebrow labels over headings; no three-equal-cards grids; no purple/indigo gradients or gradient text; no emoji icons (1.5px custom SVG icons only); no em dashes in UI copy; no glassmorphism blobs or zero-offset neon glows; no fabricated placeholder statistics.

## 5. Motion & Interaction Rules

- **Curves:**
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for entrances, reveals, and press feedback.
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for sliding indicators and camera fly-to easing.
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` for mobile bottom sheets.
- **Durations:** Press feedback `150ms` (`:active { transform: scale(0.97) }`), control transitions `160–220ms`, drawers/sheets `260ms`. Never use `transition: all`; animate GPU-composited properties (`transform`, `opacity`, color) only.
- **Entry discipline:** Popovers and cards enter from `scale(0.96)` + `opacity: 0` (never `scale(0)`). Hover motion gated behind `@media (hover: hover) and (pointer: fine)`.
- **Reduced motion (`prefers-reduced-motion: reduce`):** Removes translate/scale/scroll choreography and camera fly-to sweeps while preserving dead-reckoned map updates (functional data display) and crisp opacity/color state feedback.

## 6. Authored Real States

Every async surface designs and renders all states explicitly:
1. **Cold start (`waking`):** Staged progress banner ("Waking the radar hub" -> "Live fallback active" -> "Switching to WebSocket stream") while `/api/fallback/snapshot` populates aircraft immediately.
2. **Fallback mode:** Clear amber status pill ("Fallback · 12s poll") explaining that live positions remain active via Vercel CDN while trails, replay, and hourly stats wait for the hub.
3. **Degraded source:** Honest badge showing failover source (e.g., `adsb.lol` or `OpenSky`).
4. **Stale aircraft (`> 18s` without fix):** Extrapolation caps cleanly; marker dims to `45%` opacity and detail card labels data age.
5. **Empty filter / empty buffer:** Actionable state ("No aircraft match these filters" with a one-click reset button, or "Replay buffer warming up").
6. **Coverage honesty (`CAI`, `HRG`, `SSH`):** Explicit note alongside observed counts and hatched coverage-gap bars on hourly charts so missing receiver coverage is never mistaken for zero traffic.

## 7. Reusable Primitives (`apps/web/src/components/ui/`)

- `Icon` — single-weight 1.5px SVG icon set
- `SegmentedControl` — animated sliding indicator with arrow-key support
- `RollingNumber` — `tabular-nums` animated counter
- `StatusPill` — live / demo / reconnecting / fallback / degraded status indicator
- `ColdStartBanner` — staged Render wake-up progress indicator
- `DataState` — unified loading, empty, error, and coverage-notice component
- `Sheet` — docked inspector panel on desktop, accessible bottom sheet on mobile (`< 768px`)
