import type {
  AircraftPatch,
  WsDeltaPayload,
  WsSnapshotPayload,
} from '@blip/shared';

export interface WireStats {
  readonly avgSnapshotBytes: number;
  readonly avgDeltaBytes: number;
  readonly reductionPct: number;
}

/**
 * Generates monotonically sequenced snapshot & delta wire payloads and
 * tracks exact uncompressed JSON byte savings (full snapshot vs delta).
 */
export class DeltaEngine {
  private seq = 0;
  private readonly snapshotByteSamples: number[] = [];
  private readonly deltaByteSamples: number[] = [];
  private readonly maxSamples = 120;

  getSeq(): number {
    return this.seq;
  }

  buildSnapshot(
    patches: AircraftPatch[],
    sourceId: string,
    degraded: boolean,
    demoMode: boolean,
    ts = Date.now(),
  ): { payload: WsSnapshotPayload; serialized: string; bytes: number } {
    const payload: WsSnapshotPayload = {
      t: 'snap',
      seq: this.seq,
      ts,
      src: sourceId,
      deg: degraded,
      ...(demoMode ? { demo: true } : {}),
      ac: patches,
    };
    const serialized = JSON.stringify(payload);
    const bytes = Buffer.byteLength(serialized, 'utf8');
    return { payload, serialized, bytes };
  }

  buildDelta(
    upserts: AircraftPatch[],
    removed: string[],
    fullSnapshotPatchesForComparison: AircraftPatch[],
    sourceId: string,
    degraded: boolean,
    demoMode: boolean,
    ts = Date.now(),
  ): { payload: WsDeltaPayload; serialized: string; bytes: number } | null {
    if (upserts.length === 0 && removed.length === 0) {
      return null;
    }

    this.seq += 1;
    const payload: WsDeltaPayload = {
      t: 'd',
      seq: this.seq,
      ts,
      u: upserts,
      r: removed,
    };
    const serialized = JSON.stringify(payload);
    const deltaBytes = Buffer.byteLength(serialized, 'utf8');

    // Measure counterfactual full snapshot size on the same tick for honest wire-reduction metrics
    const fullSnap = this.buildSnapshot(
      fullSnapshotPatchesForComparison,
      sourceId,
      degraded,
      demoMode,
      ts,
    );

    if (fullSnap.bytes > 0) {
      this.pushSample(this.snapshotByteSamples, fullSnap.bytes);
      this.pushSample(this.deltaByteSamples, deltaBytes);
    }

    return { payload, serialized, bytes: deltaBytes };
  }

  private pushSample(arr: number[], value: number): void {
    arr.push(value);
    if (arr.length > this.maxSamples) arr.shift();
  }

  getWireStats(): WireStats {
    const avgSnap =
      this.snapshotByteSamples.length > 0
        ? Math.round(
            this.snapshotByteSamples.reduce((a, b) => a + b, 0) /
              this.snapshotByteSamples.length,
          )
        : 0;
    const avgDelta =
      this.deltaByteSamples.length > 0
        ? Math.round(
            this.deltaByteSamples.reduce((a, b) => a + b, 0) / this.deltaByteSamples.length,
          )
        : 0;
    const reductionPct =
      avgSnap > 0 ? Number((((avgSnap - avgDelta) / avgSnap) * 100).toFixed(1)) : 0;

    return {
      avgSnapshotBytes: avgSnap,
      avgDeltaBytes: avgDelta,
      reductionPct,
    };
  }
}
