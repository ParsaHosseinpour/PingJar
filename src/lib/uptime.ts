import type { MonitorCheckRecord, MonitorDailyRollupRecord } from './types';

export type BucketState = 'up' | 'degraded' | 'down' | 'empty';

export interface MiniBucket24h {
  startIso: string;
  label: string;
  state: BucketState;
  totalChecks: number;
  upChecks: number;
  uptimePct: number | null;
}

export interface DailyUptimeBar {
  day: string;
  state: BucketState;
  totalChecks: number;
  upChecks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
}

function classifyUptimeState(totalChecks: number, upChecks: number): BucketState {
  if (totalChecks === 0) return 'empty';
  const ratio = upChecks / totalChecks;
  if (ratio >= 0.999) return 'up';
  if (ratio >= 0.8) return 'degraded';
  return 'down';
}

function toUtcDayKey(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  return d.toISOString().slice(0, 10);
}

/**
 * Groups recent raw checks into 24 hourly UTC buckets ending with the current hour.
 */
export function buildLast24hBuckets(
  checks: readonly Pick<MonitorCheckRecord, 'checked_at' | 'is_up'>[],
  now: Date = new Date(),
): MiniBucket24h[] {
  const currentHourStart = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours(),
  );
  const hourMs = 60 * 60 * 1000;
  const counts = Array.from({ length: 24 }, () => ({ total: 0, up: 0 }));

  for (const check of checks) {
    const ts = Date.parse(check.checked_at);
    if (Number.isNaN(ts)) continue;
    const offsetHours = Math.floor((ts - (currentHourStart - 23 * hourMs)) / hourMs);
    if (offsetHours < 0 || offsetHours >= 24) continue;
    const slot = counts[offsetHours];
    if (!slot) continue;
    slot.total += 1;
    if (check.is_up) slot.up += 1;
  }

  return counts.map((slot, index) => {
    const startDate = new Date(currentHourStart - (23 - index) * hourMs);
    const uptimePct = slot.total > 0 ? Math.round((slot.up / slot.total) * 10000) / 100 : null;
    return {
      startIso: startDate.toISOString(),
      label: `${startDate.toISOString().slice(11, 16)} UTC`,
      state: classifyUptimeState(slot.total, slot.up),
      totalChecks: slot.total,
      upChecks: slot.up,
      uptimePct,
    };
  });
}

/**
 * Builds 30 UTC daily uptime bars using daily rollups for all completed past UTC days
 * and raw checks exclusively for today's live UTC day so partial slices never overwrite rollups.
 */
export function buildLast30dBars(
  rollups: readonly MonitorDailyRollupRecord[],
  checks: readonly Pick<MonitorCheckRecord, 'checked_at' | 'is_up' | 'latency_ms'>[],
  now: Date = new Date(),
): DailyUptimeBar[] {
  const rollupByDay = new Map<string, MonitorDailyRollupRecord>();
  for (const rollup of rollups) {
    rollupByDay.set(rollup.day.slice(0, 10), rollup);
  }

  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const todayDay = new Date(todayStart).toISOString().slice(0, 10);

  const rawByDay = new Map<
    string,
    { total: number; up: number; latencySum: number; latencyCount: number }
  >();
  for (const check of checks) {
    const day = toUtcDayKey(check.checked_at);
    if (day !== todayDay) continue;
    const bucket = rawByDay.get(day) ?? { total: 0, up: 0, latencySum: 0, latencyCount: 0 };
    bucket.total += 1;
    if (check.is_up) bucket.up += 1;
    if (check.latency_ms !== null) {
      bucket.latencySum += check.latency_ms;
      bucket.latencyCount += 1;
    }
    rawByDay.set(day, bucket);
  }

  const dayMs = 24 * 60 * 60 * 1000;
  const bars: DailyUptimeBar[] = [];

  for (let i = 29; i >= 0; i -= 1) {
    const day = new Date(todayStart - i * dayMs).toISOString().slice(0, 10);
    if (day === todayDay) {
      const raw = rawByDay.get(day);
      if (raw && raw.total > 0) {
        bars.push({
          day,
          state: classifyUptimeState(raw.total, raw.up),
          totalChecks: raw.total,
          upChecks: raw.up,
          uptimePct: Math.round((raw.up / raw.total) * 10000) / 100,
          avgLatencyMs:
            raw.latencyCount > 0 ? Math.round(raw.latencySum / raw.latencyCount) : null,
        });
        continue;
      }
    }

    const rollup = rollupByDay.get(day);
    if (rollup && rollup.total_checks > 0) {
      bars.push({
        day,
        state: classifyUptimeState(rollup.total_checks, rollup.up_checks),
        totalChecks: rollup.total_checks,
        upChecks: rollup.up_checks,
        uptimePct: Math.round((rollup.up_checks / rollup.total_checks) * 10000) / 100,
        avgLatencyMs:
          rollup.latency_count > 0
            ? Math.round(Number(rollup.latency_sum_ms) / rollup.latency_count)
            : null,
      });
      continue;
    }

    bars.push({
      day,
      state: 'empty',
      totalChecks: 0,
      upChecks: 0,
      uptimePct: null,
      avgLatencyMs: null,
    });
  }

  return bars;
}

