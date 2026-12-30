import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { HoldConfirmButton } from '../components/HoldConfirmButton';
import { MiniBar24h } from '../components/MiniBar24h';
import { MonitorFormModal } from '../components/MonitorFormModal';
import { MorphButton, type MorphPhase } from '../components/MorphButton';
import { DashboardSkeleton } from '../components/Skeleton';
import { StatusPill } from '../components/StatusPill';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import type { IncidentRecord, MonitorCheckRecord, MonitorRecord } from '../lib/types';
import {
  buildLast24hBuckets,
  formatDuration,
  formatLatency,
  formatRelativeTime,
  getSslExpiryInfo,
  sanitizeDisplayHost,
} from '../lib/uptime';
import type { MonitorFormValues } from '../lib/validation';

function computeOrigin(event: MouseEvent<HTMLButtonElement>): string {
  const rect = event.currentTarget.getBoundingClientRect();
  const x = Math.round(((rect.left + rect.width / 2) / Math.max(window.innerWidth, 1)) * 100);
  const y = Math.round(((rect.top + rect.height / 2) / Math.max(window.innerHeight, 1)) * 100);
  return `${x}% ${y}%`;
}

export function DashboardPage() {
  const { user, session } = useAuth();
  const [monitors, setMonitors] = useState<MonitorRecord[]>([]);
  const [recentChecks, setRecentChecks] = useState<
    Array<Pick<MonitorCheckRecord, 'monitor_id' | 'checked_at' | 'is_up'>>
  >([]);
  const [openIncidents, setOpenIncidents] = useState<IncidentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [triggerOrigin, setTriggerOrigin] = useState('center center');
  const [editingMonitor, setEditingMonitor] = useState<MonitorRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkFeedback, setCheckFeedback] = useState<
    Record<string, { phase: MorphPhase; message: string | null }>
  >({});

  const fetchData = useCallback(async () => {
    if (!supabase || !user) return null;
    const client = supabase;
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [monitorsRes, incidentsRes] = await Promise.all([
      client.from('monitors').select('*').order('created_at', { ascending: false }),
      client
        .from('incidents')
        .select('*')
        .is('resolved_at', null)
        .order('opened_at', { ascending: false }),
    ]);

    const monitorRows = monitorsRes.error ? [] : ((monitorsRes.data ?? []) as MonitorRecord[]);
    // Fetch per monitor (descending) so 4+ monitors never hit PostgREST's 1,000-row cap
    // and silently lose the newest checks on their 24h mini-bars.
    const perMonitorResults = await Promise.all(
      monitorRows.map((monitor) =>
        client
          .from('monitor_checks')
          .select('monitor_id, checked_at, is_up')
          .eq('monitor_id', monitor.id)
          .gte('checked_at', since24h)
          .order('checked_at', { ascending: false })
          .limit(400),
      ),
    );

    const mergedChecks: Array<Pick<MonitorCheckRecord, 'monitor_id' | 'checked_at' | 'is_up'>> = [];
    for (const res of perMonitorResults) {
      if (!res.error && res.data) {
        mergedChecks.push(
          ...(res.data as Array<Pick<MonitorCheckRecord, 'monitor_id' | 'checked_at' | 'is_up'>>),
        );
      }
    }

    return { monitorsRes, checksData: mergedChecks, incidentsRes };
  }, [user]);

  const applyData = useCallback(
    (payload: NonNullable<Awaited<ReturnType<typeof fetchData>>>) => {
      if (payload.monitorsRes.error) {
        setError(payload.monitorsRes.error.message);
      } else {
        setError(null);
        setMonitors((payload.monitorsRes.data ?? []) as MonitorRecord[]);
      }
      setRecentChecks(payload.checksData);
      if (!payload.incidentsRes.error) {
        setOpenIncidents((payload.incidentsRes.data ?? []) as IncidentRecord[]);
      }
      setLoading(false);
    },
    [],
  );

  const loadData = useCallback(async () => {
    const payload = await fetchData();
    if (payload) applyData(payload);
  }, [fetchData, applyData]);

  useEffect(() => {
    let cancelled = false;
    void fetchData().then((payload) => {
      if (!cancelled && payload) applyData(payload);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchData, applyData]);

  const checksByMonitor = useMemo(() => {
    const map = new Map<string, Array<Pick<MonitorCheckRecord, 'checked_at' | 'is_up'>>>();
    for (const check of recentChecks) {
      const list = map.get(check.monitor_id) ?? [];
      list.push(check);
      map.set(check.monitor_id, list);
    }
    return map;
  }, [recentChecks]);

  const monitorById = useMemo(
    () => new Map(monitors.map((monitor) => [monitor.id, monitor])),
    [monitors],
  );

  const summary = useMemo(() => {
    const up = monitors.filter((m) => m.current_status === 'up').length;
    const degraded = monitors.filter((m) => m.current_status === 'degraded').length;
    const down = monitors.filter((m) => m.current_status === 'down').length;
    return {
      total: monitors.length,
      up,
      degraded,
      down,
      openIncidents: openIncidents.length,
    };
  }, [monitors, openIncidents]);

  const openModal = (monitor: MonitorRecord | null, event: MouseEvent<HTMLButtonElement>) => {
    setTriggerOrigin(computeOrigin(event));
    setEditingMonitor(monitor);
    setModalOpen(true);
  };

  const handleSaveMonitor = async (values: MonitorFormValues, editingId: string | null) => {
    if (!supabase || !user) return;
    if (editingId) {
      const { error: updateError } = await supabase
        .from('monitors')
        .update({
          name: values.name,
          url: values.url,
          expected_status: values.expected_status,
          expected_keyword: values.expected_keyword,
          timeout_ms: values.timeout_ms,
          is_public: values.is_public,
          show_url_publicly: values.show_url_publicly,
          is_paused: values.is_paused,
        })
        .eq('id', editingId);
      if (updateError) throw new Error(updateError.message);
    } else {
      const { error: insertError } = await supabase.from('monitors').insert({
        user_id: user.id,
        name: values.name,
        url: values.url,
        expected_status: values.expected_status,
        expected_keyword: values.expected_keyword,
        timeout_ms: values.timeout_ms,
        is_public: values.is_public,
        show_url_publicly: values.show_url_publicly,
        is_paused: false,
      });
      if (insertError) throw new Error(insertError.message);
    }
    await loadData();
  };

  const handleTogglePause = async (monitor: MonitorRecord) => {
    if (!supabase) return;
    setBusyId(monitor.id);
    setError(null);
    const { error: updateError } = await supabase
      .from('monitors')
      .update({ is_paused: !monitor.is_paused })
      .eq('id', monitor.id);
    setBusyId(null);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    await loadData();
  };

  const handleDelete = async (monitor: MonitorRecord) => {
    if (!supabase) return;
    setBusyId(monitor.id);
    setError(null);
    const { error: deleteError } = await supabase.from('monitors').delete().eq('id', monitor.id);
    setBusyId(null);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    await loadData();
  };

  const handleCheckNow = async (monitor: MonitorRecord) => {
    if (!session?.access_token) {
      setCheckFeedback((prev) => ({
        ...prev,
        [monitor.id]: { phase: 'error', message: 'Sign in again to run a check.' },
      }));
      return;
    }

    setCheckFeedback((prev) => ({
      ...prev,
      [monitor.id]: { phase: 'loading', message: null },
    }));

    try {
      const response = await fetch('/api/monitors/check-now', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ monitorId: monitor.id }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        isUp?: boolean;
        nextStatus?: MonitorRecord['current_status'];
        latencyMs?: number | null;
        error?: string | null;
      };

      if (response.ok && data.ok) {
        const latencyNote =
          typeof data.latencyMs === 'number' ? ` · ${Math.round(data.latencyMs)} ms` : '';
        const message = data.isUp
          ? `Up${latencyNote}`
          : data.nextStatus === 'degraded'
            ? `${data.error ?? 'Check failed'} · warning (1/2)`
            : data.error ?? 'Check reported down.';
        setCheckFeedback((prev) => ({
          ...prev,
          [monitor.id]: {
            phase: 'success',
            message,
          },
        }));
        await loadData();
      } else {
        setCheckFeedback((prev) => ({
          ...prev,
          [monitor.id]: {
            phase: 'error',
            message: data.error ?? 'Could not run check right now.',
          },
        }));
      }
    } catch {
      setCheckFeedback((prev) => ({
        ...prev,
        [monitor.id]: { phase: 'error', message: 'Offline or unable to reach server.' },
      }));
    }
  };

  return (
    <AppShell>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-ink">Monitors</h1>
        {(loading || monitors.length > 0) && (
          <button
            type="button"
            onClick={(e) => openModal(null, e)}
            className="jar-btn jar-btn-primary whitespace-nowrap px-3.5 py-2 text-sm"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add monitor
          </button>
        )}
      </div>

      {/* Summary strip */}
      <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Summary">
        {[
          { label: 'Total', value: summary.total, tone: 'text-ink', note: null as string | null },
          {
            label: 'Operational',
            value: summary.up,
            tone: summary.up > 0 ? 'text-up-ink' : 'text-ink',
            note: summary.degraded > 0 ? `${summary.degraded} degraded` : null,
          },
          { label: 'Down', value: summary.down, tone: summary.down > 0 ? 'text-down-ink' : 'text-ink', note: null },
          {
            label: 'Open incidents',
            value: summary.openIncidents,
            tone: summary.openIncidents > 0 ? 'text-down-ink' : 'text-ink',
            note: null,
          },
        ].map((stat) => (
          <div key={stat.label} className="jar-card min-w-0 px-4 py-3">
            <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-ink-subtle">
              {stat.label}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <p className={`font-mono text-2xl font-semibold tabular-nums ${stat.tone}`}>
                {stat.value}
              </p>
              {stat.note && (
                <span className="font-mono text-[10px] font-medium text-degraded-ink tabular-nums">
                  {stat.note}
                </span>
              )}
            </div>
          </div>
        ))}
      </section>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-[5px] border border-down/40 bg-down-tint px-4 py-3 text-sm text-down-ink"
        >
          {error}
        </div>
      )}

      {/* Active incidents banner */}
      {openIncidents.length > 0 && (
        <section
          role="alert"
          className="mt-6 rounded-[6px] border border-down/40 bg-down-tint p-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-down-ink">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {openIncidents.length} active {openIncidents.length === 1 ? 'incident' : 'incidents'}
            </span>
          </div>
          <ul className="mt-2 space-y-1.5 text-sm">
            {openIncidents.map((incident) => {
              const target = monitorById.get(incident.monitor_id);
              return (
                <li
                  key={incident.id}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="min-w-0 break-words text-ink">
                    <strong className="font-medium">{target?.name ?? 'Monitor'}</strong> —{' '}
                    {incident.summary}{' '}
                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      (open {formatDuration(incident.opened_at, null)})
                    </span>
                  </span>
                  <Link
                    to={`/monitors/${incident.monitor_id}`}
                    className="shrink-0 font-mono text-xs font-medium text-down-ink underline underline-offset-2"
                  >
                    Inspect
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Monitors list */}
      <section className="mt-6 min-w-0">
        {loading ? (
          <DashboardSkeleton />
        ) : monitors.length === 0 ? (
          <div className="pj-fade-in jar-card flex flex-col items-center px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-ink">No monitors yet</h2>
            <p className="mt-1.5 max-w-md text-sm text-ink-muted">
              Add a URL to start monitoring.
            </p>
            <button
              type="button"
              onClick={(e) => openModal(null, e)}
              className="jar-btn jar-btn-primary mt-5 px-4 py-2 text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add monitor
            </button>
          </div>
        ) : (
          <div className="pj-fade-in grid gap-4 md:grid-cols-2">
            {monitors.map((monitor) => {
              const buckets = buildLast24hBuckets(checksByMonitor.get(monitor.id) ?? []);
              const busy = busyId === monitor.id;
              const sslInfo = monitor.url.startsWith('https://')
                ? getSslExpiryInfo(monitor.ssl_expires_at)
                : null;
              const showSslChip = sslInfo !== null && sslInfo.status !== 'ok';

              return (
                <article
                  key={monitor.id}
                  className="jar-card flex min-w-0 flex-col p-4 transition-colors hover:border-ink/40 sm:p-5"
                >
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/monitors/${monitor.id}`}
                          className="truncate text-[15px] font-semibold text-ink hover:underline"
                        >
                          {monitor.name}
                        </Link>
                        {monitor.is_public && (
                          <span
                            title="Included on your public status page"
                            className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-line bg-sunken px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted"
                          >
                            <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                            Public
                          </span>
                        )}
                        {showSslChip && sslInfo && (
                          <span
                            title={sslInfo.label}
                            className={`inline-flex shrink-0 items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
                              sslInfo.status === 'expired'
                                ? 'border-down/40 bg-down-tint text-down-ink'
                                : 'border-degraded/40 bg-degraded-tint text-degraded-ink'
                            }`}
                          >
                            <ShieldAlert className="h-2.5 w-2.5" aria-hidden="true" />
                            {sslInfo.shortLabel}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                        {sanitizeDisplayHost(monitor.url)}
                      </p>
                    </div>
                    <StatusPill status={monitor.current_status} />
                  </div>

                  <div className="mt-4">
                    <MiniBar24h buckets={buckets} />
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 font-mono text-[11px] tabular-nums sm:text-xs">
                    <div className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-ink-subtle">
                        Latency
                      </span>
                      <strong className="block truncate font-medium text-ink">
                        {formatLatency(monitor.last_latency_ms)}
                      </strong>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-ink-subtle">
                        Expect
                      </span>
                      <strong className="block truncate font-medium text-ink">
                        HTTP {monitor.expected_status}
                      </strong>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider text-ink-subtle">
                        Checked
                      </span>
                      <strong className="block truncate font-medium text-ink">
                        {formatRelativeTime(monitor.last_checked_at)}
                      </strong>
                    </div>
                  </div>

                  {monitor.current_status === 'degraded' && (
                    <p className="mt-3 break-words rounded-[4px] border border-degraded/40 bg-degraded-tint px-2.5 py-1.5 font-mono text-[11px] text-degraded-ink">
                      1 failed check — confirming before alerting
                      {monitor.last_error ? ` (${monitor.last_error})` : ''}.
                    </p>
                  )}

                  {monitor.last_error && monitor.current_status === 'down' && (
                    <p className="mt-3 break-words rounded-[4px] border border-down/30 bg-down-tint px-2.5 py-1.5 font-mono text-[11px] text-down-ink">
                      {monitor.last_error}
                    </p>
                  )}

                  {checkFeedback[monitor.id]?.message && (
                    <p
                      role={checkFeedback[monitor.id]?.phase === 'error' ? 'alert' : 'status'}
                      className={`mt-3 break-words rounded-[4px] border px-2.5 py-1.5 font-mono text-[11px] ${
                        checkFeedback[monitor.id]?.phase === 'error'
                          ? 'border-line bg-sunken text-ink-muted'
                          : 'border-line bg-canvas text-ink'
                      }`}
                    >
                      {checkFeedback[monitor.id]?.message}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <Link
                      to={`/monitors/${monitor.id}`}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-ink hover:underline"
                    >
                      Details
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </Link>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!monitor.is_paused && (
                        <MorphButton
                          type="button"
                          variant="surface"
                          size="sm"
                          disabled={busy}
                          phase={checkFeedback[monitor.id]?.phase ?? 'idle'}
                          idleLabel="Check now"
                          loadingLabel="Checking…"
                          successLabel="Checked"
                          errorLabel="Check now"
                          icon={<RefreshCw className="h-3 w-3" aria-hidden="true" />}
                          onClick={() => void handleCheckNow(monitor)}
                        />
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTogglePause(monitor)}
                        className="jar-btn jar-btn-surface pj-squash px-2.5 py-1 text-xs disabled:opacity-50"
                      >
                        {monitor.is_paused ? (
                          <>
                            <Play className="h-3 w-3" aria-hidden="true" />
                            Resume
                          </>
                        ) : (
                          <>
                            <Pause className="h-3 w-3" aria-hidden="true" />
                            Pause
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={(e) => openModal(monitor, e)}
                        aria-label={`Edit ${monitor.name}`}
                        className="jar-btn jar-btn-surface p-1.5 disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <HoldConfirmButton
                        compact
                        disabled={busy}
                        label="Delete"
                        holdingLabel="Hold…"
                        ariaLabel={`Delete ${monitor.name}`}
                        onConfirm={() => void handleDelete(monitor)}
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <MonitorFormModal
        open={modalOpen}
        initialMonitor={editingMonitor}
        triggerOrigin={triggerOrigin}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveMonitor}
      />
    </AppShell>
  );
}
