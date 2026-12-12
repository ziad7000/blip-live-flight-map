import type { Aircraft } from '@blip/shared';
import { classifyAltitudeBand, type AltitudeBand } from '@/lib/format';

export type FlightPhaseFilter = 'all' | 'airborne' | 'ground';

export interface ExploreFilters {
  readonly alt: AltitudeBand;
  readonly airline: string;
  readonly category: string;
  readonly phase: FlightPhaseFilter;
  readonly query: string;
}

export interface ExploreUrlState {
  readonly lat: number | null;
  readonly lon: number | null;
  readonly zoom: number | null;
  readonly selectedHex: string | null;
  readonly filters: ExploreFilters;
  readonly showHeatmap: boolean;
  readonly showTerminator: boolean;
  readonly enable3D: boolean;
  readonly showReplay: boolean;
  readonly showList: boolean;
}

export const DEFAULT_EXPLORE_FILTERS: ExploreFilters = {
  alt: 'all',
  airline: '',
  category: '',
  phase: 'all',
  query: '',
};

const VALID_ALT_BANDS = new Set<AltitudeBand>(['all', 'ground', 'low', 'mid', 'high', 'cruise']);

export function parseExploreUrlState(params: URLSearchParams): ExploreUrlState {
  const latRaw = params.get('lat');
  const lonRaw = params.get('lon');
  const zRaw = params.get('z');
  const lat = latRaw !== null && Number.isFinite(Number(latRaw)) ? Number(latRaw) : null;
  const lon = lonRaw !== null && Number.isFinite(Number(lonRaw)) ? Number(lonRaw) : null;
  const zoom = zRaw !== null && Number.isFinite(Number(zRaw)) ? Number(zRaw) : null;

  const altParam = (params.get('alt') ?? 'all') as AltitudeBand;
  const alt: AltitudeBand = VALID_ALT_BANDS.has(altParam) ? altParam : 'all';

  const phaseParam = params.get('state');
  const phase: FlightPhaseFilter =
    phaseParam === 'airborne' || phaseParam === 'ground' ? phaseParam : 'all';

  const selRaw = params.get('sel')?.trim().toUpperCase() || null;

  return {
    lat: lat !== null && lat >= -90 && lat <= 90 ? lat : null,
    lon: lon !== null && lon >= -180 && lon <= 180 ? lon : null,
    zoom: zoom !== null && zoom >= 2 && zoom <= 15 ? zoom : null,
    selectedHex: selRaw && /^[0-9A-F]{4,8}$/.test(selRaw) ? selRaw : null,
    filters: {
      alt,
      airline: params.get('airline')?.trim() ?? '',
      category: params.get('cat')?.trim().toUpperCase() ?? '',
      phase,
      query: params.get('q')?.trim() ?? '',
    },
    showHeatmap: params.get('heatmap') === '1',
    showTerminator: params.get('term') !== '0',
    enable3D: params.get('mode3d') === '1',
    showReplay: params.get('replay') === '1',
    showList: params.get('list') === '1',
  };
}

export function serializeExploreUrlState(state: ExploreUrlState): string {
  const params = new URLSearchParams();
  if (state.lat !== null && state.lon !== null && state.zoom !== null) {
    params.set('lat', state.lat.toFixed(2));
    params.set('lon', state.lon.toFixed(2));
    params.set('z', state.zoom.toFixed(1));
  }
  if (state.selectedHex) params.set('sel', state.selectedHex);
  if (state.filters.alt !== 'all') params.set('alt', state.filters.alt);
  if (state.filters.airline) params.set('airline', state.filters.airline);
  if (state.filters.category) params.set('cat', state.filters.category);
  if (state.filters.phase !== 'all') params.set('state', state.filters.phase);
  if (state.filters.query) params.set('q', state.filters.query);
  if (state.showHeatmap) params.set('heatmap', '1');
  if (!state.showTerminator) params.set('term', '0');
  if (state.enable3D) params.set('mode3d', '1');
  if (state.showReplay) params.set('replay', '1');
  if (state.showList) params.set('list', '1');
  return params.toString();
}

export function countActiveFilters(filters: ExploreFilters): number {
  let count = 0;
  if (filters.alt !== 'all') count += 1;
  if (filters.airline) count += 1;
  if (filters.category) count += 1;
  if (filters.phase !== 'all') count += 1;
  if (filters.query) count += 1;
  return count;
}

export function matchesAircraftFilters(ac: Aircraft, filters: ExploreFilters): boolean {
  if (filters.phase === 'airborne' && ac.onGround) return false;
  if (filters.phase === 'ground' && !ac.onGround) return false;

  if (filters.alt !== 'all') {
    const band = classifyAltitudeBand(ac.altBaroFt, ac.onGround);
    if (band !== filters.alt) return false;
  }

  if (filters.airline && (ac.airline ?? '') !== filters.airline) {
    return false;
  }

  if (filters.category && (ac.category ?? '').toUpperCase() !== filters.category) {
    return false;
  }

  if (filters.query) {
    const q = filters.query.toUpperCase();
    const cs = (ac.callsign ?? '').toUpperCase();
    const reg = (ac.registration ?? '').toUpperCase();
    const hex = ac.hex.toUpperCase();
    const airline = (ac.airline ?? '').toUpperCase();
    if (!cs.includes(q) && !reg.includes(q) && !hex.includes(q) && !airline.includes(q)) {
      return false;
    }
  }

  return true;
}
