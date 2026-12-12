import type { StyleSpecification } from 'maplibre-gl';

/**
 * Custom Marine Obsidian night-chart vector style backed by OpenFreeMap's keyless
 * OpenMapTiles planet source (attribution: OpenFreeMap © OpenMapTiles, OpenStreetMap).
 * Tuned specifically so Blip's altitude-encoded aircraft and corridors pop cleanly.
 */
export const BLIP_NIGHT_CHART_STYLE: StyleSpecification = {
  version: 8,
  name: 'Blip Night Chart',
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    openmaptiles: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
    },
  },
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': '#0b1016',
      },
    },
    {
      id: 'landcover-desert',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      paint: {
        'fill-color': '#10161f',
        'fill-opacity': 0.5,
      },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: {
        'fill-color': '#070b10',
      },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      minzoom: 5,
      paint: {
        'line-color': '#0d1824',
        'line-width': 1,
      },
    },
    {
      id: 'aeroway-runway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      minzoom: 9,
      paint: {
        'line-color': '#2c3d52',
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 13, 4],
      },
    },
    {
      id: 'roads-major',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 7,
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]],
      paint: {
        'line-color': '#182230',
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 12, 1.4],
      },
    },
    {
      id: 'boundary-country',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
      paint: {
        'line-color': '#233144',
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 8, 1.4],
      },
    },
    {
      id: 'water-name',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'water_name',
      minzoom: 3,
      maxzoom: 8,
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
        'text-letter-spacing': 0.14,
      },
      paint: {
        'text-color': '#304359',
        'text-halo-color': '#070b10',
        'text-halo-width': 1,
      },
    },
    {
      id: 'place-country',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      filter: ['==', ['get', 'class'], 'country'],
      minzoom: 3,
      maxzoom: 7,
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 6, 12],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
      },
      paint: {
        'text-color': '#4d6077',
        'text-halo-color': '#0b1016',
        'text-halo-width': 1.2,
      },
    },
    {
      id: 'place-city',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['city', 'capital']]],
      minzoom: 5,
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 10, 13],
      },
      paint: {
        'text-color': '#647991',
        'text-halo-color': '#0b1016',
        'text-halo-width': 1.2,
      },
    },
  ],
};

/** Egypt generalized polygon outline for subtle geographic reference on the map. */
export const EGYPT_OUTLINE_GEOJSON: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Egypt' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [25.15, 31.65],
            [26.5, 31.5],
            [27.9, 31.25],
            [29.9, 31.22],
            [31.0, 31.58],
            [32.3, 31.27],
            [33.8, 31.15],
            [34.22, 31.32],
            [34.9, 29.5],
            [34.55, 28.05],
            [34.18, 27.72],
            [33.8, 28.2],
            [33.15, 29.0],
            [32.55, 29.95],
            [32.62, 29.15],
            [33.35, 27.95],
            [33.85, 27.2],
            [34.6, 25.5],
            [35.45, 24.05],
            [36.85, 22.0],
            [31.3, 22.0],
            [25.0, 22.0],
            [25.0, 27.0],
            [24.75, 29.2],
            [25.15, 31.65],
          ],
        ],
      },
    },
  ],
};
