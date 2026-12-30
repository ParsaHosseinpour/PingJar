import { generateRequestDetails } from 'web-push';
import { z } from 'zod';
import {
  parseAndValidateUrl,
  safeRequest,
  SsrfError,
  validateAndResolveUrl,
  type SafeRequestOptions,
  type SafeResponse,
  type SsrfDeps,
} from './ssrf.js';
import { truncateText } from './state.js';
import { createAdminClient } from './supabase.js';

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string | null;
  created_at?: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface PushMonitorInput {
  event: 'monitor.down' | 'monitor.up';
  monitorId: string;
  monitorName: string;
  statusCode: number | null;
  error: string | null;
  summary: string | null;
}

export interface PushDeliverySummary {
  attempted: number;
  sent: number;
  failed: number;
  pruned: number;
  prunedIds: string[];
  /** Filtered to safe codes only (403, 404, 410) so arbitrary upstream statuses never leak to browsers. */
  errorStatusCodes: number[];
}

export interface PushStore {
  upsertSubscription(input: {
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    device_label: string | null;
  }): Promise<{ id: string }>;
  listSubscriptionsForUser(userId: string): Promise<PushSubscriptionRecord[]>;
  deleteSubscriptionForUser(userId: string, endpoint: string): Promise<boolean>;
  deleteSubscriptionsByIds(ids: readonly string[]): Promise<void>;
}

export class PushOwnershipError extends Error {
  constructor(message = 'This push subscription is already registered to another account.') {
    super(message);
    this.name = 'PushOwnershipError';
  }
}

export class PushLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushLimitError';
  }
}

export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';

export type SendNotificationFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { vapidDetails: VapidConfig; TTL: number; urgency: PushUrgency },
) => Promise<unknown>;

export type PushSafeRequestFn = (
  url: string,
  options?: SafeRequestOptions,
  deps?: SsrfDeps,
) => Promise<SafeResponse>;

const MAX_SUBSCRIPTIONS_PER_DISPATCH = 20;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+={0,2}$/;
const VAPID_KEY_REGEX = /^[A-Za-z0-9_-]+$/;
const PUSH_REQUEST_TIMEOUT_MS = 5000;
const PUSH_MAX_RESPONSE_BYTES = 1024;
export const DEFAULT_ALERT_TTL_SECONDS = 3600;
export const TEST_PUSH_TTL_SECONDS = 60;

const EXACT_ALLOWED_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);
const ALLOWED_PUSH_HOST_SUFFIXES = ['.notify.windows.com'];
const SAFE_EXPOSED_STATUS_CODES = new Set([403, 404, 410]);

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().trim().min(1, 'Push endpoint is required.').max(2048),
  keys: z.object({
    p256dh: z
      .string()
      .trim()
      .min(16, 'Invalid push encryption key.')
      .max(256)
      .regex(BASE64URL_REGEX, 'Invalid push encryption key format.'),
    auth: z
      .string()
      .trim()
      .min(8, 'Invalid push auth secret.')
      .max(128)
      .regex(BASE64URL_REGEX, 'Invalid push auth secret format.'),
  }),
  deviceLabel: z
    .string()
    .trim()
    .max(80, 'Device label must be 80 characters or fewer.')
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

export type ValidatedPushSubscription = z.output<typeof pushSubscriptionSchema>;

/**
 * Checks whether a hostname matches PingJar's browser push-service allowlist
 * (plus any exact hostnames explicitly opted in via `PUSH_EXTRA_ALLOWED_HOSTS`).
 */
export function isAllowedPushHost(
  hostname: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return false;
  if (EXACT_ALLOWED_PUSH_HOSTS.has(normalized)) return true;
  if (
    ALLOWED_PUSH_HOST_SUFFIXES.some(
      (suffix) => normalized.endsWith(suffix) && normalized.length > suffix.length,
    )
  ) {
    return true;
  }
  const extraRaw = env.PUSH_EXTRA_ALLOWED_HOSTS?.trim();
  if (extraRaw) {
    const extras = extraRaw
      .split(',')
      .map((entry) => entry.trim().toLowerCase().replace(/\.$/, ''))
      .filter(Boolean);
    if (extras.includes(normalized)) return true;
  }
  return false;
}

