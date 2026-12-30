// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mapWithConcurrency,
  runDueChecks,
  verifyRunnerSecret,
  type CheckRunnerStore,
  type DueMonitorRecord,
} from '../../api/_lib/check-runner.js';
import { POST } from '../../api/run-checks.js';

describe('verifyRunnerSecret', () => {
  it('accepts exact Bearer match and rejects missing, malformed, or wrong tokens', () => {
    expect(verifyRunnerSecret('Bearer my-super-secret', 'my-super-secret')).toBe(true);
    expect(verifyRunnerSecret('Bearer wrong-secret', 'my-super-secret')).toBe(false);
    expect(verifyRunnerSecret('Bearer short', 'my-super-secret')).toBe(false);
    expect(verifyRunnerSecret('Basic my-super-secret', 'my-super-secret')).toBe(false);
    expect(verifyRunnerSecret('Bearer ', 'my-super-secret')).toBe(false);
    expect(verifyRunnerSecret(null, 'my-super-secret')).toBe(false);
    expect(verifyRunnerSecret('Bearer my-super-secret', undefined)).toBe(false);
  });
});

describe('mapWithConcurrency', () => {
  it('respects bounded concurrency limit and preserves result order', async () => {
    let active = 0;
    let peak = 0;

    const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return item * 10;
    });

    expect(peak).toBeLessThanOrEqual(2);
    expect(results).toEqual([10, 20, 30, 40, 50]);
  });
});

