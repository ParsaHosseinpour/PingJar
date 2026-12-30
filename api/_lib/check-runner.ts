import crypto from 'node:crypto';
import {
  deliverAlert,
  type AlertChannelRecord,
  type AlertDeliveryResult,
  type AlertPayloadInput,
} from './alerts.js';
import {
  buildMonitorPushPayload,
  sendPushBatch,
  type PushDeliverySummary,
  type PushMonitorInput,
  type PushSubscriptionRecord,
} from './push.js';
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
const KEYWORD_MAX_BODY_BYTES = 64 * 1024;
export const MANUAL_CHECK_COOLDOWN_MS = 60 * 1000;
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
  expected_keyword: string | null;
  timeout_ms: number;
  is_paused: boolean;
  current_status: MonitorStatus;
  consecutive_failures: number;
  ssl_expires_at: string | null;
  last_checked_at: string | null;
  lease_until: string | null;
}

export interface OpenIncidentRecord {
  id: number;
  opened_at: string;
}

export interface CheckRunnerStore {
  listDueMonitors(dueCutoffIso: string, limit: number): Promise<DueMonitorRecord[]>;
  getMonitorForUser?(monitorId: string, userId: string): Promise<DueMonitorRecord | null>;
  claimMonitor(monitorId: string, nowIso: string, leaseUntilIso: string): Promise<boolean>;
  releaseLease(monitorId: string): Promise<void>;
  getOpenIncident(monitorId: string): Promise<OpenIncidentRecord | null>;
  insertCheck(monitorId: string, outcome: ConfirmedCheckOutcome, checkedAtIso: string): Promise<void>;
  updateMonitorResult(
    monitorId: string,
    payload: {
      current_status: MonitorStatus;
      consecutive_failures: number;
      last_status_code: number | null;
      last_latency_ms: number | null;
      last_error: string | null;
      last_checked_at: string;
      ssl_expires_at?: string | null;
      last_changed_at?: string;
      lease_until: null;
    },
    guard?: { expectedUrl: string },
  ): Promise<boolean>;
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
  listPushSubscriptions?(userId: string): Promise<PushSubscriptionRecord[]>;
  deletePushSubscriptionsByIds?(ids: readonly string[]): Promise<void>;
}

export interface RunChecksSummary {
  checked: number;
  skipped: number;
  errors: number;
  up: number;
  down: number;
  incidentsOpened: number;
  incidentsResolved: number;
  alertsSent: number;
  alertsFailed: number;
  pushSent: number;
  pushFailed: number;
  pushPruned: number;
  durationMs: number;
}

export type DeliverPushFn = (
  subscriptions: readonly PushSubscriptionRecord[],
  input: PushMonitorInput,
  deleteByIds: (ids: readonly string[]) => Promise<void>,
) => Promise<PushDeliverySummary>;

export interface CheckRunnerDeps {
  store?: CheckRunnerStore;
  requestFn?: (url: string, options?: SafeRequestOptions) => Promise<SafeResponse>;
  deliverAlertFn?: (
    channel: AlertChannelRecord,
    input: AlertPayloadInput,
  ) => Promise<AlertDeliveryResult>;
  deliverPushFn?: DeliverPushFn;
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
  const keyword = monitor.expected_keyword?.trim() ?? '';
  const hasKeyword = keyword.length > 0;