/**
 * Reads VAPID configuration from server environment variables.
 * Returns null if any required value is missing or malformed so callers fail gracefully.
 */
export function getVapidConfig(env: NodeJS.ProcessEnv = process.env): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.VAPID_SUBJECT?.trim() ?? '';

  if (!publicKey || !privateKey || !subject) return null;
  if (!subject.startsWith('mailto:') && !subject.startsWith('https://')) return null;
  if (!VAPID_KEY_REGEX.test(publicKey) || !VAPID_KEY_REGEX.test(privateKey)) {
    console.error('Invalid VAPID key format: expected unpadded base64url strings.');
    return null;
  }

  return { publicKey, privateKey, subject };
}

/**
 * Validates that a Web Push endpoint uses HTTPS on port 443, belongs to an allowlisted
 * browser push host, and resolves only to public non-reserved IP addresses.
 */
export async function validatePushEndpoint(
  rawEndpoint: string,
  ssrfDeps: SsrfDeps = {},
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  const parsed = parseAndValidateUrl(rawEndpoint);
  if (parsed.url.protocol !== 'https:') {
    throw new SsrfError('BLOCKED_SCHEME', 'Push endpoints must use https://.');
  }
  if (!isAllowedPushHost(parsed.hostname, options.env)) {
    throw new SsrfError('BLOCKED_HOST', 'Push endpoint host is not allowed.');
  }
  const resolved = await validateAndResolveUrl(parsed.url.href, ssrfDeps);
  return resolved.url.href;
}

/**
 * Builds a compact push payload containing only safe status details (never raw URLs/tokens).
 */
export function buildMonitorPushPayload(input: PushMonitorInput): PushPayload {
  const safeName = truncateText(input.monitorName.trim() || 'Monitor', 60);
  const url = `/monitors/${input.monitorId}`;
  const tag = `pingjar-monitor-${input.monitorId}`;

  if (input.event === 'monitor.down') {
    const detail = input.summary
      ? truncateText(input.summary, 120)
      : input.error
        ? truncateText(input.error, 120)
        : input.statusCode !== null
          ? `HTTP ${input.statusCode}`
          : 'Check failed twice in a row.';
    return {
      title: `${safeName} is down`,
      body: detail,
      url,
      tag,
    };
  }

  return {
    title: `${safeName} recovered`,
    body:
      input.summary
        ? truncateText(input.summary, 120)
        : input.statusCode !== null
          ? `Operational (HTTP ${input.statusCode})`
          : 'Back operational.',
    url,
    tag,
  };
}

export function buildTestPushPayload(nowMs: number = Date.now()): PushPayload {
  return {
    title: 'PingJar test alert',
    body: 'Phone push notifications are working.',
    url: '/settings',
    tag: `pingjar-test-${nowMs}`,
  };
}

function getNumericStatusCode(value: unknown): number | null {
  if (typeof value !== 'object' || value === null || !('statusCode' in value)) {
    return null;
  }
  const statusCode = (value as { statusCode?: unknown }).statusCode;
  return typeof statusCode === 'number' && Number.isInteger(statusCode) ? statusCode : null;
}

function safeEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'invalid-host';
  }
}

/**
 * Detects expired/unsubscribed push endpoints (`404 Not Found` / `410 Gone`).
 */
export function isExpiredPushError(err: unknown): boolean {
  const statusCode = getNumericStatusCode(err);
  return statusCode === 404 || statusCode === 410;
}

function normalizePushHeaders(rawHeaders: Record<string, unknown> | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!rawHeaders) return headers;
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value !== undefined && value !== null) {
      headers[key] = String(value);
    }
  }
  return headers;
}

