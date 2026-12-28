export type MonitorStatus = 'unknown' | 'up' | 'degraded' | 'down' | 'paused';

export interface CheckAttemptResult {
  isUp: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
  /** Set to false for deterministic policy rejections (e.g., SSRF blocks) to avoid futile retries. */
  retryable?: boolean;
  /** Leaf TLS certificate expiration ISO timestamp captured during HTTPS checks. */
  sslExpiresAt?: string | null;
}

export interface ConfirmedCheckOutcome {
  isUp: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
  attempts: 1 | 2;
  sslExpiresAt?: string | null;
}

export interface MonitorSnapshot {
  id: string;
  name: string;
  currentStatus: MonitorStatus;
  isPaused: boolean;
  hasOpenIncident: boolean;
  consecutiveFailures?: number;
}

export type IncidentAction = 'none' | 'open' | 'update' | 'resolve';
export type AlertEvent = 'none' | 'monitor.down' | 'monitor.up';

export interface StateTransition {
  skip: boolean;
  nextStatus: MonitorStatus;
  nextConsecutiveFailures: number;
  statusChanged: boolean;
  incidentAction: IncidentAction;
  alertEvent: AlertEvent;
  summary: string | null;
}

export interface EvaluateAttemptOptions {
  expectedKeyword?: string | null;
  responseBody?: string;
  sslExpiresAt?: string | null;
}

const MAX_TEXT_LENGTH = 240;

export function truncateText(input: string, maxLength: number = MAX_TEXT_LENGTH): string {
  if (input.length <= maxLength) return input;
  return `${input.slice(0, maxLength - 3)}...`;
}

/**
 * Case-insensitive substring check against the bounded response body slice.
 */
export function matchesExpectedKeyword(body: string, keyword: string): boolean {
  return body.toLowerCase().includes(keyword.toLowerCase());
}

/**
 * Evaluates a single HTTP check attempt against the monitor's expected status code
 * and optional expected response keyword.
 */
export function evaluateCheckAttempt(
  statusCode: number | null,
  expectedStatus: number,
  latencyMs: number | null,
  error: string | null,
  retryable: boolean = true,
  options: EvaluateAttemptOptions = {},
): CheckAttemptResult {
  if (error !== null) {
    return {
      isUp: false,
      statusCode,
      latencyMs,
      error: truncateText(error),
      retryable,
      sslExpiresAt: null,
    };
  }

  if (statusCode === null) {
    return {
      isUp: false,
      statusCode: null,
      latencyMs,
      error: 'No HTTP status code received.',
      retryable,
      sslExpiresAt: null,
    };
  }

  if (statusCode !== expectedStatus) {
    return {
      isUp: false,
      statusCode,
      latencyMs,
      error: truncateText(`Expected HTTP ${expectedStatus}, got ${statusCode}`),
      retryable: true,
      sslExpiresAt: null,
    };
  }

  const keyword = options.expectedKeyword?.trim();
  if (keyword && !matchesExpectedKeyword(options.responseBody ?? '', keyword)) {
    // Keep the error generic so private keywords are never echoed onto public status incidents.
    return {
      isUp: false,
      statusCode,
      latencyMs,
      error: 'Keyword not found',
      retryable: true,
      sslExpiresAt: options.sslExpiresAt ?? null,
    };
  }

  return {
    isUp: true,
    statusCode,
    latencyMs,
    error: null,
    retryable: false,
    sslExpiresAt: options.sslExpiresAt ?? null,
  };
}

