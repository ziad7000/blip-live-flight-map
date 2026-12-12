'use client';

import type { Layer, PickingInfo } from '@deck.gl/core';
import { IconLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { AIRPORTS, type Aircraft, type AirportDefinition, type TrailPoint } from '@blip/shared';
import maplibregl from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import {
  ALTITUDE_BANDS,
  altitudeToRgb,
  formatAltitudeCompact,
  formatSpeed,
  type AltitudeBand,
} from '@/lib/format';
import { liveInterpolator } from '@/features/live/live-store';
import type { InterpolatorEngine, RenderedAircraft } from './interpolator';
import {
  buildIntroTrailSegments,
  evaluateIntroFlight,
  INTRO_FLIGHT_END_MS,
  INTRO_TARGET_COUNT,
  INTRO_TOTAL_MS,
  selectIntroFlights,
  type IntroFlightPlan,
  type IntroTrailSegment,
} from './intro-flights';
import { BLIP_NIGHT_CHART_STYLE, EGYPT_OUTLINE_GEOJSON } from './map-style';
import { getPlaneIconDataUrl, PLANE_ICON_MAPPING } from './plane-atlas';
import { buildNightTerminatorGeoJson, isDaylightAt } from './terminator';
import type * as ThreeDLayers from './three-d-layers';

type ThreeDModule = typeof ThreeDLayers;

export interface CameraTarget {
  readonly lon: number;
  readonly lat: number;
  readonly zoom: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly instant?: boolean;
}

export interface FlightMapProps {
  readonly interpolator?: InterpolatorEngine;
  readonly initialCenter?: [number, number];
  readonly initialZoom?: number;
  readonly cameraTarget?: CameraTarget | null;
  readonly interactive?: boolean;
  readonly filterPredicate?: (ac: Aircraft) => boolean;
  readonly selectedHex?: string | null;
  readonly followHex?: string | null;
  readonly trailPoints?: readonly TrailPoint[];
  readonly showPlanes?: boolean;
  readonly showHeatmap?: boolean;
  readonly heatmapCells?: readonly [number, number, number][];
  readonly showTerminator?: boolean;
  readonly enable3D?: boolean;
  readonly highlightAirportCode?: string | null;
  readonly showAltitudeLegend?: boolean;
  readonly activeAltBand?: AltitudeBand;
  readonly introAnimation?: boolean;
  readonly introCancel?: boolean;
  readonly onSelectAltBand?: (band: AltitudeBand) => void;
  readonly onSelectAircraft?: (hex: string | null) => void;
  readonly onSelectAirport?: (iata: string) => void;
  readonly onMoveEnd?: (view: { lon: number; lat: number; zoom: number }) => void;
  readonly onCancelFollow?: () => void;
  readonly ariaDescription?: string;
}

interface TrailSegment {
  readonly path: [number, number, number][];
  readonly color: [number, number, number, number];
}

declare global {
  interface Window {
    __BLIP_FPS__?: { fps: number; aircraftRendered: number };
    __BLIP_INTRO__?: {
      phase: 'waiting' | 'running' | 'done';
      elapsedMs: number;
      introCount: number;
      renderedCount: number;
    };
  }
}

const FEATURED_AIRPORTS_DATA = AIRPORTS.filter((a) => a.featured) as AirportDefinition[];
const ALL_AIRPORTS_DATA = AIRPORTS as AirportDefinition[];

function buildHeatmapGeoJson(
  cells: readonly [number, number, number][],
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: cells.map((cell) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [cell[1], cell[0]],
      },
      properties: {
        weight: cell[2],
      },
    })),
  };
}

function buildFadingTrailSegments(
  points: readonly TrailPoint[],
  enable3D: boolean,
  elevationFn?: (altFt: number | null) => number,
): TrailSegment[] {
  if (points.length < 2) return [];
  const segments: TrailSegment[] = [];
  const total = points.length - 1;
  for (let i = 0; i < total; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const progress = (i + 1) / total;
    const [r, g, bl] = altitudeToRgb(b.altFt, false, false);
    const alpha = Math.round(45 + progress * 200);
    const zA = enable3D && elevationFn ? elevationFn(a.altFt) : 0;
    const zB = enable3D && elevationFn ? elevationFn(b.altFt) : 0;
    segments.push({
      path: [
        [a.lon, a.lat, zA],
        [b.lon, b.lat, zB],
      ],
      color: [r, g, bl, alpha],
    });
  }
  return segments;
}

