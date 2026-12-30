// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import {
  buildMonitorPushPayload,
  buildTestPushPayload,
  createSafePushSender,
  getVapidConfig,
  isAllowedPushHost,
  isExpiredPushError,
  PushOwnershipError,
  sendPushBatch,
  TEST_PUSH_TTL_SECONDS,
  validatePushEndpoint,
  type PushSafeRequestFn,
  type PushStore,
  type PushSubscriptionRecord,
  type SendNotificationFn,
  type VapidConfig,
} from '../../api/_lib/push.js';
import { handlePushDelete, handlePushPost } from '../../api/push.js';

const VAPID: VapidConfig = {
  publicKey: 'BTestPublicKey1234567890',
  privateKey: 'TestPrivateKey1234567890',
  subject: 'mailto:alerts@pingjar.example',
};

const VALID_KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};

const publicLookup = async () => [{ address: '142.250.190.46', family: 4 as const }];

function makeSubscription(id: string, endpoint: string, userId = 'u1'): PushSubscriptionRecord {
  return {
    id,
    user_id: userId,
    endpoint,
    p256dh: VALID_KEYS.p256dh,
    auth: VALID_KEYS.auth,
    device_label: 'Phone · Chrome',
  };
}

function makePushStore(subs: PushSubscriptionRecord[] = []): PushStore {
  return {
    upsertSubscription: vi.fn(async () => ({ id: 'sub-new' })),
    listSubscriptionsForUser: vi.fn(async () => subs),
    deleteSubscriptionForUser: vi.fn(async () => true),
    deleteSubscriptionsByIds: vi.fn(async () => {}),
  };
}

describe('getVapidConfig', () => {
  it('returns null when required env vars are missing, malformed, or padded', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(getVapidConfig({})).toBeNull();
    expect(
      getVapidConfig({
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        VAPID_SUBJECT: 'invalid-subject',
      }),
    ).toBeNull();
    expect(
      getVapidConfig({
        VAPID_PUBLIC_KEY: 'pub=',
        VAPID_PRIVATE_KEY: 'priv',
        VAPID_SUBJECT: 'mailto:ops@example.com',
      }),
    ).toBeNull();
    expect(
      getVapidConfig({
        VAPID_PUBLIC_KEY: 'pub with space',
        VAPID_PRIVATE_KEY: 'priv',
        VAPID_SUBJECT: 'mailto:ops@example.com',
      }),
    ).toBeNull();
    errorSpy.mockRestore();
  });

  it('returns trimmed config for valid mailto: or https:// subject', () => {
    expect(
      getVapidConfig({
        VAPID_PUBLIC_KEY: ' pub\n',
        VAPID_PRIVATE_KEY: ' priv\r\n',
        VAPID_SUBJECT: ' mailto:ops@example.com ',
      }),
    ).toEqual({
      publicKey: 'pub',
      privateKey: 'priv',
      subject: 'mailto:ops@example.com',
    });
  });
});

describe('isAllowedPushHost', () => {
  it('allows legitimate browser push hosts and rejects arbitrary hosts', () => {
    expect(isAllowedPushHost('fcm.googleapis.com', {})).toBe(true);
    expect(isAllowedPushHost('updates.push.services.mozilla.com', {})).toBe(true);
    expect(isAllowedPushHost('web.push.apple.com', {})).toBe(true);
    expect(isAllowedPushHost('wns2-bl2p.notify.windows.com', {})).toBe(true);
    expect(isAllowedPushHost('notify.windows.com', {})).toBe(false);
    expect(isAllowedPushHost('evil.example.com', {})).toBe(false);
    expect(isAllowedPushHost('fcm.googleapis.com.evil.com', {})).toBe(false);
    expect(isAllowedPushHost('custom.push.example', {})).toBe(false);
    expect(
      isAllowedPushHost('custom.push.example', {
        PUSH_EXTRA_ALLOWED_HOSTS: 'custom.push.example, other.push.example',
      }),
    ).toBe(true);
  });
});