export interface RetryOptions {
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a monitor check with at most 1 retry (2 total attempts) before confirming down.
 * Non-retryable failures (such as SSRF policy rejections) return immediately on attempt 1.
 */
export async function runWithRetry(
  executeAttempt: (attempt: 1 | 2) => Promise<CheckAttemptResult>,
  options: RetryOptions = {},
): Promise<ConfirmedCheckOutcome> {
  const retryDelayMs = options.retryDelayMs ?? 1500;
  const sleep = options.sleep ?? defaultSleep;

  const first = await executeAttempt(1);
  if (first.isUp || first.retryable === false) {
    return {
      isUp: first.isUp,
      statusCode: first.statusCode,
      latencyMs: first.latencyMs,
      error: first.error,
      attempts: 1,
      sslExpiresAt: first.sslExpiresAt ?? null,
    };
  }

  if (retryDelayMs > 0) {
    await sleep(retryDelayMs);
  }

  const second = await executeAttempt(2);
  return {
    isUp: second.isUp,
    statusCode: second.statusCode,
    latencyMs: second.latencyMs,
    error: second.error,
    attempts: 2,
    sslExpiresAt: second.sslExpiresAt ?? null,
  };
}

function formatDownSummary(outcome: ConfirmedCheckOutcome, expectedStatus?: number): string {
  if (outcome.error) return truncateText(outcome.error);
  if (outcome.statusCode !== null) {
    if (expectedStatus !== undefined) {
      return truncateText(`HTTP ${outcome.statusCode} (expected ${expectedStatus})`);
    }
    return truncateText(`HTTP ${outcome.statusCode}`);
  }
  return 'Check failed';
}

/**
 * Pure monitor & incident state transition function.
 * - Paused monitors are skipped (no status change, incident change, or alert).
 * - First failed check run marks the monitor `degraded` without opening an incident or alerting.
 * - Second consecutive failed check run (or any failure while an incident is already open)
 *   marks `down`; opens an incident & fires `monitor.down` only if none is open.
 * - Recovery resets `consecutiveFailures` to 0, resolves any open incident, and fires `monitor.up`.
 */
export function computeStateTransition(
  monitor: MonitorSnapshot,
  outcome: ConfirmedCheckOutcome,
  expectedStatus?: number,
): StateTransition {
  const prevFailures = Math.max(0, monitor.consecutiveFailures ?? 0);

  if (monitor.isPaused || monitor.currentStatus === 'paused') {
    return {
      skip: true,
      nextStatus: 'paused',
      nextConsecutiveFailures: prevFailures,
      statusChanged: false,
      incidentAction: 'none',
      alertEvent: 'none',
      summary: null,
    };
  }

  if (outcome.isUp) {
    const wasDown = monitor.currentStatus === 'down' || monitor.hasOpenIncident;
    return {
      skip: false,
      nextStatus: 'up',
      nextConsecutiveFailures: 0,
      statusChanged: monitor.currentStatus !== 'up',
      incidentAction: monitor.hasOpenIncident ? 'resolve' : 'none',
      alertEvent: wasDown ? 'monitor.up' : 'none',
      summary: wasDown
        ? truncateText(
            outcome.statusCode !== null
              ? `Recovered (HTTP ${outcome.statusCode})`
              : 'Recovered',
          )
        : null,
    };
  }

  const nextConsecutiveFailures = prevFailures + 1;
  const summary = formatDownSummary(outcome, expectedStatus);
  if (monitor.hasOpenIncident) {
    return {
      skip: false,
      nextStatus: 'down',
      nextConsecutiveFailures,
      statusChanged: monitor.currentStatus !== 'down',
      incidentAction: 'update',
      alertEvent: 'none',
      summary,
    };
  }

  if (nextConsecutiveFailures < 2) {
    return {
      skip: false,
      nextStatus: 'degraded',
      nextConsecutiveFailures,
      statusChanged: monitor.currentStatus !== 'degraded',
      incidentAction: 'none',
      alertEvent: 'none',
      summary,
    };
  }

  return {
    skip: false,
    nextStatus: 'down',
    nextConsecutiveFailures,
    statusChanged: monitor.currentStatus !== 'down',
    incidentAction: 'open',
    alertEvent: 'monitor.down',
    summary,
  };
}
