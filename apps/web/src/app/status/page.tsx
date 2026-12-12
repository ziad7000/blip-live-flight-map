import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';

export const metadata = {
  title: 'Hub Status & Telemetry',
};

export default function StatusPage() {
  return (
    <>
      <SiteHeader />
      <main id="main-content" style={{ maxWidth: 1200, margin: '0 auto', padding: '48px 24px' }}>
        <h1>Hub Status & Telemetry</h1>
      </main>
      <SiteFooter />
    </>
  );
}
