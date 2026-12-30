// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { SsrfError } from '../../../api/_lib/ssrf.js';
import { deliverAlert, formatAlertPayload, type AlertPayloadInput } from '../../../api/_lib/alerts.js';

const sampleDownInput: AlertPayloadInput = {
  event: 'monitor.down',
  monitor: {
    id: 'mon-1',
    name: 'Acme API',
    url: 'https://api.acme.example/health',
    expectedStatus: 200,
  },
  check: {
    statusCode: 503,
    latencyMs: 420,
    error: 'Expected HTTP 200, got 503',
    attempts: 2,
    checkedAt: '2026-12-28T02:00:00.000Z',
  },
  incident: {
    id: 42,
    openedAt: '2026-12-28T02:00:00.000Z',
    resolvedAt: null,
    summary: 'Expected HTTP 200, got 503',
  },
};

describe('formatAlertPayload', () => {
  it('formats Discord embed payload with red color, green recovery, and allowed_mentions disabled', () => {
    const down = formatAlertPayload('discord', sampleDownInput) as {
      content: string;
      allowed_mentions: { parse: string[] };
      embeds: Array<{ title: string; color: number; timestamp: string }>;
    };
    expect(down.content).toBe('DOWN: Acme API');
    expect(down.allowed_mentions).toEqual({ parse: [] });
    expect(down.embeds[0]?.color).toBe(0xb91c1c);
    expect(down.embeds[0]?.timestamp).toBe('2026-12-28T02:00:00.000Z');

    const up = formatAlertPayload('discord', {
      ...sampleDownInput,
      event: 'monitor.up',
      check: { ...sampleDownInput.check, statusCode: 200, error: null },
      incident: { ...sampleDownInput.incident!, summary: 'Recovered (HTTP 200)' },
    }) as { content: string; allowed_mentions: { parse: string[] }; embeds: Array<{ color: number }> };
    expect(up.content).toBe('RECOVERED: Acme API');
    expect(up.allowed_mentions).toEqual({ parse: [] });
    expect(up.embeds[0]?.color).toBe(0x15803d);
  });

  it('formats Slack block kit payload and escapes &, <, > in mrkdwn fields', () => {
    const slack = formatAlertPayload('slack', {
      ...sampleDownInput,
      monitor: {
        ...sampleDownInput.monitor,
        name: 'API & Web <!channel>',
        url: 'https://api.acme.example/health?a=1&b=2<x>',
      },
      incident: {
        ...sampleDownInput.incident!,
        summary: 'Error <script> & >500',
      },
    }) as {
      text: string;
      blocks: Array<{ type: string; text: { text: string }; fields: Array<{ text: string }> }>;
    };
    expect(slack.text).toContain('API &amp; Web &lt;!channel&gt;');
    expect(slack.text).not.toContain('<!channel>');
    expect(slack.blocks[0]?.type).toBe('section');
    expect(slack.blocks[0]?.text.text).toContain('Error &lt;script&gt; &amp; &gt;500');
    expect(slack.blocks[0]?.fields).toHaveLength(4);
    expect(slack.blocks[0]?.fields[0]?.text).toContain('a=1&amp;b=2&lt;x&gt;');
  });

  it('formats structured generic JSON payload including incident details', () => {
    const generic = formatAlertPayload('webhook', sampleDownInput);
    expect(generic).toEqual({
      event: 'monitor.down',
      timestamp: '2026-12-28T02:00:00.000Z',
      monitor: sampleDownInput.monitor,
      check: sampleDownInput.check,
      incident: sampleDownInput.incident,
    });
  });
});

describe('deliverAlert', () => {
  const channel = {
    id: 7,
    name: 'Ops Webhook',
    channel_type: 'webhook' as const,
    webhook_url: 'https://hooks.example.com/notify',
    is_enabled: true,
  };

  it('enforces 0 redirects and 5s timeout through the SSRF-guarded request fn', async () => {
    const requestFn = vi.fn(async () => ({
      url: channel.webhook_url,
      statusCode: 204,
      headers: {},
      body: '',
      redirectCount: 0,
      latencyMs: 55,
    }));

    const result = await deliverAlert(channel, sampleDownInput, requestFn);
    expect(result).toEqual({ channelId: 7, ok: true, statusCode: 204, error: null });
    expect(requestFn).toHaveBeenCalledWith(
      channel.webhook_url,
      expect.objectContaining({
        method: 'POST',
        maxRedirects: 0,
        timeoutMs: 5000,
      }),
    );
  });

  it('returns structured failure on non-2xx responses without throwing', async () => {
    const requestFn = vi.fn(async () => ({
      url: channel.webhook_url,
      statusCode: 500,
      headers: {},
      body: 'err',
      redirectCount: 0,
      latencyMs: 60,
    }));

    const result = await deliverAlert(channel, sampleDownInput, requestFn);
    expect(result).toEqual({
      channelId: 7,
      ok: false,
      statusCode: 500,
      error: 'Webhook returned HTTP 500',
    });
  });

  it('captures SSRF rejections cleanly without aborting the caller', async () => {
    const requestFn = vi.fn(async () => {
      throw new SsrfError('BLOCKED_IP', 'Resolved IP address is blocked (10.0.0.1).');
    });

    const result = await deliverAlert(channel, sampleDownInput, requestFn);
    expect(result.ok).toBe(false);
    expect(result.statusCode).toBeNull();
    expect(result.error).toContain('Blocked webhook');
  });
});
