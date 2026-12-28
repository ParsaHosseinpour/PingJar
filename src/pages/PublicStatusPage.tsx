import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { OfflineBanner } from '../components/OfflineBanner';
import { PublicStatusSkeleton } from '../components/Skeleton';
import { StatusPill, type MonitorStatus } from '../components/StatusPill';
import { UptimeBar30d } from '../components/UptimeBar30d';
import {
  formatDuration,
  formatLatency,
  formatRelativeTime,
  type DailyUptimeBar,
} from '../lib/uptime';

type OverallStatus =
  | 'operational'
  | 'degraded'
  | 'partial_outage'
  | 'major_outage'
  | 'pending'
  | 'empty';

interface PublicMonitorDto {
  key: string;
  name: string;
  displayHost: string | null;
  currentStatus: MonitorStatus;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  uptime30dPct: number | null;
  bars30d: DailyUptimeBar[];
}

interface PublicIncidentDto {
  key: string;
  monitorName: string;
  openedAt: string;
  resolvedAt: string | null;
  summary: string;
}

interface PublicStatusDto {
  slug: string;
  title: string;
  description: string;
  overallStatus: OverallStatus;
  generatedAt: string;
  monitors: PublicMonitorDto[];
  incidents: PublicIncidentDto[];
}

const BANNER_STYLES: Record<
  OverallStatus,
  { label: string; dotClass: string; borderClass: string }
> = {
  operational: {
    label: 'All systems operational',
    dotClass: 'bg-up',
    borderClass: 'border-line',
  },
  degraded: {
    label: 'Degraded performance',
    dotClass: 'bg-degraded',
    borderClass: 'border-degraded/50',
  },
  partial_outage: {
    label: 'Partial outage',
    dotClass: 'bg-degraded',
    borderClass: 'border-degraded/50',
  },
  major_outage: {
    label: 'Major outage',
    dotClass: 'bg-down',
    borderClass: 'border-down/50',
  },
  pending: {
    label: 'Awaiting initial checks',
    dotClass: 'bg-paused',
    borderClass: 'border-line',
  },
  empty: {
    label: 'No public monitors yet',
    dotClass: 'bg-paused',
    borderClass: 'border-line',
  },
};

