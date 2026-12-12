import { SiteHeader } from '@/components/layout/SiteHeader';

export const metadata = {
  title: 'Live Explorer',
};

export default function ExplorePage() {
  return (
    <>
      <SiteHeader />
      <main id="main-content" style={{ padding: 24 }}>
        <h1>Live Explorer</h1>
      </main>
    </>
  );
}