describe('runDueChecks', () => {
  it('claims due monitors, opens incident on 2nd consecutive failure, resolves on recovery, and dispatches alerts', async () => {
    const monitors: DueMonitorRecord[] = [
      {
        id: 'm-down',
        user_id: 'u1',
        name: 'Checkout',
        url: 'https://checkout.example.com/health',
        expected_status: 200,
        expected_keyword: null,
        timeout_ms: 10000,
        is_paused: false,
        current_status: 'degraded',
        consecutive_failures: 1,
        ssl_expires_at: null,
        last_checked_at: null,
        lease_until: null,
      },
      {
        id: 'm-recover',
        user_id: 'u1',
        name: 'Docs',
        url: 'https://docs.example.com/',
        expected_status: 200,
        expected_keyword: 'ok',
        timeout_ms: 10000,
        is_paused: false,
        current_status: 'down',
        consecutive_failures: 2,
        ssl_expires_at: null,
        last_checked_at: null,
        lease_until: null,
      },
      {
        id: 'm-leased',
        user_id: 'u1',
        name: 'Leased',
        url: 'https://leased.example.com/',
        expected_status: 200,
        expected_keyword: null,
        timeout_ms: 10000,
        is_paused: false,
        current_status: 'up',
        consecutive_failures: 0,
        ssl_expires_at: null,
        last_checked_at: null,
        lease_until: '2026-12-28T02:05:00.000Z',
      },
    ];

    const store: CheckRunnerStore = {
      listDueMonitors: vi.fn(async () => monitors),
      claimMonitor: vi.fn(async () => true),
      releaseLease: vi.fn(async () => {}),
      getOpenIncident: vi.fn(async (id) =>
        id === 'm-recover' ? { id: 9, opened_at: '2026-12-28T01:50:00.000Z' } : null,
      ),
      insertCheck: vi.fn(async () => {}),
      updateMonitorResult: vi.fn(async () => true),
      openIncident: vi.fn(async () => ({ id: 10, alreadyOpen: false })),
      updateIncidentError: vi.fn(async () => {}),
      resolveIncident: vi.fn(async () => {}),
      updateIncidentAlertStatus: vi.fn(async () => {}),
      listEnabledAlertChannels: vi.fn(async () => [
        {
          id: 1,
          name: 'Discord',
          channel_type: 'discord' as const,
          webhook_url: 'https://discord.example.com/webhook',
          is_enabled: true,
        },
      ]),
      listPushSubscriptions: vi.fn(async () => [
        {
          id: 'sub-1',
          user_id: 'u1',
          endpoint: 'https://fcm.googleapis.com/fcm/send/1',
          p256dh: 'p256dh-placeholder-value',
          auth: 'auth-placeholder',
          device_label: 'Phone',
        },
      ]),
      deletePushSubscriptionsByIds: vi.fn(async () => {}),
    };

    const requestFn = vi.fn(async (url: string) => ({
      url,
      statusCode: url.includes('checkout') ? 503 : 200,
      headers: {},
      body: url.includes('docs') ? '{"status":"OK"}' : '',
      redirectCount: 0,
      latencyMs: 120,
      sslExpiresAt: url.includes('docs') ? '2027-03-15T00:00:00.000Z' : null,
    }));

    const deliverAlertFn = vi.fn(async (channel) => ({
      channelId: channel.id,
      ok: true,
      statusCode: 204,
      error: null,
    }));

    const deliverPushFn = vi.fn(async () => ({
      attempted: 1,
      sent: 1,
      failed: 0,
      pruned: 0,
      prunedIds: [] as string[],
      errorStatusCodes: [] as number[],
    }));

    const summary = await runDueChecks({
      store,
      requestFn,
      deliverAlertFn,
      deliverPushFn,
      now: () => new Date('2026-12-28T02:00:00.000Z'),
      sleep: async () => {},
      retryDelayMs: 0,
      concurrency: 2,
    });

    expect(summary).toMatchObject({
      checked: 2,
      skipped: 1,
      errors: 0,
      up: 1,
      down: 1,
      incidentsOpened: 1,
      incidentsResolved: 1,
      alertsSent: 2,
      alertsFailed: 0,
      pushSent: 2,
      pushFailed: 0,
      pushPruned: 0,
    });
    expect(deliverPushFn).toHaveBeenCalledTimes(2);
    expect(requestFn).toHaveBeenCalledWith(
      'https://docs.example.com/',
      expect.objectContaining({
        drainBody: false,
        maxBodyBytes: 65536,
      }),
    );
    expect(store.updateMonitorResult).toHaveBeenCalledWith(
      'm-recover',
      expect.objectContaining({
        current_status: 'up',
        consecutive_failures: 0,
        ssl_expires_at: '2027-03-15T00:00:00.000Z',
      }),
      { expectedUrl: 'https://docs.example.com/' },
    );
    expect(store.claimMonitor).toHaveBeenCalledTimes(2);
    expect(store.openIncident).toHaveBeenCalledTimes(1);
    expect(store.resolveIncident).toHaveBeenCalledWith(9, '2026-12-28T02:00:00.000Z');
    expect(deliverAlertFn).toHaveBeenCalledTimes(2);
    expect(store.updateIncidentAlertStatus).toHaveBeenCalledWith(10, 'sent');
    expect(store.updateIncidentAlertStatus).toHaveBeenCalledWith(9, 'sent');
  });

  it('marks first failure as degraded without opening an incident or sending alerts', async () => {
    const store: CheckRunnerStore = {
      listDueMonitors: vi.fn(async () => [
        {
          id: 'm-first-fail',
          user_id: 'u1',
          name: 'API',
          url: 'https://api.example.com/health',
          expected_status: 200,
          expected_keyword: 'healthy',
          timeout_ms: 10000,
          is_paused: false,
          current_status: 'up' as const,
          consecutive_failures: 0,
          ssl_expires_at: null,
          last_checked_at: null,
          lease_until: null,
        },
      ]),
      claimMonitor: vi.fn(async () => true),
      releaseLease: vi.fn(async () => {}),
      getOpenIncident: vi.fn(async () => null),
      insertCheck: vi.fn(async () => {}),
      updateMonitorResult: vi.fn(async () => true),
      openIncident: vi.fn(async () => ({ id: 1, alreadyOpen: false })),
      updateIncidentError: vi.fn(async () => {}),
      resolveIncident: vi.fn(async () => {}),
      updateIncidentAlertStatus: vi.fn(async () => {}),
      listEnabledAlertChannels: vi.fn(async () => []),
      listPushSubscriptions: vi.fn(async () => [
        {
          id: 'sub-1',
          user_id: 'u1',
          endpoint: 'https://fcm.googleapis.com/fcm/send/1',
          p256dh: 'p256dh-placeholder-value',
          auth: 'auth-placeholder',
          device_label: 'Phone',
        },
      ]),
    };

    const requestFn = vi.fn(async (url: string) => ({
      url,
      statusCode: 200,
      headers: {},
      body: '{"status":"degraded"}',
      redirectCount: 0,
      latencyMs: 90,
      sslExpiresAt: '2027-01-20T00:00:00.000Z',
    }));

    const deliverAlertFn = vi.fn();
    const deliverPushFn = vi.fn();

    const summary = await runDueChecks({
      store,
      requestFn,
      deliverAlertFn,
      deliverPushFn,
      now: () => new Date('2026-12-28T02:00:00.000Z'),
      sleep: async () => {},
      retryDelayMs: 0,
    });

    expect(summary.incidentsOpened).toBe(0);
    expect(summary.pushSent).toBe(0);
    expect(deliverAlertFn).not.toHaveBeenCalled();
    expect(deliverPushFn).not.toHaveBeenCalled();
    expect(store.openIncident).not.toHaveBeenCalled();
    expect(store.updateMonitorResult).toHaveBeenCalledWith(
      'm-first-fail',
      expect.objectContaining({
        current_status: 'degraded',
        consecutive_failures: 1,
        last_error: 'Keyword not found',
      }),
      { expectedUrl: 'https://api.example.com/health' },
    );
  });

  it('skips check insert, incidents, and alerts when updateMonitorResult guard matches 0 rows', async () => {
    const store: CheckRunnerStore = {
      listDueMonitors: vi.fn(async () => [
        {
          id: 'm-edited',
          user_id: 'u1',
          name: 'Edited mid-flight',
          url: 'https://old.example.com/health',
          expected_status: 200,
          expected_keyword: null,
          timeout_ms: 10000,
          is_paused: false,
          current_status: 'degraded' as const,
          consecutive_failures: 1,
          ssl_expires_at: null,
          last_checked_at: null,
          lease_until: null,
        },
      ]),
      claimMonitor: vi.fn(async () => true),
      releaseLease: vi.fn(async () => {}),
      getOpenIncident: vi.fn(async () => null),
      insertCheck: vi.fn(async () => {}),
      updateMonitorResult: vi.fn(async () => false),
      openIncident: vi.fn(async () => ({ id: 1, alreadyOpen: false })),
      updateIncidentError: vi.fn(async () => {}),
      resolveIncident: vi.fn(async () => {}),
      updateIncidentAlertStatus: vi.fn(async () => {}),
      listEnabledAlertChannels: vi.fn(async () => []),
    };

    const deliverAlertFn = vi.fn();
    const deliverPushFn = vi.fn();

    const summary = await runDueChecks({
      store,
      requestFn: async (url) => ({
        url,
        statusCode: 503,
        headers: {},
        body: '',
        redirectCount: 0,
        latencyMs: 50,
      }),
      deliverAlertFn,
      deliverPushFn,
      now: () => new Date('2026-12-28T02:00:00.000Z'),
      sleep: async () => {},
      retryDelayMs: 0,
    });

    expect(summary).toMatchObject({ checked: 0, skipped: 1, errors: 0, incidentsOpened: 0 });
    expect(store.updateMonitorResult).toHaveBeenCalledWith(
      'm-edited',
      expect.any(Object),
      { expectedUrl: 'https://old.example.com/health' },
    );
    expect(store.releaseLease).toHaveBeenCalledWith('m-edited');
    expect(store.insertCheck).not.toHaveBeenCalled();
    expect(store.openIncident).not.toHaveBeenCalled();
    expect(deliverAlertFn).not.toHaveBeenCalled();
    expect(deliverPushFn).not.toHaveBeenCalled();
  });

  it('continues processing remaining monitors and releases lease when one monitor throws a DB error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const makeMon = (id: string): DueMonitorRecord => ({
      id,
      user_id: 'u1',
      name: id,
      url: `https://${id}.example.com/`,
      expected_status: 200,
      expected_keyword: null,
      timeout_ms: 10000,
      is_paused: false,
      current_status: 'up',
      consecutive_failures: 0,
      ssl_expires_at: null,
      last_checked_at: null,
      lease_until: null,
    });

    const store: CheckRunnerStore = {
      listDueMonitors: vi.fn(async () => [makeMon('m-boom'), makeMon('m-good')]),
      claimMonitor: vi.fn(async () => true),
      releaseLease: vi.fn(async () => {}),
      getOpenIncident: vi.fn(async () => null),
      insertCheck: vi.fn(async () => {}),
      updateMonitorResult: vi.fn(async (id) => {
        if (id === 'm-boom') throw new Error('transient DB timeout');
        return true;
      }),
      openIncident: vi.fn(async () => ({ id: 1, alreadyOpen: false })),
      updateIncidentError: vi.fn(async () => {}),
      resolveIncident: vi.fn(async () => {}),
      updateIncidentAlertStatus: vi.fn(async () => {}),
      listEnabledAlertChannels: vi.fn(async () => []),
    };

    const summary = await runDueChecks({
      store,
      requestFn: async (url) => ({
        url,
        statusCode: 200,
        headers: {},
        body: '',
        redirectCount: 0,
        latencyMs: 40,
      }),
      now: () => new Date('2026-12-28T02:00:00.000Z'),
      sleep: async () => {},
      retryDelayMs: 0,
    });

    expect(summary).toMatchObject({ checked: 1, up: 1, errors: 1 });
    expect(store.releaseLease).toHaveBeenCalledWith('m-boom');
    errorSpy.mockRestore();
  });

  it('schedules due monitors fairly across users in round-robin order', async () => {
    const { orderDueMonitorsFairly } = await import('../../api/_lib/check-runner.js');
    const makeMon = (id: string, userId: string): DueMonitorRecord => ({
      id,
      user_id: userId,
      name: id,
      url: `https://${id}.example.com/`,
      expected_status: 200,
      expected_keyword: null,
      timeout_ms: 10000,
      is_paused: false,
      current_status: 'up',
      consecutive_failures: 0,
      ssl_expires_at: null,
      last_checked_at: null,
      lease_until: null,
    });

    const pool = [
      makeMon('a1', 'user-a'),
      makeMon('a2', 'user-a'),
      makeMon('a3', 'user-a'),
      makeMon('a4', 'user-a'),
      makeMon('b1', 'user-b'),
      makeMon('c1', 'user-c'),
    ];

    expect(orderDueMonitorsFairly(pool, 4).map((m) => m.id)).toEqual(['a1', 'b1', 'c1', 'a2']);
  });
});

describe('POST /api/run-checks', () => {
  const originalSecret = process.env.CHECK_RUNNER_SECRET;

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.CHECK_RUNNER_SECRET;
    } else {
      process.env.CHECK_RUNNER_SECRET = originalSecret;
    }
  });

  it('fails closed with 500 when CHECK_RUNNER_SECRET is not configured', async () => {
    delete process.env.CHECK_RUNNER_SECRET;
    const response = await POST(
      new Request('https://pingjar.example/api/run-checks', { method: 'POST' }),
    );
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('returns 401 when Authorization Bearer token is missing or invalid', async () => {
    process.env.CHECK_RUNNER_SECRET = 'correct-secret';
    const response = await POST(
      new Request('https://pingjar.example/api/run-checks', {
        method: 'POST',
        headers: { authorization: 'Bearer wrong-secret' },
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});
