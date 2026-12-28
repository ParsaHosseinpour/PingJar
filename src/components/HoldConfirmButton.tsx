import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Trash2 } from 'lucide-react';

interface HoldConfirmButtonProps {
  onConfirm: () => void;
  label?: string;
  holdingLabel?: string;
  ariaLabel: string;
  holdDurationMs?: number;
  disabled?: boolean;
  compact?: boolean;
}

/**
 * Press-and-hold destructive button (~900ms fill progress) to prevent accidental deletes.
 * Supports pointer (mouse/touch) and keyboard hold (Space / Enter).
 */
export function HoldConfirmButton({
  onConfirm,
  label = 'Hold to delete',
  holdingLabel = 'Keep holding…',
  ariaLabel,
  holdDurationMs = 900,
  disabled = false,
  compact = false,
}: HoldConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);
  const confirmedRef = useRef(false);

  const cancelHold = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
  }, []);

  const startHold = useCallback(() => {
    if (disabled || holding) return;
    confirmedRef.current = false;
    setHolding(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      confirmedRef.current = true;
      setHolding(false);
      onConfirm();
    }, holdDurationMs);
  }, [disabled, holding, holdDurationMs, onConfirm]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
      event.preventDefault();
      startHold();
    }
  };

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      cancelHold();
    }
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`${ariaLabel} (hold to confirm)`}
      title="Hold for ~1 second to confirm deletion"
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        startHold();
      }}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={cancelHold}
      className={`relative inline-flex select-none items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap rounded-[5px] border bg-surface font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-50 ${
        holding
          ? 'border-down text-down-ink'
          : 'border-line text-down-ink hover:border-down/70'
      } ${compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 origin-left bg-down/15"
        style={{
          transform: holding ? 'scaleX(1)' : 'scaleX(0)',
          transition: holding
            ? `transform ${holdDurationMs}ms linear`
            : 'transform 140ms var(--ease-settle)',
        }}
      />
      <Trash2 className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="relative z-10">{holding ? holdingLabel : label}</span>
    </button>
  );
}
