// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  buildMonitorPushPayload,
  buildTestPushPayload,
  getVapidConfig,
  isExpiredPushError,
  sendPushBatch,
  validatePushEndpoint,
  type PushStore,
  type PushSubscriptionRecord,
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
  it('returns null when required env vars are missing or subject scheme is invalid', () => {
    expect(getVapidConfig({})).toBeNull();
    expect(
      getVapidConfig({
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv',
        VAPID_SUBJECT: 'invalid-subject',
      }),
    ).toBeNull();
  });

  it('returns parsed config for valid mailto: or https:// subject', () => {
    expect(
      getVapidConfig({
        VAPID_PUBLIC_KEY: ' pub ',
        VAPID_PRIVATE_KEY: ' priv ',
        VAPID_SUBJECT: ' mailto:ops@example.com ',
      }),
    ).toEqual({
      publicKey: 'pub',
      privateKey: 'priv',
      subject: 'mailto:ops@example.com',
    });
  });
});

describe('validatePushEndpoint', () => {
  it('accepts public HTTPS endpoints on port 443', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
    await expect(validatePushEndpoint(endpoint, { lookup: publicLookup })).resolves.toBe(endpoint);
  });

  it('rejects http:, localhost, private IPs, non-443 ports, credentials, and private DNS resolutions', async () => {
    await expect(
      validatePushEndpoint('http://fcm.googleapis.com/send/abc', { lookup: publicLookup }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://localhost/push', { lookup: publicLookup }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://127.0.0.1/push', { lookup: publicLookup }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://169.254.169.254/latest/meta-data', { lookup: publicLookup }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://fcm.googleapis.com:8443/send/abc', { lookup: publicLookup }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://user:pass@fcm.googleapis.com/send/abc', { lookup: publicLookup }),
    ).rejects.toThrow();
    await expect(
      validatePushEndpoint('https://internal.example.com/push', {
        lookup: async () => [{ address: '10.0.0.5', family: 4 as const }],
      }),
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

    expect(buildTestPushPayload()).toEqual({
      title: 'PingJar test alert',
      body: 'Phone push notifications are working.',
      url: '/settings',
      tag: 'pingjar-test',
    });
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

  it('prunes 404/410 subscriptions while keeping valid and transient-error subscriptions', async () => {
    const subs = [
      makeSubscription('s-ok', 'https://push.example/ok'),
      makeSubscription('s-404', 'https://push.example/404'),
      makeSubscription('s-410', 'https://push.example/410'),
      makeSubscription('s-500', 'https://push.example/500'),
    ];
    const deleteByIds = vi.fn<(ids: readonly string[]) => Promise<void>>(async () => {});
    const sendNotification = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('/404')) throw Object.assign(new Error('Gone'), { statusCode: 404 });
      if (sub.endpoint.endsWith('/410')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      if (sub.endpoint.endsWith('/500')) throw Object.assign(new Error('Oops'), { statusCode: 500 });
    });

    const summary = await sendPushBatch(subs, buildTestPushPayload(), {
      vapidConfig: VAPID,
      sendNotification,
      deleteByIds,
    });

    expect(summary.sent).toBe(1);
    expect(summary.failed).toBe(3);
    expect(summary.pruned).toBe(2);
    expect(summary.prunedIds.sort()).toEqual(['s-404', 's-410']);
    expect(deleteByIds).toHaveBeenCalledTimes(1);
    expect(deleteByIds.mock.calls[0]?.[0]?.slice().sort()).toEqual(['s-404', 's-410']);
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
            endpoint: 'http://127.0.0.1/evil',
            keys: VALID_KEYS,
          },
        }),
      }),
      {
        getUser: async () => ({ id: 'u-sub-1', email: 'dev@example.com' }),
        store,
        vapidConfig: VAPID,
        ssrfDeps: { lookup: publicLookup },
      },
    );
    expect(badRes.status).toBe(400);
  });

  it('sends test push, prunes expired endpoints, and enforces per-user cooldown', async () => {
    const store = makePushStore([
      makeSubscription('s-live', 'https://push.example/live', 'u-test-1'),
      makeSubscription('s-dead', 'https://push.example/dead', 'u-test-1'),
    ]);
    const sendNotification = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('/dead')) {
        throw Object.assign(new Error('Expired'), { statusCode: 410 });
      }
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
    expect(await first.json()).toEqual({ ok: true, sent: 1, failed: 1, pruned: 1 });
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
