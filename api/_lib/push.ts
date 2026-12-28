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
  sent: number;
  failed: number;
  pruned: number;
  prunedIds: string[];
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

export type SendNotificationFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { vapidDetails: VapidConfig; TTL: number },
) => Promise<unknown>;

const MAX_SUBSCRIPTIONS_PER_DISPATCH = 20;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+={0,2}$/;
const PUSH_TTL_SECONDS = 3600;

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

export function buildTestPushPayload(): PushPayload {
  return {
    title: 'PingJar test alert',
    body: 'Phone push notifications are working.',
    url: '/settings',
    tag: 'pingjar-test',
  };
}

/**
 * Detects expired/unsubscribed push endpoints (`404 Not Found` / `410 Gone`).
 */
export function isExpiredPushError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('statusCode' in err)) {
    return false;
  }
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  return statusCode === 404 || statusCode === 410;
}

const defaultSendNotification: SendNotificationFn = (subscription, payload, options) =>
  webpushSendNotification(subscription, payload, options);

/**
 * Sends a JSON Web Push payload to each subscription, pruning any returning HTTP 404/410.
 */
export async function sendPushBatch(
  subscriptions: readonly PushSubscriptionRecord[],
  payload: PushPayload,
  deps: {
    vapidConfig?: VapidConfig | null;
    sendNotification?: SendNotificationFn;
    deleteByIds?: (ids: readonly string[]) => Promise<void>;
  } = {},
): Promise<PushDeliverySummary> {
  const vapidConfig = deps.vapidConfig === undefined ? getVapidConfig() : deps.vapidConfig;
  if (!vapidConfig || subscriptions.length === 0) {
    return { sent: 0, failed: 0, pruned: 0, prunedIds: [] };
  }

  const sendFn = deps.sendNotification ?? defaultSendNotification;
  const serialized = JSON.stringify(payload);
  const targets = subscriptions.slice(0, MAX_SUBSCRIPTIONS_PER_DISPATCH);

  let sent = 0;
  let failed = 0;
  const prunedIds: string[] = [];

  await Promise.all(
    targets.map(async (sub) => {
      try {
        await sendFn(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          serialized,
          { vapidDetails: vapidConfig, TTL: PUSH_TTL_SECONDS },
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        if (isExpiredPushError(err)) {
          prunedIds.push(sub.id);
        }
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
    sent,
    failed,
    pruned: prunedIds.length,
    prunedIds,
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
