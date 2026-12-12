import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface DataStateProps {
  readonly icon?: IconName;
  readonly tone?: 'neutral' | 'warn' | 'error';
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}

export function DataState({
  icon = 'blip',
  tone = 'neutral',
  title,
  description,
  action,
}: DataStateProps) {
  return (
    <div className="data-state" data-tone={tone}>
      <div className="data-state-title">
        <Icon
          name={icon}
          size={18}
          style={{
            color:
              tone === 'error'
                ? 'var(--status-emergency)'
                : tone === 'warn'
                  ? 'var(--status-warn)'
                  : 'var(--text-secondary)',
          }}
        />
        <span>{title}</span>
      </div>
      <p className="data-state-body">{description}</p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
