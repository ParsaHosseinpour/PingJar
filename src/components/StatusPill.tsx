export type MonitorStatus = 'up' | 'degraded' | 'down' | 'paused' | 'unknown';

interface StatusStyle {
  label: string;
  bgClass: string;
  textClass: string;
  dotClass: string;
}

const STATUS_STYLES: Record<MonitorStatus, StatusStyle> = {
  up: {
    label: 'Operational',
    bgClass: 'bg-up-tint',
    textClass: 'text-up',
    dotClass: 'bg-up',
  },
  degraded: {
    label: 'Degraded',
    bgClass: 'bg-degraded-tint',
    textClass: 'text-degraded',
    dotClass: 'bg-degraded',
  },
  down: {
    label: 'Down',
    bgClass: 'bg-down-tint',
    textClass: 'text-down',
    dotClass: 'bg-down',
  },
  paused: {
    label: 'Paused',
    bgClass: 'bg-paused-tint',
    textClass: 'text-paused',
    dotClass: 'bg-paused',
  },
  unknown: {
    label: 'Pending',
    bgClass: 'bg-paused-tint',
    textClass: 'text-paused',
    dotClass: 'bg-paused',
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
      className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-ink px-2.5 py-0.5 font-mono text-xs font-medium ${style.bgClass} ${style.textClass}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dotClass}`} aria-hidden="true" />
      {label ?? style.label}
    </span>
  );
}
