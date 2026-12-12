'use client';

import {
  EGYPT_BBOX,
  EMERGENCY_SQUAWKS,
  isInsideBbox,
  type AirlineCount,
  type AirportSummary,
  type RecordsSnapshot,
} from '@blip/shared';
import { create } from 'zustand';
import type { ConnectionMode } from '@/components/ui/StatusPill';
import { getHubHttpUrl, getHubWsUrl } from '@/lib/env';
import { InterpolatorEngine } from '@/features/map/interpolator';
import { LiveRadarClient } from './ws-client';

/**
 * Mutable interpolator singleton consumed directly by the map's 60fps rAF loop.
 * Deliberately lives outside React/Zustand so per-frame animation triggers 0 React renders.
 */
export const liveInterpolator = new InterpolatorEngine();

interface LiveState {
  connectionMode: ConnectionMode;
  coldStartAttempt: number;
  hasFallbackPositions: boolean;
  activeSource: string;
  degraded: boolean;
  demoMode: boolean;
  fallbackOnly: boolean;
  lastMessageAt: number | null;
  lastSuccessAt: number | null;
  trackingSince: number | null;
  hubClients: number;
  aircraftCount: number;
  airborneCount: number;
  onGroundCount: number;
  egyptCount: number;
  emergencyCount: number;
  airports: AirportSummary[];
  topAirlines: AirlineCount[];
  records: RecordsSnapshot;
  aircraftRevision: number;
  startLive: () => void;
}

let activeClient: LiveRadarClient | null = null;
let clientRefCount = 0;

function computeFallbackCounts() {
  const all = liveInterpolator.getAllAircraft();
  let airborne = 0;
  let onGround = 0;
  let egypt = 0;
  let emergency = 0;
  const airlineMap = new Map<string, number>();

  for (const ac of all) {
    if (ac.onGround) onGround += 1;
    else airborne += 1;
    if (isInsideBbox(ac.lat, ac.lon, EGYPT_BBOX)) egypt += 1;
    if (ac.squawk && ac.squawk in EMERGENCY_SQUAWKS) emergency += 1;
    if (ac.airline) airlineMap.set(ac.airline, (airlineMap.get(ac.airline) ?? 0) + 1);
  }

  const topAirlines = Array.from(airlineMap.entries())
    .map(([airline, count]) => ({ airline, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return {
    total: all.length,
    airborne,
    onGround,
    egypt,
    emergency,
    topAirlines,
  };
}

export const useLiveStore = create<LiveState>((set) => ({
  connectionMode: 'connecting',
  coldStartAttempt: 0,
  hasFallbackPositions: false,
  activeSource: 'connecting',
  degraded: false,
  demoMode: false,
  fallbackOnly: false,
  lastMessageAt: null,
  lastSuccessAt: null,
  trackingSince: null,
  hubClients: 0,
  aircraftCount: 0,
  airborneCount: 0,
  onGroundCount: 0,
  egyptCount: 0,
  emergencyCount: 0,
  airports: [],
  topAirlines: [],
  records: {
    highest: null,
    fastest: null,
    slowestDescent: null,
    longestTracked: null,
  },
  aircraftRevision: 0,

  startLive: () => {
    if (typeof window === 'undefined') return;
    if (activeClient) return;

    activeClient = new LiveRadarClient({
      hubHttpUrl: getHubHttpUrl(),
      hubWsUrl: getHubWsUrl(),
      onSnapshot: (snap, isFallback) => {
        liveInterpolator.applySnapshot(snap.ac, performance.now());
        const counts = computeFallbackCounts();
        set((prev) => ({
          activeSource: snap.src,
          degraded: snap.deg,
          demoMode: Boolean(snap.demo),
          fallbackOnly: isFallback,
          lastMessageAt: Date.now(),
          lastSuccessAt: snap.ts,
          aircraftCount: counts.total,
          airborneCount: counts.airborne,
          onGroundCount: counts.onGround,
          egyptCount: counts.egypt,
          emergencyCount: counts.emergency,
          topAirlines: prev.topAirlines.length > 0 && !isFallback ? prev.topAirlines : counts.topAirlines,
          aircraftRevision: prev.aircraftRevision + 1,
        }));
      },
      onDelta: (delta) => {
        liveInterpolator.applyDelta(delta.u, delta.r, performance.now());
        const counts = computeFallbackCounts();
        set((prev) => ({
          lastMessageAt: Date.now(),
          lastSuccessAt: delta.ts,
          fallbackOnly: false,
          aircraftCount: counts.total,
          airborneCount: counts.airborne,
          onGroundCount: counts.onGround,
          egyptCount: counts.egypt,
          emergencyCount: counts.emergency,
          aircraftRevision: prev.aircraftRevision + 1,
        }));
      },
      onStatus: (status) => {
        set({
          activeSource: status.activeSource,
          degraded: status.degraded,
          demoMode: status.demoMode,
          lastSuccessAt: status.lastSuccessAt,
          trackingSince: status.trackingSince,
          hubClients: status.hubClients,
        });
      },
      onStats: (stats) => {
        set({
          aircraftCount: stats.total,
          airborneCount: stats.airborne,
          onGroundCount: stats.onGround,
          egyptCount: stats.egyptCount,
          emergencyCount: stats.emergencyCount,
          airports: stats.airports,
          topAirlines: stats.topAirlines,
          records: stats.records,
        });
      },
      onConnectionChange: ({ mode, attempt, hasFallbackPositions }) => {
        set({
          connectionMode: mode,
          coldStartAttempt: attempt,
          hasFallbackPositions,
          fallbackOnly: mode === 'fallback',
        });
      },
    });

    activeClient.start();
  },
}));

/** React lifecycle helper so pages share one WebSocket connection cleanly. */
export function acquireLiveConnection(): () => void {
  clientRefCount += 1;
  useLiveStore.getState().startLive();
  return () => {
    clientRefCount = Math.max(0, clientRefCount - 1);
    if (clientRefCount === 0 && activeClient) {
      activeClient.stop();
      activeClient = null;
    }
  };
}
