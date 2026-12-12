'use client';

import Link from 'next/link';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { DataState } from '@/components/ui/DataState';

interface ErrorPageProps {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}

export default function GlobalErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <>
      <SiteHeader connectionMode="offline" />
      <main id="main-content" style={{ maxWidth: 720, margin: '0 auto', padding: '80px 24px' }}>
        <h1 style={{ marginBottom: 20 }}>Radar display interrupted</h1>
        <DataState
          icon="alert"
          tone="error"
          title="An unexpected rendering error occurred"
          description={
            error.message ||
            'Something went wrong while rendering this view. Retry to reinitialize the live connection.'
          }
          action={
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
              <button type="button" className="btn btn-primary" onClick={reset}>
                Retry view
              </button>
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