function formatUtcTimestamp(iso: string): string {
  return `${new Date(iso).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

export function PublicStatusPage() {
  const { slug } = useParams<{ slug: string }>();
  const [data, setData] = useState<PublicStatusDto | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading');
  const [refreshing, setRefreshing] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!slug) {
      return { status: 'not_found' as const, dto: null };
    }
    try {
      const response = await fetch(`/api/status?slug=${encodeURIComponent(slug)}`);
      if (response.status === 404) {
        return { status: 'not_found' as const, dto: null };
      }
      if (!response.ok) {
        return { status: 'error' as const, dto: null };
      }
      const dto = (await response.json()) as PublicStatusDto;
      return { status: 'ready' as const, dto };
    } catch {
      return { status: 'error' as const, dto: null };
    }
  }, [slug]);

  useEffect(() => {
    let cancelled = false;
    void fetchStatus().then((result) => {
      if (cancelled) return;
      setData(result.dto);
      setState(result.status);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchStatus]);

  useEffect(() => {
    if (data) {
      document.title = `${data.title} — Status`;
    } else if (state === 'not_found') {
      document.title = 'Status page not found — PingJar';
    }
  }, [data, state]);

  const handleRefresh = async () => {
    setRefreshing(true);
    const result = await fetchStatus();
    setData(result.dto);
    setState(result.status);
    setRefreshing(false);
  };

  if (state === 'loading') {
    return (
      <div className="min-h-screen w-full overflow-x-clip bg-canvas text-ink">
        <PublicStatusSkeleton />
      </div>
    );
  }

  if (state === 'not_found') {
    return (
      <main className="flex min-h-screen w-full items-center justify-center overflow-x-clip bg-canvas px-4 py-12 sm:px-6">
        <section className="jar-card w-full max-w-md min-w-0 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-6 w-6" />
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-ink-subtle">
              HTTP 404
            </span>
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">
            Status page not found
          </h1>
          <p className="mt-2 break-words text-sm leading-relaxed text-ink-muted">
            The status page <code className="break-all font-mono text-xs text-ink">/status/{slug}</code>{' '}
            does not exist or is currently disabled.
          </p>
          <Link to="/" className="jar-btn jar-btn-surface mt-6 px-4 py-2 text-sm">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to PingJar
          </Link>
        </section>
      </main>
    );
  }

  if (state === 'error' || !data) {
    return (
      <main className="flex min-h-screen w-full items-center justify-center overflow-x-clip bg-canvas px-4 py-12 sm:px-6">
        <section role="alert" className="jar-card w-full max-w-md min-w-0 p-5 sm:p-6">
          <h1 className="text-lg font-semibold tracking-tight text-ink">Could not load status</h1>
          <p className="mt-2 text-sm text-ink-muted">
            Something interrupted fetching the latest status snapshot. Try refreshing.
          </p>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="jar-btn jar-btn-primary mt-5 px-4 py-2 text-sm"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </section>
      </main>
    );
  }

  const banner = BANNER_STYLES[data.overallStatus];

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-canvas text-ink">
      <OfflineBanner />
      <header className="mx-auto flex w-full max-w-3xl flex-wrap items-start justify-between gap-4 px-4 pb-4 pt-8 sm:px-6 sm:pt-10">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <BrandMark className="mt-0.5 h-8 w-8 shrink-0" />
          <div className="min-w-0">
            <h1 className="break-words text-2xl font-semibold leading-tight tracking-tight text-ink sm:text-[1.75rem]">
              {data.title}
            </h1>
            {data.description && (
              <p className="mt-1 break-words text-sm text-ink-muted">{data.description}</p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="jar-btn jar-btn-surface shrink-0 whitespace-nowrap px-3 py-1.5 text-xs disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </header>

      <main className="pj-fade-in mx-auto w-full min-w-0 max-w-3xl flex-1 space-y-5 px-4 pb-16 pt-2 sm:px-6">
        {/* Overall status banner */}
        <section
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-[6px] border bg-surface px-4 py-3.5 sm:px-5 ${banner.borderClass}`}
        >
          <div className="flex items-center gap-2.5 text-sm font-semibold text-ink sm:text-[15px]">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${banner.dotClass}`} aria-hidden="true" />
            <span>{banner.label}</span>
          </div>
          <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
            Updated {formatRelativeTime(data.generatedAt)}
          </span>
        </section>

        {/* Monitors */}
        <section aria-label="Services" className="space-y-4">
          {data.monitors.length === 0 ? (
            <div className="jar-card p-6 text-center text-sm text-ink-muted">
              No monitors are currently published on this status page.
            </div>
          ) : (
            data.monitors.map((monitor) => (
              <article key={monitor.key} className="jar-card min-w-0 p-4 sm:p-5">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15px] font-semibold text-ink">{monitor.name}</h2>
                    {monitor.displayHost && (
                      <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                        {monitor.displayHost}
                      </p>
                    )}
                  </div>
                  <StatusPill status={monitor.currentStatus} />
                </div>

                <div className="mt-4">
                  <UptimeBar30d
                    bars={monitor.bars30d}
                    overallUptimePct={monitor.uptime30dPct}
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-line pt-3 font-mono text-[11px] text-ink-muted tabular-nums sm:text-xs">
                  <span>
                    Latency:{' '}
                    <strong className="font-medium text-ink">
                      {formatLatency(monitor.lastLatencyMs)}
                    </strong>
                  </span>
                  <span>
                    Last checked:{' '}
                    <strong className="font-medium text-ink">
                      {formatRelativeTime(monitor.lastCheckedAt)}
                    </strong>
                  </span>
                </div>
              </article>
            ))
          )}
        </section>

        {/* Recent incidents */}
        <section className="jar-card min-w-0 p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-ink">Recent incidents (30 days)</h2>
          {data.incidents.length === 0 ? (
            <p className="mt-2 text-sm text-ink-muted">
              No incidents recorded in the last 30 days.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {data.incidents.map((incident) => (
                <li key={incident.key} className="py-3 first:pt-1 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill
                        status={incident.resolvedAt ? 'up' : 'down'}
                        label={incident.resolvedAt ? 'Resolved' : 'Ongoing'}
                      />
                      <strong className="text-sm font-medium text-ink">
                        {incident.monitorName}
                      </strong>
                    </div>
                    <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
                      {formatUtcTimestamp(incident.openedAt)} ·{' '}
                      {formatDuration(incident.openedAt, incident.resolvedAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 break-words text-sm text-ink-muted">{incident.summary}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-4 font-mono text-[11px] text-ink-subtle sm:px-6">
          <span>Checks run every ~5 minutes · automatic retry</span>
          <a
            href="https://github.com/ParsaHosseinpour/PingJar"
            target="_blank"
            rel="noreferrer"
            className="text-ink underline decoration-line underline-offset-4 transition-colors hover:decoration-ink"
          >
            Powered by PingJar (AGPL-3.0)
          </a>
        </div>
      </footer>
    </div>
  );
}