/**
 * Living MapLibre GL + deck.gl radar centerpiece.
 * One requestAnimationFrame loop samples the mutable InterpolatorEngine and updates
 * deck.gl layers directly at 60fps with zero React re-renders per frame.
 * Corridor heatmap runs natively inside MapLibre GL (updated only when cells change).
 */
export function FlightMap({
  interpolator = liveInterpolator,
  initialCenter = [35.5, 33.0],
  initialZoom = 4.2,
  cameraTarget = null,
  interactive = true,
  filterPredicate,
  selectedHex = null,
  followHex = null,
  trailPoints = [],
  showPlanes = true,
  showHeatmap = false,
  heatmapCells = [],
  showTerminator = false,
  enable3D = false,
  highlightAirportCode = null,
  showAltitudeLegend = false,
  activeAltBand = 'all',
  introAnimation = false,
  introCancel = false,
  onSelectAltBand,
  onSelectAircraft,
  onSelectAirport,
  onMoveEnd,
  onCancelFollow,
  ariaDescription = 'Interactive live flight radar map over Egypt, the Eastern Mediterranean, and the Arabian Gulf. Use the accessible aircraft list panel to browse and select flights with the keyboard.',
}: FlightMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const threeDModRef = useRef<ThreeDModule | null>(null);
  const [hovered, setHovered] = useState<{
    x: number;
    y: number;
    ac: RenderedAircraft;
  } | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  // Keep dynamic props in a ref so the 60fps rAF loop reads latest values without re-subscribing
  const livePropsRef = useRef({
    interpolator,
    filterPredicate,
    selectedHex,
    followHex,
    trailPoints,
    showPlanes,
    showHeatmap,
    heatmapCells,
    showTerminator,
    enable3D,
    highlightAirportCode,
    introAnimation,
    introCancel,
    onSelectAircraft,
    onSelectAirport,
    onMoveEnd,
    onCancelFollow,
  });

  livePropsRef.current = {
    interpolator,
    filterPredicate,
    selectedHex,
    followHex,
    trailPoints,
    showPlanes,
    showHeatmap,
    heatmapCells,
    showTerminator,
    enable3D,
    highlightAirportCode,
    introAnimation,
    introCancel,
    onSelectAircraft,
    onSelectAirport,
    onMoveEnd,
    onCancelFollow,
  };

  // Lazy-load 3D module only when enable3D is actually toggled on (Milestone 12)
  useEffect(() => {
    if (!enable3D) return;
    let active = true;
    void import('./three-d-layers').then((mod) => {
      if (active) threeDModRef.current = mod;
    });
    return () => {
      active = false;
    };
  }, [enable3D]);

  // Adjust MapLibre pitch when 3D view toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const targetPitch = enable3D ? 56 : 0;
    const targetBearing = enable3D ? -14 : 0;
    if (reducedMotion) {
      map.jumpTo({ pitch: targetPitch, bearing: targetBearing });
    } else {
      map.easeTo({ pitch: targetPitch, bearing: targetBearing, duration: 550 });
    }
  }, [enable3D]);

  // Smoothly move camera when editorial chapter or airport selection changes cameraTarget
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraTarget) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const opts = {
      center: [cameraTarget.lon, cameraTarget.lat] as [number, number],
      zoom: cameraTarget.zoom,
      pitch: cameraTarget.pitch ?? (livePropsRef.current.enable3D ? 56 : 0),
      bearing: cameraTarget.bearing ?? (livePropsRef.current.enable3D ? -14 : 0),
    };
    if (reducedMotion || cameraTarget.instant) {
      map.jumpTo(opts);
    } else {
      map.flyTo({ ...opts, duration: 1050, essential: false });
    }
  }, [cameraTarget]);

  // Update native MapLibre corridor heatmap GeoJSON source ONLY when heatmapCells changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    const src = map.getSource('blip-corridor-heatmap') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(buildHeatmapGeoJson(heatmapCells));
    }
  }, [heatmapCells]);

  // GPU-native fade transition for the MapLibre corridor heatmap layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    if (map.getLayer('blip-corridor-heatmap-layer')) {
      const targetOpacity = showHeatmap && heatmapCells.length > 0 ? 0.86 : 0;
      map.setPaintProperty('blip-corridor-heatmap-layer', 'heatmap-opacity', targetOpacity);
    }
  }, [showHeatmap, heatmapCells.length]);

  // Toggle solar day/night terminator layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    if (map.getLayer('blip-night-terminator-fill')) {
      map.setLayoutProperty(
        'blip-night-terminator-fill',
        'visibility',
        showTerminator ? 'visible' : 'none',
      );
    }
    if (map.getLayer('blip-night-terminator-line')) {
      map.setLayoutProperty(
        'blip-night-terminator-line',
        'visibility',
        showTerminator ? 'visible' : 'none',
      );
    }
  }, [showTerminator]);

  // Mount MapLibre GL + deck.gl overlay + 60fps dead-reckoning rAF loop
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    mapLoadedRef.current = false;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: BLIP_NIGHT_CHART_STYLE,
        center: initialCenter,
        zoom: initialZoom,
        minZoom: 3,
        maxZoom: 14,
        interactive,
        scrollZoom: interactive,
        dragRotate: interactive,
        attributionControl: false,
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    mapRef.current = map;

    if (interactive) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    }

    const overlay = new MapboxOverlay({
      interleaved: false,
      layers: [],
    });
    map.addControl(overlay as unknown as maplibregl.IControl);
    overlayRef.current = overlay;

    // Cancel "Follow this flight" automatically if user manually drags
    const cancelFollowOnInteract = () => {
      if (livePropsRef.current.followHex) {
        livePropsRef.current.onCancelFollow?.();
      }
    };
    map.on('dragstart', cancelFollowOnInteract);

    map.on('moveend', () => {
      const c = map.getCenter();
      livePropsRef.current.onMoveEnd?.({
        lon: Number(c.lng.toFixed(3)),
        lat: Number(c.lat.toFixed(3)),
        zoom: Number(map.getZoom().toFixed(2)),
      });
    });

    map.on('load', () => {
      mapLoadedRef.current = true;

      // Native GPU MapLibre GL 24h corridor heatmap (zero per-frame JS/GPU texture thrash)
      if (!map.getSource('blip-corridor-heatmap')) {
        const currentProps = livePropsRef.current;
        map.addSource('blip-corridor-heatmap', {
          type: 'geojson',
          data: buildHeatmapGeoJson(currentProps.heatmapCells),
        });
        map.addLayer({
          id: 'blip-corridor-heatmap-layer',
          type: 'heatmap',
          source: 'blip-corridor-heatmap',
          paint: {
            'heatmap-weight': [
              'interpolate',
              ['linear'],
              ['get', 'weight'],
              0,
              0,
              1,
              0.08,
              6,
              0.24,
              25,
              0.52,
              100,
              0.82,
              250,
              1,
            ],
            'heatmap-intensity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              3,
              0.22,
              5,
              0.42,
              7,
              0.72,
              9,
              1.05,
            ],
            'heatmap-radius': [
              'interpolate',
              ['linear'],
              ['zoom'],
              3,
              7,
              5,
              13,
              7,
              22,
              9,
              34,
            ],
            'heatmap-color': [
              'interpolate',
              ['linear'],
              ['heatmap-density'],
              0,
              'rgba(9, 12, 16, 0)',
              0.12,
              'rgba(20, 48, 76, 0.42)',
              0.3,
              'rgba(44, 134, 148, 0.68)',
              0.55,
              'rgba(188, 152, 74, 0.82)',
              0.78,
              'rgba(229, 153, 62, 0.92)',
              0.96,
              'rgba(255, 232, 178, 0.98)',
            ],
            'heatmap-opacity':
              currentProps.showHeatmap && currentProps.heatmapCells.length > 0 ? 0.86 : 0,
            'heatmap-opacity-transition': {
              duration: reducedMotion ? 0 : 450,
              delay: 0,
            },
          },
        });
      }

      // Subtle Egypt boundary highlight rendered above corridor heatmap
      if (!map.getSource('blip-egypt-outline')) {
        map.addSource('blip-egypt-outline', {
          type: 'geojson',
          data: EGYPT_OUTLINE_GEOJSON,
        });
        map.addLayer({
          id: 'blip-egypt-outline-line',
          type: 'line',
          source: 'blip-egypt-outline',
          paint: {
            'line-color': '#e5993e',
            'line-opacity': 0.24,
            'line-width': 1.2,
            'line-dasharray': [4, 3],
          },
        });
      }

      // Real-time astronomical solar terminator (hidden by default — day mode)
      if (!map.getSource('blip-night-terminator')) {
        map.addSource('blip-night-terminator', {
          type: 'geojson',
          data: buildNightTerminatorGeoJson(new Date()),
        });
        map.addLayer({
          id: 'blip-night-terminator-fill',
          type: 'fill',
          source: 'blip-night-terminator',
          layout: {
            visibility: livePropsRef.current.showTerminator ? 'visible' : 'none',
          },
          paint: {
            'fill-color': '#03060c',
            'fill-opacity': 0.28,
          },
        });
        map.addLayer({
          id: 'blip-night-terminator-line',
          type: 'line',
          source: 'blip-night-terminator',
          layout: {
            visibility: livePropsRef.current.showTerminator ? 'visible' : 'none',
          },
          paint: {
            'line-color': '#e5993e',
            'line-opacity': 0.18,
            'line-width': 1,
          },
        });
      }
    });

    // Update solar terminator every 5 minutes if ever enabled
    const terminatorInterval = window.setInterval(() => {
      if (!livePropsRef.current.showTerminator) return;
      const src = map.getSource('blip-night-terminator') as maplibregl.GeoJSONSource | undefined;
      src?.setData(buildNightTerminatorGeoJson(new Date()));
    }, 300_000);

    const planeAtlas = getPlaneIconDataUrl();
    let rafId = 0;
    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let lastFollowCenterMs = 0;
    let lastFrameMs = performance.now();

    // Smooth plane layer cross-fade state (0 -> 1 over ~350ms when switching Corridors)
    let planeFadeAlpha = livePropsRef.current.showPlanes ? 1 : 0;
    let lastStaticOverlayKey = '';

    // One-time homepage 3-second intro animation state (zero React re-renders)
    let introPhase: 'waiting' | 'running' | 'done' =
      livePropsRef.current.introAnimation && !reducedMotion ? 'waiting' : 'done';
    let introStartMs = 0;
    let introPlans: IntroFlightPlan[] = [];
    let introHexSet = new Set<string>();

    const renderFrame = (nowMs: number) => {
      const props = livePropsRef.current;
      const dtMs = Math.min(100, Math.max(0, nowMs - lastFrameMs));
      lastFrameMs = nowMs;

      // Advance smooth ~350ms plane cross-fade alpha
      const targetPlaneAlpha = props.showPlanes ? 1 : 0;
      if (reducedMotion) {
        planeFadeAlpha = targetPlaneAlpha;
      } else if (Math.abs(planeFadeAlpha - targetPlaneAlpha) > 0.002) {
        const step = dtMs / 350;
        planeFadeAlpha =
          planeFadeAlpha < targetPlaneAlpha
            ? Math.min(targetPlaneAlpha, planeFadeAlpha + step)
            : Math.max(targetPlaneAlpha, planeFadeAlpha - step);
      } else {
        planeFadeAlpha = targetPlaneAlpha;
      }

      // Cancel/complete intro cleanly if user navigates to another chapter early
      if (introPhase !== 'done' && (props.introCancel || !props.showPlanes)) {
        introPhase = 'done';
      }

      const zoom = map.getZoom();
      const hasAnimatedDeckContent =
        planeFadeAlpha > 0.005 || introPhase === 'running' || props.trailPoints.length >= 2;
      const staticOverlayKey = `${props.highlightAirportCode ?? ''}:${zoom >= 5.5 ? 1 : 0}:0`;

      // When planes are fully faded out (e.g. settled in Corridors), avoid rebuilding deck.gl
      // layers 60x/sec — MapboxOverlay syncs camera transforms on static airport layers natively.
      if (!hasAnimatedDeckContent && introPhase !== 'waiting' && lastStaticOverlayKey === staticOverlayKey) {
        frameCount += 1;
        if (nowMs - fpsWindowStart >= 1000) {
          const fps = Math.round((frameCount * 1000) / (nowMs - fpsWindowStart));
          window.__BLIP_FPS__ = { fps, aircraftRendered: 0 };
          frameCount = 0;
          fpsWindowStart = nowMs;
        }
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const shouldSamplePlanes = planeFadeAlpha > 0.005 || introPhase === 'waiting';
      const sampled = shouldSamplePlanes
        ? props.interpolator.sampleAll(nowMs, props.filterPredicate)
        : [];

      const layers: Layer[] = [];
      const is3D = props.enable3D && threeDModRef.current !== null;
      const elev3D = threeDModRef.current?.elevationMeters3D;

      // 1. Airport hub markers & IATA labels
      layers.push(
        new ScatterplotLayer<AirportDefinition>({
          id: 'blip-airports-dots',
          data: ALL_AIRPORTS_DATA,
          getPosition: (d) => [d.lon, d.lat],
          getRadius: (d) =>
            d.iata === props.highlightAirportCode || d.icao === props.highlightAirportCode
              ? 8
              : d.featured
                ? 5
                : 3.5,
          radiusUnits: 'pixels',
          stroked: true,
          getLineWidth: 1.5,
          lineWidthUnits: 'pixels',
          getFillColor: (d) =>
            d.iata === props.highlightAirportCode || d.icao === props.highlightAirportCode
              ? [229, 153, 62, 220]
              : d.featured
                ? [15, 20, 27, 230]
                : [15, 20, 27, 160],
          getLineColor: (d) =>
            d.coverageQuality === 'limited-low-alt'
              ? [158, 171, 186, 170]
              : [229, 153, 62, 210],
          pickable: interactive,
          onClick: (info: PickingInfo<AirportDefinition>) => {
            if (info.object) {
              props.onSelectAirport?.(info.object.iata);
            }
          },
          updateTriggers: {
            getRadius: [props.highlightAirportCode],
            getFillColor: [props.highlightAirportCode],
          },
        }),
      );

      layers.push(
        new TextLayer<AirportDefinition>({
          id: 'blip-airports-labels',
          data: zoom >= 5.5 ? ALL_AIRPORTS_DATA : FEATURED_AIRPORTS_DATA,
          getPosition: (d) => [d.lon, d.lat],
          getText: (d) => d.iata,
          getPixelOffset: [0, -14],
          getSize: (d) => (d.featured ? 11 : 10),
          getColor: (d) =>
            d.iata === props.highlightAirportCode || d.icao === props.highlightAirportCode
              ? [229, 153, 62, 255]
              : [158, 171, 186, 210],
          fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          fontWeight: 600,
          outlineWidth: 3,
          outlineColor: [9, 12, 16, 235],
          pickable: false,
          updateTriggers: {
            getColor: [props.highlightAirportCode],
          },
        }),
      );

      // 2. Resolve homepage 3-second intro animation choreography (if opted-in)
      let planesToRender: RenderedAircraft[] = sampled;
      let remainderFadeFactor = 1;
      let introElapsedMs = 0;

      if (introPhase === 'waiting') {
        if (mapLoadedRef.current && sampled.length > 0) {
          introPlans = selectIntroFlights(sampled, INTRO_TARGET_COUNT);
          introHexSet = new Set(introPlans.map((p) => p.hex));
          if (introPlans.length > 0) {
            introPhase = 'running';
            introStartMs = nowMs;
          } else {
            introPhase = 'done';
          }
        } else {
          planesToRender = [];
        }
      }

      if (introPhase === 'running') {
        introElapsedMs = nowMs - introStartMs;
        if (introElapsedMs >= INTRO_TOTAL_MS) {
          introPhase = 'done';
          planesToRender = sampled;
          remainderFadeFactor = 1;
        } else {
          const liveByHex = new Map<string, RenderedAircraft>();
          for (const ac of sampled) {
            liveByHex.set(ac.hex, ac);
          }

          // Sweeping low-opacity trails from each origin -> animated plane position
          const introTrails = buildIntroTrailSegments(
            introPlans,
            liveByHex,
            introElapsedMs,
            (ac) => altitudeToRgb(ac?.altBaroFt ?? 32000, false, false),
          );
          if (introTrails.length > 0 && planeFadeAlpha > 0.01) {
            layers.push(
              new PathLayer<IntroTrailSegment>({
                id: 'blip-intro-trails',
                data: introTrails,
                getPath: (d) => d.path,
                getColor: (d) => [
                  d.color[0],
                  d.color[1],
                  d.color[2],
                  Math.round(d.color[3] * planeFadeAlpha),
                ],
                getWidth: 1.75,
                widthUnits: 'pixels',
                capRounded: true,
                pickable: false,
              }),
            );
          }

          if (introElapsedMs < INTRO_FLIGHT_END_MS) {
            // Phase A (0 -> 2.6s): animate 20 real planes from origin -> live dead-reckoned positions
            const animatedPlanes: RenderedAircraft[] = [];
            for (const plan of introPlans) {
              const liveAc = liveByHex.get(plan.hex);
              if (!liveAc) continue;
              const evalPos = evaluateIntroFlight(plan, liveAc, introElapsedMs);
              if (!evalPos.started) continue;
              animatedPlanes.push({
                ...liveAc,
                lat: evalPos.lat,
                lon: evalPos.lon,
                trackDeg: evalPos.trackDeg,
              });
            }
            planesToRender = animatedPlanes;
            remainderFadeFactor = 0;
          } else {
            // Phase B (2.6s -> 3.0s): 20 planes are settled on live coordinates; fade in rest of fleet
            const u = Math.min(
              1,
              (introElapsedMs - INTRO_FLIGHT_END_MS) / (INTRO_TOTAL_MS - INTRO_FLIGHT_END_MS),
            );
            remainderFadeFactor = 1 - Math.pow(1 - u, 3);
            planesToRender = sampled;
          }
        }
      }

      if (props.introAnimation) {
        window.__BLIP_INTRO__ = {
          phase: introPhase,
          elapsedMs: introPhase === 'running' ? Math.round(introElapsedMs) : introPhase === 'done' ? INTRO_TOTAL_MS : 0,
          introCount: introPlans.length,
          renderedCount: planesToRender.length,
        };
      }

      // 3. Fading trail for selected aircraft
      if (props.trailPoints.length >= 2 && planeFadeAlpha > 0.01) {
        const segments = buildFadingTrailSegments(
          props.trailPoints,
          is3D,
          is3D && elev3D
            ? (altFt) =>
                elev3D({
                  altBaroFt: altFt,
                  onGround: false,
                } as RenderedAircraft)
            : undefined,
        );
        layers.push(
          new PathLayer<TrailSegment>({
            id: 'blip-selected-trail',
            data: segments,
            getPath: (d) => d.path,
            getColor: (d) => [
              d.color[0],
              d.color[1],
              d.color[2],
              Math.round(d.color[3] * planeFadeAlpha),
            ],
            getWidth: 2.5,
            widthUnits: 'pixels',
            capRounded: true,
            pickable: false,
          }),
        );
      }

      // 4. Optional lazy-loaded 3D altitude vertical stems (Milestone 12)
      if (is3D && threeDModRef.current && planesToRender.length > 0 && planeFadeAlpha > 0.05) {
        layers.push(
          ...threeDModRef.current.createThreeDAltitudeLayers(planesToRender, props.selectedHex),
        );
      }

      // 5. Selected & emergency concentric radar-blip rings
      if (planeFadeAlpha > 0.01 && planesToRender.length > 0) {
        const highlighted = planesToRender.filter(
          (ac) => ac.hex === props.selectedHex || ac.isEmergency,
        );
        if (highlighted.length > 0) {
          layers.push(
            new ScatterplotLayer<RenderedAircraft>({
              id: 'blip-highlight-rings',
              data: highlighted,
              getPosition: (d) =>
                is3D && elev3D ? [d.lon, d.lat, elev3D(d)] : [d.lon, d.lat],
              getRadius: (d) => (d.isEmergency ? 20 : 17),
              radiusUnits: 'pixels',
              filled: false,
              stroked: true,
              getLineWidth: 2,
              lineWidthUnits: 'pixels',
              getLineColor: (d) =>
                d.isEmergency
                  ? [232, 93, 93, Math.round(240 * planeFadeAlpha)]
                  : [229, 153, 62, Math.round(235 * planeFadeAlpha)],
              pickable: false,
              updateTriggers: {
                getLineColor: [Math.round(planeFadeAlpha * 100)],
              },
            }),
          );
        }
      }

      // 6. Main aircraft IconLayer (with smooth cross-fade & intro remainder fade-in)
      if (planeFadeAlpha > 0.005 && planesToRender.length > 0) {
        const nowDate = new Date();
        const isFadingRemainder = introPhase === 'running' && remainderFadeFactor < 0.999;
        const alphaTrigger = Math.round(planeFadeAlpha * 100);
        const remainderTrigger = Math.round(remainderFadeFactor * 100);

        layers.push(
          new IconLayer<RenderedAircraft>({
            id: 'blip-aircraft-icons',
            data: planesToRender,
            iconAtlas: planeAtlas,
            iconMapping: PLANE_ICON_MAPPING,
            getIcon: () => 'plane',
            getPosition: (d) =>
              is3D && elev3D ? [d.lon, d.lat, elev3D(d)] : [d.lon, d.lat],
            getAngle: (d) => -d.trackDeg,
            getSize: (d) => {
              const base = zoom < 5 ? 16 : zoom < 7 ? 20 : 24;
              if (d.hex === props.selectedHex) return base + 7;
              if (d.isEmergency) return base + 5;
              return d.onGround ? Math.max(12, base - 4) : base;
            },
            sizeUnits: 'pixels',
            getColor: (d) => {
              const [r, g, b] = altitudeToRgb(d.altBaroFt, d.onGround, d.isEmergency);
              const sunlitBoost =
                !d.isEmergency &&
                !d.onGround &&
                (d.altBaroFt ?? 0) > 25000 &&
                (!props.showTerminator || isDaylightAt(d.lat, d.lon, nowDate))
                  ? 16
                  : 0;
              const baseAlpha = d.isStale ? 115 : d.hex === props.selectedHex ? 255 : 238;
              const perPlaneFactor =
                isFadingRemainder && !introHexSet.has(d.hex) ? remainderFadeFactor : 1;
              const alpha = Math.round(baseAlpha * planeFadeAlpha * perPlaneFactor);
              return [
                Math.min(255, r + sunlitBoost),
                Math.min(255, g + sunlitBoost),
                Math.min(255, b + sunlitBoost),
                alpha,
              ];
            },
            updateTriggers: {
              getColor: [alphaTrigger, remainderTrigger, props.selectedHex],
            },
            billboard: false,
            pickable: interactive,
            onClick: (info: PickingInfo<RenderedAircraft>) => {
              if (info.object) {
                props.onSelectAircraft?.(info.object.hex);
              }
            },
            onHover: (info: PickingInfo<RenderedAircraft>) => {
              if (!interactive) return;
              if (info.object) {
                setHovered({ x: info.x, y: info.y, ac: info.object });
                map.getCanvas().style.cursor = 'pointer';
              } else {
                setHovered(null);
                map.getCanvas().style.cursor = '';
              }
            },
          }),
        );

        // 7. Spatially decluttered callsign labels (zoom >= 7.8 or selected/emergency only)
        if (introPhase === 'done' && planeFadeAlpha > 0.2) {
          const labeled: RenderedAircraft[] = [];
          const occupiedCells = new Set<string>();
          const cellScale = zoom >= 9.5 ? 16 : 6;
          for (const ac of planesToRender) {
            if (ac.hex === props.selectedHex || ac.isEmergency) {
              labeled.push(ac);
              occupiedCells.add(`${Math.round(ac.lat * cellScale)}:${Math.round(ac.lon * cellScale)}`);
              continue;
            }
            if (zoom < 7.8 || labeled.length >= 45) continue;
            const cellKey = `${Math.round(ac.lat * cellScale)}:${Math.round(ac.lon * cellScale)}`;
            if (occupiedCells.has(cellKey)) continue;
            occupiedCells.add(cellKey);
            labeled.push(ac);
          }

          if (labeled.length > 0) {
            layers.push(
              new TextLayer<RenderedAircraft>({
                id: 'blip-callsign-labels',
                data: labeled,
                getPosition: (d) =>
                  is3D && elev3D ? [d.lon, d.lat, elev3D(d)] : [d.lon, d.lat],
                getText: (d) => d.callsign || d.hex,
                getPixelOffset: [0, 16],
                getSize: 11,
                getColor: (d) =>
                  d.isEmergency
                    ? [232, 93, 93, Math.round(255 * planeFadeAlpha)]
                    : d.hex === props.selectedHex
                      ? [229, 153, 62, Math.round(255 * planeFadeAlpha)]
                      : [238, 242, 246, Math.round(215 * planeFadeAlpha)],
                fontFamily: 'JetBrains Mono, ui-monospace, monospace',
                fontWeight: 500,
                outlineWidth: 3,
                outlineColor: [9, 12, 16, 235],
                pickable: false,
                updateTriggers: {
                  getColor: [alphaTrigger, props.selectedHex],
                },
              }),
            );
          }
        }
      }

      overlay.setProps({ layers });
      lastStaticOverlayKey = hasAnimatedDeckContent ? '' : staticOverlayKey;

      // Follow-this-flight camera lock (throttled smoothly to ~10 Hz so map drag stays silky)
      if (props.followHex && nowMs - lastFollowCenterMs >= 100) {
        const targetAc = sampled.find((ac) => ac.hex === props.followHex);
        if (targetAc) {
          lastFollowCenterMs = nowMs;
          map.easeTo({
            center: [targetAc.lon, targetAc.lat],
            duration: 140,
            easing: (t) => t,
          });
        }
      }

      // Rolling FPS telemetry hook (for Milestone 8 / 14 browser verification)
      frameCount += 1;
      if (nowMs - fpsWindowStart >= 1000) {
        const fps = Math.round((frameCount * 1000) / (nowMs - fpsWindowStart));
        window.__BLIP_FPS__ = { fps, aircraftRendered: planesToRender.length };
        frameCount = 0;
        fpsWindowStart = nowMs;
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(terminatorInterval);
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // Map mounts once per component instance; dynamic options flow through livePropsRef
  }, []);

  if (webglUnavailable) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-secondary)',
          textAlign: 'center',
        }}
      >
        <div>
          <strong style={{ color: 'var(--text-primary)' }}>WebGL map context unavailable</strong>
          <p style={{ marginTop: 8, fontSize: '0.9rem' }}>
            Use the accessible live aircraft list to inspect flights in this browser environment.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div
        ref={containerRef}
        role="region"
        aria-label="Live airspace radar map"
        style={{ width: '100%', height: '100%' }}
      />
      <p className="sr-only">{ariaDescription}</p>

      {/* Hover tooltip */}
      {hovered ? (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: Math.min(hovered.x + 14, (containerRef.current?.clientWidth ?? 600) - 210),
            top: Math.max(12, hovered.y - 12),
            pointerEvents: 'none',
            zIndex: 25,
            padding: '8px 10px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'rgba(9, 12, 16, 0.94)',
            border: '1px solid var(--border-strong)',
            boxShadow: 'var(--shadow-panel)',
            fontSize: '0.8125rem',
            minWidth: 165,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            <strong className="mono" style={{ color: 'var(--text-primary)' }}>
              {hovered.ac.callsign || hovered.ac.hex}
            </strong>
            <span className="mono" style={{ color: 'var(--accent)' }}>
              {formatAltitudeCompact(hovered.ac.altBaroFt, hovered.ac.onGround)}
            </span>
          </div>
          <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>
            {hovered.ac.airline || hovered.ac.typeCode || 'Aircraft'} ·{' '}
            <span className="mono">{formatSpeed(hovered.ac.groundSpeedKt)}</span>
          </div>
          {hovered.ac.originIata || hovered.ac.destIata ? (
            <div className="mono" style={{ color: 'var(--text-primary)', marginTop: 3 }}>
              {hovered.ac.originIata || '?'} → {hovered.ac.destIata || '?'}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Interactive Altitude Color Ramp Legend */}
      {showAltitudeLegend ? (
        <div
          role="group"
          aria-label="Altitude legend and filter"
          className="map-altitude-legend"
        >
          {ALTITUDE_BANDS.map((band) => {
            const active = activeAltBand === band.id;
            return (
              <button
                key={band.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectAltBand?.(active ? 'all' : band.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  minHeight: 30,
                  padding: '2px 8px',
                  borderRadius: 'var(--radius-sm)',
                  border: active
                    ? '1px solid var(--accent)'
                    : '1px solid transparent',
                  backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontSize: '0.75rem',
                  cursor: 'pointer',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 2,
                    backgroundColor: band.colorHex,
                    flexShrink: 0,
                  }}
                />
                <span className="mono">{band.shortLabel}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