export function computeOverallUptime(bars: readonly DailyUptimeBar[]): number | null {
  let total = 0;
  let up = 0;
  for (const bar of bars) {
    total += bar.totalChecks;
    up += bar.upChecks;
  }
  if (total === 0) return null;
  return Math.round((up / total) * 10000) / 100;
}

export function computeAverageLatency(
  checks: readonly Pick<MonitorCheckRecord, 'latency_ms'>[],
): number | null {
  let sum = 0;
  let count = 0;
  for (const check of checks) {
    if (check.latency_ms !== null) {
      sum += check.latency_ms;
      count += 1;
    }
  }
  if (count === 0) return null;
  return Math.round(sum / count);
}

export function formatLatency(ms: number | null): string {
  if (ms === null || Number.isNaN(ms)) return '—';
  return `${Math.round(ms)} ms`;
}

export function formatRelativeTime(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatDuration(
  startIso: string,
  endIso: string | null,
  now: Date = new Date(),
): string {
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : now.getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  const totalSec = Math.max(0, Math.floor((end - start) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function sanitizeDisplayHost(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.host;
  } catch {
    return rawUrl;
  }
}

export function maskWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const tail = parsed.pathname.length > 10 ? `...${parsed.pathname.slice(-6)}` : '';
    return `${parsed.origin}${tail}`;
  } catch {
    return 'Configured webhook URL';
  }
}

export type SslExpiryStatus = 'ok' | 'warning' | 'expired';

export interface SslExpiryInfo {
  status: SslExpiryStatus;
  daysRemaining: number;
  expiresDateUtc: string;
  label: string;
  shortLabel: string;
}

const SSL_WARNING_THRESHOLD_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Classifies a stored TLS certificate expiration timestamp against the 14-day warning threshold.
 */
export function getSslExpiryInfo(
  sslExpiresAt: string | null,
  now: Date = new Date(),
): SslExpiryInfo | null {
  if (!sslExpiresAt) return null;
  const expiresMs = Date.parse(sslExpiresAt);
  if (!Number.isFinite(expiresMs)) return null;

  const expiresDateUtc = new Date(expiresMs).toISOString().slice(0, 10);
  const remainingMs = expiresMs - now.getTime();
  if (remainingMs <= 0) {
    return {
      status: 'expired',
      daysRemaining: 0,
      expiresDateUtc,
      label: `SSL expired (${expiresDateUtc})`,
      shortLabel: 'SSL expired',
    };
  }

  const daysRemaining = Math.floor(remainingMs / MS_PER_DAY);
  if (remainingMs < SSL_WARNING_THRESHOLD_DAYS * MS_PER_DAY) {
    const remainingText = daysRemaining < 1 ? '<1d' : `${daysRemaining}d`;
    return {
      status: 'warning',
      daysRemaining,
      expiresDateUtc,
      label: `SSL expires in ${remainingText} (${expiresDateUtc})`,
      shortLabel: `SSL ${remainingText}`,
    };
  }

  return {
    status: 'ok',
    daysRemaining,
    expiresDateUtc,
    label: `SSL valid · ${daysRemaining}d left (${expiresDateUtc})`,
    shortLabel: `SSL ${daysRemaining}d`,
  };
}
