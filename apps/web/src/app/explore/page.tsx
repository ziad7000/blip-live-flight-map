import { Suspense } from 'react';
import { ExploreWorkspace } from '@/features/explore/ExploreWorkspace';

export const metadata = {
  title: 'Live Explorer',
  description:
    'Interactive real-time radar explorer across Egypt, the Eastern Mediterranean, and the Arabian Gulf with filters, fading trails, 24h corridor heatmap, 30-minute replay, and 3D altitude perspective.',
};

export default function ExplorePage() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: '100dvh',
            display: 'grid',
            placeItems: 'center',
            backgroundColor: 'var(--bg-canvas)',
            color: 'var(--text-secondary)',
          }}
        >
          Loading live radar explorer...
        </div>
      }
    >
      <ExploreWorkspace />
    </Suspense>
  );
}
