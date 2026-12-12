import { LineLayer, PathLayer, PolygonLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { TrailPoint } from '@blip/shared';
import { altitudeToRgb } from '@/lib/format';
import type { RenderedAircraft } from './interpolator';

const FEET_TO_METERS = 0.3048;
/** Vertical exaggeration so 35,000 ft cruising planes read vividly against regional coastlines. */
export const ALTITUDE_3D_EXAGGERATION = 7.5;

export function elevationMeters3D(ac: Pick<RenderedAircraft, 'onGround' | 'altBaroFt'>, scale = 1): number {
  if (ac.onGround || ac.altBaroFt === null || ac.altBaroFt <= 0 || scale <= 0) return 0;
  return ac.altBaroFt * FEET_TO_METERS * ALTITUDE_3D_EXAGGERATION * scale;
}

interface CurtainQuad {
  readonly polygon: [number, number, number][];
  readonly fillColor: [number, number, number, number];
}

/**
 * Lazy-loaded Milestone 12 + cinematic 3D layers:
 * - Vertical altitude stems smoothly growing 0 -> full elevation over 500ms ease-out
 * - Ground-shadow anchors so viewers read exact geographic position under 3D pitch
 */
export function createThreeDAltitudeLayers(
  aircraft: readonly RenderedAircraft[],
  selectedHex: string | null,
  elevationScale = 1,
  alphaScale = 1,
) {
  const airborne = aircraft.filter((ac) => !ac.onGround && (ac.altBaroFt ?? 0) > 400);
  const scaleKey = Math.round(elevationScale * 100);
  const alphaKey = Math.round(alphaScale * 100);

  const stemsLayer = new LineLayer<RenderedAircraft>({
    id: 'blip-3d-stems',
    data: airborne,
    getSourcePosition: (d) => [d.lon, d.lat, 0],
    getTargetPosition: (d) => [d.lon, d.lat, elevationMeters3D(d, elevationScale)],
    getColor: (d) => {
      const [r, g, b] = altitudeToRgb(d.altBaroFt, d.onGround, d.isEmergency);
      if (d.hex === selectedHex) return [229, 153, 62, Math.round(245 * alphaScale)];
      return [r, g, b, Math.round((d.isStale ? 60 : 155) * alphaScale)];
    },
    getWidth: (d) => (d.hex === selectedHex ? 3 : 1.5),
    widthUnits: 'pixels',
    pickable: false,
    updateTriggers: {
      getTargetPosition: [scaleKey],
      getColor: [selectedHex, alphaKey],
      getWidth: [selectedHex],
    },
  });

  const groundAnchorsLayer = new ScatterplotLayer<RenderedAircraft>({
    id: 'blip-3d-ground-anchors',
    data: airborne,
    getPosition: (d) => [d.lon, d.lat, 0],
    getRadius: (d) => (d.hex === selectedHex ? 5 : 2.6),
    radiusUnits: 'pixels',
    getFillColor: (d) => {
      const [r, g, b] = altitudeToRgb(d.altBaroFt, d.onGround, d.isEmergency);
      return [r, g, b, Math.round((d.hex === selectedHex ? 230 : 135) * alphaScale)];
    },
    pickable: false,
    updateTriggers: {
      getRadius: [selectedHex],
      getFillColor: [selectedHex, alphaKey],
    },
  });

  return [stemsLayer, groundAnchorsLayer];
}

/**
 * Translucent vertical altitude curtain dropping down from a selected aircraft's
 * 3D observed trail to the ground so climb/descent glideslopes read vividly in 3D.
 */
export function createThreeDTrailCurtainLayers(
  points: readonly TrailPoint[],
  elevationScale = 1,
  alphaScale = 1,
) {
  if (points.length < 2 || elevationScale <= 0.02 || alphaScale <= 0.02) return [];

  const quads: CurtainQuad[] = [];
  const groundPath: [number, number, number][] = [];
  const total = points.length - 1;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p) groundPath.push([p.lon, p.lat, 0]);
  }

  for (let i = 0; i < total; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const zA = elevationMeters3D({ altBaroFt: a.altFt, onGround: false }, elevationScale);
    const zB = elevationMeters3D({ altBaroFt: b.altFt, onGround: false }, elevationScale);
    if (zA <= 0 && zB <= 0) continue;
    const progress = (i + 1) / total;
    const [r, g, bl] = altitudeToRgb(b.altFt, false, false);
    const alpha = Math.round((16 + progress * 54) * alphaScale);
    quads.push({
      polygon: [
        [a.lon, a.lat, zA],
        [b.lon, b.lat, zB],
        [b.lon, b.lat, 0],
        [a.lon, a.lat, 0],
      ],
      fillColor: [r, g, bl, alpha],
    });
  }

  const curtainLayer = new PolygonLayer<CurtainQuad>({
    id: 'blip-3d-trail-curtain',
    data: quads,
    getPolygon: (d) => d.polygon,
    getFillColor: (d) => d.fillColor,
    stroked: false,
    filled: true,
    extruded: false,
    pickable: false,
  });

  const shadowLayer = new PathLayer<[number, number, number][]>({
    id: 'blip-3d-trail-ground-shadow',
    data: [groundPath],
    getPath: (d) => d,
    getColor: [229, 153, 62, Math.round(72 * alphaScale)],
    getWidth: 1.5,
    widthUnits: 'pixels',
    pickable: false,
  });

  return [shadowLayer, curtainLayer];
}
