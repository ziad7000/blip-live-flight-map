import { findAirportByCode } from '@blip/shared';
import { notFound } from 'next/navigation';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';

interface AirportPageProps {
  readonly params: Promise<{ icao: string }>;
}

export default async function AirportPage({ params }: AirportPageProps) {
  const { icao } = await params;
  const airport = findAirportByCode(icao);
  if (!airport) notFound();

  return (
    <>
      <SiteHeader />
      <main id="main-content" style={{ maxWidth: 1200, margin: '0 auto', padding: '48px 24px' }}>
        <h1>
          {airport.name} ({airport.iata})
        </h1>
        <p style={{ marginTop: 12, color: 'var(--text-secondary)' }}>{airport.coverageNote}</p>
      </main>
      <SiteFooter />
    </>
  );
}
