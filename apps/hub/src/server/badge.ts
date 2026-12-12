function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * Generates a compact, zero-dependency shields-style live status SVG badge
 * for embedding in README.md (Section 15 stretch goal).
 */
export function renderLiveStatusBadgeSvg(params: {
  readonly aircraftCount: number;
  readonly degraded: boolean;
  readonly demoMode: boolean;
}): string {
  const label = 'blip radar';
  const value = params.demoMode
    ? `${params.aircraftCount} demo`
    : params.aircraftCount > 0
      ? `${params.aircraftCount} live`
      : 'warming up';

  const color = params.demoMode
    ? '#3b82f6'
    : params.degraded
      ? '#d97706'
      : params.aircraftCount > 0
        ? '#10b981'
        : '#64748b';

  const labelWidth = 72;
  const valueWidth = Math.max(66, value.length * 7 + 16);
  const totalWidth = labelWidth + valueWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escapeXml(`${label}: ${value}`)}">
  <title>${escapeXml(`${label}: ${value}`)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#18181b"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">
    <text x="${labelWidth / 2}" y="14">${escapeXml(label)}</text>
    <text x="${labelWidth + valueWidth / 2}" y="14" font-weight="600">${escapeXml(value)}</text>
  </g>
</svg>`;
}
