'use client';

import { HeatmapLayer } from '@deck.gl/aggregation-layers';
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
  }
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
  onSelectAltBand,
  onSelectAircraft,
  onSelectAirport,
  onMoveEnd,
  onCancelFollow,
  ariaDescription = 'Interactive live flight radar map over Egypt, the Eastern Mediterranean, and the Arabian Gulf. Use the accessible aircraft list panel to browse and select flights with the keyboard.',
}: FlightMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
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
    enable3D,
    highlightAirportCode,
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
    enable3D,
    highlightAirportCode,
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
      map.flyTo({ ...opts, duration: 1100, essential: false });
    }
  }, [cameraTarget]);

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

    // Cancel "Follow this flight" automatically if user manually drags or zooms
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
      // Subtle Egypt boundary highlight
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

      // Real-time astronomical solar terminator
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
            visibility: showTerminator ? 'visible' : 'none',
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
            visibility: showTerminator ? 'visible' : 'none',
          },
          paint: {
            'line-color': '#e5993e',
            'line-opacity': 0.18,
            'line-width': 1,
          },
        });
      }
    });

    // Update solar terminator every 5 minutes
    const terminatorInterval = window.setInterval(() => {
      const src = map.getSource('blip-night-terminator') as maplibregl.GeoJSONSource | undefined;
      src?.setData(buildNightTerminatorGeoJson(new Date()));
    }, 300_000);

    const planeAtlas = getPlaneIconDataUrl();
    let rafId = 0;
    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let lastFollowCenterMs = 0;

    const renderFrame = (nowMs: number) => {
      const props = livePropsRef.current;
      const zoom = map.getZoom();
      const sampled = props.showPlanes
        ? props.interpolator.sampleAll(nowMs, props.filterPredicate)
        : [];

      const layers: Layer[] = [];
      const is3D = props.enable3D && threeDModRef.current !== null;
      const elev3D = threeDModRef.current?.elevationMeters3D;

      // 1. Optional 24h corridor heatmap layer (Marine Obsidian -> Amber -> Warm Gold)
      if (props.showHeatmap && props.heatmapCells.length > 0) {
        layers.push(
          new HeatmapLayer<[number, number, number]>({
            id: 'blip-corridor-heatmap',
            data: props.heatmapCells as [number, number, number][],
            getPosition: (d) => [d[1], d[0]],
            getWeight: (d) => d[2],
            radiusPixels: zoom < 5 ? 24 : 36,
            intensity: 1.35,
            threshold: 0.04,
            colorRange: [
              [22, 42, 62, 60],
              [42, 118, 130, 130],
              [142, 166, 94, 175],
              [229, 153, 62, 215],
              [245, 206, 128, 240],
              [255, 241, 204, 255],
            ],
            pickable: false,
          }),
        );
      }

      // 2. Airport hub markers & IATA labels
      layers.push(
        new ScatterplotLayer<AirportDefinition>({
          id: 'blip-airports-dots',
          data: AIRPORTS as AirportDefinition[],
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
          data: AIRPORTS.filter((a) => a.featured || zoom >= 5.5) as AirportDefinition[],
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
        }),
      );

      // 3. Fading trail for selected aircraft
      if (props.trailPoints.length >= 2) {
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
            getColor: (d) => d.color,
            getWidth: 2.5,
            widthUnits: 'pixels',
            capRounded: true,
            pickable: false,
          }),
        );
      }

      // 4. Optional lazy-loaded 3D altitude vertical stems (Milestone 12)
      if (is3D && threeDModRef.current && sampled.length > 0) {
        layers.push(
          ...threeDModRef.current.createThreeDAltitudeLayers(sampled, props.selectedHex),
        );
      }

      // 5. Selected & emergency concentric radar-blip rings
      const highlighted = sampled.filter(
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
              d.isEmergency ? [232, 93, 93, 240] : [229, 153, 62, 235],
            pickable: false,
          }),
        );
      }

      // 6. Main aircraft IconLayer
      if (props.showPlanes && sampled.length > 0) {
        const nowDate = new Date();
        layers.push(
          new IconLayer<RenderedAircraft>({
            id: 'blip-aircraft-icons',
            data: sampled,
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
              // Subtle sunlit altitude lift for high-altitude daylight aircraft
              const sunlitBoost =
                !d.isEmergency &&
                !d.onGround &&
                (d.altBaroFt ?? 0) > 25000 &&
                (!showTerminator || isDaylightAt(d.lat, d.lon, nowDate))
                  ? 16
                  : 0;
              const alpha = d.isStale ? 115 : d.hex === props.selectedHex ? 255 : 238;
              return [
                Math.min(255, r + sunlitBoost),
                Math.min(255, g + sunlitBoost),
                Math.min(255, b + sunlitBoost),
                alpha,
              ];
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
        const labeled: RenderedAircraft[] = [];
        const occupiedCells = new Set<string>();
        const cellScale = zoom >= 9.5 ? 16 : 6;
        for (const ac of sampled) {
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
                  ? [232, 93, 93, 255]
                  : d.hex === props.selectedHex
                    ? [229, 153, 62, 255]
                    : [238, 242, 246, 215],
              fontFamily: 'JetBrains Mono, ui-monospace, monospace',
              fontWeight: 500,
              outlineWidth: 3,
              outlineColor: [9, 12, 16, 235],
              pickable: false,
            }),
          );
        }
      }

      overlay.setProps({ layers });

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
        window.__BLIP_FPS__ = { fps, aircraftRendered: sampled.length };
        frameCount = 0;
        fpsWindowStart = nowMs;
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      clearInterval(terminatorInterval);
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
