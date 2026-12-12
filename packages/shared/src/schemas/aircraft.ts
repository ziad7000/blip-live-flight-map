import { z } from 'zod';

export const AircraftRouteSchema = z.object({
  callsign: z.string(),
  originIata: z.string().nullable(),
  originIcao: z.string().nullable(),
  originName: z.string().nullable(),
  originCity: z.string().nullable(),
  originLat: z.number().min(-90).max(90).nullable().optional(),
  originLon: z.number().min(-180).max(180).nullable().optional(),
  destIata: z.string().nullable(),
  destIcao: z.string().nullable(),
  destName: z.string().nullable(),
  destCity: z.string().nullable(),
  destLat: z.number().min(-90).max(90).nullable().optional(),
  destLon: z.number().min(-180).max(180).nullable().optional(),
  airlineName: z.string().nullable(),
  fetchedAt: z.number(),
});

export type AircraftRoute = z.infer<typeof AircraftRouteSchema>;

export const AircraftSchema = z.object({
  hex: z.string().min(4).max(8),
  callsign: z.string().nullable(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  altBaroFt: z.number().nullable(),
  altGeomFt: z.number().nullable(),
  groundSpeedKt: z.number().min(0).max(900).nullable(),
  trackDeg: z.number().min(0).max(360).nullable(),
  vertRateFpm: z.number().nullable(),
  squawk: z.string().nullable(),
  onGround: z.boolean(),
  category: z.string().nullable(),
  typeCode: z.string().nullable(),
  registration: z.string().nullable(),
  airline: z.string().nullable(),
  originIata: z.string().nullable(),
  originLat: z.number().min(-90).max(90).nullable().optional(),
  originLon: z.number().min(-180).max(180).nullable().optional(),
  destIata: z.string().nullable(),
  destLat: z.number().min(-90).max(90).nullable().optional(),
  destLon: z.number().min(-180).max(180).nullable().optional(),
  seenPosSec: z.number().min(0),
  ts: z.number(),
});

export type Aircraft = z.infer<typeof AircraftSchema>;

/**
 * Compact wire format for snapshots and deltas.
 * Only changed fields are emitted on delta frames; snapshots emit all non-null/default fields.
 */
export const AircraftPatchSchema = z.object({
  h: z.string().min(4).max(8),
  cs: z.string().nullable().optional(),
  la: z.number().min(-90).max(90).optional(),
  lo: z.number().min(-180).max(180).optional(),
  ab: z.number().nullable().optional(),
  ag: z.number().nullable().optional(),
  gs: z.number().nullable().optional(),
  tr: z.number().nullable().optional(),
  vr: z.number().nullable().optional(),
  sq: z.string().nullable().optional(),
  og: z.boolean().optional(),
  ct: z.string().nullable().optional(),
  tc: z.string().nullable().optional(),
  rg: z.string().nullable().optional(),
  al: z.string().nullable().optional(),
  oi: z.string().nullable().optional(),
  ola: z.number().min(-90).max(90).nullable().optional(),
  olo: z.number().min(-180).max(180).nullable().optional(),
  di: z.string().nullable().optional(),
  dla: z.number().min(-90).max(90).nullable().optional(),
  dlo: z.number().min(-180).max(180).nullable().optional(),
  sp: z.number().min(0).optional(),
  ts: z.number().optional(),
});

export type AircraftPatch = z.infer<typeof AircraftPatchSchema>;

export const TrailPointSchema = z.object({
  lat: z.number(),
  lon: z.number(),
  altFt: z.number().nullable(),
  ts: z.number(),
});

export type TrailPoint = z.infer<typeof TrailPointSchema>;

export const AircraftDetailResponseSchema = z.object({
  aircraft: AircraftSchema,
  route: AircraftRouteSchema.nullable(),
  firstSeenAt: z.number(),
  emergencyLabel: z.string().nullable(),
});

export type AircraftDetailResponse = z.infer<typeof AircraftDetailResponseSchema>;

export const TrailResponseSchema = z.object({
  hex: z.string(),
  points: z.array(TrailPointSchema),
});

export type TrailResponse = z.infer<typeof TrailResponseSchema>;

/** Encode full Aircraft into a compact wire patch (quantized to suppress sub-meter noise). */
export function encodeAircraftFull(ac: Aircraft): AircraftPatch {
  return {
    h: ac.hex,
    cs: ac.callsign,
    la: Number(ac.lat.toFixed(5)),
    lo: Number(ac.lon.toFixed(5)),
    ab: ac.altBaroFt !== null ? Math.round(ac.altBaroFt / 25) * 25 : null,
    ag: ac.altGeomFt !== null ? Math.round(ac.altGeomFt / 25) * 25 : null,
    gs: ac.groundSpeedKt !== null ? Number(ac.groundSpeedKt.toFixed(1)) : null,
    tr: ac.trackDeg !== null ? Number(ac.trackDeg.toFixed(1)) : null,
    vr: ac.vertRateFpm !== null ? Math.round(ac.vertRateFpm / 32) * 32 : null,
    sq: ac.squawk,
    og: ac.onGround,
    ct: ac.category,
    tc: ac.typeCode,
    rg: ac.registration,
    al: ac.airline,
    oi: ac.originIata,
    ...(ac.originLat !== undefined && ac.originLat !== null
      ? { ola: Number(ac.originLat.toFixed(2)) }
      : {}),
    ...(ac.originLon !== undefined && ac.originLon !== null
      ? { olo: Number(ac.originLon.toFixed(2)) }
      : {}),
    di: ac.destIata,
    ...(ac.destLat !== undefined && ac.destLat !== null
      ? { dla: Number(ac.destLat.toFixed(2)) }
      : {}),
    ...(ac.destLon !== undefined && ac.destLon !== null
      ? { dlo: Number(ac.destLon.toFixed(2)) }
      : {}),
    sp: Number(ac.seenPosSec.toFixed(1)),
    ts: ac.ts,
  };
}

/** Compute minimal changed-field patch between `prev` and `next`, or null if unchanged. */
export function diffAircraftPatch(prev: Aircraft, next: Aircraft): AircraftPatch | null {
  const prevEncoded = encodeAircraftFull(prev);
  const nextEncoded = encodeAircraftFull(next);
  const patch: AircraftPatch = { h: nextEncoded.h };
  let changed = false;

  const keys = [
    'cs',
    'la',
    'lo',
    'ab',
    'ag',
    'gs',
    'tr',
    'vr',
    'sq',
    'og',
    'ct',
    'tc',
    'rg',
    'al',
    'oi',
    'ola',
    'olo',
    'di',
    'dla',
    'dlo',
    'sp',
  ] as const;

  for (const key of keys) {
    if (prevEncoded[key] !== nextEncoded[key]) {
      // Type-safe field assignment
      (patch as Record<string, unknown>)[key] = nextEncoded[key];
      changed = true;
    }
  }

  if (!changed) return null;
  patch.ts = nextEncoded.ts;
  return patch;
}

/** Apply a compact wire patch onto an existing Aircraft (or decode a full snapshot patch). */
export function applyAircraftPatch(prev: Aircraft | undefined, patch: AircraftPatch): Aircraft {
  return {
    hex: patch.h,
    callsign: patch.cs !== undefined ? patch.cs : (prev?.callsign ?? null),
    lat: patch.la !== undefined ? patch.la : (prev?.lat ?? 0),
    lon: patch.lo !== undefined ? patch.lo : (prev?.lon ?? 0),
    altBaroFt: patch.ab !== undefined ? patch.ab : (prev?.altBaroFt ?? null),
    altGeomFt: patch.ag !== undefined ? patch.ag : (prev?.altGeomFt ?? null),
    groundSpeedKt: patch.gs !== undefined ? patch.gs : (prev?.groundSpeedKt ?? null),
    trackDeg: patch.tr !== undefined ? patch.tr : (prev?.trackDeg ?? null),
    vertRateFpm: patch.vr !== undefined ? patch.vr : (prev?.vertRateFpm ?? null),
    squawk: patch.sq !== undefined ? patch.sq : (prev?.squawk ?? null),
    onGround: patch.og !== undefined ? patch.og : (prev?.onGround ?? false),
    category: patch.ct !== undefined ? patch.ct : (prev?.category ?? null),
    typeCode: patch.tc !== undefined ? patch.tc : (prev?.typeCode ?? null),
    registration: patch.rg !== undefined ? patch.rg : (prev?.registration ?? null),
    airline: patch.al !== undefined ? patch.al : (prev?.airline ?? null),
    originIata: patch.oi !== undefined ? patch.oi : (prev?.originIata ?? null),
    originLat: patch.ola !== undefined ? patch.ola : (prev?.originLat ?? null),
    originLon: patch.olo !== undefined ? patch.olo : (prev?.originLon ?? null),
    destIata: patch.di !== undefined ? patch.di : (prev?.destIata ?? null),
    destLat: patch.dla !== undefined ? patch.dla : (prev?.destLat ?? null),
    destLon: patch.dlo !== undefined ? patch.dlo : (prev?.destLon ?? null),
    seenPosSec: patch.sp !== undefined ? patch.sp : (prev?.seenPosSec ?? 0),
    ts: patch.ts !== undefined ? patch.ts : (prev?.ts ?? Date.now()),
  };
}
