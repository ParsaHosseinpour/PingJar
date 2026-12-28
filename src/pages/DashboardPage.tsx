import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { MiniBar24h } from '../components/MiniBar24h';
import { MonitorFormModal } from '../components/MonitorFormModal';
import { StatusPill } from '../components/StatusPill';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import type { IncidentRecord, MonitorCheckRecord, MonitorRecord } from '../lib/types';
import {
  buildLast24hBuckets,
  formatDuration,
  formatLatency,
  formatRelativeTime,
  sanitizeDisplayHost,
} from '../lib/uptime';
import type { MonitorFormValues } from '../lib/validation';

export function DashboardPage() {
  const { user } = useAuth();
  const [monitors, setMonitors] = useState<MonitorRecord[]>([]);
  const [recentChecks, setRecentChecks] = useState<
    Array<Pick<MonitorCheckRecord, 'monitor_id' | 'checked_at' | 'is_up'>>
  >([]);
  const [openIncidents, setOpenIncidents] = useState<IncidentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMonitor, setEditingMonitor] = useState<MonitorRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!supabase || !user) return null;
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [monitorsRes, checksRes, incidentsRes] = await Promise.all([
      supabase.from('monitors').select('*').order('created_at', { ascending: false }),
      supabase
        .from('monitor_checks')
        .select('monitor_id, checked_at, is_up')
        .gte('checked_at', since24h)
        .order('checked_at', { ascending: true }),
      supabase
        .from('incidents')
        .select('*')
        .is('resolved_at', null)
        .order('opened_at', { ascending: false }),
    ]);
    return { monitorsRes, checksRes, incidentsRes };
  }, [user]);

  const applyData = useCallback(
    (payload: NonNullable<Awaited<ReturnType<typeof fetchData>>>) => {
      if (payload.monitorsRes.error) {
        setError(payload.monitorsRes.error.message);
      } else {
        setError(null);
        setMonitors((payload.monitorsRes.data ?? []) as MonitorRecord[]);
      }
      if (!payload.checksRes.error) {
        setRecentChecks(
          (payload.checksRes.data ?? []) as Array<
            Pick<MonitorCheckRecord, 'monitor_id' | 'checked_at' | 'is_up'>
          >,
        );
      }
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
    const down = monitors.filter((m) => m.current_status === 'down').length;
    return {
      total: monitors.length,
      up,
      down,
      openIncidents: openIncidents.length,
    };
  }, [monitors, openIncidents]);

  const handleSaveMonitor = async (values: MonitorFormValues, editingId: string | null) => {
    if (!supabase || !user) return;
    if (editingId) {
      const { error: updateError } = await supabase
        .from('monitors')
        .update({
          name: values.name,
          url: values.url,
          expected_status: values.expected_status,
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
    const confirmed = window.confirm(
      `Delete "${monitor.name}" and all its checks, rollups, and incidents?`,
    );
    if (!confirmed) return;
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

  return (
    <AppShell>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Monitors</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            HTTP(S) checks run ~every 5 min with a 10s default timeout and 1 retry.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingMonitor(null);
            setModalOpen(true);
          }}
          className="jar-button bg-ink px-4 py-2 text-sm text-surface"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add monitor
        </button>
      </div>

      {/* Summary strip */}
      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Summary">
        {[
          { label: 'Total monitors', value: summary.total, tone: 'text-ink' },
          { label: 'Operational', value: summary.up, tone: 'text-up' },
          { label: 'Down', value: summary.down, tone: summary.down > 0 ? 'text-down' : 'text-ink' },
          {
            label: 'Open incidents',
            value: summary.openIncidents,
            tone: summary.openIncidents > 0 ? 'text-down' : 'text-ink',
          },
        ].map((stat) => (
          <div key={stat.label} className="jar-card px-4 py-3">
            <p className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
              {stat.label}
            </p>
            <p className={`mt-1 text-2xl font-bold tabular-nums ${stat.tone}`}>{stat.value}</p>
          </div>
        ))}
      </section>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-lg border-[1.5px] border-down bg-down-tint px-4 py-3 text-sm text-down"
        >
          {error}
        </div>
      )}

      {/* Active incidents banner */}
      {openIncidents.length > 0 && (
        <section
          role="alert"
          className="mt-6 rounded-xl border-[1.5px] border-down bg-down-tint p-4"
        >
          <div className="flex items-center gap-2 font-bold text-down">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>
              {openIncidents.length} active {openIncidents.length === 1 ? 'incident' : 'incidents'}
            </span>
          </div>
          <ul className="mt-2 space-y-1.5 text-sm">
            {openIncidents.map((incident) => {
              const target = monitorById.get(incident.monitor_id);
              return (
                <li key={incident.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ink">
                    <strong>{target?.name ?? 'Monitor'}</strong> — {incident.summary}{' '}
                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      (open {formatDuration(incident.opened_at, null)})
                    </span>
                  </span>
                  <Link
                    to={`/monitors/${incident.monitor_id}`}
                    className="font-mono text-xs font-semibold text-down underline underline-offset-2"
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
      <section className="mt-6">
        {loading ? (
          <p className="py-12 text-center font-mono text-sm text-ink-muted">Loading monitors...</p>
        ) : monitors.length === 0 ? (
          <div className="jar-card flex flex-col items-center px-6 py-12 text-center">
            <h2 className="text-lg font-bold">Your jar is empty</h2>
            <p className="mt-1.5 max-w-md text-sm text-ink-muted">
              Add your first HTTP(S) endpoint to start tracking uptime, latency, and incidents.
            </p>
            <button
              type="button"
              onClick={() => {
                setEditingMonitor(null);
                setModalOpen(true);
              }}
              className="jar-button mt-5 bg-ink px-4 py-2 text-sm text-surface"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add your first monitor
            </button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {monitors.map((monitor) => {
              const buckets = buildLast24hBuckets(checksByMonitor.get(monitor.id) ?? []);
              const busy = busyId === monitor.id;

              return (
                <article key={monitor.id} className="jar-card flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/monitors/${monitor.id}`}
                          className="truncate text-base font-bold hover:underline"
                        >
                          {monitor.name}
                        </Link>
                        {monitor.is_public && (
                          <span
                            title="Included on your public status page"
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-sunken px-2 py-0.5 font-mono text-[10px] font-medium text-ink-muted"
                          >
                            <Globe className="h-3 w-3" aria-hidden="true" />
                            Public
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

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-line bg-sunken/50 px-3 py-2 font-mono text-xs tabular-nums">
                    <div>
                      <span className="block text-[10px] uppercase text-ink-muted">Latency</span>
                      <strong className="text-ink">{formatLatency(monitor.last_latency_ms)}</strong>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase text-ink-muted">Expect</span>
                      <strong className="text-ink">HTTP {monitor.expected_status}</strong>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase text-ink-muted">Checked</span>
                      <strong className="text-ink">{formatRelativeTime(monitor.last_checked_at)}</strong>
                    </div>
                  </div>

                  {monitor.last_error && monitor.current_status === 'down' && (
                    <p className="mt-3 rounded-lg border border-down/30 bg-down-tint/60 px-2.5 py-1.5 font-mono text-[11px] text-down">
                      {monitor.last_error}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <Link
                      to={`/monitors/${monitor.id}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-ink hover:underline"
                    >
                      View details
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTogglePause(monitor)}
                        className="rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs font-medium text-ink hover:border-ink disabled:opacity-50"
                      >
                        {monitor.is_paused ? (
                          <span className="inline-flex items-center gap-1">
                            <Play className="h-3 w-3" aria-hidden="true" />
                            Resume
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Pause className="h-3 w-3" aria-hidden="true" />
                            Pause
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditingMonitor(monitor);
                          setModalOpen(true);
                        }}
                        aria-label={`Edit ${monitor.name}`}
                        className="rounded-lg border border-line bg-canvas p-1.5 text-ink hover:border-ink disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(monitor)}
                        aria-label={`Delete ${monitor.name}`}
                        className="rounded-lg border border-line bg-canvas p-1.5 text-down hover:border-down hover:bg-down-tint disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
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
        onClose={() => setModalOpen(false)}
        onSave={handleSaveMonitor}
      />
    </AppShell>
  );
}
