interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = 'h-7 w-7' }: BrandMarkProps) {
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
        rx="5"
        fill="var(--color-surface)"
        stroke="var(--color-ink)"
        strokeWidth="1.75"
      />
      <rect
        x="7"
        y="7"
        width="18"
        height="3.5"
        rx="1"
        fill="var(--color-sunken)"
        stroke="var(--color-ink)"
        strokeWidth="1.4"
      />
      <rect
        x="7"
        y="13"
        width="18"
        height="12"
        rx="1.5"
        fill="var(--color-canvas)"
        stroke="var(--color-ink)"
        strokeWidth="1.4"
      />
      <path
        d="M9.5 19h3l1.6-3.4 2.1 6.2 1.6-2.8H22.5"
        stroke="var(--color-ink)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22.5" cy="8.75" r="1.1" fill="var(--color-up)" />
    </svg>
  );
}
