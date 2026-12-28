import crypto from 'node:crypto';
import {
  deliverAlert,
  type AlertChannelRecord,
  type AlertDeliveryResult,
  type AlertPayloadInput,
} from './alerts.js';
import { safeRequest, SsrfError, type SafeRequestOptions, type SafeResponse } from './ssrf.js';
import {
  computeStateTransition,
  evaluateCheckAttempt,
  runWithRetry,
  type CheckAttemptResult,
  type ConfirmedCheckOutcome,
  type MonitorStatus,
} from './state.js';
import { createAdminClient } from './supabase.js';

const DEFAULT_CONCURRENCY = 8;
const DEFAULT_DUE_INTERVAL_MS = 4 * 60 * 1000;
const DEFAULT_LEASE_DURATION_MS = 90 * 1000;
const DEFAULT_BATCH_LIMIT = 100;
const DEFAULT_RETRY_DELAY_MS = 1500;
const USER_AGENT = 'PingJar/0.1 (+https://github.com/ParsaHosseinpour/PingJar)';

const NON_RETRYABLE_SSRF_CODES = new Set([
  'INVALID_URL',
  'BLOCKED_SCHEME',
  'USERINFO_FORBIDDEN',
  'BLOCKED_PORT',
  'BLOCKED_HOST',
  'BLOCKED_IP',
  'REDIRECT_BLOCKED',
  'TOO_MANY_REDIRECTS',
]);

export interface DueMonitorRecord {
  id: string;
  user_id: string;
  name: string;
  url: string;
  expected_status: number;
  timeout_ms: number;
  is_paused: boolean;
  current_status: MonitorStatus;
  last_checked_at: string | null;
  lease_until: string | null;
}

export interface OpenIncidentRecord {
  id: number;
  opened_at: string;
}

export interface CheckRunnerStore {
  listDueMonitors(dueCutoffIso: string, limit: number): Promise<DueMonitorRecord[]>;
  claimMonitor(monitorId: string, nowIso: string, leaseUntilIso: string): Promise<boolean>;
  releaseLease(monitorId: string): Promise<void>;
  getOpenIncident(monitorId: string): Promise<OpenIncidentRecord | null>;
  insertCheck(monitorId: string, outcome: ConfirmedCheckOutcome, checkedAtIso: string): Promise<void>;
  updateMonitorResult(
    monitorId: string,
    payload: {
      current_status: MonitorStatus;
      last_status_code: number | null;
      last_latency_ms: number | null;
      last_error: string | null;
      last_checked_at: string;
      last_changed_at?: string;
      lease_until: null;
    },
  ): Promise<void>;
  openIncident(
    monitorId: string,
    payload: {
      opened_at: string;
      initial_status_code: number | null;
      initial_error: string | null;
      last_error: string | null;
      summary: string;
    },
  ): Promise<{ id: number; alreadyOpen: boolean }>;
  updateIncidentError(incidentId: number, lastError: string | null): Promise<void>;
  resolveIncident(incidentId: number, resolvedAtIso: string): Promise<void>;
  updateIncidentAlertStatus(incidentId: number, status: 'none' | 'sent' | 'failed'): Promise<void>;
  listEnabledAlertChannels(userId: string): Promise<AlertChannelRecord[]>;
}

export interface RunChecksSummary {
  checked: number;
  skipped: number;
  up: number;
  down: number;
  incidentsOpened: number;
  incidentsResolved: number;
  alertsSent: number;
  alertsFailed: number;
  durationMs: number;
}

