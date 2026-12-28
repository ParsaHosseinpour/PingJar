import type { BucketState, MiniBucket24h } from '../lib/uptime';

const BUCKET_COLOR: Record<BucketState, string> = {
  up: 'bg-up',
  degraded: 'bg-degraded',
  down: 'bg-down',
  empty: 'bg-sunken',
};

interface MiniBar24hProps {
  buckets: readonly MiniBucket24h[];
}

export function MiniBar24h({ buckets }: MiniBar24hProps) {
  return (
    <div>
      <div
        className="grid grid-cols-24 gap-[2px]"
        role="img"
        aria-label="Last 24 hours hourly status"
      >
        {buckets.map((bucket) => {
          const title =
            bucket.totalChecks > 0
              ? `${bucket.label} — ${bucket.uptimePct}% (${bucket.upChecks}/${bucket.totalChecks} up)`
              : `${bucket.label} — no checks`;
          return (
            <span
              key={bucket.startIso}
              title={title}
              className={`h-4 rounded-[2px] border border-ink/15 ${BUCKET_COLOR[bucket.state]}`}
            />
          );
        })}
      </div>
      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-ink-muted">
        <span>24h ago</span>
        <span>Now</span>
      </div>
    </div>
  );
}
