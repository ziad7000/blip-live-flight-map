export type PlaneIconName = 'heavy' | 'narrowbody' | 'light' | 'rotorcraft';

/**
 * Map real ADS-B emitter category codes (ICAO Doc 9871 / ADS-B v2)
 * to distinct crisp silhouettes in our sprite atlas:
 * - A5: Heavy widebody
 * - A3 / A4: Commercial narrowbody / high-vortex
 * - A1 / A2: Light / business jet
 * - A7: Rotorcraft / helicopter
 */
export function categoryToIconName(category: string | null | undefined): PlaneIconName {
  const code = category?.trim().toUpperCase();
  if (code === 'A5') return 'heavy';
  if (code === 'A7') return 'rotorcraft';
  if (code === 'A1' || code === 'A2') return 'light';
  return 'narrowbody';
}

let cachedDataUrl: string | null = null;

function drawHeavyWidebody(ctx: CanvasRenderingContext2D, ox: number): void {
  ctx.save();
  ctx.translate(ox, 0);
  ctx.beginPath();
  ctx.moveTo(32, 3); // nose
  ctx.quadraticCurveTo(36.2, 10, 36.4, 21);
  ctx.lineTo(61, 35.5); // wide swept right wing
  ctx.lineTo(61, 40.5);
  ctx.lineTo(48, 37.5);
  ctx.lineTo(48, 40.2); // subtle engine nacelle notch
  ctx.lineTo(44.5, 40.2);
  ctx.lineTo(44.5, 36.7);
  ctx.lineTo(36.1, 34.8);
  ctx.lineTo(35.4, 50);
  ctx.lineTo(46, 56.5);
  ctx.lineTo(46, 60.2);
  ctx.lineTo(32, 56);
  ctx.lineTo(18, 60.2);
  ctx.lineTo(18, 56.5);
  ctx.lineTo(28.6, 50);
  ctx.lineTo(27.9, 34.8);
  ctx.lineTo(19.5, 36.7);
  ctx.lineTo(19.5, 40.2);
  ctx.lineTo(16, 40.2);
  ctx.lineTo(16, 37.5);
  ctx.lineTo(3, 40.5); // wide swept left wing
  ctx.lineTo(3, 35.5);
  ctx.lineTo(27.6, 21);
  ctx.quadraticCurveTo(27.8, 10, 32, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawNarrowbody(ctx: CanvasRenderingContext2D, ox: number): void {
  ctx.save();
  ctx.translate(ox, 0);
  ctx.beginPath();
  ctx.moveTo(32, 4);
  ctx.quadraticCurveTo(35.1, 11, 35.3, 21.5);
  ctx.lineTo(57.5, 34);
  ctx.lineTo(57.5, 38.5);
  ctx.lineTo(35.1, 33.5);
  ctx.lineTo(34.4, 49);
  ctx.lineTo(43.2, 55.5);
  ctx.lineTo(43.2, 59);
  ctx.lineTo(32, 55.3);
  ctx.lineTo(20.8, 59);
  ctx.lineTo(20.8, 55.5);
  ctx.lineTo(29.6, 49);
  ctx.lineTo(28.9, 33.5);
  ctx.lineTo(6.5, 38.5);
  ctx.lineTo(6.5, 34);
  ctx.lineTo(28.7, 21.5);
  ctx.quadraticCurveTo(28.9, 11, 32, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawLightBizJet(ctx: CanvasRenderingContext2D, ox: number): void {
  ctx.save();
  ctx.translate(ox, 0);
  ctx.beginPath();
  ctx.moveTo(32, 7); // slim nose
  ctx.quadraticCurveTo(34.3, 14, 34.4, 24);
  ctx.lineTo(53, 36); // nimble aft-set wings
  ctx.lineTo(53, 39.5);
  ctx.lineTo(34.2, 35.5);
  ctx.lineTo(33.7, 49.5);
  ctx.lineTo(41, 55.5); // crisp T-tail
  ctx.lineTo(41, 58.2);
  ctx.lineTo(32, 55.6);
  ctx.lineTo(23, 58.2);
  ctx.lineTo(23, 55.5);
  ctx.lineTo(30.3, 49.5);
  ctx.lineTo(29.8, 35.5);
  ctx.lineTo(11, 39.5);
  ctx.lineTo(11, 36);
  ctx.lineTo(29.6, 24);
  ctx.quadraticCurveTo(29.7, 14, 32, 7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRotorcraft(ctx: CanvasRenderingContext2D, ox: number): void {
  ctx.save();
  ctx.translate(ox, 0);
  // Fuselage pod + tail boom
  ctx.beginPath();
  ctx.ellipse(32, 26, 6.2, 11.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(29.8, 35);
  ctx.lineTo(34.2, 35);
  ctx.lineTo(33.4, 56);
  ctx.lineTo(38.5, 58.5);
  ctx.lineTo(38.5, 60.5);
  ctx.lineTo(32, 59);
  ctx.lineTo(25.5, 60.5);
  ctx.lineTo(25.5, 58.5);
  ctx.lineTo(30.6, 56);
  ctx.closePath();
  ctx.fill();

  // 4-blade main rotor X
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(11, 8);
  ctx.lineTo(53, 44);
  ctx.moveTo(53, 8);
  ctx.lineTo(11, 44);
  ctx.stroke();
  ctx.restore();
}

/**
 * Generates a high-DPI 4-icon monochrome sprite atlas (256x64) used as tinted masks
 * in deck.gl IconLayer (all noses pointing straight north = 0 deg).
 */
export function getPlaneIconDataUrl(): string {
  if (cachedDataUrl) return cachedDataUrl;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = '#ffffff';

  drawHeavyWidebody(ctx, 0);
  drawNarrowbody(ctx, 64);
  drawLightBizJet(ctx, 128);
  drawRotorcraft(ctx, 192);

  cachedDataUrl = canvas.toDataURL('image/png');
  return cachedDataUrl;
}

export const PLANE_ICON_MAPPING = {
  heavy: { x: 0, y: 0, width: 64, height: 64, anchorX: 32, anchorY: 32, mask: true },
  narrowbody: { x: 64, y: 0, width: 64, height: 64, anchorX: 32, anchorY: 32, mask: true },
  light: { x: 128, y: 0, width: 64, height: 64, anchorX: 32, anchorY: 32, mask: true },
  rotorcraft: { x: 192, y: 0, width: 64, height: 64, anchorX: 32, anchorY: 32, mask: true },
} as const;
