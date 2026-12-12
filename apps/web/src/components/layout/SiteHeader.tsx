'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { StatusPill, type ConnectionMode } from '@/components/ui/StatusPill';
import { useLiveStore } from '@/features/live/live-store';

interface SiteHeaderProps {
  readonly connectionMode?: ConnectionMode;
  readonly activeSource?: string;
  readonly degraded?: boolean;
  readonly demoMode?: boolean;
  readonly statusDetail?: string;
  readonly pulseKey?: number;
}

const NAV_ITEMS = [
  { href: '/', label: 'Overview' },
  { href: '/explore', label: 'Explorer' },
  { href: '/airport/IST', label: 'Airports' },
  { href: '/status', label: 'Status' },
];

export function SiteHeader({
  connectionMode = 'connecting',
  activeSource,
  degraded,
  demoMode,
  statusDetail,
  pulseKey,
}: SiteHeaderProps) {
  const pathname = usePathname();
  const storeRevision = useLiveStore((s) => s.aircraftRevision);
  const effectivePulseKey = pulseKey ?? storeRevision;

  const navRef = useRef<HTMLElement | null>(null);
  const linkRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const [indicator, setIndicator] = useState<{ x: number; width: number } | null>(null);

  const activeIndex = NAV_ITEMS.findIndex((item) =>
    item.href === '/'
      ? pathname === '/'
      : item.href.startsWith('/airport')
        ? pathname.startsWith('/airport')
        : pathname.startsWith(item.href),
  );

  const measureIndicator = useCallback(() => {
    const navEl = navRef.current;
    const activeEl = activeIndex >= 0 ? linkRefs.current[activeIndex] : null;
    if (!navEl || !activeEl) {
      setIndicator(null);
      return;
    }
    setIndicator({
      x: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
    });
  }, [activeIndex]);

  useLayoutEffect(() => {
    measureIndicator();
  }, [measureIndicator]);

  useEffect(() => {
    window.addEventListener('resize', measureIndicator);
    return () => window.removeEventListener('resize', measureIndicator);
  }, [measureIndicator]);

  return (
    <header className="site-header">
      <Link href="/" className="site-brand">
        <span className="brand-blip" aria-hidden="true">
          <Icon name="blip" size={24} />
        </span>
        <span className="brand-text">
          <span className="brand-name">Blip</span>
          <span className="sr-only"> </span>
          <span className="brand-byline">by Ziad Islam</span>
        </span>
      </Link>

      <nav ref={navRef} className="site-nav" aria-label="Primary navigation">
        {indicator ? (
          <span
            className="nav-active-pill"
            aria-hidden="true"
            style={{
              width: indicator.width,
              transform: `translate3d(${indicator.x}px, 0, 0)`,
            }}
          />
        ) : null}
        {NAV_ITEMS.map((item, idx) => {
          const isCurrent = idx === activeIndex;
          return (
            <Link
              key={item.href}
              ref={(el) => {
                linkRefs.current[idx] = el;
              }}
              href={item.href}
              className="nav-link"
              aria-current={isCurrent ? 'page' : undefined}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="header-right">
        <StatusPill
          mode={connectionMode}
          activeSource={activeSource}
          degraded={degraded}
          demoMode={demoMode}
          detail={statusDetail}
          pulseKey={effectivePulseKey}
        />
      </div>
    </header>
  );
}
