'use client';

import { useEffect, type ReactNode } from 'react';
import { Icon } from './Icon';

interface SheetProps {
  readonly title: string;
  readonly titleNode?: ReactNode;
  readonly subtitle?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly className?: string;
  readonly presenceState?: 'entering' | 'open' | 'exiting';
}

export function Sheet({
  title,
  titleNode,
  subtitle,
  onClose,
  children,
  className,
  presenceState = 'open',
}: SheetProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <aside
      className={className ? `sheet-panel ${className}` : 'sheet-panel'}
      data-state={presenceState}
      role="region"
      aria-label={title}
    >
      <div className="sheet-header">
        <div style={{ minWidth: 0 }}>
          <h3 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {titleNode ?? title}
          </h3>
          {subtitle ? (
            <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
              {subtitle}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onClose}
          aria-label="Close panel"
          style={{ minWidth: 44, padding: 0 }}
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="sheet-body">{children}</div>
    </aside>
  );
}
