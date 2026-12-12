export type AltitudeBand = 'all' | 'ground' | 'low' | 'mid' | 'high' | 'cruise';

export const ALTITUDE_BANDS: ReadonlyArray<{
  readonly id: AltitudeBand;
  readonly label: string;
  readonly shortLabel: string;
  readonly rangeText: string;
  readonly colorHex: string;
  readonly rgb: readonly [number, number, number];
}> = [
  { id: 'ground', label: 'On ground', shortLabel: 'GND', rangeText: 'Surface', colorHex: '#8c9aa8', rgb: [140, 154, 168] },
  { id: 'low', label: 'Low', shortLabel: '<5k', rangeText: '0 - 5,000 ft', colorHex: '#e5993e', rgb: [229, 153, 62] },
  { id: 'mid', label: 'Climb / Descent', shortLabel: '5-20k', rangeText: '5,000 - 20,000 ft', colorHex: '#d8c56d', rgb: [216, 197, 109] },
  { id: 'high', label: 'High', shortLabel: '20-35k', rangeText: '20,000 - 35,000 ft', colorHex: '#5ec2b7', rgb: [94, 194, 183] },
  { id: 'cruise', label: 'Cruise', shortLabel: '35k+', rangeText: '35,000+ ft', colorHex: '#7ab3ef', rgb: [122, 179, 239] },
];

export function classifyAltitudeBand(altBaroFt: number | null, onGround: boolean): Exclude<AltitudeBand, 'all'> {
  if (onGround) return 'ground';
  if (altBaroFt === null || altBaroFt < 5000) return 'low';
  if (altBaroFt < 20000) return 'mid';
  if (altBaroFt < 35000) return 'high';
  return 'cruise';
}

export function altitudeToRgb(
  altBaroFt: number | null,
  onGround: boolean,
  isEmergency = false,
): [number, number, number] {
  if (isEmergency) return [232, 93, 93];
  const band = classifyAltitudeBand(altBaroFt, onGround);
  const found = ALTITUDE_BANDS.find((b) => b.id === band);
  return found ? [found.rgb[0], found.rgb[1], found.rgb[2]] : [140, 154, 168];
}

export function formatAltitude(altBaroFt: number | null, onGround: boolean): string {
  if (onGround) return 'GND';
  if (altBaroFt === null) return 'Unknown';
  if (altBaroFt >= 18000) {
    return `FL${Math.round(altBaroFt / 100)} (${altBaroFt.toLocaleString('en-US')} ft)`;
  }
  return `${altBaroFt.toLocaleString('en-US')} ft`;
}

export function formatAltitudeCompact(altBaroFt: number | null, onGround: boolean): string {
  if (onGround) return 'GND';
  if (altBaroFt === null) return 'N/A';
  return `${altBaroFt.toLocaleString('en-US')} ft`;
}

export function formatSpeed(gsKt: number | null): string {
  if (gsKt === null) return 'N/A';
  return `${Math.round(gsKt)} kt`;
}

export function formatHeading(trackDeg: number | null): string {
  if (trackDeg === null) return 'N/A';
  return `${String(Math.round(trackDeg) % 360).padStart(3, '0')}°`;
}

export function formatVertRate(vrFpm: number | null): string {
  if (vrFpm === null) return 'Level';
  if (Math.abs(vrFpm) < 128) return 'Level';
  const sign = vrFpm > 0 ? '+' : '';
  return `${sign}${vrFpm.toLocaleString('en-US')} fpm`;
}

export function formatAgeSeconds(tsMs: number | null, nowMs = Date.now()): string {
  if (!tsMs) return 'No data';
  const sec = Math.max(0, Math.round((nowMs - tsMs) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ${min % 60}m ago`;
}

export function formatUptime(uptimeSec: number): string {
  const days = Math.floor(uptimeSec / 86400);
  const hours = Math.floor((uptimeSec % 86400) / 3600);
  const mins = Math.floor((uptimeSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${uptimeSec % 60}s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
