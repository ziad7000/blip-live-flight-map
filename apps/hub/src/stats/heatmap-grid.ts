import {
  coordForHeatmapCell,
  HEATMAP_CELL_DEG,
  heatmapCellForCoord,
  type Aircraft,
  type HeatmapResponse,
} from '@blip/shared';
import type { AggregateStore } from './redis-store.js';

/**
 * 0.1-degree air corridor density aggregator.
 * Increments each grid cell at most once per aircraft per UTC minute so stationary
 * or holding aircraft never distort trunk corridor density. Backed by 24 hourly Redis buckets.
 */
export class HeatmapAggregator {
  private readonly store: AggregateStore;
  private readonly cellDeg: number;
  private currentMinuteBucket = -1;
  private readonly seenInMinute = new Set<string>();

  constructor(store: AggregateStore, cellDeg = HEATMAP_CELL_DEG) {
    this.store = store;
    this.cellDeg = cellDeg;
  }

  async ingestFrame(aircraftList: readonly Aircraft[], nowMs = Date.now()): Promise<number> {
    const minuteBucket = Math.floor(nowMs / 60_000);
    if (minuteBucket !== this.currentMinuteBucket) {
      this.currentMinuteBucket = minuteBucket;
      this.seenInMinute.clear();
    }

    const increments = new Map<string, number>();

    for (const ac of aircraftList) {
      // Exclude stationary ground traffic so corridors reflect airborne traffic channels
      if (ac.onGround) continue;
      const cellKey = heatmapCellForCoord(ac.lat, ac.lon, this.cellDeg);
      const dedupeKey = `${ac.hex}:${cellKey}`;
      if (this.seenInMinute.has(dedupeKey)) continue;
      this.seenInMinute.add(dedupeKey);
      increments.set(cellKey, (increments.get(cellKey) ?? 0) + 1);
    }

    if (increments.size > 0) {
      await this.store.incrementHeatmapCells(increments, nowMs);
    }
    return increments.size;
  }

  async getHeatmap(hours = 24, nowMs = Date.now()): Promise<HeatmapResponse> {
    const clampedHours = Math.min(48, Math.max(1, Math.round(hours)));
    const { cells, hoursCovered } = await this.store.getHeatmapAggregated(clampedHours, nowMs);

    const tuples: [number, number, number][] = [];
    let maxWeight = 0;

    for (const [cellKey, weight] of cells.entries()) {
      if (weight <= 0) continue;
      const center = coordForHeatmapCell(cellKey, this.cellDeg);
      if (!center) continue;
      if (weight > maxWeight) maxWeight = weight;
      tuples.push([center.lat, center.lon, weight]);
    }

    return {
      hoursRequested: clampedHours,
      hoursCovered,
      cellDeg: this.cellDeg,
      maxWeight,
      cells: tuples,
      note: 'Observed ADS-B traffic density from hub tracking — not official published airways.',
    };
  }
}
