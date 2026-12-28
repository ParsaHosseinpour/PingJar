import { useState } from 'react';
import type { BucketState, DailyUptimeBar } from '../lib/uptime';
import { formatLatency } from '../lib/uptime';

const BAR_COLOR: Record<BucketState, string> = {
  up: 'bg-up',
  degraded: 'bg-degraded',
  down: 'bg-down',
  empty: 'bg-sunken',
};

interface UptimeBar30dProps {
  bars: readonly DailyUptimeBar[];
  overallUptimePct: number | null;
}

export function UptimeBar30d({ bars, overallUptimePct }: UptimeBar30dProps) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const activeBar = selectedDay ? bars.find((bar) => bar.day === selectedDay) ?? null : null;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
        <span className="text-ink-muted">Last 30 days (UTC)</span>
        <span className="font-semibold text-ink tabular-nums">
          {overallUptimePct !== null ? `${overallUptimePct.toFixed(2)}% uptime` : 'No data yet'}
        </span>
      </div>

      <div className="grid grid-cols-30 gap-1" role="group" aria-label="30-day daily uptime bar">
        {bars.map((bar) => {
          const isSelected = activeBar?.day === bar.day;
          const label =
            bar.totalChecks > 0
              ? `${bar.day}: ${bar.uptimePct?.toFixed(2)}% uptime (${bar.upChecks}/${bar.totalChecks} up), avg latency ${formatLatency(bar.avgLatencyMs)}`
              : `${bar.day}: no checks recorded`;

          return (
            <button
              key={bar.day}
              type="button"
              onMouseEnter={() => setSelectedDay(bar.day)}
              onFocus={() => setSelectedDay(bar.day)}
              onMouseLeave={() => setSelectedDay(null)}
              onBlur={() => setSelectedDay(null)}
              aria-label={label}
              className={`h-8 rounded-[3px] border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ink ${BAR_COLOR[bar.state]} ${
                isSelected ? 'border-ink ring-1 ring-ink' : 'border-ink/20'
              }`}
            />
          );
        })}
      </div>

      <div className="mt-2 flex min-h-[1.25rem] flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink-muted">
        {activeBar ? (
          <span className="text-ink tabular-nums">
            {activeBar.day} ·{' '}
            {activeBar.totalChecks > 0
              ? `${activeBar.uptimePct?.toFixed(2)}% (${activeBar.upChecks}/${activeBar.totalChecks} up) · avg ${formatLatency(activeBar.avgLatencyMs)}`
              : 'No checks recorded'}
          </span>
        ) : (
          <>
            <span>30d ago</span>
            <span>Hover or focus a bar for details</span>
            <span>Today</span>
          </>
        )}
      </div>
    </div>
  );
}