  try {
    const response = await requestFn(monitor.url, {
      method: 'GET',
      timeoutMs: monitor.timeout_ms,
      maxRedirects: 3,
      drainBody: !hasKeyword,
      ...(hasKeyword ? { maxBodyBytes: KEYWORD_MAX_BODY_BYTES } : {}),
      headers: {
        'user-agent': USER_AGENT,
        ...(hasKeyword ? { 'accept-encoding': 'identity' } : {}),
      },
    });
    return evaluateCheckAttempt(
      response.statusCode,
      monitor.expected_status,
      response.latencyMs,
      null,
      true,
      {
        expectedKeyword: hasKeyword ? keyword : null,
        responseBody: hasKeyword ? response.body : undefined,
        sslExpiresAt: response.sslExpiresAt ?? null,
      },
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
          'id, user_id, name, url, expected_status, expected_keyword, timeout_ms, is_paused, current_status, consecutive_failures, ssl_expires_at, last_checked_at, lease_until',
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

    async getMonitorForUser(monitorId, userId) {
      const { data, error } = await client
        .from('monitors')
        .select(
          'id, user_id, name, url, expected_status, expected_keyword, timeout_ms, is_paused, current_status, consecutive_failures, ssl_expires_at, last_checked_at, lease_until',
        )
        .eq('id', monitorId)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to load monitor ${monitorId}: ${error.message}`);
      }
      return (data as DueMonitorRecord | null) ?? null;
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

    async updateMonitorResult(monitorId, payload, guard) {
      let query = client
        .from('monitors')
        .update(payload)
        .eq('id', monitorId)
        .eq('is_paused', false);
      if (guard) {
        query = query.eq('url', guard.expectedUrl);
      }
      const { data, error } = await query.select('id').maybeSingle();
      if (error) {
        throw new Error(`Failed to update monitor ${monitorId}: ${error.message}`);
      }
      return data !== null;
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

    async listPushSubscriptions(userId) {
      const { data, error } = await client
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, device_label, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) {
        throw new Error(`Failed to list push subscriptions: ${error.message}`);
      }
      return (data ?? []) as PushSubscriptionRecord[];
    },

    async deletePushSubscriptionsByIds(ids) {
      if (ids.length === 0) return;
      const { error } = await client.from('push_subscriptions').delete().in('id', [...ids]);
      if (error) {
        throw new Error(`Failed to prune expired push subscriptions: ${error.message}`);
      }
    },
  };
}

const defaultDeliverPushFn: DeliverPushFn = (subscriptions, input, deleteByIds) =>
  sendPushBatch(subscriptions, buildMonitorPushPayload(input), { deleteByIds });

interface SingleExecutionResult {
  skipped: boolean;
  outcome?: ConfirmedCheckOutcome;
  nextStatus?: MonitorStatus;
  checkedAt?: string;
  incidentOpened: boolean;
  incidentResolved: boolean;
  alertsSent: number;
  alertsFailed: number;
  pushSent: number;
  pushFailed: number;
  pushPruned: number;
}

async function executeAndPersistMonitorCheck(
  monitor: DueMonitorRecord,
  context: {
    store: CheckRunnerStore;
    requestFn: (url: string, options?: SafeRequestOptions) => Promise<SafeResponse>;
    deliverAlertFn: (
      channel: AlertChannelRecord,
      input: AlertPayloadInput,
    ) => Promise<AlertDeliveryResult>;
    deliverPushFn: DeliverPushFn;
    getChannels: (userId: string) => Promise<AlertChannelRecord[]>;
    getPushSubscriptions: (userId: string) => Promise<PushSubscriptionRecord[]>;
    prunePushSubscriptions: (userId: string, ids: readonly string[]) => Promise<void>;
    now: () => Date;
    sleep?: (ms: number) => Promise<void>;
    retryDelayMs: number;
  },
): Promise<SingleExecutionResult> {
  const outcome = await runWithRetry(
    () => executeSingleAttempt(monitor, context.requestFn),
    { retryDelayMs: context.retryDelayMs, sleep: context.sleep },
  );
  const checkedAtIso = context.now().toISOString();
  const openIncident = await context.store.getOpenIncident(monitor.id);
  const transition = computeStateTransition(
    {
      id: monitor.id,
      name: monitor.name,
      currentStatus: monitor.current_status,
      isPaused: monitor.is_paused,
      hasOpenIncident: openIncident !== null,
      consecutiveFailures: monitor.consecutive_failures ?? 0,
    },
    outcome,
    monitor.expected_status,
  );

  if (transition.skip) {
    await context.store.releaseLease(monitor.id);
    return {
      skipped: true,
      incidentOpened: false,
      incidentResolved: false,
      alertsSent: 0,
      alertsFailed: 0,
      pushSent: 0,
      pushFailed: 0,
      pushPruned: 0,
    };
  }

  const applied = await context.store.updateMonitorResult(
    monitor.id,
    {
      current_status: transition.nextStatus,
      consecutive_failures: transition.nextConsecutiveFailures,
      last_status_code: outcome.statusCode,
      last_latency_ms: outcome.latencyMs,
      last_error: outcome.error,
      last_checked_at: checkedAtIso,
      ...(outcome.isUp && outcome.sslExpiresAt ? { ssl_expires_at: outcome.sslExpiresAt } : {}),
      ...(transition.statusChanged ? { last_changed_at: checkedAtIso } : {}),
      lease_until: null,
    },
    { expectedUrl: monitor.url },
  );

  if (!applied) {
    try {
      await context.store.releaseLease(monitor.id);
    } catch (releaseErr) {
      console.error(
        `Failed to release lease for monitor ${monitor.id}:`,
        releaseErr instanceof Error ? releaseErr.message : releaseErr,
      );
    }
    return {
      skipped: true,
      incidentOpened: false,
      incidentResolved: false,
      alertsSent: 0,
      alertsFailed: 0,
      pushSent: 0,
      pushFailed: 0,
      pushPruned: 0,
    };
  }

  await context.store.insertCheck(monitor.id, outcome, checkedAtIso);

  let incidentOpened = false;
  let incidentResolved = false;
  let alertsSent = 0;
  let alertsFailed = 0;
  let pushSent = 0;
  let pushFailed = 0;
  let pushPruned = 0;

  let alertIncidentId: number | undefined;
  let alertOpenedAt: string | undefined;
  let shouldDispatchAlert = transition.alertEvent !== 'none';

  if (transition.incidentAction === 'open') {
    const opened = await context.store.openIncident(monitor.id, {
      opened_at: checkedAtIso,
      initial_status_code: outcome.statusCode,
      initial_error: outcome.error,
      last_error: outcome.error,
      summary: transition.summary ?? 'Check failed',
    });
    if (opened.alreadyOpen) {
      shouldDispatchAlert = false;
      if (opened.id > 0) {
        await context.store.updateIncidentError(opened.id, outcome.error);
      }
    } else {
      alertIncidentId = opened.id;
      alertOpenedAt = checkedAtIso;
      incidentOpened = true;
    }
  } else if (transition.incidentAction === 'update' && openIncident) {
    await context.store.updateIncidentError(openIncident.id, outcome.error);
  } else if (transition.incidentAction === 'resolve' && openIncident) {
    await context.store.resolveIncident(openIncident.id, checkedAtIso);
    alertIncidentId = openIncident.id;
    alertOpenedAt = openIncident.opened_at;
    incidentResolved = true;
  }

  if (shouldDispatchAlert && transition.alertEvent !== 'none') {
    const [channels, subscriptions] = await Promise.all([
      context.getChannels(monitor.user_id),
      context.getPushSubscriptions(monitor.user_id).catch((err) => {
        console.error('Failed to load push subscriptions:', err instanceof Error ? err.message : err);
        return [] as PushSubscriptionRecord[];
      }),
    ]);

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
        channels.map((channel) => context.deliverAlertFn(channel, alertInput)),
      );
      alertsSent = deliveries.filter((item) => item.ok).length;
      alertsFailed = deliveries.length - alertsSent;
    }

    if (subscriptions.length > 0) {
      try {
        const pushSummary = await context.deliverPushFn(
          subscriptions,
          {
            event: transition.alertEvent,
            monitorId: monitor.id,
            monitorName: monitor.name,
            statusCode: outcome.statusCode,
            error: outcome.error,
            summary: transition.summary,
          },
          (ids) => context.prunePushSubscriptions(monitor.user_id, ids),
        );
        pushSent = pushSummary.sent;
        pushFailed = pushSummary.failed;
        pushPruned = pushSummary.pruned;
      } catch (err) {
        console.error('Push alert dispatch failed:', err instanceof Error ? err.message : err);
      }
    }

    if (
      alertIncidentId !== undefined &&
      alertIncidentId > 0 &&
      (channels.length > 0 || subscriptions.length > 0)
    ) {
      await context.store.updateIncidentAlertStatus(
        alertIncidentId,
        alertsSent + pushSent > 0 ? 'sent' : 'failed',
      );
    }
  }

  return {
    skipped: false,
    outcome,
    nextStatus: transition.nextStatus,
    checkedAt: checkedAtIso,
    incidentOpened,
    incidentResolved,
    alertsSent,
    alertsFailed,
    pushSent,
    pushFailed,
    pushPruned,
  };
}

/**
 * Interleaves due monitors across users in round-robin order (preserving each user's
 * oldest-due ordering) so one heavy user cannot starve others in a bounded batch.
 */
export function orderDueMonitorsFairly(
  monitors: readonly DueMonitorRecord[],
  limit: number,
): DueMonitorRecord[] {
  const safeLimit = Math.max(0, Math.floor(limit));
  if (safeLimit === 0 || monitors.length === 0) return [];

  const buckets = new Map<string, DueMonitorRecord[]>();
  for (const monitor of monitors) {
    const queue = buckets.get(monitor.user_id);
    if (queue) {
      queue.push(monitor);
    } else {
      buckets.set(monitor.user_id, [monitor]);
    }
  }

  const queues = [...buckets.values()];
  const ordered: DueMonitorRecord[] = [];
  let round = 0;

  while (ordered.length < safeLimit) {
    let addedInRound = false;
    for (const queue of queues) {
      const next = queue[round];
      if (!next) continue;
      ordered.push(next);
      addedInRound = true;
      if (ordered.length >= safeLimit) break;
    }
    if (!addedInRound) break;
    round += 1;
  }

  return ordered;
}

/**
 * Claims due monitors with a short lease, executes checks with 1 retry and bounded concurrency,
 * applies incident state transitions, and dispatches SSRF-guarded webhook & Web Push alerts.
 */
export async function runDueChecks(deps: CheckRunnerDeps = {}): Promise<RunChecksSummary> {
  const now = deps.now ?? (() => new Date());
  const startMs = now().getTime();
  const store = deps.store ?? createSupabaseStore();
  const requestFn = deps.requestFn ?? ((url, opts) => safeRequest(url, opts));
  const deliverAlertFn =
    deps.deliverAlertFn ?? ((channel, input) => deliverAlert(channel, input, requestFn));
  const deliverPushFn = deps.deliverPushFn ?? defaultDeliverPushFn;

  const concurrency = deps.concurrency ?? DEFAULT_CONCURRENCY;
  const dueIntervalMs = deps.dueIntervalMs ?? DEFAULT_DUE_INTERVAL_MS;
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const batchLimit = deps.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  const nowDate = now();
  const nowIso = nowDate.toISOString();
  const dueCutoffIso = new Date(nowDate.getTime() - dueIntervalMs).toISOString();
  const leaseUntilIso = new Date(nowDate.getTime() + leaseDurationMs).toISOString();

  const poolLimit = Math.min(Math.max(batchLimit, batchLimit * 5), 500);
  const rawCandidates = await store.listDueMonitors(dueCutoffIso, poolLimit);
  const eligible: DueMonitorRecord[] = [];
  let preSkipped = 0;

  for (const monitor of rawCandidates) {
    if (monitor.is_paused || monitor.current_status === 'paused') {
      preSkipped += 1;
      continue;
    }
    if (monitor.lease_until && Date.parse(monitor.lease_until) >= nowDate.getTime()) {
      preSkipped += 1;
      continue;
    }
    eligible.push(monitor);
  }

  const candidates = orderDueMonitorsFairly(eligible, batchLimit);
  const channelCache = new Map<string, AlertChannelRecord[]>();
  const pushCache = new Map<string, PushSubscriptionRecord[]>();

  const summary: RunChecksSummary = {
    checked: 0,
    skipped: preSkipped,
    errors: 0,
    up: 0,
    down: 0,
    incidentsOpened: 0,
    incidentsResolved: 0,
    alertsSent: 0,
    alertsFailed: 0,
    pushSent: 0,
    pushFailed: 0,
    pushPruned: 0,
    durationMs: 0,
  };

  async function getChannels(userId: string): Promise<AlertChannelRecord[]> {
    const cached = channelCache.get(userId);
    if (cached) return cached;
    const rows = await store.listEnabledAlertChannels(userId);
    channelCache.set(userId, rows);
    return rows;
  }

  async function getPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    if (!store.listPushSubscriptions) return [];
    const cached = pushCache.get(userId);
    if (cached) return cached;
    const rows = await store.listPushSubscriptions(userId);
    pushCache.set(userId, rows);
    return rows;
  }

  async function prunePushSubscriptions(userId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const cached = pushCache.get(userId);
    if (cached) {
      pushCache.set(
        userId,
        cached.filter((sub) => !idSet.has(sub.id)),
      );
    }
    if (store.deletePushSubscriptionsByIds) {
      await store.deletePushSubscriptionsByIds(ids);
    }
  }

  await mapWithConcurrency(candidates, concurrency, async (monitor) => {
    let claimed = false;
    try {
      claimed = await store.claimMonitor(monitor.id, nowIso, leaseUntilIso);
      if (!claimed) {
        summary.skipped += 1;
        return;
      }

      const result = await executeAndPersistMonitorCheck(monitor, {
        store,
        requestFn,
        deliverAlertFn,
        deliverPushFn,
        getChannels,
        getPushSubscriptions,
        prunePushSubscriptions,
        now,
        sleep: deps.sleep,
        retryDelayMs,
      });
      if (result.skipped || !result.outcome) {
        summary.skipped += 1;
        return;
      }
      summary.checked += 1;
      if (result.outcome.isUp) summary.up += 1;
      else summary.down += 1;
      if (result.incidentOpened) summary.incidentsOpened += 1;
      if (result.incidentResolved) summary.incidentsResolved += 1;
      summary.alertsSent += result.alertsSent;
      summary.alertsFailed += result.alertsFailed;
      summary.pushSent += result.pushSent;
      summary.pushFailed += result.pushFailed;
      summary.pushPruned += result.pushPruned;
    } catch (error) {
      summary.errors += 1;
      console.error(
        `Check failed for monitor ${monitor.id}:`,
        error instanceof Error ? error.message : error,
      );
      if (claimed) {
        try {
          await store.releaseLease(monitor.id);
        } catch (releaseErr) {
          console.error(
            `Failed to release lease for monitor ${monitor.id}:`,
            releaseErr instanceof Error ? releaseErr.message : releaseErr,
          );
        }
      }
    }
  });

  summary.durationMs = Math.max(0, now().getTime() - startMs);
  return summary;
}

export type SingleMonitorCheckResult =
  | { status: 'not_found' }
  | { status: 'paused' }
  | { status: 'in_progress' }
  | { status: 'cooldown'; retryAfterSec: number }
  | {
      status: 'checked';
      isUp: boolean;
      nextStatus: MonitorStatus;
      statusCode: number | null;
      latencyMs: number | null;
      error: string | null;
      attempts: 1 | 2;
      checkedAt: string;
    };

export interface SingleCheckDeps extends CheckRunnerDeps {
  cooldownMs?: number;
}

/**
 * Triggers an immediate SSRF-guarded check for a single monitor owned by `userId`.
 * Enforces a per-monitor cooldown and atomic lease claim so manual triggers cannot
 * flood target endpoints or race the scheduled runner.
 */
export async function runSingleMonitorCheck(
  monitorId: string,
  userId: string,
  deps: SingleCheckDeps = {},
): Promise<SingleMonitorCheckResult> {
  const now = deps.now ?? (() => new Date());
  const store = deps.store ?? createSupabaseStore();
  if (!store.getMonitorForUser) {
    throw new Error('Store does not implement getMonitorForUser.');
  }

  const monitor = await store.getMonitorForUser(monitorId, userId);
  if (!monitor) return { status: 'not_found' };
  if (monitor.is_paused || monitor.current_status === 'paused') {
    return { status: 'paused' };
  }

  const nowDate = now();
  const cooldownMs = deps.cooldownMs ?? MANUAL_CHECK_COOLDOWN_MS;
  if (monitor.last_checked_at) {
    const elapsed = nowDate.getTime() - Date.parse(monitor.last_checked_at);
    if (Number.isFinite(elapsed) && elapsed < cooldownMs) {
      return {
        status: 'cooldown',
        retryAfterSec: Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000)),
      };
    }
  }

  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const nowIso = nowDate.toISOString();
  const leaseUntilIso = new Date(nowDate.getTime() + leaseDurationMs).toISOString();

  const claimed = await store.claimMonitor(monitor.id, nowIso, leaseUntilIso);
  if (!claimed) return { status: 'in_progress' };

  const requestFn = deps.requestFn ?? ((url, opts) => safeRequest(url, opts));
  const deliverAlertFn =
    deps.deliverAlertFn ?? ((channel, input) => deliverAlert(channel, input, requestFn));
  const deliverPushFn = deps.deliverPushFn ?? defaultDeliverPushFn;
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  try {
    const result = await executeAndPersistMonitorCheck(monitor, {
      store,
      requestFn,
      deliverAlertFn,
      deliverPushFn,
      getChannels: (uid) => store.listEnabledAlertChannels(uid),
      getPushSubscriptions: (uid) =>
        store.listPushSubscriptions ? store.listPushSubscriptions(uid) : Promise.resolve([]),
      prunePushSubscriptions: (_uid, ids) =>
        store.deletePushSubscriptionsByIds ? store.deletePushSubscriptionsByIds(ids) : Promise.resolve(),
      now,
      sleep: deps.sleep,
      retryDelayMs,
    });
    if (result.skipped || !result.outcome || !result.checkedAt || !result.nextStatus) {
      return { status: 'paused' };
    }
    return {
      status: 'checked',
      isUp: result.outcome.isUp,
      nextStatus: result.nextStatus,
      statusCode: result.outcome.statusCode,
      latencyMs: result.outcome.latencyMs,
      error: result.outcome.error,
      attempts: result.outcome.attempts,
      checkedAt: result.checkedAt,
    };
  } catch (error) {
    await store.releaseLease(monitor.id);
    throw error;
  }
}
