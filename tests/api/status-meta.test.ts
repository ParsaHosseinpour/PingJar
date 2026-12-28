// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { PublicStatusStore } from '../../api/_lib/public-status.js';
import { handleStatusMeta } from '../../api/status-meta.js';

const TEMPLATE = `<!doctype html>
<html lang="en">
  <head>
    <title>PingJar — Calm uptime monitoring for indie devs</title>
    <meta name="description" content="Default desc" />
    <meta property="og:title" content="Default OG" />
    <meta property="og:description" content="Default OG desc" />
    <meta name="twitter:title" content="Default Twitter" />
    <meta name="twitter:description" content="Default Twitter desc" />
  </head>
  <body><div id="root"></div></body>
</html>`;

const NOW = new Date('2026-12-28T12:00:00.000Z');

describe('GET /api/status-meta', () => {
  it('escapes XSS payloads and preserves literal $&/$1 tokens using callback replacers', async () => {
    const store: PublicStatusStore = {
      getEnabledPageBySlug: async () => ({
        user_id: 'u1',
        slug: 'evil-test',
        title: 'Acme <script>alert(1)</script> $& $1',
        description: 'Status "live" & $` ok',
        is_enabled: true,
      }),
      listPublicMonitors: async () => [
        {
          id: 'm1',
          name: 'Web',
          url: 'https://acme.example/',
          is_public: true,
          show_url_publicly: false,
          current_status: 'up',
          last_latency_ms: 88,
          last_checked_at: '2026-12-28T11:59:00.000Z',
        },
      ],
      listRollups: async () => [],
      listRecentChecks: async () => [],
      listRecentIncidents: async () => [],
    };

    const res = await handleStatusMeta(
      new Request('https://pingjar.example/api/status-meta?slug=evil-test'),
      {
        store,
        now: () => NOW,
        readTemplateHtml: async () => TEMPLATE,
        publicSiteUrl: 'https://pingjar.app',
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    expect(res.headers.get('Cache-Control')).toBe(
      'public, s-maxage=30, stale-while-revalidate=60',
    );

    const html = await res.text();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; $&amp; $1');
    expect(html).toContain('All systems operational');
    expect(html).toContain('Status &quot;live&quot; &amp; $` ok');
    expect(html).toContain('<link rel="canonical" href="https://pingjar.app/status/evil-test" />');
    expect(html).toContain('<meta property="og:url" content="https://pingjar.app/status/evil-test" />');
  });

  it('returns 404 HTML with X-Robots-Tag: noindex, nofollow when disabled or missing', async () => {
    const store: PublicStatusStore = {
      getEnabledPageBySlug: async () => null,
      listPublicMonitors: async () => [],
      listRollups: async () => [],
      listRecentChecks: async () => [],
      listRecentIncidents: async () => [],
    };

    const res = await handleStatusMeta(
      new Request('https://pingjar.example/api/status-meta?slug=missing-page'),
      {
        store,
        now: () => NOW,
        readTemplateHtml: async () => TEMPLATE,
      },
    );

    expect(res.status).toBe(404);
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    const html = await res.text();
    expect(html).toContain('<title>Status page not found — PingJar</title>');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).not.toContain('rel="canonical"');
  });
});