describe('web-push v4 request generation & safeRequest delivery', () => {
  it('generates aes128gcm request with TTL 60, Urgency high, and valid ES256 VAPID header', () => {
    const vapid = generateVAPIDKeys();
    const curve = crypto.createECDH('prime256v1');
    const pub = curve.generateKeys().toString('base64url');
    const auth = crypto.randomBytes(16).toString('base64url');

    const details = generateRequestDetails(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: pub, auth } },
      JSON.stringify(buildTestPushPayload()),
      {
        vapidDetails: {
          subject: 'mailto:alerts@pingjar.example',
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        },
        TTL: TEST_PUSH_TTL_SECONDS,
        urgency: 'high',
      },
    );

    expect(details.method).toBe('POST');
    expect(details.headers.TTL).toBe(60);
    expect(details.headers.Urgency).toBe('high');
    expect(details.headers['Content-Encoding']).toBe('aes128gcm');
    expect(details.headers.Authorization).toMatch(/^vapid t=/);
    expect(details.body.length).toBeGreaterThan(0);
  });

  it('delivers encrypted Buffer payload through safeRequest with 0 redirects, 5s timeout, and 1024-byte cap', async () => {
    const vapid = generateVAPIDKeys();
    const curve = crypto.createECDH('prime256v1');
    const pub = curve.generateKeys().toString('base64url');
    const auth = crypto.randomBytes(16).toString('base64url');

    const requestFn = vi.fn<PushSafeRequestFn>(async (url) => ({
      url,
      statusCode: 201,
      headers: {},
      body: '',
      redirectCount: 0,
      latencyMs: 32,
    }));

    const sender = createSafePushSender(requestFn, { lookup: publicLookup }, {});
    const result = await sender(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/safe-1', keys: { p256dh: pub, auth } },
      JSON.stringify(buildTestPushPayload(42)),
      {
        vapidDetails: {
          subject: 'mailto:alerts@pingjar.example',
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        },
        TTL: TEST_PUSH_TTL_SECONDS,
        urgency: 'high',
      },
    );

    expect(result).toEqual({ statusCode: 201 });
    expect(requestFn).toHaveBeenCalledTimes(1);
    const [calledUrl, options] = requestFn.mock.calls[0]!;
    expect(calledUrl).toBe('https://fcm.googleapis.com/fcm/send/safe-1');
    expect(options).toMatchObject({
      method: 'POST',
      maxRedirects: 0,
      timeoutMs: 5000,
      drainBody: false,
      maxBodyBytes: 1024,
    });
    expect(options?.headers?.TTL).toBe('60');
    expect(options?.headers?.Urgency).toBe('high');
    expect(options?.headers?.['Content-Encoding']).toBe('aes128gcm');
    expect(Buffer.isBuffer(options?.body)).toBe(true);
    expect((options?.body as Buffer).length).toBeGreaterThan(0);

    await expect(
      sender(
        { endpoint: 'https://evil.example.com/push', keys: { p256dh: pub, auth } },
        '{}',
        {
          vapidDetails: {
            subject: 'mailto:alerts@pingjar.example',
            publicKey: vapid.publicKey,
            privateKey: vapid.privateKey,
          },
          TTL: 60,
          urgency: 'high',
        },
      ),
    ).rejects.toMatchObject({ code: 'BLOCKED_HOST' });
    expect(requestFn).toHaveBeenCalledTimes(1);
  });
});

describe('validatePushEndpoint', () => {
  it('accepts allowlisted HTTPS push endpoints on port 443', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
    await expect(
      validatePushEndpoint(endpoint, { lookup: publicLookup }, { env: {} }),
    ).resolves.toBe(endpoint);
  });

  it('rejects non-allowlisted hosts, http:, localhost, private IPs, non-443 ports, credentials, and private DNS', async () => {
    await expect(
      validatePushEndpoint('https://attacker.example.com/push', { lookup: publicLookup }, { env: {} }),
    ).rejects.toMatchObject({ code: 'BLOCKED_HOST' });
    await expect(
      validatePushEndpoint('http://fcm.googleapis.com/send/abc', { lookup: publicLookup }, { env: {} }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://localhost/push', { lookup: publicLookup }, { env: {} }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://127.0.0.1/push', { lookup: publicLookup }, { env: {} }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://169.254.169.254/latest/meta-data', { lookup: publicLookup }, { env: {} }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://fcm.googleapis.com:8443/send/abc', { lookup: publicLookup }, { env: {} }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://user:pass@fcm.googleapis.com/send/abc', { lookup: publicLookup }, { env: {} }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint(
        'https://fcm.googleapis.com/fcm/send/abc',
        { lookup: async () => [{ address: '10.0.0.5', family: 4 as const }] },
        { env: {} },
      ),
    ).rejects.toThrow();
  });
});

