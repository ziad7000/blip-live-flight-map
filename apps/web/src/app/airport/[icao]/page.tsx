import { findAirportByCode } from '@blip/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AirportDetailView } from '@/features/insights/AirportDetailView';

interface AirportPageProps {
  readonly params: Promise<{ icao: string }>;
}

export async function generateMetadata({ params }: AirportPageProps): Promise<Metadata> {
  const { icao } = await params;
  const airport = findAirportByCode(icao);
  if (!airport) return { title: 'Airport Not Found' };
  return {
    title: `${airport.iata} (${airport.icao}) · ${airport.name}`,
    description: `Live observed arrivals, departures, hourly charts, top origins, and approaching flights at ${airport.name} (${airport.iata}).`,
  };
}

export default async function AirportPage({ params }: AirportPageProps) {
  const { icao } = await params;
  const airport = findAirportByCode(icao);
  if (!airport) notFound();

  return <AirportDetailView airport={airport} />;
}
