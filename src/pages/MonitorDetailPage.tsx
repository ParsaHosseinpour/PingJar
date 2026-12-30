import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { ArrowLeft, Globe, Lock, Pause, Pencil, Play, RefreshCw } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { HoldConfirmButton } from '../components/HoldConfirmButton';
import { LatencyChart } from '../components/LatencyChart';
import { MonitorFormModal } from '../components/MonitorFormModal';
import { MorphButton, type MorphPhase } from '../components/MorphButton';
import { MonitorDetailSkeleton } from '../components/Skeleton';
import { StatusPill } from '../components/StatusPill';
import { UptimeBar30d } from '../components/UptimeBar30d';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import type {
  IncidentRecord,
  MonitorCheckRecord,
  MonitorDailyRollupRecord,
  MonitorRecord,
} from '../lib/types';
import {
  buildLast30dBars,
  computeAverageLatency,
  computeOverallUptime,
  formatDuration,
  formatLatency,
  formatRelativeTime,
  getSslExpiryInfo,
} from '../lib/uptime';
import type { MonitorFormValues } from '../lib/validation';

function formatTimestamp(iso: string): string {
  return `${new Date(iso).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

export function MonitorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { session } = useAuth();
  const navigate = useNavigate();

  const [monitor, setMonitor] = useState<MonitorRecord | null>(null);
  const [checks, setChecks] = useState<MonitorCheckRecord[]>([]);
  const [todayChecks, setTodayChecks] = useState<
    Array<Pick<MonitorCheckRecord, 'checked_at' | 'is_up' | 'latency_ms'>>
  >([]);
  const [rollups, setRollups] = useState<MonitorDailyRollupRecord[]>([]);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [triggerOrigin, setTriggerOrigin] = useState('center center');
  const [checkPhase, setCheckPhase] = useState<MorphPhase>('idle');
  const [checkNote, setCheckNote] = useState<string | null>(null);

  const fetchDetail = useCallback(async () => {
    if (!supabase || !id) return null;
    const now = new Date();
    const since14d = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const todayStartIso = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    ).toISOString();
    const since30dDay = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    const [monRes, checksRes, todayChecksRes, rollupsRes, incidentsRes] = await Promise.all([
      supabase.from('monitors').select('*').eq('id', id).maybeSingle(),
      supabase
        .from('monitor_checks')
        .select('*')
        .eq('monitor_id', id)
        .gte('checked_at', since14d)
        .order('checked_at', { ascending: false })
        .limit(500),
      supabase
        .from('monitor_checks')
        .select('checked_at, is_up, latency_ms')
        .eq('monitor_id', id)
        .gte('checked_at', todayStartIso)
        .order('checked_at', { ascending: false })
        .limit(1000),
      supabase
        .from('monitor_daily_rollups')
        .select('*')
        .eq('monitor_id', id)
        .gte('day', since30dDay)
        .order('day', { ascending: true }),
      supabase
        .from('incidents')
        .select('*')
        .eq('monitor_id', id)
        .order('opened_at', { ascending: false })
        .limit(50),
    ]);

    return { monRes, checksRes, todayChecksRes, rollupsRes, incidentsRes };
  }, [id]);

  const applyDetail = useCallback(
    (payload: NonNullable<Awaited<ReturnType<typeof fetchDetail>>>) => {
      if (payload.monRes.error) {
        setError(payload.monRes.error.message);
      } else if (!payload.monRes.data) {
        setError('Monitor not found.');
        setMonitor(null);
      } else {
        setError(null);
        setMonitor(payload.monRes.data as MonitorRecord);
      }

      if (!payload.checksRes.error) setChecks((payload.checksRes.data ?? []) as MonitorCheckRecord[]);
      if (!payload.todayChecksRes.error) {
        setTodayChecks(
          (payload.todayChecksRes.data ?? []) as Array<
            Pick<MonitorCheckRecord, 'checked_at' | 'is_up' | 'latency_ms'>
          >,
        );
      }
      if (!payload.rollupsRes.error) {
        setRollups((payload.rollupsRes.data ?? []) as MonitorDailyRollupRecord[]);
      }
      if (!payload.incidentsRes.error) {
        setIncidents((payload.incidentsRes.data ?? []) as IncidentRecord[]);
      }
      setLoading(false);
    },
    [],
  );

  const loadDetail = useCallback(async () => {
    const payload = await fetchDetail();
    if (payload) applyDetail(payload);
  }, [fetchDetail, applyDetail]);

  useEffect(() => {
    let cancelled = false;
    void fetchDetail().then((payload) => {
      if (!cancelled && payload) applyDetail(payload);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchDetail, applyDetail]);

  const bars30d = useMemo(() => buildLast30dBars(rollups, todayChecks), [rollups, todayChecks]);
  const uptime30d = useMemo(() => computeOverallUptime(bars30d), [bars30d]);
  const avgLatency = useMemo(() => computeAverageLatency(checks), [checks]);
  const sslInfo = useMemo(
    () => (monitor?.url.startsWith('https://') ? getSslExpiryInfo(monitor.ssl_expires_at) : null),
    [monitor],
  );

  const handleOpenEdit = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(((rect.left + rect.width / 2) / Math.max(window.innerWidth, 1)) * 100);
    const y = Math.round(((rect.top + rect.height / 2) / Math.max(window.innerHeight, 1)) * 100);
    setTriggerOrigin(`${x}% ${y}%`);
    setModalOpen(true);
  };

  const handleSave = async (values: MonitorFormValues, editingId: string | null) => {
    if (!supabase || !editingId) return;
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
    await loadDetail();
  };

  const handleTogglePause = async () => {
    if (!supabase || !monitor) return;
    const { error: updateError } = await supabase
      .from('monitors')
      .update({ is_paused: !monitor.is_paused })
      .eq('id', monitor.id);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    await loadDetail();
  };

  const handleDelete = async () => {
    if (!supabase || !monitor) return;
    const { error: deleteError } = await supabase.from('monitors').delete().eq('id', monitor.id);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    navigate('/dashboard', { replace: true });
  };

  const handleCheckNow = async () => {
    if (!monitor || !session?.access_token) return;
    setCheckPhase('loading');
    setCheckNote(null);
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
        const ms = typeof data.latencyMs === 'number' ? ` · ${Math.round(data.latencyMs)} ms` : '';
        setCheckPhase('success');
        setCheckNote(
          data.isUp
            ? `Up${ms}`
            : data.nextStatus === 'degraded'
              ? `${data.error ?? 'Check failed'} · warning (1/2)`
              : data.error ?? 'Check reported down.',
        );
        await loadDetail();
      } else {
        setCheckPhase('error');
        setCheckNote(data.error ?? 'Could not run check right now.');
      }
    } catch {
      setCheckPhase('error');
      setCheckNote('Offline or unable to reach server.');
    }
  };

  return (
    <AppShell>
      <Link
        to="/dashboard"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Back to monitors
      </Link>

      {loading ? (
        <MonitorDetailSkeleton />
      ) : error && !monitor ? (
        <div role="alert" className="jar-card mt-5 p-5 text-sm text-down-ink">
          {error}
        </div>
      ) : monitor ? (
        <div className="pj-fade-in mt-4 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="break-words text-2xl font-semibold tracking-tight text-ink">
                  {monitor.name}
                </h1>
                <StatusPill status={monitor.current_status} />
                {monitor.is_public && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-line bg-sunken px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                    <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                    Public
                  </span>
                )}
              </div>
              <p className="mt-1 break-all font-mono text-xs text-ink-muted">{monitor.url}</p>
              {(sslInfo || monitor.expected_keyword) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
                  {sslInfo && (
                    <span
                      className={`inline-flex items-center gap-1 ${
                        sslInfo.status === 'expired'
                          ? 'font-medium text-down-ink'
                          : sslInfo.status === 'warning'
                            ? 'font-medium text-degraded-ink'
                            : 'text-ink-subtle'
                      }`}
                    >
                      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {sslInfo.label}
                    </span>
                  )}
                  {monitor.expected_keyword && (
                    <span className="break-all text-ink-subtle">
                      Expect text: <strong className="font-medium text-ink">{monitor.expected_keyword}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!monitor.is_paused && (
                <MorphButton
                  type="button"
                  variant="surface"
                  size="sm"
                  phase={checkPhase}
                  idleLabel="Check now"
                  loadingLabel="Checking…"
                  successLabel="Checked"
                  errorLabel="Check now"
                  icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => void handleCheckNow()}
                />
              )}
              <button
                type="button"
                onClick={() => void handleTogglePause()}
                className="jar-btn jar-btn-surface pj-squash px-3 py-1.5 text-xs"
              >
                {monitor.is_paused ? (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Resume
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    Pause
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleOpenEdit}
                className="jar-btn jar-btn-surface px-3 py-1.5 text-xs"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Edit
              </button>
              <HoldConfirmButton
                ariaLabel={`Delete ${monitor.name}`}
                onConfirm={() => void handleDelete()}
              />
            </div>
          </div>

          {monitor.current_status === 'degraded' && (
            <div
              role="status"
              className="rounded-[5px] border border-degraded/40 bg-degraded-tint px-4 py-2.5 text-xs text-degraded-ink"
            >
              1 failed check — confirming before alerting
              {monitor.last_error ? `: ${monitor.last_error}` : '.'}
            </div>
          )}

          {checkNote && (
            <div
              role={checkPhase === 'error' ? 'alert' : 'status'}
              className="rounded-[5px] border border-line bg-sunken px-4 py-2 font-mono text-xs text-ink-muted"
            >
              {checkNote}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[5px] border border-down/40 bg-down-tint px-4 py-2 text-xs text-down-ink"
            >
              {error}
            </div>
          )}

          {/* Metrics strip */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: '30d uptime', value: uptime30d !== null ? `${uptime30d.toFixed(2)}%` : '—' },
              { label: 'Latest latency', value: formatLatency(monitor.last_latency_ms) },
              { label: 'Avg (14d)', value: formatLatency(avgLatency) },
              {
                label: 'Expect / timeout',
                value: `${monitor.expected_status} · ${monitor.timeout_ms}ms`,
              },
              { label: 'Last checked', value: formatRelativeTime(monitor.last_checked_at) },
            ].map((item) => (
              <div key={item.label} className="jar-card min-w-0 px-3.5 py-3">
                <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-ink-subtle">
                  {item.label}
                </p>
                <p className="mt-1 truncate font-mono text-sm font-semibold text-ink tabular-nums">
                  {item.value}
                </p>
              </div>
            ))}
          </section>

          {/* 30-day rollup bar */}
          <section className="jar-card min-w-0 p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold text-ink">Uptime (30 days)</h2>
            <UptimeBar30d bars={bars30d} overallUptimePct={uptime30d} />
          </section>

          {/* 14-day latency chart */}
          <section className="jar-card min-w-0 p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold text-ink">Latency (14 days)</h2>
            <LatencyChart checks={checks} />
          </section>

          {/* Incident log */}
          <section className="jar-card min-w-0 p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-ink">Incident log</h2>
            {incidents.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">No incidents yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                      <th className="py-2 pr-3 font-medium">State</th>
                      <th className="py-2 pr-3 font-medium">Summary</th>
                      <th className="py-2 pr-3 font-medium">Opened</th>
                      <th className="py-2 pr-3 font-medium">Duration</th>
                      <th className="py-2 font-medium">Alert</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {incidents.map((incident) => (
                      <tr key={incident.id}>
                        <td className="py-2.5 pr-3">
                          <StatusPill
                            status={incident.resolved_at ? 'up' : 'down'}
                            label={incident.resolved_at ? 'Resolved' : 'Open'}
                          />
                        </td>
                        <td className="py-2.5 pr-3 text-ink">{incident.summary}</td>
                        <td className="py-2.5 pr-3 font-mono text-ink-muted tabular-nums">
                          {formatTimestamp(incident.opened_at)}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-ink tabular-nums">
                          {formatDuration(incident.opened_at, incident.resolved_at)}
                        </td>
                        <td className="py-2.5 font-mono text-ink-muted">{incident.alert_status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Recent checks table */}
          <section className="jar-card min-w-0 p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-ink">Recent checks</h2>
            {checks.length === 0 ? (
              <p className="mt-2 text-sm text-ink-muted">No checks yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                      <th className="py-2 pr-3 font-medium">Time</th>
                      <th className="py-2 pr-3 font-medium">Result</th>
                      <th className="py-2 pr-3 font-medium">HTTP</th>
                      <th className="py-2 pr-3 font-medium">Latency</th>
                      <th className="py-2 pr-3 font-medium">Attempts</th>
                      <th className="py-2 font-medium">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line font-mono tabular-nums">
                    {checks.slice(0, 50).map((check) => (
                      <tr key={check.id}>
                        <td className="py-2 pr-3 text-ink-muted">
                          {formatTimestamp(check.checked_at)}
                        </td>
                        <td
                          className={`py-2 pr-3 font-medium ${
                            check.is_up ? 'text-up-ink' : 'text-down-ink'
                          }`}
                        >
                          {check.is_up ? 'UP' : 'DOWN'}
                        </td>
                        <td className="py-2 pr-3 text-ink">{check.status_code ?? '—'}</td>
                        <td className="py-2 pr-3 text-ink">{formatLatency(check.latency_ms)}</td>
                        <td className="py-2 pr-3 text-ink-muted">{check.attempts}</td>
                        <td className="py-2 text-down-ink">{check.error ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <MonitorFormModal
            open={modalOpen}
            initialMonitor={monitor}
            triggerOrigin={triggerOrigin}
            onClose={() => setModalOpen(false)}
            onSave={handleSave}
          />
        </div>
      ) : null}
    </AppShell>
  );
}
