import { z } from 'zod';
import {
  deliverAlert,
  type AlertChannelRecord,
  type AlertDeliveryResult,
  type AlertPayloadInput,
} from '../_lib/alerts.js';
import { readJsonBody, requireAuthenticatedUser, type GetUserFn } from '../_lib/auth.js';
import { createAdminClient } from '../_lib/supabase.js';

const testWebhookSchema = z.union([
  z.object({
    channelId: z.number().int().positive(),
  }),
  z.object({
    channelType: z.enum(['discord', 'slack', 'webhook']),
    webhookUrl: z.string().trim().min(1, 'Webhook URL is required.').max(2048),
    name: z.string().trim().min(1).max(60).optional(),
  }),
]);

export interface WebhookTestStore {
  getChannelForUser(channelId: number, userId: string): Promise<AlertChannelRecord | null>;
  recordTestResult(channelId: number, testedAtIso: string, error: string | null): Promise<void>;
}

export interface WebhookTestDeps {
  getUser?: GetUserFn;
  store?: WebhookTestStore;
  deliverAlertFn?: (
    channel: AlertChannelRecord,
    input: AlertPayloadInput,
  ) => Promise<AlertDeliveryResult>;
  now?: () => Date;
}

function createSupabaseStore(): WebhookTestStore {
  const client = createAdminClient();
  return {
    async getChannelForUser(channelId, userId) {
      const { data, error } = await client
        .from('alert_channels')
        .select('id, name, channel_type, webhook_url, is_enabled')
        .eq('id', channelId)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to fetch alert channel: ${error.message}`);
      }
      return (data as AlertChannelRecord | null) ?? null;
    },

    async recordTestResult(channelId, testedAtIso, errorMessage) {
      await client
        .from('alert_channels')
        .update({ last_tested_at: testedAtIso, last_error: errorMessage })
        .eq('id', channelId);
    },
  };
}

export async function handleWebhookTest(
  request: Request,
  deps: WebhookTestDeps = {},
): Promise<Response> {
  const auth = await requireAuthenticatedUser(request, deps.getUser);
  if (!auth.ok) return auth.response;

  const rawBody = await readJsonBody(request);
  const parsed = testWebhookSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid webhook test payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const now = deps.now ?? (() => new Date());
  const deliver = deps.deliverAlertFn ?? ((ch, payload) => deliverAlert(ch, payload));

  let channel: AlertChannelRecord;
  let store: WebhookTestStore | null = null;
  let isPersistedChannel = false;

  if ('channelId' in parsed.data) {
    store = deps.store ?? createSupabaseStore();
    const existing = await store.getChannelForUser(parsed.data.channelId, auth.user.id);
    if (!existing) {
      return Response.json(
        { ok: false, error: 'Alert channel not found.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    channel = existing;
    isPersistedChannel = true;
  } else {
    channel = {
      id: 0,
      name: parsed.data.name ?? 'Test webhook',
      channel_type: parsed.data.channelType,
      webhook_url: parsed.data.webhookUrl,
      is_enabled: true,
    };
  }

  const checkedAt = now().toISOString();
  const payload: AlertPayloadInput = {
    event: 'monitor.test',
    monitor: {
      id: '00000000-0000-0000-0000-000000000000',
      name: channel.name,
      url: 'https://pingjar.example.com/health',
      expectedStatus: 200,
    },
    check: {
      statusCode: 200,
      latencyMs: 42,
      error: null,
      attempts: 1,
      checkedAt,
    },
  };

  const result = await deliver(channel, payload);

  if (isPersistedChannel && store) {
    await store.recordTestResult(channel.id, checkedAt, result.ok ? null : result.error);
  }

  return Response.json(
    {
      ok: result.ok,
      statusCode: result.statusCode,
      error: result.error,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request): Promise<Response> {
  return handleWebhookTest(request);
}
