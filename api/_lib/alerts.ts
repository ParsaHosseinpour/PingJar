import { safeRequest, SsrfError, type SafeRequestOptions, type SafeResponse } from './ssrf.js';
import { truncateText } from './state.js';

export type AlertChannelType = 'discord' | 'slack' | 'webhook';
export type WebhookEventType = 'monitor.down' | 'monitor.up' | 'monitor.test';

export interface AlertChannelRecord {
  id: number;
  name: string;
  channel_type: AlertChannelType;
  webhook_url: string;
  is_enabled: boolean;
}

export interface AlertPayloadInput {
  event: WebhookEventType;
  monitor: {
    id: string;
    name: string;
    url: string;
    expectedStatus: number;
  };
  check: {
    statusCode: number | null;
    latencyMs: number | null;
    error: string | null;
    attempts: number;
    checkedAt: string;
  };
  incident?: {
    id?: number;
    openedAt: string;
    resolvedAt?: string | null;
    summary: string;
  };
}

export interface AlertDeliveryResult {
  channelId: number;
  ok: boolean;
  statusCode: number | null;
  error: string | null;
}

const DISCORD_COLORS: Record<WebhookEventType, number> = {
  'monitor.down': 0xb91c1c,
  'monitor.up': 0x15803d,
  'monitor.test': 0x57534e,
};

function eventHeadline(input: AlertPayloadInput): string {
  switch (input.event) {
    case 'monitor.down':
      return `DOWN: ${input.monitor.name}`;
    case 'monitor.up':
      return `RECOVERED: ${input.monitor.name}`;
    case 'monitor.test':
      return `TEST: ${input.monitor.name}`;
  }
}

function eventDescription(input: AlertPayloadInput): string {
  if (input.event === 'monitor.test') {
    return 'Test notification from PingJar. Your webhook is configured correctly.';
  }
  if (input.incident?.summary) {
    return input.incident.summary;
  }
  if (input.check.error) {
    return input.check.error;
  }
  if (input.check.statusCode !== null) {
    return `HTTP ${input.check.statusCode} (expected ${input.monitor.expectedStatus})`;
  }
  return 'Status changed.';
}

function escapeSlackMrkdwn(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Formats an alert payload tailored for Discord webhooks, Slack incoming webhooks,
 * or generic JSON consumers.
 */
export function formatAlertPayload(
  channelType: AlertChannelType,
  input: AlertPayloadInput,
): Record<string, unknown> {
  const headline = truncateText(eventHeadline(input), 256);
  const description = truncateText(eventDescription(input), 1000);
  const statusDisplay =
    input.check.statusCode !== null ? `HTTP ${input.check.statusCode}` : 'No response';
  const latencyDisplay =
    input.check.latencyMs !== null ? `${input.check.latencyMs} ms` : 'n/a';

  if (channelType === 'discord') {
    return {
      content: headline,
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: headline,
          description,
          color: DISCORD_COLORS[input.event],
          fields: [
            { name: 'URL', value: truncateText(input.monitor.url, 512), inline: false },
            { name: 'Status', value: statusDisplay, inline: true },
            { name: 'Latency', value: latencyDisplay, inline: true },
            { name: 'Attempts', value: String(input.check.attempts), inline: true },
          ],
          timestamp: input.check.checkedAt,
        },
      ],
    };
  }

  if (channelType === 'slack') {
    const safeHeadline = escapeSlackMrkdwn(headline);
    const safeDescription = escapeSlackMrkdwn(description);
    const safeUrl = escapeSlackMrkdwn(truncateText(input.monitor.url, 512));
    return {
      text: `${safeHeadline} — ${safeDescription}`,
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${safeHeadline}*\n${safeDescription}`,
          },
          fields: [
            { type: 'mrkdwn', text: `*URL*\n${safeUrl}` },
            { type: 'mrkdwn', text: `*Status*\n${statusDisplay}` },
            { type: 'mrkdwn', text: `*Latency*\n${latencyDisplay}` },
            { type: 'mrkdwn', text: `*Attempts*\n${input.check.attempts}` },
          ],
        },
      ],
    };
  }

  return {
    event: input.event,
    timestamp: input.check.checkedAt,
    monitor: {
      id: input.monitor.id,
      name: input.monitor.name,
      url: input.monitor.url,
      expectedStatus: input.monitor.expectedStatus,
    },
    check: {
      statusCode: input.check.statusCode,
      latencyMs: input.check.latencyMs,
      error: input.check.error,
      attempts: input.check.attempts,
      checkedAt: input.check.checkedAt,
    },
    ...(input.incident ? { incident: input.incident } : {}),
  };
}

export type SafeRequestFn = (
  url: string,
  options?: SafeRequestOptions,
) => Promise<SafeResponse>;

/**
 * Sends a single webhook alert through the SSRF guard with 0 redirects and a 5s timeout.
 * Never throws so one failing channel cannot abort the check runner batch.
 */
export async function deliverAlert(
  channel: AlertChannelRecord,
  input: AlertPayloadInput,
  requestFn: SafeRequestFn = (url, opts) => safeRequest(url, opts),
): Promise<AlertDeliveryResult> {
  const payload = formatAlertPayload(channel.channel_type, input);

  try {
    const response = await requestFn(channel.webhook_url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'PingJar/0.1 (+https://github.com/ParsaHosseinpour/PingJar)',
      },
      body: JSON.stringify(payload),
      timeoutMs: 5000,
      maxRedirects: 0,
      drainBody: false,
      maxBodyBytes: 1024,
    });

    if (response.statusCode >= 200 && response.statusCode < 300) {
      return {
        channelId: channel.id,
        ok: true,
        statusCode: response.statusCode,
        error: null,
      };
    }

    return {
      channelId: channel.id,
      ok: false,
      statusCode: response.statusCode,
      error: truncateText(`Webhook returned HTTP ${response.statusCode}`),
    };
  } catch (err) {
    const message =
      err instanceof SsrfError
        ? `Blocked webhook: ${err.message}`
        : err instanceof Error
          ? err.message
          : 'Webhook delivery failed.';
    return {
      channelId: channel.id,
      ok: false,
      statusCode: null,
      error: truncateText(message),
    };
  }
}
