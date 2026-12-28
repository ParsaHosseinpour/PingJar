import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { StatusPill, type MonitorStatus } from '../components/StatusPill';
import { UptimeBar30d } from '../components/UptimeBar30d';
import {
  formatDuration,
  formatLatency,
  formatRelativeTime,
  type DailyUptimeBar,
} from '../lib/uptime';

type OverallStatus = 'operational' | 'partial_outage' | 'major_outage' | 'pending' | 'empty';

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
  { label: string; className: string; kind: 'ok' | 'warn' | 'down' | 'muted' }
> = {
  operational: {
    label: 'All systems operational',
    className: 'border-up bg-up-tint text-up',
    kind: 'ok',
  },
  partial_outage: {
    label: 'Partial outage',
    className: 'border-degraded bg-degraded-tint text-degraded',
    kind: 'warn',
  },
  major_outage: {
    label: 'Major outage',
    className: 'border-down bg-down-tint text-down',
    kind: 'down',
  },
  pending: {
    label: 'Awaiting initial checks',
    className: 'border-ink bg-sunken text-ink',
    kind: 'muted',
  },
  empty: {
    label: 'No public monitors yet',
    className: 'border-ink bg-sunken text-ink',
    kind: 'muted',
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
      <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12">
        <p className="font-mono text-sm text-ink-muted">Loading status page...</p>
      </main>
    );
  }

  if (state === 'not_found') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12">
        <section className="jar-card w-full max-w-md p-6">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7" />
            <span className="font-mono text-xs font-semibold text-ink-muted">HTTP 404</span>
          </div>
          <h1 className="mt-4 text-xl font-bold tracking-tight">Status page not found</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            The status page <code className="font-mono text-xs text-ink">/status/{slug}</code> does
            not exist or is currently disabled.
          </p>
          <Link to="/" className="jar-button mt-6 bg-surface px-4 py-2 text-sm text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to PingJar
          </Link>
        </section>
      </main>
    );
  }

  if (state === 'error' || !data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12">
        <section role="alert" className="jar-card w-full max-w-md p-6">
          <h1 className="text-xl font-bold tracking-tight">Could not load status</h1>
          <p className="mt-2 text-sm text-ink-muted">
            Something interrupted fetching the latest status snapshot. Try refreshing.
          </p>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            className="jar-button mt-5 bg-ink px-4 py-2 text-sm text-surface"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </section>
      </main>
    );
  }

  const banner = BANNER_STYLES[data.overallStatus];

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="mx-auto flex w-full max-w-3xl flex-wrap items-start justify-between gap-4 px-6 pb-4 pt-10">
        <div className="flex items-start gap-3">
          <BrandMark className="mt-0.5 h-9 w-9 shrink-0" />
          <div>
            <h1 className="text-2xl font-bold leading-tight tracking-tight sm:text-3xl">
              {data.title}
            </h1>
            {data.description && (
              <p className="mt-1 text-sm text-ink-muted">{data.description}</p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="jar-button bg-surface px-3.5 py-1.5 text-xs text-ink disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-6 pb-16 pt-2">
        {/* Overall status banner */}
        <section
          role="status"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-[1.5px] px-5 py-4 font-bold shadow-[2px_2px_0_#1c1b18] ${banner.className}`}
        >
          <div className="flex items-center gap-2.5 text-base">
            {banner.kind === 'ok' ? (
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            ) : banner.kind === 'muted' ? (
              <Clock className="h-5 w-5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            )}
            <span>{banner.label}</span>
          </div>
          <span className="font-mono text-xs font-medium opacity-90 tabular-nums">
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
              <article key={monitor.key} className="jar-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold">{monitor.name}</h2>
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

                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-line pt-3 font-mono text-xs text-ink-muted tabular-nums">
                  <span>
                    Latency: <strong className="text-ink">{formatLatency(monitor.lastLatencyMs)}</strong>
                  </span>
                  <span>
                    Last checked:{' '}
                    <strong className="text-ink">{formatRelativeTime(monitor.lastCheckedAt)}</strong>
                  </span>
                </div>
              </article>
            ))
          )}
        </section>

        {/* Recent incidents */}
        <section className="jar-card p-5">
          <h2 className="text-base font-bold">Recent incidents (30 days)</h2>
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
                      <strong className="text-sm font-semibold">{incident.monitorName}</strong>
                    </div>
                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      {formatUtcTimestamp(incident.openedAt)} ·{' '}
                      {formatDuration(incident.openedAt, incident.resolvedAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-ink-muted">{incident.summary}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="border-t border-line bg-sunken/50">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 px-6 py-4 font-mono text-[11px] text-ink-muted">
          <span>Checks run ~every 5 min via GitHub Actions · Actual timestamps shown</span>
          <a
            href="https://github.com/ParsaHosseinpour/PingJar"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-ink underline underline-offset-2"
          >
            Powered by PingJar (AGPL-3.0)
          </a>
        </div>
      </footer>
    </div>
  );
}
