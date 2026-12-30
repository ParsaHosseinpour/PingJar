import { z } from 'zod';
import { readJsonBody, requireAuthenticatedUser, type GetUserFn } from './_lib/auth.js';
import {
  buildTestPushPayload,
  createSupabasePushStore,
  getVapidConfig,
  PushLimitError,
  PushOwnershipError,
  pushSubscriptionSchema,
  sendPushBatch,
  TEST_PUSH_TTL_SECONDS,
  validatePushEndpoint,
  type PushSafeRequestFn,
  type PushStore,
  type SendNotificationFn,
  type VapidConfig,
} from './_lib/push.js';
import { SsrfError, type SsrfDeps } from './_lib/ssrf.js';

const TEST_COOLDOWN_MS = 15 * 1000;
const MAX_COOLDOWN_ENTRIES = 5000;
const recentTestByUser = new Map<string, number>();

function pruneStaleTestEntries(nowMs: number): void {
  for (const [userId, timestamp] of recentTestByUser.entries()) {
    if (nowMs - timestamp >= TEST_COOLDOWN_MS) {
      recentTestByUser.delete(userId);
    }
  }
  while (recentTestByUser.size > MAX_COOLDOWN_ENTRIES) {
    const oldestKey = recentTestByUser.keys().next().value;
    if (oldestKey === undefined) break;
    recentTestByUser.delete(oldestKey);
  }
}

const subscribeBodySchema = z.object({
  action: z.literal('subscribe'),
  subscription: pushSubscriptionSchema.omit({ deviceLabel: true }),
  deviceLabel: z
    .string()
    .trim()
    .max(80, 'Device label must be 80 characters or fewer.')
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

const testBodySchema = z.object({
  action: z.literal('test'),
});

const deleteBodySchema = z.object({
  endpoint: z.string().trim().min(1, 'Push endpoint is required.').max(2048),
});

export interface PushHandlerDeps {
  getUser?: GetUserFn;
  store?: PushStore;
  vapidConfig?: VapidConfig | null;
  sendNotification?: SendNotificationFn;
  requestFn?: PushSafeRequestFn;
  ssrfDeps?: SsrfDeps;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

export async function handlePushPost(
  request: Request,
  deps: PushHandlerDeps = {},
): Promise<Response> {
  const auth = await requireAuthenticatedUser(request, deps.getUser);
  if (!auth.ok) return auth.response;

  const rawBody = await readJsonBody(request);
  if (!rawBody || typeof rawBody !== 'object') {
    return Response.json(
      { ok: false, error: 'Invalid request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const action = (rawBody as { action?: unknown }).action;
  if (action !== 'subscribe' && action !== 'test') {
    return Response.json(
      { ok: false, error: 'Invalid push action. Expected "subscribe" or "test".' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const vapidConfig = deps.vapidConfig === undefined ? getVapidConfig(deps.env) : deps.vapidConfig;
  if (!vapidConfig) {
    return Response.json(
      { ok: false, error: 'Push notifications are not configured on this server.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const store = deps.store ?? createSupabasePushStore();

  if (action === 'subscribe') {
    const parsed = subscribeBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return Response.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid push subscription.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let safeEndpoint: string;
    try {
      safeEndpoint = await validatePushEndpoint(
        parsed.data.subscription.endpoint,
        deps.ssrfDeps,
        { env: deps.env },
      );
    } catch (err) {
      const message =
        err instanceof SsrfError ? err.message : 'Push endpoint URL is not allowed.';
      return Response.json(
        { ok: false, error: message },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    try {
      const saved = await store.upsertSubscription({
        user_id: auth.user.id,
        endpoint: safeEndpoint,
        p256dh: parsed.data.subscription.keys.p256dh,
        auth: parsed.data.subscription.keys.auth,
        device_label: parsed.data.deviceLabel,
      });

      return Response.json(
        { ok: true, id: saved.id },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    } catch (err) {
      if (err instanceof PushOwnershipError) {
        return Response.json(
          { ok: false, error: err.message },
          { status: 409, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      if (err instanceof PushLimitError) {
        return Response.json(
          { ok: false, error: err.message },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      console.error('POST /api/push subscribe failed:', err instanceof Error ? err.message : err);
      return Response.json(
        { ok: false, error: 'Could not save push subscription.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  const parsedTest = testBodySchema.safeParse(rawBody);
  if (!parsedTest.success) {
    return Response.json(
      { ok: false, error: 'Invalid test push payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const nowMs = (deps.now ?? (() => Date.now()))();
  pruneStaleTestEntries(nowMs);
  const lastTestMs = recentTestByUser.get(auth.user.id);
  if (lastTestMs !== undefined && nowMs - lastTestMs < TEST_COOLDOWN_MS) {
    const retryAfterSec = Math.max(1, Math.ceil((TEST_COOLDOWN_MS - (nowMs - lastTestMs)) / 1000));
    return Response.json(
      { ok: false, error: `Wait ${retryAfterSec}s before sending another test notification.` },
      {
        status: 429,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(retryAfterSec),
        },
      },
    );
  }

  try {
    const subscriptions = await store.listSubscriptionsForUser(auth.user.id);
    if (subscriptions.length === 0) {
      return Response.json(
        { ok: false, error: 'Enable push notifications on at least one device first.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    recentTestByUser.set(auth.user.id, nowMs);
    pruneStaleTestEntries(nowMs);
    const result = await sendPushBatch(subscriptions, buildTestPushPayload(nowMs), {
      vapidConfig,
      sendNotification: deps.sendNotification,
      requestFn: deps.requestFn,
      ssrfDeps: deps.ssrfDeps,
      env: deps.env,
      deleteByIds: (ids) => store.deleteSubscriptionsByIds(ids),
      ttlSeconds: TEST_PUSH_TTL_SECONDS,
      urgency: 'high',
    });

    if (result.sent === 0) {
      const errorMessage =
        result.errorStatusCodes.includes(403)
          ? 'Push service rejected the VAPID key (check that VITE_VAPID_PUBLIC_KEY and VAPID_PUBLIC_KEY match).'
          : result.pruned > 0
            ? 'Your saved push subscription expired. Disable and re-enable notifications.'
            : 'Could not deliver the test push notification.';
      return Response.json(
        {
          ok: false,
          attempted: result.attempted,
          sent: result.sent,
          failed: result.failed,
          pruned: result.pruned,
          ...(result.errorStatusCodes.length > 0
            ? { errorStatusCodes: result.errorStatusCodes }
            : {}),
          error: errorMessage,
        },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return Response.json(
      {
        ok: true,
        attempted: result.attempted,
        sent: result.sent,
        failed: result.failed,
        pruned: result.pruned,
        ...(result.errorStatusCodes.length > 0
          ? { errorStatusCodes: result.errorStatusCodes }
          : {}),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('POST /api/push test failed:', err instanceof Error ? err.message : err);
    return Response.json(
      { ok: false, error: 'Could not send test push notification.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function handlePushDelete(
  request: Request,
  deps: PushHandlerDeps = {},
): Promise<Response> {
  const auth = await requireAuthenticatedUser(request, deps.getUser);
  if (!auth.ok) return auth.response;

  const rawBody = await readJsonBody(request);
  const parsed = deleteBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Push endpoint is required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const store = deps.store ?? createSupabasePushStore();
  try {
    await store.deleteSubscriptionForUser(auth.user.id, parsed.data.endpoint);
    return Response.json(
      { ok: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('DELETE /api/push failed:', err instanceof Error ? err.message : err);
    return Response.json(
      { ok: false, error: 'Could not remove push subscription.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  return handlePushPost(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handlePushDelete(request);
}
