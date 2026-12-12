export function getHubHttpUrl(): string {
  const configured = process.env.NEXT_PUBLIC_HUB_HTTP_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  return 'http://localhost:4000';
}

export function getHubWsUrl(): string {
  const configured = process.env.NEXT_PUBLIC_HUB_WS_URL?.trim();
  if (configured) return configured;
  const httpUrl = getHubHttpUrl();
  return `${httpUrl.replace(/^http/, 'ws')}/ws`;
}

export function getSiteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://blip-byziad.vercel.app';
}
