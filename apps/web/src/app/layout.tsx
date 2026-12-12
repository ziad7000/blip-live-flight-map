import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/styles/tokens.css';
import '@/styles/base.css';

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-space-grotesk',
  display: 'swap',
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jakarta',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Blip | Live Airspace Radar for Egypt, Eastern Med & MENA',
    template: '%s | Blip',
  },
  description:
    'Live air-traffic map over Egypt, the Eastern Mediterranean, and the Arabian Gulf with smooth 60fps dead reckoning, single-poll WebSocket fan-out, airport activity boards, and corridor heatmaps.',
  openGraph: {
    title: 'Blip | Live Airspace Radar for Egypt, Eastern Med & MENA',
    description:
      'Real-time flight tracking with single-poll WebSocket delta fan-out, smooth dead-reckoned motion, and live regional aviation insights.',
    type: 'website',
  },
};

export const viewport: Viewport = {
  themeColor: '#090c10',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${jakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
