import Link from 'next/link';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { Icon } from '@/components/ui/Icon';

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main id="main-content" style={{ maxWidth: 1200, margin: '0 auto', padding: '72px 24px' }}>
        <h1>Live skies across Egypt, the Eastern Med, and the Gulf</h1>
        <p style={{ marginTop: 16, color: 'var(--text-secondary)' }}>
          Real-time ADS-B radar polled once and fanned out over WebSockets, with smooth dead-reckoned motion and regional aviation insights.
        </p>
        <div style={{ marginTop: 28, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Link href="/explore" className="btn btn-primary">
            Open live explorer
            <Icon name="arrow-up-right" size={16} />
          </Link>
          <Link href="/status" className="btn">
            View hub telemetry
          </Link>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
