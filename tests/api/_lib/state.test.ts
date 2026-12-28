// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  computeStateTransition,
  evaluateCheckAttempt,
  runWithRetry,
  truncateText,
} from '../../../api/_lib/state.js';

describe('evaluateCheckAttempt', () => {
  it('marks matching expected status code as up', () => {
    expect(evaluateCheckAttempt(200, 200, 120, null)).toEqual({
      isUp: true,
      statusCode: 200,
      latencyMs: 120,
      error: null,
      retryable: false,
    });
  });

  it('marks unexpected HTTP status code as retryable failure', () => {
    expect(evaluateCheckAttempt(503, 200, 410, null)).toEqual({
      isUp: false,
      statusCode: 503,
      latencyMs: 410,
      error: 'Expected HTTP 200, got 503',
      retryable: true,
    });
  });

  it('truncates long error strings to 240 characters', () => {
    const longError = 'x'.repeat(300);
    const result = evaluateCheckAttempt(null, 200, null, longError, false);
    expect(result.error).toHaveLength(240);
    expect(result.error?.endsWith('...')).toBe(true);
    expect(result.retryable).toBe(false);
    expect(truncateText('short', 10)).toBe('short');
  });
});

describe('runWithRetry', () => {
  it('returns immediately on attempt 1 when up', async () => {
    const sleep = vi.fn(async () => {});
    const attempt = vi.fn(async () => ({
      isUp: true,
      statusCode: 200,
      latencyMs: 80,
      error: null,
    }));

    const outcome = await runWithRetry(attempt, { sleep, retryDelayMs: 1500 });
    expect(outcome.attempts).toBe(1);
    expect(outcome.isUp).toBe(true);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries once after delay and recovers if attempt 2 succeeds', async () => {
    const sleep = vi.fn(async () => {});
    const attempt = vi
      .fn()
      .mockResolvedValueOnce({
        isUp: false,
        statusCode: 502,
        latencyMs: 250,
        error: 'Expected HTTP 200, got 502',
        retryable: true,
      })
      .mockResolvedValueOnce({
        isUp: true,
        statusCode: 200,
        latencyMs: 110,
        error: null,
      });

    const outcome = await runWithRetry(attempt, { sleep, retryDelayMs: 1500 });
    expect(outcome.attempts).toBe(2);
    expect(outcome.isUp).toBe(true);
    expect(sleep).toHaveBeenCalledWith(1500);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('confirms down after 2 failed attempts', async () => {
    const sleep = vi.fn(async () => {});
    const attempt = vi.fn(async () => ({
      isUp: false,
      statusCode: null,
      latencyMs: null,
      error: 'Timed out after 10000ms.',
      retryable: true,
    }));

    const outcome = await runWithRetry(attempt, { sleep, retryDelayMs: 100 });
    expect(outcome.attempts).toBe(2);
    expect(outcome.isUp).toBe(false);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('does not retry deterministic non-retryable failures (SSRF blocks)', async () => {
    const sleep = vi.fn(async () => {});
    const attempt = vi.fn(async () => ({
      isUp: false,
      statusCode: null,
      latencyMs: null,
      error: 'Resolved IP address is blocked (127.0.0.1).',
      retryable: false,
    }));

    const outcome = await runWithRetry(attempt, { sleep, retryDelayMs: 1500 });
    expect(outcome.attempts).toBe(1);
    expect(outcome.isUp).toBe(false);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('computeStateTransition', () => {
  const upOutcome = { isUp: true, statusCode: 200, latencyMs: 90, error: null, attempts: 1 as const };
  const downOutcome = {
    isUp: false,
    statusCode: 503,
    latencyMs: 320,
    error: 'Expected HTTP 200, got 503',
    attempts: 2 as const,
  };

  it('skips paused monitors regardless of check outcome', () => {
    const paused = {
      id: 'm1',
      name: 'API',
      currentStatus: 'paused' as const,
      isPaused: true,
      hasOpenIncident: false,
    };
    expect(computeStateTransition(paused, downOutcome, 200)).toEqual({
      skip: true,
      nextStatus: 'paused',
      statusChanged: false,
      incidentAction: 'none',
      alertEvent: 'none',
      summary: null,
    });
  });

  it('transitions unknown -> up without opening incident or alerting', () => {
    const res = computeStateTransition(
      { id: 'm1', name: 'API', currentStatus: 'unknown', isPaused: false, hasOpenIncident: false },
      upOutcome,
      200,
    );
    expect(res).toMatchObject({
      skip: false,
      nextStatus: 'up',
      statusChanged: true,
      incidentAction: 'none',
      alertEvent: 'none',
    });
  });

  it('stays up -> up quietly', () => {
    const res = computeStateTransition(
      { id: 'm1', name: 'API', currentStatus: 'up', isPaused: false, hasOpenIncident: false },
      upOutcome,
      200,
    );
    expect(res).toMatchObject({
      skip: false,
      nextStatus: 'up',
      statusChanged: false,
      incidentAction: 'none',
      alertEvent: 'none',
    });
  });

  it('opens an incident and fires monitor.down on up -> down', () => {
    const res = computeStateTransition(
      { id: 'm1', name: 'API', currentStatus: 'up', isPaused: false, hasOpenIncident: false },
      downOutcome,
      200,
    );
    expect(res).toEqual({
      skip: false,
      nextStatus: 'down',
      statusChanged: true,
      incidentAction: 'open',
      alertEvent: 'monitor.down',
      summary: 'Expected HTTP 200, got 503',
    });
  });

  it('updates open incident without alert spam on down -> down', () => {
    const res = computeStateTransition(
      { id: 'm1', name: 'API', currentStatus: 'down', isPaused: false, hasOpenIncident: true },
      downOutcome,
      200,
    );
    expect(res).toMatchObject({
      skip: false,
      nextStatus: 'down',
      statusChanged: false,
      incidentAction: 'update',
      alertEvent: 'none',
    });
  });

  it('resolves open incident and fires monitor.up on recovery', () => {
    const res = computeStateTransition(
      { id: 'm1', name: 'API', currentStatus: 'down', isPaused: false, hasOpenIncident: true },
      upOutcome,
      200,
    );
    expect(res).toEqual({
      skip: false,
      nextStatus: 'up',
      statusChanged: true,
      incidentAction: 'resolve',
      alertEvent: 'monitor.up',
      summary: 'Recovered (HTTP 200)',
    });
  });
});
