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
    <div className="w-full min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] sm:text-xs">
        <span className="text-ink-muted">Last 30 days (UTC)</span>
        <span className="font-semibold text-ink tabular-nums">
          {overallUptimePct !== null ? `${overallUptimePct.toFixed(2)}% uptime` : 'No data yet'}
        </span>
      </div>

      <div
        className="flex w-full min-w-0 items-stretch gap-[2px] sm:gap-[3px]"
        role="group"
        aria-label="30-day daily uptime bar"
      >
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
              className={`h-7 min-w-0 flex-1 appearance-none rounded-[2px] border-0 p-0 transition-opacity duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink sm:h-8 ${BAR_COLOR[bar.state]} ${
                isSelected ? 'opacity-100 ring-1 ring-ink' : 'opacity-90 hover:opacity-100'
              }`}
            />
          );
        })}
      </div>

      <div className="mt-2 flex min-h-[1.15rem] flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[10px] text-ink-subtle sm:text-[11px]">
        {activeBar ? (
          <span className="break-words text-ink tabular-nums">
            {activeBar.day} ·{' '}
            {activeBar.totalChecks > 0
              ? `${activeBar.uptimePct?.toFixed(2)}% (${activeBar.upChecks}/${activeBar.totalChecks} up) · avg ${formatLatency(activeBar.avgLatencyMs)}`
              : 'No checks recorded'}
          </span>
        ) : (
          <>
            <span>30d ago</span>
            <span className="hidden sm:inline">Hover or focus a bar for details</span>
            <span>Today</span>
          </>
        )}
      </div>
    </div>
  );
}