/**
 * Encrypts a push message via `web-push` `generateRequestDetails()` and delivers it
 * through `safeRequest` (host allowlist + DNS IP pinning + 0 redirects + 5s timeout).
 */
export function createSafePushSender(
  requestFn: PushSafeRequestFn = safeRequest,
  ssrfDeps: SsrfDeps = {},
  env: NodeJS.ProcessEnv = process.env,
): SendNotificationFn {
  return async (subscription, payload, options) => {
    const parsed = parseAndValidateUrl(subscription.endpoint);
    if (parsed.url.protocol !== 'https:') {
      throw new SsrfError('BLOCKED_SCHEME', 'Push endpoints must use https://.');
    }
    if (!isAllowedPushHost(parsed.hostname, env)) {
      throw new SsrfError('BLOCKED_HOST', 'Push endpoint host is not allowed.');
    }

    const details = generateRequestDetails(
      { endpoint: parsed.url.href, keys: subscription.keys },
      payload,
      {
        vapidDetails: options.vapidDetails,
        TTL: options.TTL,
        urgency: options.urgency,
      },
    );

    const response = await requestFn(
      details.endpoint,
      {
        method: 'POST',
        headers: normalizePushHeaders(details.headers as Record<string, unknown> | undefined),
        body: details.body,
        maxRedirects: 0,
        timeoutMs: PUSH_REQUEST_TIMEOUT_MS,
        drainBody: false,
        maxBodyBytes: PUSH_MAX_RESPONSE_BYTES,
      },
      ssrfDeps,
    );

    return { statusCode: response.statusCode };
  };
}

/**
 * Sends a JSON Web Push payload to each subscription via `safeRequest`, verifies HTTP 2xx
 * outcomes, logs safe failure metadata server-side (host + raw statusCode only), exposes
 * only safe mapped status codes (`403`/`404`/`410`), and prunes HTTP 404/410 rows.
 */
export async function sendPushBatch(
  subscriptions: readonly PushSubscriptionRecord[],
  payload: PushPayload,
  deps: {
    vapidConfig?: VapidConfig | null;
    sendNotification?: SendNotificationFn;
    requestFn?: PushSafeRequestFn;
    ssrfDeps?: SsrfDeps;
    env?: NodeJS.ProcessEnv;
    deleteByIds?: (ids: readonly string[]) => Promise<void>;
    ttlSeconds?: number;
    urgency?: PushUrgency;
  } = {},
): Promise<PushDeliverySummary> {
  const vapidConfig = deps.vapidConfig === undefined ? getVapidConfig() : deps.vapidConfig;
  if (!vapidConfig || subscriptions.length === 0) {
    return {
      attempted: 0,
      sent: 0,
      failed: 0,
      pruned: 0,
      prunedIds: [],
      errorStatusCodes: [],
    };
  }

  const sendFn =
    deps.sendNotification ?? createSafePushSender(deps.requestFn, deps.ssrfDeps, deps.env);
  const serialized = JSON.stringify(payload);
  const ttlSeconds = deps.ttlSeconds ?? DEFAULT_ALERT_TTL_SECONDS;
  const urgency = deps.urgency ?? 'high';
  const targets = subscriptions.slice(0, MAX_SUBSCRIPTIONS_PER_DISPATCH);

  let sent = 0;
  let failed = 0;
  const prunedIds: string[] = [];
  const safeStatusCodes = new Set<number>();

  await Promise.all(
    targets.map(async (sub) => {
      try {
        const result = await sendFn(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          serialized,
          { vapidDetails: vapidConfig, TTL: ttlSeconds, urgency },
        );
        const statusCode = getNumericStatusCode(result);
        if (statusCode !== null && (statusCode < 200 || statusCode >= 300)) {
          failed += 1;
          if (SAFE_EXPOSED_STATUS_CODES.has(statusCode)) {
            safeStatusCodes.add(statusCode);
          }
          if (statusCode === 404 || statusCode === 410) {
            prunedIds.push(sub.id);
          }
          console.error('Web Push delivery returned non-2xx status:', {
            host: safeEndpointHost(sub.endpoint),
            statusCode,
          });
          return;
        }
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode = getNumericStatusCode(err);
        if (statusCode !== null && SAFE_EXPOSED_STATUS_CODES.has(statusCode)) {
          safeStatusCodes.add(statusCode);
        }
        if (isExpiredPushError(err)) {
          prunedIds.push(sub.id);
        }
        console.error('Web Push delivery failed:', {
          host: safeEndpointHost(sub.endpoint),
          statusCode,
          errorName: err instanceof Error ? err.name : 'UnknownError',
          ...(err instanceof SsrfError ? { code: err.code } : {}),
        });
      }
    }),
  );

  if (prunedIds.length > 0 && deps.deleteByIds) {
    try {
      await deps.deleteByIds(prunedIds);
    } catch (err) {
      console.error('Failed to prune expired push subscriptions:', err instanceof Error ? err.message : err);
    }
  }

  return {
    attempted: targets.length,
    sent,
    failed,
    pruned: prunedIds.length,
    prunedIds,
    errorStatusCodes: [...safeStatusCodes].sort((a, b) => a - b),
  };
}

