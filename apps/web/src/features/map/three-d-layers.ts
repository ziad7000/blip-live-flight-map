import { LineLayer, ScatterplotLayer } from '@deck.gl/layers';
import { altitudeToRgb } from '@/lib/format';
import type { RenderedAircraft } from './interpolator';

const FEET_TO_METERS = 0.3048;
/** Vertical exaggeration so 35,000 ft cruising planes read vividly against regional coastlines. */
export const ALTITUDE_3D_EXAGGERATION = 7.5;

export function elevationMeters3D(ac: RenderedAircraft): number {
  if (ac.onGround || ac.altBaroFt === null || ac.altBaroFt <= 0) return 0;
  return ac.altBaroFt * FEET_TO_METERS * ALTITUDE_3D_EXAGGERATION;
}

/**
 * Lazy-loaded Milestone 12 3D layers:
 * - Vertical altitude stems dropping from each elevated aircraft to its ground projection
 * - Subtle ground-shadow anchors so viewers can read exact geographic position under 3D pitch
 */
export function createThreeDAltitudeLayers(
  aircraft: readonly RenderedAircraft[],
  selectedHex: string | null,
) {
  const airborne = aircraft.filter((ac) => !ac.onGround && (ac.altBaroFt ?? 0) > 400);

  const stemsLayer = new LineLayer<RenderedAircraft>({
    id: 'blip-3d-stems',
    data: airborne,
    getSourcePosition: (d) => [d.lon, d.lat, 0],
    getTargetPosition: (d) => [d.lon, d.lat, elevationMeters3D(d)],
    getColor: (d) => {
      const [r, g, b] = altitudeToRgb(d.altBaroFt, d.onGround, d.isEmergency);
      if (d.hex === selectedHex) return [229, 153, 62, 245];
      return [r, g, b, d.isStale ? 60 : 155];
    },
    getWidth: (d) => (d.hex === selectedHex ? 3 : 1.5),
    widthUnits: 'pixels',
    pickable: false,
    updateTriggers: {
      getColor: [selectedHex],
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
      return [r, g, b, d.hex === selectedHex ? 230 : 135];
    },
    pickable: false,
    updateTriggers: {
      getRadius: [selectedHex],
      getFillColor: [selectedHex],
    },
  });

  return [stemsLayer, groundAnchorsLayer];
}
