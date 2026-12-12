import { describe, expect, it } from 'vitest';
import {
  angleDiffDeg,
  coordForHeatmapCell,
  deadReckon,
  destinationPoint,
  haversineNm,
  heatmapCellForCoord,
  initialBearingDeg,
  interpolateGreatCircle,
  isInsideBbox,
  REGION_BBOX,
  shortestAngleDeltaDeg,
} from '../src/index.js';

describe('geo helpers', () => {
  it('computes accurate great-circle distance between CAI and IST', () => {
    // Cairo (30.1219, 31.4056) to Istanbul (41.2753, 28.7519) is ~682 NM
    const dist = haversineNm(30.1219, 31.4056, 41.2753, 28.7519);
    expect(dist).toBeGreaterThan(670);
    expect(dist).toBeLessThan(695);
  });

  it('computes initial bearing north-northwest from CAI to IST', () => {
    const bearing = initialBearingDeg(30.1219, 31.4056, 41.2753, 28.7519);
    expect(bearing).toBeGreaterThan(340);
    expect(bearing).toBeLessThan(355);
  });

  it('round-trips destinationPoint and haversineNm accurately', () => {
    const startLat = 30.05;
    const startLon = 31.25;
    const dest = destinationPoint(startLat, startLon, 90, 60);
    expect(haversineNm(startLat, startLon, dest.lat, dest.lon)).toBeCloseTo(60, 1);
    expect(dest.lon).toBeGreaterThan(startLon);
  });

  it('wraps shortestAngleDeltaDeg cleanly across 0/360 boundary', () => {
    expect(shortestAngleDeltaDeg(350, 10)).toBeCloseTo(20, 6);
    expect(shortestAngleDeltaDeg(10, 350)).toBeCloseTo(-20, 6);
    expect(angleDiffDeg(355, 5)).toBeCloseTo(10, 6);
  });

  it('extrapolates position and altitude with deadReckon and respects extrapolation cap', () => {
    const base = {
      lat: 30.0,
      lon: 31.0,
      trackDeg: 0,
      groundSpeedKt: 360, // 0.1 NM/sec -> 1 NM in 10 sec
      altBaroFt: 10000,
      vertRateFpm: 1200, // +20 ft/sec -> +200 ft in 10 sec
      onGround: false,
    };

    const at10 = deadReckon(base, 10, 18);
    expect(haversineNm(base.lat, base.lon, at10.lat, at10.lon)).toBeCloseTo(1.0, 2);
    expect(at10.altBaroFt).toBe(10200);

    // Beyond cap (40s > 18s), position freezes at 18s cap
    const at18 = deadReckon(base, 18, 18);
    const at40 = deadReckon(base, 40, 18);
    expect(at40.lat).toBeCloseTo(at18.lat, 8);
    expect(at40.altBaroFt).toBe(at18.altBaroFt);
  });

  it('does not climb/descend altitude when onGround is true', () => {
    const res = deadReckon(
      {
        lat: 41.27,
        lon: 28.75,
        trackDeg: 180,
        groundSpeedKt: 18,
        altBaroFt: 325,
        vertRateFpm: 500,
        onGround: true,
      },
      10,
    );
    expect(res.altBaroFt).toBe(325);
  });

  it('round-trips heatmap grid cells accurately', () => {
    const key = heatmapCellForCoord(27.84, 34.12);
    expect(key).toBe('278:341');
    const center = coordForHeatmapCell(key);
    expect(center).toEqual({ lat: 27.85, lon: 34.15 });
    expect(coordForHeatmapCell('invalid')).toBeNull();
  });

  it('interpolates accurately along a great-circle arc', () => {
    const mid = interpolateGreatCircle(30.1219, 31.4056, 41.2753, 28.7519, 0.5);
    const total = haversineNm(30.1219, 31.4056, 41.2753, 28.7519);
    const half1 = haversineNm(30.1219, 31.4056, mid.lat, mid.lon);
    const half2 = haversineNm(mid.lat, mid.lon, 41.2753, 28.7519);
    expect(half1).toBeCloseTo(total / 2, 1);
    expect(half2).toBeCloseTo(total / 2, 1);
    expect(interpolateGreatCircle(30, 31, 41, 29, 0)).toEqual({ lat: 30, lon: 31 });
    expect(interpolateGreatCircle(30, 31, 41, 29, 1)).toEqual({ lat: 41, lon: 29 });
  });

  it('checks bbox membership accurately', () => {
    expect(isInsideBbox(30.12, 31.4, REGION_BBOX)).toBe(true);
    expect(isInsideBbox(51.47, -0.45, REGION_BBOX)).toBe(false);
  });
});
