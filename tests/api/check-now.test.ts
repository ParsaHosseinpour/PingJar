// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { CheckRunnerStore, DueMonitorRecord } from '../../api/_lib/check-runner.js';
import { handleCheckNow } from '../../api/monitors/check-now.js';

const MONITOR_ID = '11111111-1111-4111-8111-111111111111';
const validUser = async () => ({ id: 'user-1', email: 'dev@example.com' });
const authHeaders = {
  authorization: 'Bearer valid-jwt',
  'content-type': 'application/json',
};

function makeStore(monitor: DueMonitorRecord | null, claimed = true): CheckRunnerStore {
  return {
    listDueMonitors: vi.fn(async () => []),
    getMonitorForUser: vi.fn(async () => monitor),
    claimMonitor: vi.fn(async () => claimed),
    releaseLease: vi.fn(async () => {}),
    getOpenIncident: vi.fn(async () => null),
    insertCheck: vi.fn(async () => {}),
    updateMonitorResult: vi.fn(async () => true),
    openIncident: vi.fn(async () => ({ id: 1, alreadyOpen: false })),
    updateIncidentError: vi.fn(async () => {}),
    resolveIncident: vi.fn(async () => {}),
    updateIncidentAlertStatus: vi.fn(async () => {}),
    listEnabledAlertChannels: vi.fn(async () => []),
  };
}

const baseMonitor: DueMonitorRecord = {
  id: MONITOR_ID,
  user_id: 'user-1',
  name: 'My Site',
  url: 'https://example.com',
  expected_status: 200,
  expected_keyword: null,
  timeout_ms: 10000,
  is_paused: false,
  current_status: 'up',
  consecutive_failures: 0,
  ssl_expires_at: null,
  last_checked_at: '2026-12-28T03:00:00.000Z',
  lease_until: null,
};

describe('POST /api/monitors/check-now', () => {
  it('returns 401 without a valid JWT', async () => {
    const res = await handleCheckNow(
      new Request('https://pingjar.example/api/monitors/check-now', {
        method: 'POST',
        body: JSON.stringify({ monitorId: MONITOR_ID }),
      }),
      { getUser: async () => null },
    );
    expect(res.status).toBe(401);
  });

  it('returns 400 on invalid monitorId', async () => {
    const res = await handleCheckNow(
      new Request('https://pingjar.example/api/monitors/check-now', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ monitorId: 'not-a-uuid' }),
      }),
      { getUser: validUser },
    );
    expect(res.status).toBe(400);
  });

  it('returns 404 when the monitor does not belong to the caller', async () => {
    const store = makeStore(null);
    const res = await handleCheckNow(
      new Request('https://pingjar.example/api/monitors/check-now', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ monitorId: MONITOR_ID }),
      }),
      { getUser: validUser, store },
    );
    expect(res.status).toBe(404);
    expect(store.getMonitorForUser).toHaveBeenCalledWith(MONITOR_ID, 'user-1');
  });

  it('returns 400 for paused monitors', async () => {
    const store = makeStore({ ...baseMonitor, is_paused: true, current_status: 'paused' });
    const res = await handleCheckNow(
      new Request('https://pingjar.example/api/monitors/check-now', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ monitorId: MONITOR_ID }),
      }),
      { getUser: validUser, store },
    );
    expect(res.status).toBe(400);
  });

  it('enforces 60s cooldown with 429 and Retry-After header', async () => {
    const store = makeStore({
      ...baseMonitor,
      last_checked_at: '2026-12-28T03:00:40.000Z',
    });
    const res = await handleCheckNow(
      new Request('https://pingjar.example/api/monitors/check-now', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ monitorId: MONITOR_ID }),
      }),
      {
        getUser: validUser,
        store,
        now: () => new Date('2026-12-28T03:01:00.000Z'),
      },
    );
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('40');
    const body = (await res.json()) as { code: string; retryAfterSec: number };
    expect(body.code).toBe('COOLDOWN');
    expect(body.retryAfterSec).toBe(40);
  });

  it('runs check through SSRF-guarded requestFn and persists result when allowed', async () => {
    const store = makeStore(baseMonitor);
    const requestFn = vi.fn(async (url: string) => ({
      url,
      statusCode: 200,
      headers: {},
      body: '',
      redirectCount: 0,
      latencyMs: 95,
    }));

    const res = await handleCheckNow(
      new Request('https://pingjar.example/api/monitors/check-now', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ monitorId: MONITOR_ID }),
      }),
      {
        getUser: validUser,
        store,
        requestFn,
        now: () => new Date('2026-12-28T03:05:00.000Z'),
        retryDelayMs: 0,
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      ok: true,
      isUp: true,
      nextStatus: 'up',
      statusCode: 200,
      latencyMs: 95,
      error: null,
      attempts: 1,
      checkedAt: '2026-12-28T03:05:00.000Z',
    });
    expect(store.claimMonitor).toHaveBeenCalledTimes(1);
    expect(store.insertCheck).toHaveBeenCalledTimes(1);
    expect(store.updateMonitorResult).toHaveBeenCalledTimes(1);
  });
});
