import { describe, expect, it } from 'vitest';
import {
  buildLast24hBuckets,
  buildLast30dBars,
  computeAverageLatency,
  computeOverallUptime,
  formatDuration,
  formatLatency,
  formatRelativeTime,
  getSslExpiryInfo,
  maskWebhookUrl,
  sanitizeDisplayHost,
} from './uptime';

describe('buildLast24hBuckets', () => {
  it('groups checks into 24 hourly buckets and classifies up/degraded/down', () => {
    const now = new Date('2026-12-28T12:30:00.000Z');
    const buckets = buildLast24hBuckets(
      [
        { checked_at: '2026-12-28T12:10:00.000Z', is_up: true },
        { checked_at: '2026-12-28T12:05:00.000Z', is_up: true },
        { checked_at: '2026-12-28T11:00:00.000Z', is_up: true },
        { checked_at: '2026-12-28T11:10:00.000Z', is_up: true },
        { checked_at: '2026-12-28T11:20:00.000Z', is_up: true },
        { checked_at: '2026-12-28T11:30:00.000Z', is_up: true },
        { checked_at: '2026-12-28T11:40:00.000Z', is_up: false }, // 80% => degraded
        { checked_at: '2026-12-28T10:00:00.000Z', is_up: false }, // 0% => down
      ],
      now,
    );

    expect(buckets).toHaveLength(24);
    expect(buckets[23]?.state).toBe('up');
    expect(buckets[22]?.state).toBe('degraded');
    expect(buckets[21]?.state).toBe('down');
    expect(buckets[0]?.state).toBe('empty');
  });
});

describe('buildLast30dBars', () => {
  it('prefers live raw checks over rollup rows for the same UTC day without double-counting', () => {
    const now = new Date('2026-12-28T12:00:00.000Z');
    const bars = buildLast30dBars(
      [
        {
          monitor_id: 'm1',
          day: '2026-12-10',
          total_checks: 100,
          up_checks: 99,
          latency_sum_ms: 10000,
          latency_count: 100,
          max_latency_ms: 250,
        },
        {
          monitor_id: 'm1',
          day: '2026-12-28',
          total_checks: 1,
          up_checks: 0,
          latency_sum_ms: 500,
          latency_count: 1,
          max_latency_ms: 500,
        },
      ],
      [
        // Partial past-day raw check must NOT overwrite the full daily rollup for 2026-12-10.
        { checked_at: '2026-12-10T23:55:00.000Z', is_up: false, latency_ms: 900 },
        { checked_at: '2026-12-28T10:00:00.000Z', is_up: true, latency_ms: 120 },
        { checked_at: '2026-12-28T10:05:00.000Z', is_up: true, latency_ms: 80 },
      ],
      now,
    );

    expect(bars).toHaveLength(30);
    const oldDay = bars.find((bar) => bar.day === '2026-12-10');
    expect(oldDay).toMatchObject({ totalChecks: 100, upChecks: 99, avgLatencyMs: 100, state: 'degraded' });

    const today = bars.find((bar) => bar.day === '2026-12-28');
    expect(today).toMatchObject({ totalChecks: 2, upChecks: 2, avgLatencyMs: 100, state: 'up' });

    // Overall: 101 / 102 = 99.02%
    expect(computeOverallUptime(bars)).toBe(99.02);
  });
});

describe('formatters', () => {
  it('formats latency, relative time, duration, hosts, and masked webhooks', () => {
    expect(formatLatency(142.4)).toBe('142 ms');
    expect(formatLatency(null)).toBe('—');
    expect(computeAverageLatency([{ latency_ms: 100 }, { latency_ms: null }, { latency_ms: 200 }])).toBe(150);

    const now = new Date('2026-12-28T12:00:00.000Z');
    expect(formatRelativeTime('2026-12-28T11:59:40.000Z', now)).toBe('Just now');
    expect(formatRelativeTime('2026-12-28T11:55:00.000Z', now)).toBe('5m ago');
    expect(formatRelativeTime('2026-12-28T09:00:00.000Z', now)).toBe('3h ago');
    expect(formatDuration('2026-12-28T10:30:00.000Z', '2026-12-28T12:00:00.000Z')).toBe('1h 30m');

    expect(sanitizeDisplayHost('https://api.example.com/secret?token=xyz')).toBe('api.example.com');
    expect(maskWebhookUrl('https://discord.com/api/webhooks/123456/secret-token')).toBe(
      'https://discord.com...-token',
    );
  });
});

describe('getSslExpiryInfo', () => {
  const now = new Date('2026-12-28T00:00:00.000Z');

  it('returns null for missing or invalid timestamps', () => {
    expect(getSslExpiryInfo(null, now)).toBeNull();
    expect(getSslExpiryInfo('not-a-date', now)).toBeNull();
  });

  it('classifies ok (>= 14d), warning (< 14d), sub-day warning, and expired (<= 0)', () => {
    expect(getSslExpiryInfo('2027-01-27T00:00:00.000Z', now)).toMatchObject({
      status: 'ok',
      daysRemaining: 30,
      expiresDateUtc: '2027-01-27',
    });
    expect(getSslExpiryInfo('2027-01-11T00:00:00.000Z', now)).toMatchObject({
      status: 'ok',
      daysRemaining: 14,
    });
    expect(getSslExpiryInfo('2027-01-10T23:59:00.000Z', now)).toMatchObject({
      status: 'warning',
      daysRemaining: 13,
      shortLabel: 'SSL 13d',
    });
    expect(getSslExpiryInfo('2026-12-28T06:00:00.000Z', now)).toMatchObject({
      status: 'warning',
      daysRemaining: 0,
      shortLabel: 'SSL <1d',
    });
    expect(getSslExpiryInfo('2026-12-28T00:00:00.000Z', now)).toMatchObject({
      status: 'expired',
      daysRemaining: 0,
      shortLabel: 'SSL expired',
    });
    expect(getSslExpiryInfo('2026-12-20T00:00:00.000Z', now)).toMatchObject({
      status: 'expired',
      daysRemaining: 0,
      shortLabel: 'SSL expired',
    });
  });
});
