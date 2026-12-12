import Link from 'next/link';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { DataState } from '@/components/ui/DataState';

export default function NotFoundPage() {
  return (
    <>
      <SiteHeader />
      <main id="main-content" style={{ maxWidth: 720, margin: '0 auto', padding: '80px 24px' }}>
        <h1 style={{ marginBottom: 20 }}>Sector not found</h1>
        <DataState
          icon="compass"
          title="No flight or airport matches this route"
          description="This address does not correspond to a tracked airport code or page in Blip. Jump back to the live airspace overview or open the full map explorer."
          action={
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
              <Link href="/explore" className="btn btn-primary">
                Open live explorer
              </Link>
              <Link href="/" className="btn">
                Return to overview
              </Link>
            </div>
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
