import { sendNotification as webpushSendNotification } from 'web-push';
import { z } from 'zod';
import { parseAndValidateUrl, SsrfError, validateAndResolveUrl, type SsrfDeps } from './ssrf.js';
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

export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';

export type SendNotificationFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { vapidDetails: VapidConfig; TTL: number; urgency: PushUrgency },
) => Promise<unknown>;

const MAX_SUBSCRIPTIONS_PER_DISPATCH = 20;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+={0,2}$/;
const VAPID_KEY_REGEX = /^[A-Za-z0-9_-]+$/;
export const DEFAULT_ALERT_TTL_SECONDS = 3600;
export const TEST_PUSH_TTL_SECONDS = 60;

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
 * Validates that a Web Push endpoint uses HTTPS on port 443 and does not target
 * localhost, private RFC 1918/CGNAT ranges, link-local/metadata IPs, or local domains.
 */
export async function validatePushEndpoint(
  rawEndpoint: string,
  ssrfDeps: SsrfDeps = {},
): Promise<string> {
  const parsed = parseAndValidateUrl(rawEndpoint);
  if (parsed.url.protocol !== 'https:') {
    throw new SsrfError('BLOCKED_SCHEME', 'Push endpoints must use https://.');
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

const defaultSendNotification: SendNotificationFn = (subscription, payload, options) =>
  webpushSendNotification(subscription, payload, options);

/**
 * Sends a JSON Web Push payload to each subscription, verifying HTTP 2xx outcomes,
 * logging safe failure metadata (host + statusCode only), and pruning HTTP 404/410 rows.
 */
export async function sendPushBatch(
  subscriptions: readonly PushSubscriptionRecord[],
  payload: PushPayload,
  deps: {
    vapidConfig?: VapidConfig | null;
    sendNotification?: SendNotificationFn;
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

  const sendFn = deps.sendNotification ?? defaultSendNotification;
  const serialized = JSON.stringify(payload);
  const ttlSeconds = deps.ttlSeconds ?? DEFAULT_ALERT_TTL_SECONDS;
  const urgency = deps.urgency ?? 'high';
  const targets = subscriptions.slice(0, MAX_SUBSCRIPTIONS_PER_DISPATCH);

  let sent = 0;
  let failed = 0;
  const prunedIds: string[] = [];
  const statusCodes = new Set<number>();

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
          statusCodes.add(statusCode);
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
        if (statusCode !== null) {
          statusCodes.add(statusCode);
        }
        if (isExpiredPushError(err)) {
          prunedIds.push(sub.id);
        }
        console.error('Web Push delivery failed:', {
          host: safeEndpointHost(sub.endpoint),
          statusCode,
          errorName: err instanceof Error ? err.name : 'UnknownError',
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
    errorStatusCodes: [...statusCodes].sort((a, b) => a - b),
  };
}

export function createSupabasePushStore(): PushStore {
  const client = createAdminClient();

  return {
    async upsertSubscription(input) {
      const { data, error } = await client
        .from('push_subscriptions')
        .upsert(input, { onConflict: 'endpoint' })
        .select('id')
        .single();

      if (error) {
        throw new Error(`Failed to save push subscription: ${error.message}`);
      }
      return { id: (data as { id: string }).id };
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
