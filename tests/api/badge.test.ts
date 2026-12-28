// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { PublicStatusStore } from '../../api/_lib/public-status.js';
import { handleGetBadge } from '../../api/badge.js';

function makeStore(
  status: 'up' | 'degraded' | 'down',
  title: string = 'My App',
  isEnabled = true,
): PublicStatusStore {
  return {
    getEnabledPageBySlug: vi.fn(async () =>
      isEnabled
        ? {
            user_id: 'secret-user-id',
            slug: 'my-app',
            title,
            description: 'Public status page',
            is_enabled: true,
          }
        : null,
    ),
    listPublicMonitors: vi.fn(async () => [
      {
        id: 'mon-1',
        name: 'Private-ish API',
        url: 'https://api.example.com/secret-health-path',
        is_public: true,
        show_url_publicly: false,
        current_status: status,
        last_latency_ms: 112,
        last_checked_at: '2026-12-28T04:00:00.000Z',
      },
    ]),
    listRollups: vi.fn(async () => []),
    listRecentChecks: vi.fn(async () => []),
    listRecentIncidents: vi.fn(async () => []),
  };
}

describe('GET /api/badge', () => {
  it('renders an operational SVG badge with caching and security headers', async () => {
    const res = await handleGetBadge(
      new Request('https://pingjar.example/api/badge?slug=my-app'),
      { store: makeStore('up', 'Acme Status') },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/svg+xml; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('public, s-maxage=60, stale-while-revalidate=120');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const svg = await res.text();
    expect(svg).toContain('<svg');
    expect(svg).toContain('Acme Status');
    expect(svg).toContain('Operational');
    expect(svg).toContain('#16a34a');
    expect(svg).not.toContain('secret-user-id');
    expect(svg).not.toContain('secret-health-path');
    expect(svg).not.toContain('Private-ish API');
  });

  it('renders amber Degraded and red Down badges cleanly', async () => {
    const degradedRes = await handleGetBadge(
      new Request('https://pingjar.example/api/badge?slug=my-app'),
      { store: makeStore('degraded') },
    );
    const degradedSvg = await degradedRes.text();
    expect(degradedSvg).toContain('Degraded');
    expect(degradedSvg).toContain('#d97706');

    const downRes = await handleGetBadge(
      new Request('https://pingjar.example/api/badge?slug=my-app'),
      { store: makeStore('down') },
    );
    const downSvg = await downRes.text();
    expect(downSvg).toContain('Down');
    expect(downSvg).toContain('#dc2626');
  });

  it('strictly escapes XML/SVG special characters and strips control chars in status page title', async () => {
    const res = await handleGetBadge(
      new Request('https://pingjar.example/api/badge?slug=my-app'),
      { store: makeStore('up', '<script>"&\'</script>\u0000') },
    );

    const svg = await res.text();
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('\u0000');
    expect(svg).toContain('&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
  });

  it('returns 404 neutral unknown badge for disabled, missing, or invalid slugs without leaking info', async () => {
    const disabledRes = await handleGetBadge(
      new Request('https://pingjar.example/api/badge?slug=my-app'),
      { store: makeStore('down', 'Secret Title', false) },
    );
    expect(disabledRes.status).toBe(404);
    expect(disabledRes.headers.get('Content-Type')).toBe('image/svg+xml; charset=utf-8');
    expect(disabledRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(disabledRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    const disabledSvg = await disabledRes.text();
    expect(disabledSvg).toContain('PingJar');
    expect(disabledSvg).toContain('unknown');
    expect(disabledSvg).not.toContain('Secret Title');
    expect(disabledSvg).not.toContain('Down');

    const invalidRes = await handleGetBadge(
      new Request('https://pingjar.example/api/badge?slug=../bad'),
      { store: makeStore('up') },
    );
    expect(invalidRes.status).toBe(404);
  });
});
