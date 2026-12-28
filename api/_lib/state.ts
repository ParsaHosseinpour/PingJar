export type MonitorStatus = 'unknown' | 'up' | 'down' | 'paused';

export interface CheckAttemptResult {
  isUp: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
  /** Set to false for deterministic policy rejections (e.g., SSRF blocks) to avoid futile retries. */
  retryable?: boolean;
}

export interface ConfirmedCheckOutcome {
  isUp: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
  attempts: 1 | 2;
}

export interface MonitorSnapshot {
  id: string;
  name: string;
  currentStatus: MonitorStatus;
  isPaused: boolean;
  hasOpenIncident: boolean;
}

export type IncidentAction = 'none' | 'open' | 'update' | 'resolve';
export type AlertEvent = 'none' | 'monitor.down' | 'monitor.up';

export interface StateTransition {
  skip: boolean;
  nextStatus: MonitorStatus;
  statusChanged: boolean;
  incidentAction: IncidentAction;
  alertEvent: AlertEvent;
  summary: string | null;
}

const MAX_TEXT_LENGTH = 240;

export function truncateText(input: string, maxLength: number = MAX_TEXT_LENGTH): string {
  if (input.length <= maxLength) return input;
  return `${input.slice(0, maxLength - 3)}...`;
}

/**
 * Evaluates a single HTTP check attempt against the monitor's expected status code.
 */
export function evaluateCheckAttempt(
  statusCode: number | null,
  expectedStatus: number,
  latencyMs: number | null,
  error: string | null,
  retryable: boolean = true,
): CheckAttemptResult {
  if (error !== null) {
    return {
      isUp: false,
      statusCode,
      latencyMs,
      error: truncateText(error),
      retryable,
    };
  }

  if (statusCode === null) {
    return {
      isUp: false,
      statusCode: null,
      latencyMs,
      error: 'No HTTP status code received.',
      retryable,
    };
  }

  if (statusCode === expectedStatus) {
    return {
      isUp: true,
      statusCode,
      latencyMs,
      error: null,
      retryable: false,
    };
  }

  return {
    isUp: false,
    statusCode,
    latencyMs,
    error: truncateText(`Expected HTTP ${expectedStatus}, got ${statusCode}`),
    retryable: true,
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
 * - Confirmed down opens an incident (and fires `monitor.down`) only if none is open;
 *   repeated failures update `last_error` without alert spam.
 * - Recovery resolves any open incident and fires `monitor.up`.
 */
export function computeStateTransition(
  monitor: MonitorSnapshot,
  outcome: ConfirmedCheckOutcome,
  expectedStatus?: number,
): StateTransition {
  if (monitor.isPaused || monitor.currentStatus === 'paused') {
    return {
      skip: true,
      nextStatus: 'paused',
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

  const summary = formatDownSummary(outcome, expectedStatus);
  if (monitor.hasOpenIncident) {
    return {
      skip: false,
      nextStatus: 'down',
      statusChanged: monitor.currentStatus !== 'down',
      incidentAction: 'update',
      alertEvent: 'none',
      summary,
    };
  }

  return {
    skip: false,
    nextStatus: 'down',
    statusChanged: monitor.currentStatus !== 'down',
    incidentAction: 'open',
    alertEvent: 'monitor.down',
    summary,
  };
}
