// Íconos en línea de los portales, equivalentes a los Material Symbols del diseño.
type IconProps = { className?: string };

const base = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export { StorefrontIcon } from "../landing/icons";

export const MedalIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="9" r="6" />
    <path d="m8.5 14-1.5 7 5-2.5 5 2.5-1.5-7" />
    <path d="m12 6.2.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3.9-1.8Z" />
  </svg>
);

export const GiftIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M4 12h16v8H4zM3 8h18v4H3zM12 8v12" />
    <path d="M12 8C9.5 8 7.5 7 7.5 5.2 7.5 3 11 3 12 8c1-5 4.5-5 4.5-2.8C16.5 7 14.5 8 12 8Z" />
  </svg>
);

export const CouponIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M3 7h18v3.5a1.5 1.5 0 0 0 0 3V17H3v-3.5a1.5 1.5 0 0 0 0-3Z" />
    <path d="M14 7v2m0 2v2m0 2v2" />
  </svg>
);

export const LockIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="5" y="10" width="14" height="11" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </svg>
);

export const RefreshIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M20 11a8 8 0 1 0-2.3 6.3" />
    <path d="M20 5v6h-6" />
  </svg>
);

export const PinIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </svg>
);

export const ChatIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M4 4h12v9H8l-4 3.5V4Z" />
    <path d="M19 8h1v12l-3.5-3H9" />
  </svg>
);

export const LogoutIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M10 4H5v16h5" />
    <path d="M14 8l4 4-4 4M9 12h9" />
  </svg>
);

export { CheckIcon, ReceiptIcon } from "../landing/icons";

export const ChartIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M8.5 16v-4M12 16V8M15.5 16v-2" />
  </svg>
);

export const TagIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M4 4h8l8 8-8 8-8-8V4Z" />
    <circle cx="8.5" cy="8.5" r="1.2" />
  </svg>
);

export const HelpIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 16.8v.1" />
  </svg>
);

export const ClockIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const HeadsetIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
    <rect x="3.5" y="13" width="4" height="6" rx="1.5" />
    <rect x="16.5" y="13" width="4" height="6" rx="1.5" />
    <path d="M18.5 19c0 1.5-2 2-4.5 2" />
  </svg>
);

export const UploadIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M12 15V4M8 8l4-4 4 4M5 15v4h14v-4" />
  </svg>
);

export const BellIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z" />
    <path d="M10 21h4" />
  </svg>
);

export const BuildingIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M4 20V5h9v15M13 10h7v10M3 20h18" />
    <path d="M7 9h3M7 13h3M16 14h1" />
  </svg>
);

export const ReportIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M6 3h8l4 4v14H6V3Z" />
    <path d="M14 3v4h4M9 13h6M9 17h4" />
  </svg>
);

export const KeyIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="7.5" cy="12" r="4" />
    <path d="M11.5 12H21M17.5 12v3.5M21 12v2.5" />
  </svg>
);
export const ChevronRightIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="m9 5 7 7-7 7" />
  </svg>
);
export const ArrowLeftIcon = ({ className }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M20 12H4m7-7-7 7 7 7" />
  </svg>
);
