'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from '@/components/ui/Icon';
import { StatusPill, type ConnectionMode } from '@/components/ui/StatusPill';

interface SiteHeaderProps {
  readonly connectionMode?: ConnectionMode;
  readonly activeSource?: string;
  readonly degraded?: boolean;
  readonly demoMode?: boolean;
  readonly statusDetail?: string;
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
}: SiteHeaderProps) {
  const pathname = usePathname();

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

      <nav className="site-nav" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const isCurrent =
            item.href === '/'
              ? pathname === '/'
              : item.href.startsWith('/airport')
                ? pathname.startsWith('/airport')
                : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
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
        />
      </div>
    </header>
  );
}
