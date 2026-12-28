import { useState } from 'react';

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}

/**
 * Hardware-inspired rectangular rocker toggle with subtle squash-and-settle motion.
 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  id,
}: ToggleSwitchProps) {
  const [pulseKey, setPulseKey] = useState(0);

  const handleToggle = () => {
    if (disabled) return;
    setPulseKey((prev) => prev + 1);
    onChange(!checked);
  };

  return (
    <div className="flex items-start justify-between gap-3">
      <label
        htmlFor={id}
        onClick={handleToggle}
        className={`min-w-0 cursor-pointer select-none ${disabled ? 'opacity-55' : ''}`}
      >
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description && (
          <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">
            {description}
          </span>
        )}
      </label>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={handleToggle}
        className={`relative mt-0.5 inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-[4px] border p-[2px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-55 ${
          checked
            ? 'border-ink bg-ink'
            : 'border-line bg-sunken hover:border-ink'
        }`}
      >
        <span
          key={pulseKey}
          aria-hidden="true"
          className={`h-[16px] w-[16px] rounded-[2px] ${
            checked ? 'bg-surface' : 'bg-ink'
          } ${pulseKey > 0 ? 'pj-thumb-squash' : ''}`}
          style={{
            transform: checked ? 'translateX(18px)' : 'translateX(0)',
            transition: 'transform 200ms var(--ease-glide)',
          }}
        />
      </button>
    </div>
  );
}