describe('push payloads', () => {
  it('formats compact down/recovery payloads pointing to /monitors/<id>', () => {
    const down = buildMonitorPushPayload({
      event: 'monitor.down',
      monitorId: 'mon-123',
      monitorName: 'Billing API',
      statusCode: 503,
      error: 'Expected HTTP 200, got 503',
      summary: 'Expected HTTP 200, got 503',
    });
    expect(down).toEqual({
      title: 'Billing API is down',
      body: 'Expected HTTP 200, got 503',
      url: '/monitors/mon-123',
      tag: 'pingjar-monitor-mon-123',
    });

    const up = buildMonitorPushPayload({
      event: 'monitor.up',
      monitorId: 'mon-123',
      monitorName: 'Billing API',
      statusCode: 200,
      error: null,
      summary: 'Recovered (HTTP 200)',
    });
    expect(up).toEqual({
      title: 'Billing API recovered',
      body: 'Recovered (HTTP 200)',
      url: '/monitors/mon-123',
      tag: 'pingjar-monitor-mon-123',
    });

    expect(buildTestPushPayload(123456)).toEqual({
      title: 'PingJar test alert',
      body: 'Phone push notifications are working.',
      url: '/settings',
      tag: 'pingjar-test-123456',
    });
    expect(buildTestPushPayload(123456).tag).not.toBe(buildTestPushPayload(123457).tag);
    expect(buildTestPushPayload().tag).toMatch(/^pingjar-test-\d+$/);
  });
});

describe('isExpiredPushError & sendPushBatch', () => {
  it('identifies only HTTP 404 and 410 as expired push errors', () => {
    expect(isExpiredPushError({ statusCode: 404 })).toBe(true);
    expect(isExpiredPushError({ statusCode: 410 })).toBe(true);
    expect(isExpiredPushError({ statusCode: 500 })).toBe(false);
    expect(isExpiredPushError(new Error('network'))).toBe(false);
    expect(isExpiredPushError(null)).toBe(false);
  });

  it('prunes 404/410 subscriptions, counts only HTTP 2xx as sent, exposes only safe codes (403/404/410), and logs raw status safely', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const subs = [
      makeSubscription('s-ok', 'https://fcm.googleapis.com/fcm/send/ok'),
      makeSubscription('s-404', 'https://fcm.googleapis.com/fcm/send/404'),
      makeSubscription('s-410', 'https://fcm.googleapis.com/fcm/send/410'),
      makeSubscription('s-500', 'https://fcm.googleapis.com/fcm/send/500'),
      makeSubscription('s-non2xx-resolve', 'https://fcm.googleapis.com/fcm/send/403-resolved'),
    ];
    const deleteByIds = vi.fn<(ids: readonly string[]) => Promise<void>>(async () => {});
    const sendNotification = vi.fn<SendNotificationFn>(async (sub) => {
      if (sub.endpoint.endsWith('/404')) throw Object.assign(new Error('Gone'), { statusCode: 404 });
      if (sub.endpoint.endsWith('/410')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      if (sub.endpoint.endsWith('/500')) throw Object.assign(new Error('Oops'), { statusCode: 500 });
      if (sub.endpoint.endsWith('/403-resolved')) return { statusCode: 403 };
      return { statusCode: 201 };
    });

    const summary = await sendPushBatch(subs, buildTestPushPayload(), {
      vapidConfig: VAPID,
      sendNotification,
      deleteByIds,
      ttlSeconds: TEST_PUSH_TTL_SECONDS,
      urgency: 'high',
    });

    expect(summary.attempted).toBe(5);
    expect(summary.sent).toBe(1);
    expect(summary.failed).toBe(4);
    expect(summary.pruned).toBe(2);
    expect(summary.prunedIds.sort()).toEqual(['s-404', 's-410']);
    // 500 is logged server-side, never returned in errorStatusCodes.
    expect(summary.errorStatusCodes).toEqual([403, 404, 410]);
    expect(deleteByIds).toHaveBeenCalledTimes(1);
    expect(deleteByIds.mock.calls[0]?.[0]?.slice().sort()).toEqual(['s-404', 's-410']);
    expect(sendNotification.mock.calls[0]?.[2]).toMatchObject({ TTL: 60, urgency: 'high' });

    const logBlob = JSON.stringify(errorSpy.mock.calls);
    expect(logBlob).toContain('500');
    expect(logBlob).not.toContain('/404');
    expect(logBlob).not.toContain('/410');
    expect(logBlob).not.toContain(VAPID.privateKey);
    errorSpy.mockRestore();
  });
});

