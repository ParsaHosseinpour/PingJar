interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = 'h-8 w-8' }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="7"
        fill="#FFFDF9"
        stroke="#1C1B18"
        strokeWidth="2.25"
      />
      <rect
        x="10"
        y="6.5"
        width="12"
        height="3.2"
        rx="1.2"
        fill="#ECE7DC"
        stroke="#1C1B18"
        strokeWidth="1.75"
      />
      <rect
        x="8.5"
        y="10.2"
        width="15"
        height="15"
        rx="3.5"
        fill="#DCFCE7"
        stroke="#1C1B18"
        strokeWidth="1.85"
      />
      <path
        d="M11 18h2.6l1.7-3.8 2.2 6.8 1.6-3h2.1"
        stroke="#15803D"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
