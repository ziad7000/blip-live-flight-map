import type { BBox, QueryCircle } from '../constants.js';
import type { Aircraft } from '../schemas/aircraft.js';

export type SourceId = 'adsb-fi' | 'adsb-lol' | 'airplanes-live' | 'opensky';

export interface DiscardCounts {
  missingCoords: number;
  stalePos: number;
  impossibleAlt: number;
  impossibleSpeed: number;
  outsideRegion: number;
}

export function createEmptyDiscardCounts(): DiscardCounts {
  return {
    missingCoords: 0,
    stalePos: 0,
    impossibleAlt: 0,
    impossibleSpeed: 0,
    outsideRegion: 0,
  };
}

export function addDiscardCounts(target: DiscardCounts, delta: DiscardCounts): void {
  target.missingCoords += delta.missingCoords;
  target.stalePos += delta.stalePos;
  target.impossibleAlt += delta.impossibleAlt;
  target.impossibleSpeed += delta.impossibleSpeed;
  target.outsideRegion += delta.outsideRegion;
}

export interface NormalizeResult {
  readonly aircraft: Aircraft[];
  readonly discards: DiscardCounts;
}

export interface FilterOptions {
  readonly maxSeenPosSec?: number;
  readonly bbox?: BBox;
}

export interface AdsbSourceAdapter {
  readonly id: SourceId;
  readonly name: string;
  readonly mode: 'circles' | 'bbox';
  readonly minSpacingMs: number;
  buildCircleUrl?: (circle: QueryCircle) => string;
  fallbackCircleUrl?: (circle: QueryCircle) => string;
  buildBboxUrl?: (bbox: BBox) => string;
  normalize: (payload: unknown, nowMs?: number, options?: FilterOptions) => NormalizeResult;
}
