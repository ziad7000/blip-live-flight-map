import type { SVGProps } from 'react';

export type IconName =
  | 'blip'
  | 'plane'
  | 'compass'
  | 'layers'
  | 'filter'
  | 'search'
  | 'clock'
  | 'activity'
  | 'arrow-up-right'
  | 'cube-3d'
  | 'crosshair'
  | 'list'
  | 'close'
  | 'alert'
  | 'wifi-off'
  | 'play'
  | 'pause'
  | 'reset'
  | 'sun-moon'
  | 'check'
  | 'chevron-right'
  | 'terminal';

interface IconProps extends SVGProps<SVGSVGElement> {
  readonly name: IconName;
  readonly size?: number;
}

/** Single-weight (1.5px stroke) SVG icon set. Zero emoji icons anywhere in Blip. */
export function Icon({ name, size = 18, ...props }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    ...props,
  };

  switch (name) {
    case 'blip':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" strokeOpacity="0.35" />
          <circle cx="12" cy="12" r="5" strokeOpacity="0.65" />
          <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
          <path d="M12 3v3" />
          <g className="blip-sweep-arm">
            <path d="M12 12l5.2-5.2" />
          </g>
        </svg>
      );
    case 'plane':
      return (
        <svg {...common}>
          <path d="M12 2.5l2.2 6.8 6.8 2.7v2l-6.8-1.2-.5 5.4 2.5 1.8v1.5L12 20.5l-4.2 1v-1.5l2.5-1.8-.5-5.4-6.8 1.2v-2l6.8-2.7z" />
        </svg>
      );
    case 'compass':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <polygon points="15.5 8.5 13.8 13.8 8.5 15.5 10.2 10.2 15.5 8.5" />
        </svg>
      );
    case 'layers':
      return (
        <svg {...common}>
          <path d="M12 3l9 4.5-9 4.5-9-4.5z" />
          <path d="M3 12l9 4.5 9-4.5" />
          <path d="M3 16.5L12 21l9-4.5" />
        </svg>
      );
    case 'filter':
      return (
        <svg {...common}>
          <path d="M3 5h18l-7 8v5l-4 2v-7z" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.5 2" />
        </svg>
      );
    case 'activity':
      return (
        <svg {...common}>
          <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
        </svg>
      );
    case 'arrow-up-right':
      return (
        <svg {...common}>
          <path d="M7 17L17 7" />
          <path d="M8 7h9v9" />
        </svg>
      );
    case 'cube-3d':
      return (
        <svg {...common}>
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
          <path d="M12 12l8-4.5" />
          <path d="M12 12v9" />
          <path d="M12 12L4 7.5" />
        </svg>
      );
    case 'crosshair':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="7" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
        </svg>
      );
    case 'list':
      return (
        <svg {...common}>
          <path d="M8 6h13M8 12h13M8 18h13" />
          <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
          <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'close':
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...common}>
          <path d="M12 3l9.5 17h-19z" />
          <path d="M12 10v4" />
          <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'wifi-off':
      return (
        <svg {...common}>
          <path d="M2 2l20 20" />
          <path d="M8.5 16.5a5 5 0 017 0" />
          <path d="M5 12.6a10 10 0 015.2-2.4" />
          <path d="M15.8 10.7a10 10 0 013.2 1.9" />
          <circle cx="12" cy="19.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'play':
      return (
        <svg {...common}>
          <polygon points="7 5 19 12 7 19 7 5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...common}>
          <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
          <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'reset':
      return (
        <svg {...common}>
          <path d="M3 12a9 9 0 103-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      );
    case 'sun-moon':
      return (
        <svg {...common}>
          <path d="M12 3a9 9 0 109 9 7 7 0 01-9-9z" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      );
    case 'chevron-right':
      return (
        <svg {...common}>
          <path d="M9 6l6 6-6 6" />
        </svg>
      );
    case 'terminal':
      return (
        <svg {...common}>
          <path d="M4 17l6-5-6-5" />
          <path d="M12 19h8" />
        </svg>
      );
  }
}