export interface CheckRunnerDeps {
  store?: CheckRunnerStore;
  requestFn?: (url: string, options?: SafeRequestOptions) => Promise<SafeResponse>;
  deliverAlertFn?: (
    channel: AlertChannelRecord,
    input: AlertPayloadInput,
  ) => Promise<AlertDeliveryResult>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  concurrency?: number;
  dueIntervalMs?: number;
  leaseDurationMs?: number;
  batchLimit?: number;
  retryDelayMs?: number;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Constant-time Bearer token comparison against `CHECK_RUNNER_SECRET`.
 * Hashing both values first avoids leaking secret length on mismatch.
 */
export function verifyRunnerSecret(
  authorizationHeader: string | null,
  expectedSecret: string | undefined,
): boolean {
  if (!expectedSecret || !authorizationHeader) return false;
  const match = /^Bearer (\S+)$/.exec(authorizationHeader.trim());
  const provided = match?.[1];
  if (!provided) return false;

  return crypto.timingSafeEqual(sha256(provided), sha256(expectedSecret));
}

/**
 * Executes async work over `items` with a bounded worker pool.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      const item = items[current];
      if (item === undefined) continue;
      results[current] = await worker(item, current);
    }
  }

  const workerCount = Math.min(safeLimit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

async function executeSingleAttempt(
  monitor: DueMonitorRecord,
  requestFn: (url: string, options?: SafeRequestOptions) => Promise<SafeResponse>,
): Promise<CheckAttemptResult> {
  try {
    const response = await requestFn(monitor.url, {
      method: 'GET',
      timeoutMs: monitor.timeout_ms,
      maxRedirects: 3,
      drainBody: true,
      headers: {
        'user-agent': USER_AGENT,
      },
    });
    return evaluateCheckAttempt(
      response.statusCode,
      monitor.expected_status,
      response.latencyMs,
      null,
    );
  } catch (err) {
    if (err instanceof SsrfError) {
      const retryable = !NON_RETRYABLE_SSRF_CODES.has(err.code);
      return evaluateCheckAttempt(null, monitor.expected_status, null, err.message, retryable);
    }
    const message = err instanceof Error ? err.message : 'Network error during check.';
    return evaluateCheckAttempt(null, monitor.expected_status, null, message, true);
  }
}

function createSupabaseStore(): CheckRunnerStore {
  const client = createAdminClient();

  return {
    async listDueMonitors(dueCutoffIso, limit) {
      const { data, error } = await client
        .from('monitors')
        .select(
          'id, user_id, name, url, expected_status, timeout_ms, is_paused, current_status, last_checked_at, lease_until',
        )
        .eq('is_paused', false)
        .or(`last_checked_at.is.null,last_checked_at.lte.${dueCutoffIso}`)
        .order('last_checked_at', { ascending: true, nullsFirst: true })
        .limit(limit);

      if (error) {
        throw new Error(`Failed to list due monitors: ${error.message}`);
      }
      return (data ?? []) as DueMonitorRecord[];
    },

    async claimMonitor(monitorId, nowIso, leaseUntilIso) {
      const { data, error } = await client
        .from('monitors')
        .update({ lease_until: leaseUntilIso })
        .eq('id', monitorId)
        .eq('is_paused', false)
        .or(`lease_until.is.null,lease_until.lt.${nowIso}`)
        .select('id')
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to claim monitor ${monitorId}: ${error.message}`);
      }
      return data !== null;
    },

    async releaseLease(monitorId) {
      await client.from('monitors').update({ lease_until: null }).eq('id', monitorId);
    },

    async getOpenIncident(monitorId) {
      const { data, error } = await client
        .from('incidents')
        .select('id, opened_at')
        .eq('monitor_id', monitorId)
        .is('resolved_at', null)
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to query open incident for ${monitorId}: ${error.message}`);
      }
      return (data as OpenIncidentRecord | null) ?? null;
    },

    async insertCheck(monitorId, outcome, checkedAtIso) {
      const { error } = await client.from('monitor_checks').insert({
        monitor_id: monitorId,
        checked_at: checkedAtIso,
        is_up: outcome.isUp,
        status_code: outcome.statusCode,
        latency_ms: outcome.latencyMs,
        error: outcome.error,
        attempts: outcome.attempts,
      });

      if (error) {
        throw new Error(`Failed to insert check for ${monitorId}: ${error.message}`);
      }
    },

    async updateMonitorResult(monitorId, payload) {
      const { error } = await client.from('monitors').update(payload).eq('id', monitorId);
      if (error) {
        throw new Error(`Failed to update monitor ${monitorId}: ${error.message}`);
      }
    },

    async openIncident(monitorId, payload) {
      const { data, error } = await client
        .from('incidents')
        .insert({
          monitor_id: monitorId,
          ...payload,
          alert_status: 'none',
        })
        .select('id')
        .single();

      if (error) {
        // Unique partial index conflict means another runner already opened an incident.
        if (error.code === '23505') {
          const existing = await this.getOpenIncident(monitorId);
          return { id: existing?.id ?? -1, alreadyOpen: true };
        }
        throw new Error(`Failed to open incident for ${monitorId}: ${error.message}`);
      }
      return { id: (data as { id: number }).id, alreadyOpen: false };
    },

    async updateIncidentError(incidentId, lastError) {
      const { error } = await client
        .from('incidents')
        .update({ last_error: lastError })
        .eq('id', incidentId);
      if (error) {
        throw new Error(`Failed to update incident ${incidentId}: ${error.message}`);
      }
    },

    async resolveIncident(incidentId, resolvedAtIso) {
      const { error } = await client
        .from('incidents')
        .update({ resolved_at: resolvedAtIso, last_error: null })
        .eq('id', incidentId);
      if (error) {
        throw new Error(`Failed to resolve incident ${incidentId}: ${error.message}`);
      }
    },

    async updateIncidentAlertStatus(incidentId, status) {
      const { error } = await client
        .from('incidents')
        .update({ alert_status: status })
        .eq('id', incidentId);
      if (error) {
        throw new Error(`Failed to update alert status for incident ${incidentId}: ${error.message}`);
      }
    },

    async listEnabledAlertChannels(userId) {
      const { data, error } = await client
        .from('alert_channels')
        .select('id, name, channel_type, webhook_url, is_enabled')
        .eq('user_id', userId)
        .eq('is_enabled', true);

      if (error) {
        throw new Error(`Failed to list alert channels: ${error.message}`);
      }
      return (data ?? []) as AlertChannelRecord[];
    },
  };
}

/**
 * Claims due monitors with a short lease, executes checks with 1 retry and bounded concurrency,
 * applies incident state transitions, and dispatches SSRF-guarded webhook alerts.
 */
export async function runDueChecks(deps: CheckRunnerDeps = {}): Promise<RunChecksSummary> {
  const now = deps.now ?? (() => new Date());
  const startMs = now().getTime();
  const store = deps.store ?? createSupabaseStore();
  const requestFn = deps.requestFn ?? ((url, opts) => safeRequest(url, opts));
  const deliverAlertFn =
    deps.deliverAlertFn ?? ((channel, input) => deliverAlert(channel, input, requestFn));

  const concurrency = deps.concurrency ?? DEFAULT_CONCURRENCY;
  const dueIntervalMs = deps.dueIntervalMs ?? DEFAULT_DUE_INTERVAL_MS;
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const batchLimit = deps.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  const nowDate = now();
  const nowIso = nowDate.toISOString();
  const dueCutoffIso = new Date(nowDate.getTime() - dueIntervalMs).toISOString();
  const leaseUntilIso = new Date(nowDate.getTime() + leaseDurationMs).toISOString();

  const candidates = await store.listDueMonitors(dueCutoffIso, batchLimit);
  const channelCache = new Map<string, AlertChannelRecord[]>();

  const summary: RunChecksSummary = {
    checked: 0,
    skipped: 0,
    up: 0,
    down: 0,
    incidentsOpened: 0,
    incidentsResolved: 0,
    alertsSent: 0,
    alertsFailed: 0,
    durationMs: 0,
  };

  async function getChannels(userId: string): Promise<AlertChannelRecord[]> {
    const cached = channelCache.get(userId);
    if (cached) return cached;
    const rows = await store.listEnabledAlertChannels(userId);
    channelCache.set(userId, rows);
    return rows;
  }

  await mapWithConcurrency(candidates, concurrency, async (monitor) => {
    if (monitor.is_paused || monitor.current_status === 'paused') {
      summary.skipped += 1;
      return;
    }

    if (monitor.lease_until && Date.parse(monitor.lease_until) >= nowDate.getTime()) {
      summary.skipped += 1;
      return;
    }

    const claimed = await store.claimMonitor(monitor.id, nowIso, leaseUntilIso);
    if (!claimed) {
      summary.skipped += 1;
      return;
    }

    try {
      const outcome = await runWithRetry(
        () => executeSingleAttempt(monitor, requestFn),
        { retryDelayMs, sleep: deps.sleep },
      );
      const checkedAtIso = now().toISOString();
      const openIncident = await store.getOpenIncident(monitor.id);
      const transition = computeStateTransition(
        {
          id: monitor.id,
          name: monitor.name,
          currentStatus: monitor.current_status,
          isPaused: monitor.is_paused,
          hasOpenIncident: openIncident !== null,
        },
        outcome,
        monitor.expected_status,
      );

      if (transition.skip) {
        await store.releaseLease(monitor.id);
        summary.skipped += 1;
        return;
      }

      await store.insertCheck(monitor.id, outcome, checkedAtIso);
      await store.updateMonitorResult(monitor.id, {
        current_status: transition.nextStatus,
        last_status_code: outcome.statusCode,
        last_latency_ms: outcome.latencyMs,
        last_error: outcome.error,
        last_checked_at: checkedAtIso,
        ...(transition.statusChanged ? { last_changed_at: checkedAtIso } : {}),
        lease_until: null,
      });

      summary.checked += 1;
      if (outcome.isUp) summary.up += 1;
      else summary.down += 1;

      let alertIncidentId: number | undefined;
      let alertOpenedAt: string | undefined;
      let shouldDispatchAlert = transition.alertEvent !== 'none';

      if (transition.incidentAction === 'open') {
        const opened = await store.openIncident(monitor.id, {
          opened_at: checkedAtIso,
          initial_status_code: outcome.statusCode,
          initial_error: outcome.error,
          last_error: outcome.error,
          summary: transition.summary ?? 'Check failed',
        });
        if (opened.alreadyOpen) {
          shouldDispatchAlert = false;
          if (opened.id > 0) {
            await store.updateIncidentError(opened.id, outcome.error);
          }
        } else {
          alertIncidentId = opened.id;
          alertOpenedAt = checkedAtIso;
          summary.incidentsOpened += 1;
        }
      } else if (transition.incidentAction === 'update' && openIncident) {
        await store.updateIncidentError(openIncident.id, outcome.error);
      } else if (transition.incidentAction === 'resolve' && openIncident) {
        await store.resolveIncident(openIncident.id, checkedAtIso);
        alertIncidentId = openIncident.id;
        alertOpenedAt = openIncident.opened_at;
        summary.incidentsResolved += 1;
      }

      if (shouldDispatchAlert && transition.alertEvent !== 'none') {
        const channels = await getChannels(monitor.user_id);
        if (channels.length > 0) {
          const alertInput: AlertPayloadInput = {
            event: transition.alertEvent,
            monitor: {
              id: monitor.id,
              name: monitor.name,
              url: monitor.url,
              expectedStatus: monitor.expected_status,
            },
            check: {
              statusCode: outcome.statusCode,
              latencyMs: outcome.latencyMs,
              error: outcome.error,
              attempts: outcome.attempts,
              checkedAt: checkedAtIso,
            },
            ...(alertIncidentId !== undefined && alertOpenedAt
              ? {
                  incident: {
                    id: alertIncidentId,
                    openedAt: alertOpenedAt,
                    resolvedAt: transition.incidentAction === 'resolve' ? checkedAtIso : null,
                    summary: transition.summary ?? 'Status changed',
                  },
                }
              : {}),
          };

          const deliveries = await Promise.all(
            channels.map((channel) => deliverAlertFn(channel, alertInput)),
          );
          const sentCount = deliveries.filter((item) => item.ok).length;
          const failedCount = deliveries.length - sentCount;
          summary.alertsSent += sentCount;
          summary.alertsFailed += failedCount;

          if (alertIncidentId !== undefined && alertIncidentId > 0) {
            await store.updateIncidentAlertStatus(
              alertIncidentId,
              sentCount > 0 ? 'sent' : 'failed',
            );
          }
        }
      }
    } catch (error) {
      await store.releaseLease(monitor.id);
      throw error;
    }
  });

  summary.durationMs = Math.max(0, now().getTime() - startMs);
  return summary;
}
