// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handleDeleteAccount } from '../../api/account.js';
import { handleCheckUrl } from '../../api/monitors/check-url.js';
import { handleWebhookTest, type WebhookTestStore } from '../../api/webhooks/test.js';

const validUser = async () => ({ id: 'user-1', email: 'dev@example.com' });
const authHeaders = {
  authorization: 'Bearer valid-jwt',
  'content-type': 'application/json',
};

describe('POST /api/monitors/check-url', () => {
  it('returns 401 without a valid JWT', async () => {
    const res = await handleCheckUrl(
      new Request('https://pingjar.example/api/monitors/check-url', {
        method: 'POST',
        body: JSON.stringify({ url: 'https://example.com' }),
      }),
      { getUser: async () => null },
    );
    expect(res.status).toBe(401);
  });

  it('allows public URLs without leaking resolved IPs', async () => {
    const res = await handleCheckUrl(
      new Request('https://pingjar.example/api/monitors/check-url', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ url: 'https://status.example.com/health' }),
      }),
      {
        getUser: validUser,
        ssrf: { lookup: async () => [{ address: '93.184.216.34', family: 4 }] },
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      normalizedUrl: 'https://status.example.com/health',
      hostname: 'status.example.com',
      port: 443,
    });
    expect(body).not.toHaveProperty('addresses');
    expect(body).not.toHaveProperty('pinned');
  });

  it('reports SSRF rejections cleanly with ok: false and redacts exact IPs', async () => {
    const res = await handleCheckUrl(
      new Request('https://pingjar.example/api/monitors/check-url', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
      }),
      { getUser: validUser },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; code: string; error: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe('BLOCKED_IP');
    expect(body.error).not.toContain('169.254.169.254');

    const dnsBlocked = await handleCheckUrl(
      new Request('https://pingjar.example/api/monitors/check-url', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ url: 'https://internal.example.com/' }),
      }),
      {
        getUser: validUser,
        ssrf: { lookup: async () => [{ address: '10.0.0.99', family: 4 }] },
      },
    );
    expect(dnsBlocked.status).toBe(200);
    const dnsBody = (await dnsBlocked.json()) as { ok: boolean; code: string; error: string };
    expect(dnsBody.ok).toBe(false);
    expect(dnsBody.code).toBe('BLOCKED_IP');
    expect(dnsBody.error).not.toContain('10.0.0.99');
  });
});

describe('POST /api/webhooks/test', () => {
  it('returns 400 for malformed payload', async () => {
    const res = await handleWebhookTest(
      new Request('https://pingjar.example/api/webhooks/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ wrong: true }),
      }),
      { getUser: validUser },
    );
    expect(res.status).toBe(400);
  });

  it('sends a test ping for draft webhooks without touching the database', async () => {
    const deliverAlertFn = vi.fn(async () => ({
      channelId: 0,
      ok: true,
      statusCode: 204,
      error: null,
    }));

    const res = await handleWebhookTest(
      new Request('https://pingjar.example/api/webhooks/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          channelType: 'discord',
          webhookUrl: 'https://discord.com/api/webhooks/123/abc',
          name: 'Ops',
        }),
      }),
      { getUser: validUser, deliverAlertFn },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, statusCode: 204, error: null });
    expect(deliverAlertFn).toHaveBeenCalledWith(
      expect.objectContaining({ channel_type: 'discord', name: 'Ops' }),
      expect.objectContaining({ event: 'monitor.test' }),
    );
  });

  it('returns 404 when a persisted channel does not belong to the caller', async () => {
    const store: WebhookTestStore = {
      getChannelForUser: vi.fn(async () => null),
      recordTestResult: vi.fn(async () => {}),
    };

    const res = await handleWebhookTest(
      new Request('https://pingjar.example/api/webhooks/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ channelId: 99 }),
      }),
      { getUser: validUser, store },
    );
    expect(res.status).toBe(404);
    expect(store.getChannelForUser).toHaveBeenCalledWith(99, 'user-1');
    expect(store.recordTestResult).not.toHaveBeenCalled();
  });

  it('records last test outcome on persisted channels owned by the caller', async () => {
    const store: WebhookTestStore = {
      getChannelForUser: vi.fn(async () => ({
        id: 5,
        name: 'Slack Ops',
        channel_type: 'slack' as const,
        webhook_url: 'https://hooks.slack.com/services/a/b/c',
        is_enabled: true,
      })),
      recordTestResult: vi.fn(async () => {}),
    };
    const deliverAlertFn = vi.fn(async () => ({
      channelId: 5,
      ok: true,
      statusCode: 200,
      error: null,
    }));

    const res = await handleWebhookTest(
      new Request('https://pingjar.example/api/webhooks/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ channelId: 5 }),
      }),
      {
        getUser: validUser,
        store,
        deliverAlertFn,
        now: () => new Date('2026-12-28T02:10:00.000Z'),
      },
    );
    expect(res.status).toBe(200);
    expect(store.recordTestResult).toHaveBeenCalledWith(5, '2026-12-28T02:10:00.000Z', null);
  });
});

describe('DELETE /api/account', () => {
  it('requires confirm: "DELETE"', async () => {
    const deleteUserById = vi.fn();
    const res = await handleDeleteAccount(
      new Request('https://pingjar.example/api/account', {
        method: 'DELETE',
        headers: authHeaders,
        body: JSON.stringify({ confirm: 'nope' }),
      }),
      { getUser: validUser, deleteUserById },
    );
    expect(res.status).toBe(400);
    expect(deleteUserById).not.toHaveBeenCalled();
  });

  it('deletes the authenticated user when confirmed', async () => {
    const deleteUserById = vi.fn(async () => ({ error: null }));
    const res = await handleDeleteAccount(
      new Request('https://pingjar.example/api/account', {
        method: 'DELETE',
        headers: authHeaders,
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
      { getUser: validUser, deleteUserById },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(deleteUserById).toHaveBeenCalledWith('user-1');
  });

  it('returns 500 when Supabase Admin deletion fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handleDeleteAccount(
      new Request('https://pingjar.example/api/account', {
        method: 'DELETE',
        headers: authHeaders,
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
      { getUser: validUser, deleteUserById: async () => ({ error: 'admin error' }) },
    );
    expect(res.status).toBe(500);
  });
});
