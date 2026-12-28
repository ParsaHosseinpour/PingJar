export type MonitorStatus = 'up' | 'degraded' | 'down' | 'paused' | 'unknown';

interface StatusStyle {
  label: string;
  textClass: string;
  dotClass: string;
  borderClass: string;
}

const STATUS_STYLES: Record<MonitorStatus, StatusStyle> = {
  up: {
    label: 'Operational',
    textClass: 'text-up-ink',
    dotClass: 'bg-up',
    borderClass: 'border-line',
  },
  degraded: {
    label: 'Degraded',
    textClass: 'text-degraded-ink',
    dotClass: 'bg-degraded',
    borderClass: 'border-degraded/40',
  },
  down: {
    label: 'Down',
    textClass: 'text-down-ink',
    dotClass: 'bg-down',
    borderClass: 'border-down/40',
  },
  paused: {
    label: 'Paused',
    textClass: 'text-ink-muted',
    dotClass: 'bg-paused',
    borderClass: 'border-line',
  },
  unknown: {
    label: 'Pending',
    textClass: 'text-ink-muted',
    dotClass: 'bg-paused',
    borderClass: 'border-line',
  },
};

interface StatusPillProps {
  status: MonitorStatus;
  label?: string;
}

export function StatusPill({ status, label }: StatusPillProps) {
  const style = STATUS_STYLES[status];

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[4px] border bg-surface px-2 py-0.5 font-mono text-[11px] font-medium ${style.borderClass} ${style.textClass}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dotClass}`} aria-hidden="true" />
      {label ?? style.label}
    </span>
  );
}
