'use client';

import type { Layer, PickingInfo } from '@deck.gl/core';
import { IconLayer, PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import {
  AIRPORTS,
  haversineNm,
  type Aircraft,
  type AirportDefinition,
  type TrailPoint,
} from '@blip/shared';
import maplibregl from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { CallsignBadge } from '@/components/ui/CallsignBadge';
import { resolveAircraftCountryCode } from '@/lib/airline-country';
import {
  ALTITUDE_BANDS,
  altitudeToRgb,
  formatAltitudeCompact,
  formatSpeed,
  formatVertRate,
  type AltitudeBand,
} from '@/lib/format';
import { liveInterpolator } from '@/features/live/live-store';
import { FlagCanvasAtlas } from './flag-atlas';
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
import {
  categoryToIconName,
  getPlaneIconDataUrl,
  PLANE_ICON_MAPPING,
} from './plane-atlas';
import {
  buildDestinationPulseArc,
  buildRadarSweepSector,
  getAirportRadarGeometry,
  sampleGreatCirclePath,
  type FlowingPulseSegment,
  type RangeRingSegment,
  type RunwayTickSegment,
} from './radar-geometry';
import { buildNightTerminatorGeoJson, isDaylightAt } from './terminator';
import type * as ThreeDLayers from './three-d-layers';
import { lookupWorldAirportCoords } from './world-airports';

type ThreeDModule = typeof ThreeDLayers;

export interface CameraTarget {
  readonly lon: number;
  readonly lat: number;
  readonly zoom: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly instant?: boolean;
}

export interface SelectedRouteOverlay {
  readonly originIata?: string | null;
  readonly originLat?: number | null;
  readonly originLon?: number | null;
  readonly destIata?: string | null;
  readonly destLat?: number | null;
  readonly destLon?: number | null;
}

export interface FlightMapProps {
  readonly interpolator?: InterpolatorEngine;
  readonly initialCenter?: [number, number];
  readonly initialZoom?: number;
  readonly cameraTarget?: CameraTarget | null;
  readonly interactive?: boolean;
  readonly filterPredicate?: (ac: Aircraft) => boolean;
  readonly selectedHex?: string | null;
  readonly selectedRoute?: SelectedRouteOverlay | null;
  readonly followHex?: string | null;
  readonly highlightAirline?: string | null;
  readonly pulseHex?: string | null;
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

interface SonarRingDatum {
  readonly pos: [number, number, number] | [number, number];
  readonly radius: number;
  readonly color: [number, number, number, number];
  readonly lineWidth: number;
}

interface RouteEndpointDatum {
  readonly iata: string;
  readonly lon: number;
  readonly lat: number;
  readonly role: 'origin' | 'dest';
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

function findNearestAirport(lat: number, lon: number, maxDistNm: number): AirportDefinition | null {
  let best: AirportDefinition | null = null;
  let bestDist = maxDistNm;
  for (const ap of AIRPORTS) {
    const d = haversineNm(lat, lon, ap.lat, ap.lon);
    if (d < bestDist) {
      bestDist = d;
      best = ap;
    }
  }
  return best;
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
  selectedRoute = null,
  followHex = null,
  highlightAirline = null,
  pulseHex = null,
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
  const hoveredHexRef = useRef<string | null>(null);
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
    selectedRoute,
    followHex,
    highlightAirline,
    pulseHex,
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
    selectedRoute,
    followHex,
    highlightAirline,
    pulseHex,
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

  // Smoothly move camera in cinematic sync (1,150ms) with left scroll glide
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
      map.flyTo({ ...opts, duration: 1150, essential: false });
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

    const terminatorInterval = window.setInterval(() => {
      if (!livePropsRef.current.showTerminator) return;
      const src = map.getSource('blip-night-terminator') as maplibregl.GeoJSONSource | undefined;
      src?.setData(buildNightTerminatorGeoJson(new Date()));
    }, 300_000);

    const planeAtlas = getPlaneIconDataUrl();
    const flagAtlas = new FlagCanvasAtlas();
    let rafId = 0;
    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let lastFollowCenterMs = 0;
    let lastFrameMs = performance.now();

    // Smooth plane cross-fade & 3D stem growth states (zero React re-renders)
    let planeFadeAlpha = livePropsRef.current.showPlanes ? 1 : 0;
    let threeDProgress = livePropsRef.current.enable3D ? 1 : 0;
    let lastStaticOverlayKey = '';

    // One-time homepage 3-second intro animation state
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

      // Advance smooth 500ms 3D altitude stem growth (0 -> 1 cubic ease-out)
      const target3D = props.enable3D && threeDModRef.current !== null ? 1 : 0;
      if (reducedMotion) {
        threeDProgress = target3D;
      } else if (Math.abs(threeDProgress - target3D) > 0.002) {
        const step = dtMs / 500;
        threeDProgress =
          threeDProgress < target3D
            ? Math.min(target3D, threeDProgress + step)
            : Math.max(target3D, threeDProgress - step);
      } else {
        threeDProgress = target3D;
      }
      const threeDScale = threeDProgress <= 0 ? 0 : 1 - Math.pow(1 - threeDProgress, 3);

      // Cancel/complete intro cleanly if user navigates to another chapter early
      if (introPhase !== 'done' && (props.introCancel || !props.showPlanes)) {
        introPhase = 'done';
      }

      const zoom = map.getZoom();
      const center = map.getCenter();

      // Determine active ATC terminal radar hub (explicit highlight or zoomed in z >= 7.5 on /explore)
      let activeHub: AirportDefinition | null = null;
      if (props.highlightAirportCode) {
        activeHub =
          AIRPORTS.find(
            (a) =>
              a.iata === props.highlightAirportCode || a.icao === props.highlightAirportCode,
          ) ?? null;
      } else if (interactive && zoom >= 7.5) {
        activeHub = findNearestAirport(center.lat, center.lng, 55);
      }

      const hasAnimatedDeckContent =
        planeFadeAlpha > 0.005 ||
        introPhase === 'running' ||
        props.trailPoints.length >= 2 ||
        (activeHub !== null && !reducedMotion);
      const staticOverlayKey = `${props.highlightAirportCode ?? ''}:${zoom >= 5.5 ? 1 : 0}:${activeHub?.icao ?? ''}:0`;

      // When settled in Corridors with planes hidden, skip redundant deck.gl setProps calls
      if (
        !hasAnimatedDeckContent &&
        introPhase !== 'waiting' &&
        lastStaticOverlayKey === staticOverlayKey
      ) {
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
      const is3D = threeDScale > 0.01 && threeDModRef.current !== null;
      const elev3D = threeDModRef.current?.elevationMeters3D;

      // 0. Highlighted hub ATC radar range rings (10 NM & 25 NM), runway axis ticks & sweep sector
      if (activeHub) {
        const hubGeo = getAirportRadarGeometry(activeHub);
        layers.push(
          new PathLayer<RangeRingSegment>({
            id: 'blip-atc-range-rings',
            data: hubGeo.rangeRings,
            getPath: (d) => d.path,
            getColor: (d) =>
              d.radiusNm === 10 ? [229, 153, 62, 72] : [158, 171, 186, 48],
            getWidth: (d) => (d.radiusNm === 10 ? 1.25 : 1),
            widthUnits: 'pixels',
            pickable: false,
          }),
        );

        if (hubGeo.runwayTicks.length > 0) {
          layers.push(
            new PathLayer<RunwayTickSegment>({
              id: 'blip-atc-runway-axes',
              data: hubGeo.runwayTicks,
              getPath: (d) => d.path,
              getColor: [229, 153, 62, 135],
              getWidth: 1.8,
              widthUnits: 'pixels',
              capRounded: true,
              pickable: false,
            }),
          );
        }

        if (!reducedMotion) {
          const sweepDeg = ((nowMs / 1000) * 18) % 360;
          const { sector, beam } = buildRadarSweepSector(activeHub.lat, activeHub.lon, sweepDeg, 25);
          layers.push(
            new PolygonLayer<[number, number][]>({
              id: 'blip-atc-radar-sweep',
              data: [sector],
              getPolygon: (d) => d,
              getFillColor: [229, 153, 62, 16],
              stroked: false,
              filled: true,
              pickable: false,
            }),
            new PathLayer<[number, number][]>({
              id: 'blip-atc-radar-beam',
              data: [beam],
              getPath: (d) => d,
              getColor: [229, 153, 62, 78],
              getWidth: 1.5,
              widthUnits: 'pixels',
              pickable: false,
            }),
          );
        }
      }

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
          elapsedMs:
            introPhase === 'running'
              ? Math.round(introElapsedMs)
              : introPhase === 'done'
                ? INTRO_TOTAL_MS
                : 0,
          introCount: introPlans.length,
          renderedCount: planesToRender.length,
        };
      }

      // 3. Full Origin -> Aircraft -> Destination animated great-circle arcs for selected flight
      const selectedAc =
        props.selectedHex && planeFadeAlpha > 0.01
          ? planesToRender.find((ac) => ac.hex === props.selectedHex) ?? null
          : null;

      if (selectedAc) {
        const oIata = props.selectedRoute?.originIata ?? selectedAc.originIata;
        const dIata = props.selectedRoute?.destIata ?? selectedAc.destIata;

        const oLat =
          props.selectedRoute?.originLat ??
          selectedAc.originLat ??
          lookupWorldAirportCoords(oIata)?.[0] ??
          null;
        const oLon =
          props.selectedRoute?.originLon ??
          selectedAc.originLon ??
          lookupWorldAirportCoords(oIata)?.[1] ??
          null;
        const dLat =
          props.selectedRoute?.destLat ??
          selectedAc.destLat ??
          lookupWorldAirportCoords(dIata)?.[0] ??
          null;
        const dLon =
          props.selectedRoute?.destLon ??
          selectedAc.destLon ??
          lookupWorldAirportCoords(dIata)?.[1] ??
          null;

        const routeEndpoints: RouteEndpointDatum[] = [];

        // Completed great-circle arc (origin -> earliest observed trail point or live position)
        if (oLat !== null && oLon !== null) {
          const anchor = props.trailPoints[0] ?? { lat: selectedAc.lat, lon: selectedAc.lon };
          const completedPath = sampleGreatCirclePath(oLat, oLon, anchor.lat, anchor.lon, 36);
          if (completedPath.length >= 2) {
            layers.push(
              new PathLayer<[number, number][]>({
                id: 'blip-route-origin-arc',
                data: [completedPath],
                getPath: (d) => d,
                getColor: [158, 171, 186, Math.round(88 * planeFadeAlpha)],
                getWidth: 1.5,
                widthUnits: 'pixels',
                capRounded: true,
                pickable: false,
              }),
            );
          }
          if (oIata) {
            routeEndpoints.push({ iata: oIata, lat: oLat, lon: oLon, role: 'origin' });
          }
        }

        // Animated flowing Signal Amber great-circle arc ahead to destination
        if (dLat !== null && dLon !== null) {
          const pulsePhase = reducedMotion ? 0.5 : (nowMs % 2600) / 2600;
          const { basePath, pulses } = buildDestinationPulseArc(
            selectedAc.lat,
            selectedAc.lon,
            dLat,
            dLon,
            pulsePhase,
            planeFadeAlpha,
          );
          if (basePath.length >= 2) {
            layers.push(
              new PathLayer<[number, number][]>({
                id: 'blip-route-dest-base',
                data: [basePath],
                getPath: (d) => d,
                getColor: [229, 153, 62, Math.round(74 * planeFadeAlpha)],
                getWidth: 1.6,
                widthUnits: 'pixels',
                capRounded: true,
                pickable: false,
              }),
            );
          }
          if (!reducedMotion && pulses.length > 0) {
            layers.push(
              new PathLayer<FlowingPulseSegment>({
                id: 'blip-route-dest-pulses',
                data: pulses,
                getPath: (d) => d.path,
                getColor: (d) => d.color,
                getWidth: 2.8,
                widthUnits: 'pixels',
                capRounded: true,
                pickable: false,
              }),
            );
          }
          if (dIata) {
            routeEndpoints.push({ iata: dIata, lat: dLat, lon: dLon, role: 'dest' });
          }
        }

        if (routeEndpoints.length > 0) {
          layers.push(
            new ScatterplotLayer<RouteEndpointDatum>({
              id: 'blip-route-endpoints-dots',
              data: routeEndpoints,
              getPosition: (d) => [d.lon, d.lat],
              getRadius: 5.5,
              radiusUnits: 'pixels',
              stroked: true,
              getLineWidth: 1.8,
              lineWidthUnits: 'pixels',
              getFillColor: [15, 20, 27, Math.round(240 * planeFadeAlpha)],
              getLineColor: (d) =>
                d.role === 'dest'
                  ? [229, 153, 62, Math.round(245 * planeFadeAlpha)]
                  : [158, 171, 186, Math.round(215 * planeFadeAlpha)],
              pickable: false,
            }),
            new TextLayer<RouteEndpointDatum>({
              id: 'blip-route-endpoints-labels',
              data: routeEndpoints,
              getPosition: (d) => [d.lon, d.lat],
              getText: (d) => d.iata,
              getPixelOffset: [0, -16],
              getSize: 11,
              getColor: (d) =>
                d.role === 'dest'
                  ? [229, 153, 62, Math.round(255 * planeFadeAlpha)]
                  : [238, 242, 246, Math.round(225 * planeFadeAlpha)],
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
              fontWeight: 700,
              outlineWidth: 3,
              outlineColor: [9, 12, 16, 240],
              pickable: false,
            }),
          );
        }
      }

      // 4. Fading observed trail + 3D vertical altitude curtain for selected aircraft
      if (props.trailPoints.length >= 2 && planeFadeAlpha > 0.01) {
        if (is3D && threeDModRef.current) {
          layers.push(
            ...threeDModRef.current.createThreeDTrailCurtainLayers(
              props.trailPoints,
              threeDScale,
              planeFadeAlpha,
            ),
          );
        }

        const segments = buildFadingTrailSegments(
          props.trailPoints,
          is3D,
          is3D && elev3D
            ? (altFt) =>
                elev3D({ altBaroFt: altFt, onGround: false }, threeDScale)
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
            getWidth: 2.6,
            widthUnits: 'pixels',
            capRounded: true,
            pickable: false,
          }),
        );
      }

      // 5. Optional lazy-loaded 3D altitude vertical stems with smooth 500ms growth
      if (is3D && threeDModRef.current && planesToRender.length > 0 && planeFadeAlpha > 0.05) {
        layers.push(
          ...threeDModRef.current.createThreeDAltitudeLayers(
            planesToRender,
            props.selectedHex,
            threeDScale,
            planeFadeAlpha,
          ),
        );
      }

      // 6. Animated sonar pings, emergency beacons, arrival ripples & target rings
      if (planeFadeAlpha > 0.01 && planesToRender.length > 0) {
        const sonarRings: SonarRingDatum[] = [];
        const selPhase = reducedMotion ? 0.35 : (nowMs % 2200) / 2200;
        const emgPhase = reducedMotion ? 0.35 : (nowMs % 1400) / 1400;
        const pulsePhase = reducedMotion ? 0.35 : (nowMs % 1500) / 1500;
        const hovHex = hoveredHexRef.current;

        for (const ac of planesToRender) {
          const pos: [number, number, number] | [number, number] =
            is3D && elev3D
              ? [ac.lon, ac.lat, elev3D(ac, threeDScale)]
              : [ac.lon, ac.lat];

          // Selected aircraft: steady ring + expanding 2.2s amber sonar ping
          if (ac.hex === props.selectedHex) {
            sonarRings.push({
              pos,
              radius: 17,
              color: [229, 153, 62, Math.round(235 * planeFadeAlpha)],
              lineWidth: 2,
            });
            if (!reducedMotion) {
              const eased = 1 - Math.pow(1 - selPhase, 2);
              sonarRings.push({
                pos,
                radius: 16 + eased * 28,
                color: [229, 153, 62, Math.round((1 - selPhase) * 210 * planeFadeAlpha)],
                lineWidth: 1.6,
              });
            }
          }

          // Emergency squawk: crisp pulsing crimson beacon
          if (ac.isEmergency) {
            sonarRings.push({
              pos,
              radius: 19,
              color: [232, 93, 93, Math.round(240 * planeFadeAlpha)],
              lineWidth: 2.2,
            });
            if (!reducedMotion) {
              const eased = 1 - Math.pow(1 - emgPhase, 2);
              sonarRings.push({
                pos,
                radius: 18 + eased * 24,
                color: [232, 93, 93, Math.round((1 - emgPhase) * 230 * planeFadeAlpha)],
                lineWidth: 2,
              });
            }
          }

          // Hover or homepage record-chip pulse target ring
          if (
            (props.pulseHex && ac.hex === props.pulseHex) ||
            (hovHex && ac.hex === hovHex && ac.hex !== props.selectedHex)
          ) {
            const eased = 1 - Math.pow(1 - pulsePhase, 2);
            sonarRings.push({
              pos,
              radius: 15 + eased * 18,
              color: [229, 153, 62, Math.round((1 - pulsePhase * 0.8) * 220 * planeFadeAlpha)],
              lineWidth: 1.8,
            });
          }

          // Homepage airline hover highlight ring pulse
          if (
            props.highlightAirline &&
            ac.airline === props.highlightAirline &&
            introPhase === 'done'
          ) {
            const eased = 1 - Math.pow(1 - pulsePhase, 2);
            sonarRings.push({
              pos,
              radius: 12 + eased * 12,
              color: [229, 153, 62, Math.round((1 - pulsePhase * 0.85) * 165 * planeFadeAlpha)],
              lineWidth: 1.4,
            });
          }

          // Brand-new aircraft entering live radar via WS delta -> subtle 1.2s arrival ripple
          if (!reducedMotion && ac.isFreshDeltaArrival && introPhase === 'done') {
            const arrivalT = Math.min(1, Math.max(0, (nowMs - ac.enteredAtMs) / 1200));
            const eased = 1 - Math.pow(1 - arrivalT, 2);
            sonarRings.push({
              pos,
              radius: 8 + eased * 19,
              color: [94, 194, 183, Math.round((1 - arrivalT) * 165 * planeFadeAlpha)],
              lineWidth: 1.3,
            });
          }
        }

        if (sonarRings.length > 0) {
          layers.push(
            new ScatterplotLayer<SonarRingDatum>({
              id: 'blip-sonar-rings',
              data: sonarRings,
              getPosition: (d) => d.pos,
              getRadius: (d) => d.radius,
              radiusUnits: 'pixels',
              filled: false,
              stroked: true,
              getLineWidth: (d) => d.lineWidth,
              lineWidthUnits: 'pixels',
              getLineColor: (d) => d.color,
              pickable: false,
            }),
          );
        }
      }

      // 7. Main aircraft IconLayer (type-aware silhouettes, 350ms arrival fade-in, hover scale, airline linking)
      if (planeFadeAlpha > 0.005 && planesToRender.length > 0) {
        const nowDate = new Date();
        const isFadingRemainder = introPhase === 'running' && remainderFadeFactor < 0.999;
        const alphaTrigger = Math.round(planeFadeAlpha * 100);
        const remainderTrigger = Math.round(remainderFadeFactor * 100);
        const hovHex = hoveredHexRef.current;
        const activeAirline = props.highlightAirline;
        const hasFreshFadeIns = planesToRender.some(
          (ac) => !reducedMotion && nowMs - ac.enteredAtMs < 380,
        );
        const fadeBucket = hasFreshFadeIns ? Math.floor(nowMs / 32) : 0;

        layers.push(
          new IconLayer<RenderedAircraft>({
            id: 'blip-aircraft-icons',
            data: planesToRender,
            iconAtlas: planeAtlas,
            iconMapping: PLANE_ICON_MAPPING,
            getIcon: (d) => categoryToIconName(d.category),
            getPosition: (d) =>
              is3D && elev3D ? [d.lon, d.lat, elev3D(d, threeDScale)] : [d.lon, d.lat],
            getAngle: (d) => -d.trackDeg,
            getSize: (d) => {
              const base = zoom < 5 ? 16 : zoom < 7 ? 20 : 24;
              const catBonus = d.category === 'A5' ? 3 : d.category === 'A1' || d.category === 'A2' ? -2 : 0;
              if (d.hex === props.selectedHex) return base + 7 + catBonus;
              if (d.hex === hovHex || d.hex === props.pulseHex) return base + 4 + catBonus;
              if (d.isEmergency) return base + 5;
              if (activeAirline && d.airline === activeAirline) return base + 3 + catBonus;
              return d.onGround ? Math.max(12, base - 4) : Math.max(13, base + catBonus);
            },
            sizeUnits: 'pixels',
            getColor: (d) => {
              const [r, g, b] = altitudeToRgb(d.altBaroFt, d.onGround, d.isEmergency);
              const isHighlighted =
                d.hex === props.selectedHex ||
                d.hex === hovHex ||
                d.hex === props.pulseHex ||
                (activeAirline !== null && d.airline === activeAirline);
              const sunlitBoost =
                !d.isEmergency &&
                !d.onGround &&
                (d.altBaroFt ?? 0) > 25000 &&
                (!props.showTerminator || isDaylightAt(d.lat, d.lon, nowDate))
                  ? 16
                  : 0;
              const entryFade =
                reducedMotion || introPhase === 'running'
                  ? 1
                  : Math.min(1, Math.max(0.08, (nowMs - d.enteredAtMs) / 350));
              const airlineDim =
                activeAirline && d.airline !== activeAirline && d.hex !== props.selectedHex
                  ? 0.24
                  : 1;
              const baseAlpha = d.isStale ? 115 : isHighlighted ? 255 : 238;
              const perPlaneFactor =
                isFadingRemainder && !introHexSet.has(d.hex) ? remainderFadeFactor : 1;
              const alpha = Math.round(
                baseAlpha * planeFadeAlpha * perPlaneFactor * entryFade * airlineDim,
              );
              if (activeAirline && d.airline === activeAirline && !d.isEmergency) {
                return [229, 153, 62, alpha];
              }
              return [
                Math.min(255, r + sunlitBoost),
                Math.min(255, g + sunlitBoost),
                Math.min(255, b + sunlitBoost),
                alpha,
              ];
            },
            updateTriggers: {
              getPosition: [Math.round(threeDScale * 100)],
              getSize: [props.selectedHex, hovHex, props.pulseHex, activeAirline, Math.round(zoom)],
              getColor: [
                alphaTrigger,
                remainderTrigger,
                props.selectedHex,
                hovHex,
                props.pulseHex,
                activeAirline,
                fadeBucket,
              ],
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
                hoveredHexRef.current = info.object.hex;
                setHovered({ x: info.x, y: info.y, ac: info.object });
                map.getCanvas().style.cursor = 'pointer';
              } else {
                hoveredHexRef.current = null;
                setHovered(null);
                map.getCanvas().style.cursor = '';
              }
            },
          }),
        );

        // 8. Spatially decluttered callsign labels (zoom >= 7.8 or selected/emergency only)
        if (introPhase === 'done' && planeFadeAlpha > 0.2) {
          const labeled: RenderedAircraft[] = [];
          const occupiedCells = new Set<string>();
          const cellScale = zoom >= 9.5 ? 16 : 6;
          for (const ac of planesToRender) {
            if (ac.hex === props.selectedHex || ac.isEmergency || ac.hex === props.pulseHex) {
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
            const flaggedLabels: { ac: RenderedAircraft; code: string; offsetX: number }[] = [];
            for (const ac of labeled) {
              const code = resolveAircraftCountryCode(ac.callsign, ac.airline, ac.registration);
              if (code && flagAtlas.hasOrQueue(code)) {
                const labelText = ac.callsign || ac.hex;
                // Center-anchored 11px monospace text is ~6.6px per char; place 14x9 flag snugly to its left
                const offsetX = -Math.round((labelText.length * 6.6) / 2 + 10);
                flaggedLabels.push({ ac, code, offsetX });
              }
            }

            const flagSnap = flagAtlas.getSnapshot();
            if (flagSnap && flaggedLabels.length > 0) {
              layers.push(
                new IconLayer<{ ac: RenderedAircraft; code: string; offsetX: number }>({
                  id: 'blip-callsign-flags',
                  data: flaggedLabels,
                  iconAtlas: flagSnap.dataUrl,
                  iconMapping: flagSnap.mapping,
                  getIcon: (d) => d.code,
                  getPosition: (d) =>
                    is3D && elev3D
                      ? [d.ac.lon, d.ac.lat, elev3D(d.ac, threeDScale)]
                      : [d.ac.lon, d.ac.lat],
                  getSize: 10,
                  getPixelOffset: (d) => [d.offsetX, 16],
                  sizeUnits: 'pixels',
                  pickable: false,
                  updateTriggers: {
                    iconAtlas: [flagSnap.version],
                    getPosition: [Math.round(threeDScale * 100)],
                    getPixelOffset: [flagSnap.version],
                  },
                }),
              );
            }

            layers.push(
              new TextLayer<RenderedAircraft>({
                id: 'blip-callsign-labels',
                data: labeled,
                getPosition: (d) =>
                  is3D && elev3D ? [d.lon, d.lat, elev3D(d, threeDScale)] : [d.lon, d.lat],
                getText: (d) => d.callsign || d.hex,
                getPixelOffset: [0, 16],
                getSize: 11,
                getColor: (d) =>
                  d.isEmergency
                    ? [232, 93, 93, Math.round(255 * planeFadeAlpha)]
                    : d.hex === props.selectedHex || d.hex === props.pulseHex
                      ? [229, 153, 62, Math.round(255 * planeFadeAlpha)]
                      : [238, 242, 246, Math.round(215 * planeFadeAlpha)],
                fontFamily: 'JetBrains Mono, ui-monospace, monospace',
                fontWeight: 500,
                outlineWidth: 3,
                outlineColor: [9, 12, 16, 235],
                pickable: false,
                updateTriggers: {
                  getPosition: [Math.round(threeDScale * 100)],
                  getColor: [alphaTrigger, props.selectedHex, props.pulseHex],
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

  const hudX = hovered
    ? Math.min(hovered.x + 14, (containerRef.current?.clientWidth ?? 600) - 240)
    : 0;
  const hudY = hovered ? Math.max(12, hovered.y - 16) : 0;

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div
        ref={containerRef}
        role="region"
        aria-label="Live airspace radar map"
        style={{ width: '100%', height: '100%' }}
      />
      <p className="sr-only">{ariaDescription}</p>

      {/* GPU-positioned hover telemetry HUD */}
      {hovered ? (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            transform: `translate3d(${Math.round(hudX)}px, ${Math.round(hudY)}px, 0)`,
            pointerEvents: 'none',
            zIndex: 25,
            padding: '8px 11px',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'rgba(9, 12, 16, 0.94)',
            border: '1px solid var(--border-strong)',
            boxShadow: 'var(--shadow-panel)',
            fontSize: '0.78rem',
            minWidth: 195,
            willChange: 'transform',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <strong
              className="mono"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                color: 'var(--text-primary)',
                fontSize: '0.82rem',
              }}
            >
              <CallsignBadge
                callsign={hovered.ac.callsign}
                hex={hovered.ac.hex}
                airline={hovered.ac.airline}
                registration={hovered.ac.registration}
                size="sm"
              />
              {hovered.ac.typeCode ? (
                <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                  · {hovered.ac.typeCode}
                </span>
              ) : null}
            </strong>
            {hovered.ac.originIata || hovered.ac.destIata ? (
              <span className="mono" style={{ color: 'var(--accent)', fontWeight: 600 }}>
                {hovered.ac.originIata || '?'}→{hovered.ac.destIata || '?'}
              </span>
            ) : null}
          </div>
          <div
            className="mono"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              color: 'var(--text-secondary)',
              marginTop: 4,
            }}
          >
            <span style={{ color: 'var(--text-primary)' }}>
              {formatAltitudeCompact(hovered.ac.altBaroFt, hovered.ac.onGround)}
            </span>
            <span>·</span>
            <span>{formatSpeed(hovered.ac.groundSpeedKt)}</span>
            {hovered.ac.vertRateFpm !== null && Math.abs(hovered.ac.vertRateFpm) >= 64 ? (
              <>
                <span>·</span>
                <span
                  style={{
                    color:
                      hovered.ac.vertRateFpm > 0 ? 'var(--alt-high)' : 'var(--accent)',
                  }}
                >
                  {hovered.ac.vertRateFpm > 0 ? '↑' : '↓'} {formatVertRate(hovered.ac.vertRateFpm)}
                </span>
              </>
            ) : null}
          </div>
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