describe('/api/push handler', () => {
  const authHeaders = {
    authorization: 'Bearer valid-jwt',
    'content-type': 'application/json',
  };

  it('rejects unauthenticated requests with 401 and unconfigured VAPID with 503', async () => {
    const unauth = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        body: JSON.stringify({ action: 'test' }),
      }),
      { getUser: async () => null },
    );
    expect(unauth.status).toBe(401);

    const unconfigured = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ action: 'test' }),
      }),
      { getUser: async () => ({ id: 'u-unconf', email: null }), vapidConfig: null },
    );
    expect(unconfigured.status).toBe(503);
  });

  it('validates and saves a push subscription scoped to the authenticated user', async () => {
    const store = makePushStore();
    const res = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'subscribe',
          subscription: {
            endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
            keys: VALID_KEYS,
          },
          deviceLabel: 'iPhone · Safari',
        }),
      }),
      {
        getUser: async () => ({ id: 'u-sub-1', email: 'dev@example.com' }),
        store,
        vapidConfig: VAPID,
        ssrfDeps: { lookup: publicLookup },
        env: {},
      },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, id: 'sub-new' });
    expect(store.upsertSubscription).toHaveBeenCalledWith({
      user_id: 'u-sub-1',
      endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
      p256dh: VALID_KEYS.p256dh,
      auth: VALID_KEYS.auth,
      device_label: 'iPhone · Safari',
    });

    const badRes = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'subscribe',
          subscription: {
            endpoint: 'https://evil.example/push',
            keys: VALID_KEYS,
          },
        }),
      }),
      {
        getUser: async () => ({ id: 'u-sub-1', email: 'dev@example.com' }),
        store,
        vapidConfig: VAPID,
        ssrfDeps: { lookup: publicLookup },
        env: {},
      },
    );
    expect(badRes.status).toBe(400);
  });

  it('returns 409 Conflict when endpoint is already registered to another user', async () => {
    const store = makePushStore();
    vi.mocked(store.upsertSubscription).mockRejectedValueOnce(new PushOwnershipError());

    const res = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          action: 'subscribe',
          subscription: {
            endpoint: 'https://fcm.googleapis.com/fcm/send/owned-by-other',
            keys: VALID_KEYS,
          },
        }),
      }),
      {
        getUser: async () => ({ id: 'u-attacker', email: null }),
        store,
        vapidConfig: VAPID,
        ssrfDeps: { lookup: publicLookup },
        env: {},
      },
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('another account');
  });

  it('sends test push with TTL 60 & urgency high, surfaces safe errorStatusCodes, prunes expired endpoints, and enforces cooldown', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makePushStore([
      makeSubscription('s-live', 'https://fcm.googleapis.com/fcm/send/live', 'u-test-1'),
      makeSubscription('s-dead', 'https://fcm.googleapis.com/fcm/send/dead', 'u-test-1'),
    ]);
    const sendNotification = vi.fn<SendNotificationFn>(async (sub) => {
      if (sub.endpoint.endsWith('/dead')) {
        throw Object.assign(new Error('Expired'), { statusCode: 410 });
      }
      return { statusCode: 201 };
    });

    const first = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ action: 'test' }),
      }),
      {
        getUser: async () => ({ id: 'u-test-1', email: null }),
        store,
        vapidConfig: VAPID,
        sendNotification,
        now: () => 1_000_000,
      },
    );

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      ok: true,
      attempted: 2,
      sent: 1,
      failed: 1,
      pruned: 1,
      errorStatusCodes: [410],
    });
    expect(sendNotification.mock.calls[0]?.[2]).toMatchObject({ TTL: 60, urgency: 'high' });
    expect(JSON.parse(String(sendNotification.mock.calls[0]?.[1] ?? '{}'))).toMatchObject({
      tag: 'pingjar-test-1000000',
    });
    expect(store.deleteSubscriptionsByIds).toHaveBeenCalledWith(['s-dead']);

    const tooSoon = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ action: 'test' }),
      }),
      {
        getUser: async () => ({ id: 'u-test-1', email: null }),
        store,
        vapidConfig: VAPID,
        sendNotification,
        now: () => 1_005_000,
      },
    );
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.headers.get('Retry-After')).toBe('10');
    errorSpy.mockRestore();
  });

  it('returns 502 with VAPID mismatch hint when push service rejects with 403', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makePushStore([
      makeSubscription('s-bad-key', 'https://fcm.googleapis.com/fcm/send/bad', 'u-test-403'),
    ]);
    const res = await handlePushPost(
      new Request('https://pingjar.example/api/push', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ action: 'test' }),
      }),
      {
        getUser: async () => ({ id: 'u-test-403', email: null }),
        store,
        vapidConfig: VAPID,
        sendNotification: vi.fn(async () => {
          throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
        }),
        now: () => 2_000_000,
      },
    );

    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; errorStatusCodes: number[]; error: string };
    expect(body.ok).toBe(false);
    expect(body.errorStatusCodes).toEqual([403]);
    expect(body.error).toContain('VAPID');
    errorSpy.mockRestore();
  });

  it('deletes only the caller-owned subscription by endpoint', async () => {
    const store = makePushStore();
    const res = await handlePushDelete(
      new Request('https://pingjar.example/api/push', {
        method: 'DELETE',
        headers: authHeaders,
        body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/device-1' }),
      }),
      {
        getUser: async () => ({ id: 'u-del-1', email: null }),
        store,
      },
    );

    expect(res.status).toBe(200);
    expect(store.deleteSubscriptionForUser).toHaveBeenCalledWith(
      'u-del-1',
      'https://fcm.googleapis.com/fcm/send/device-1',
    );
  });
});