export function createSupabasePushStore(): PushStore {
  const client = createAdminClient();

  return {
    async upsertSubscription(input) {
      const { data: existing, error: lookupError } = await client
        .from('push_subscriptions')
        .select('id, user_id')
        .eq('endpoint', input.endpoint)
        .maybeSingle();

      if (lookupError) {
        throw new Error(`Failed to check existing push subscription: ${lookupError.message}`);
      }

      if (existing) {
        const row = existing as { id: string; user_id: string };
        if (row.user_id !== input.user_id) {
          throw new PushOwnershipError();
        }
        const { data: updated, error: updateError } = await client
          .from('push_subscriptions')
          .update({
            p256dh: input.p256dh,
            auth: input.auth,
            device_label: input.device_label,
          })
          .eq('id', row.id)
          .eq('user_id', input.user_id)
          .select('id')
          .single();

        if (updateError) {
          throw new Error(`Failed to save push subscription: ${updateError.message}`);
        }
        return { id: (updated as { id: string }).id };
      }

      const { data: inserted, error: insertError } = await client
        .from('push_subscriptions')
        .insert(input)
        .select('id')
        .single();

      if (insertError) {
        if (insertError.code === '23505') {
          const { data: raced } = await client
            .from('push_subscriptions')
            .select('id, user_id')
            .eq('endpoint', input.endpoint)
            .maybeSingle();
          const racedRow = raced as { id: string; user_id: string } | null;
          if (racedRow && racedRow.user_id !== input.user_id) {
            throw new PushOwnershipError();
          }
          if (racedRow) {
            return { id: racedRow.id };
          }
        }
        if (insertError.message.includes('Limit reached:')) {
          throw new PushLimitError(insertError.message);
        }
        throw new Error(`Failed to save push subscription: ${insertError.message}`);
      }
      return { id: (inserted as { id: string }).id };
    },

    async listSubscriptionsForUser(userId) {
      const { data, error } = await client
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, device_label, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(MAX_SUBSCRIPTIONS_PER_DISPATCH);

      if (error) {
        throw new Error(`Failed to list push subscriptions: ${error.message}`);
      }
      return (data ?? []) as PushSubscriptionRecord[];
    },

    async deleteSubscriptionForUser(userId, endpoint) {
      const { data, error } = await client
        .from('push_subscriptions')
        .delete()
        .eq('user_id', userId)
        .eq('endpoint', endpoint)
        .select('id');

      if (error) {
        throw new Error(`Failed to delete push subscription: ${error.message}`);
      }
      return Array.isArray(data) && data.length > 0;
    },

    async deleteSubscriptionsByIds(ids) {
      if (ids.length === 0) return;
      const { error } = await client.from('push_subscriptions').delete().in('id', [...ids]);
      if (error) {
        throw new Error(`Failed to prune expired push subscriptions: ${error.message}`);
      }
    },
  };
}
