interface OpenOperatorLogoProps {
  size?: number;
  className?: string;
}

export function OpenOperatorLogo({ size = 40, className }: OpenOperatorLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      fill="none"
      className={className}
      role="img"
      aria-label="OpenOperator logo"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="ool-bg" x1="12" y1="8" x2="116" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#13222d" />
          <stop offset="55%" stopColor="#0b131b" />
          <stop offset="100%" stopColor="#070c12" />
        </linearGradient>
        <linearGradient id="ool-border" x1="16" y1="12" x2="112" y2="116" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" stopOpacity="0.72" />
          <stop offset="50%" stopColor="#10b981" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#34d399" stopOpacity="0.52" />
        </linearGradient>
        <linearGradient id="ool-cart" x1="34" y1="18" x2="94" y2="86" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="100%" stopColor="#1e293b" />
        </linearGradient>
        <linearGradient id="ool-label" x1="42" y1="36" x2="86" y2="70" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id="ool-dock" x1="20" y1="78" x2="108" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#e2e8f0" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#0f172a" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id="ool-slot-glow" x1="32" y1="78" x2="96" y2="78" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" stopOpacity="0" />
          <stop offset="50%" stopColor="#34d399" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#ool-bg)" />
      <rect x="5" y="5" width="118" height="118" rx="27" stroke="url(#ool-border)" strokeWidth="2.4" />
      <circle cx="64" cy="54" r="34" fill="#10b981" fillOpacity="0.12" />

      <path
        d="M35 24C35 20.686 37.686 18 41 18H80.5L93 30.5V82H35V24Z"
        fill="url(#ool-cart)"
        stroke="#94a3b8"
        strokeOpacity="0.58"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <line x1="41" y1="24" x2="77" y2="24" stroke="#94a3b8" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
      <line x1="41" y1="29" x2="82" y2="29" stroke="#94a3b8" strokeOpacity="0.28" strokeWidth="2" strokeLinecap="round" />

      <rect x="42" y="36" width="44" height="32" rx="4" fill="url(#ool-label)" />
      <rect x="42" y="36" width="44" height="32" rx="4" stroke="#d1fae5" strokeOpacity="0.45" strokeWidth="1.2" />
      <path d="M58 44.5L72.5 52L58 59.5V44.5Z" fill="#042f2e" fillOpacity="0.92" />
      <path d="M47.5 62.5H80.5" stroke="#042f2e" strokeOpacity="0.32" strokeWidth="2" strokeLinecap="round" />

      <g fill="#f5b81d" fillOpacity="0.92">
        <rect x="42" y="72.5" width="4" height="6" rx="1" />
        <rect x="49" y="72.5" width="4" height="6" rx="1" />
        <rect x="56" y="72.5" width="4" height="6" rx="1" />
        <rect x="63" y="72.5" width="4" height="6" rx="1" />
        <rect x="70" y="72.5" width="4" height="6" rx="1" />
        <rect x="77" y="72.5" width="4" height="6" rx="1" />
      </g>

      <rect x="20" y="78" width="88" height="30" rx="11" fill="#0f172a" stroke="#64748b" strokeOpacity="0.55" strokeWidth="2.2" />
      <rect x="22" y="80" width="84" height="12" rx="9" fill="url(#ool-dock)" />
      <rect x="30" y="78" width="68" height="3" rx="1.5" fill="url(#ool-slot-glow)" />

      <rect x="46" y="93" width="36" height="4.5" rx="2.25" fill="#34d399" />
      <rect x="44" y="91.5" width="40" height="7.5" rx="3.75" fill="#34d399" fillOpacity="0.22" />
      <circle cx="31" cy="95.25" r="2.2" fill="#94a3b8" fillOpacity="0.6" />
      <circle cx="97" cy="95.25" r="2.2" fill="#94a3b8" fillOpacity="0.6" />
    </svg>
  );
}
