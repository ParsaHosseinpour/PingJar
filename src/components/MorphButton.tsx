import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type MorphPhase = 'idle' | 'loading' | 'success' | 'error';

interface MorphButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  phase: MorphPhase;
  idleLabel: string;
  loadingLabel?: string;
  successLabel?: string;
  errorLabel?: string;
  icon?: ReactNode;
  variant?: 'primary' | 'surface' | 'quiet';
  size?: 'sm' | 'md';
}

/**
 * Action button that smoothly morphs between idle, inline spinner progress,
 * and a brief settled checkmark state.
 */
export function MorphButton({
  phase,
  idleLabel,
  loadingLabel,
  successLabel,
  errorLabel,
  icon,
  variant = 'primary',
  size = 'md',
  className = '',
  disabled,
  ...rest
}: MorphButtonProps) {
  const isBusy = phase === 'loading';
  const label =
    phase === 'loading'
      ? (loadingLabel ?? idleLabel)
      : phase === 'success'
        ? (successLabel ?? idleLabel)
        : phase === 'error'
          ? (errorLabel ?? idleLabel)
          : idleLabel;

  const variantClasses =
    variant === 'primary'
      ? 'jar-btn jar-btn-primary'
      : variant === 'surface'
        ? 'jar-btn jar-btn-surface'
        : 'inline-flex items-center gap-1.5 font-mono text-xs font-medium text-ink underline decoration-ink/35 underline-offset-4 transition hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

  const sizeClasses =
    variant === 'quiet'
      ? ''
      : size === 'sm'
        ? 'px-3 py-1.5 text-xs'
        : 'px-4 py-2 text-sm';

  return (
    <button
      {...rest}
      disabled={disabled || isBusy}
      aria-busy={isBusy}
      className={`${variantClasses} ${sizeClasses} whitespace-nowrap disabled:opacity-55 ${className}`}
    >
      <span className="inline-flex items-center justify-center">
        {phase === 'loading' ? (
          <span
            aria-hidden="true"
            className="h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent"
          />
        ) : phase === 'success' ? (
          <svg
            viewBox="0 0 16 16"
            className="h-3.5 w-3.5"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3.2 8.4L6.4 11.6L12.8 4.8"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="pj-check-path"
            />
          </svg>
        ) : (
          icon ?? null
        )}
      </span>
      <span className="pj-fade-in" key={phase}>
        {label}
      </span>
    </button>
  );
}
