/**
 * Generates a crisp high-DPI monochrome aircraft silhouette canvas used as a
 * tinted mask in deck.gl IconLayer (nose pointing straight north = 0 deg).
 */
let cachedDataUrl: string | null = null;

export function getPlaneIconDataUrl(): string {
  if (cachedDataUrl) return cachedDataUrl;

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#ffffff';

  // Crisp swept-wing jet silhouette centered at (32, 32), pointing north (y=0)
  ctx.beginPath();
  ctx.moveTo(32, 4); // nose
  ctx.quadraticCurveTo(35.2, 11, 35.4, 21); // right upper fuselage
  ctx.lineTo(58, 34); // right wingtip leading edge
  ctx.lineTo(58, 38.5); // right wingtip trailing edge
  ctx.lineTo(35.2, 33.5); // right wing root
  ctx.lineTo(34.5, 49); // right rear fuselage
  ctx.lineTo(43.5, 55.5); // right tailplane tip
  ctx.lineTo(43.5, 59); // right tailplane back
  ctx.lineTo(32, 55.2); // tail cone center
  ctx.lineTo(20.5, 59); // left tailplane back
  ctx.lineTo(20.5, 55.5); // left tailplane tip
  ctx.lineTo(29.5, 49); // left rear fuselage
  ctx.lineTo(28.8, 33.5); // left wing root
  ctx.lineTo(6, 38.5); // left wingtip trailing edge
  ctx.lineTo(6, 34); // left wingtip leading edge
  ctx.lineTo(28.6, 21); // left upper fuselage
  ctx.quadraticCurveTo(28.8, 11, 32, 4);
  ctx.closePath();
  ctx.fill();

  cachedDataUrl = canvas.toDataURL('image/png');
  return cachedDataUrl;
}

export const PLANE_ICON_MAPPING = {
  plane: {
    x: 0,
    y: 0,
    width: 64,
    height: 64,
    anchorX: 32,
    anchorY: 32,
    mask: true,
  },
} as const;
