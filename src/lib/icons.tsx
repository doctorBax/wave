import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function props(p: IconProps): IconProps {
  return {
    width: 24,
    height: 24,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: false,
    ...p,
  };
}

export function WaveMark(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)} viewBox="0 0 28 24" strokeWidth={2.4}>
      <path d="M2.5 12.5c2.6-4.4 5.2-4.4 7.7 0s5.2 4.4 7.7 0 5.2-4.4 7.6 0" />
    </svg>
  );
}

export function PowerIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M12 3.5v7.5" />
      <path d="M7.2 6.6a7.6 7.6 0 1 0 9.6 0" />
    </svg>
  );
}

export function HomeIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M4 10.7 12 4.3l8 6.4V19a1.3 1.3 0 0 1-1.3 1.3h-4.2v-5.8H9.5v5.8H5.3A1.3 1.3 0 0 1 4 19z" />
    </svg>
  );
}

export function ServersIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <rect x="3.5" y="4.5" width="17" height="6.2" rx="2.2" />
      <rect x="3.5" y="13.3" width="17" height="6.2" rx="2.2" />
      <path d="M7 7.6h.01M7 16.4h.01" strokeWidth={2.6} />
    </svg>
  );
}

export function SettingsIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M4 7.5h8.2M17 7.5h3M4 16.5h3M11.8 16.5H20" />
      <circle cx="14.6" cy="7.5" r="2.3" />
      <circle cx="9.4" cy="16.5" r="2.3" />
    </svg>
  );
}

export function PlusIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function RefreshIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M19.5 8.5A8 8 0 0 0 5.6 7.2L4 9" />
      <path d="M4 4.2V9h4.8" />
      <path d="M4.5 15.5a8 8 0 0 0 13.9 1.3L20 15" />
      <path d="M20 19.8V15h-4.8" />
    </svg>
  );
}

export function TrashIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V5.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="M6.5 7l.8 11.2a1.6 1.6 0 0 0 1.6 1.5h6.2a1.6 1.6 0 0 0 1.6-1.5L17.5 7" />
      <path d="M10.2 11v5M13.8 11v5" />
    </svg>
  );
}

export function CheckIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)} strokeWidth={2.2}>
      <path d="m5 12.5 4.4 4.4L19 7.4" />
    </svg>
  );
}

export function ChevronRightIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)} strokeWidth={2}>
      <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
    </svg>
  );
}

export function CloseIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function ExternalIcon(p: IconProps): React.JSX.Element {
  return (
    <svg {...props(p)}>
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18.5 14v4.2a1.8 1.8 0 0 1-1.8 1.8H6.3a1.8 1.8 0 0 1-1.8-1.8V7.8A1.8 1.8 0 0 1 6.3 6H11" />
    </svg>
  );
}
