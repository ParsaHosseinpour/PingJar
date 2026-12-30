// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildPublicStatusDto,
  isValidStatusSlug,
  type PublicStatusStore,
  type RawPublicMonitorRow,
} from '../../api/_lib/public-status.js';
import { handleGetStatus } from '../../api/status.js';

const NOW = new Date('2026-12-28T12:00:00.000Z');

function makeStore(overrides: Partial<PublicStatusStore> = {}): PublicStatusStore {
  const publicMonitorWithExtra = {
    id: 'secret-uuid-monitor-1',
    user_id: 'secret-user-uuid-999',
    email: 'owner-secret@example.com',
    webhook_url: 'https://discord.com/api/webhooks/SECRET',
    name: 'Public API',
    url: 'https://api.acme.example/internal?token=SUPERSECRET',
    is_public: true,
    show_url_publicly: true,
    current_status: 'up' as const,
    last_latency_ms: 142,
    last_checked_at: '2026-12-28T11:58:00.000Z',
    last_error: 'internal db hiccup',
    expected_keyword: 'PRIVATE_HEALTH_TOKEN',
    ssl_expires_at: '2027-01-05T00:00:00.000Z',
  } as RawPublicMonitorRow;

  const hiddenHostPublicMonitor = {
    id: 'secret-uuid-monitor-2',
    user_id: 'secret-user-uuid-999',
    name: 'Hidden Host Worker',
    url: 'https://private-worker.acme.example/ping?k=HIDDEN',
    is_public: true,
    show_url_publicly: false,
    current_status: 'down' as const,
    last_latency_ms: null,
    last_checked_at: '2026-12-28T11:58:00.000Z',
  } as RawPublicMonitorRow;

  const privateMonitor = {
    id: 'secret-uuid-monitor-3',
    name: 'Private Admin Panel',
    url: 'https://admin.acme.example/',
    is_public: false,
    show_url_publicly: true,
    current_status: 'down' as const,
    last_latency_ms: null,
    last_checked_at: '2026-12-28T11:58:00.000Z',
  } as RawPublicMonitorRow;

  return {
    getEnabledPageBySlug: async (slug) =>
      slug === 'acme'
        ? {
            user_id: 'secret-user-uuid-999',
            slug: 'acme',
            title: 'Acme Status',
            description: 'Live uptime',
            is_enabled: true,
          }
        : null,
    listPublicMonitors: async () => [
      publicMonitorWithExtra,
      hiddenHostPublicMonitor,
      privateMonitor,
    ],
    listRollups: async () => [
      {
        monitor_id: 'secret-uuid-monitor-1',
        day: '2026-12-10',
        total_checks: 100,
        up_checks: 100,
        latency_sum_ms: 12000,
        latency_count: 100,
      },
      {
        monitor_id: 'secret-uuid-monitor-1',
        day: '2026-12-28',
        total_checks: 1,
        up_checks: 0,
        latency_sum_ms: 500,
        latency_count: 1,
      },
    ],
    listRecentChecks: async () => [
      {
        monitor_id: 'secret-uuid-monitor-1',
        checked_at: '2026-12-28T11:00:00.000Z',
        is_up: true,
        latency_ms: 100,
      },
      {
        monitor_id: 'secret-uuid-monitor-1',
        checked_at: '2026-12-28T11:05:00.000Z',
        is_up: true,
        latency_ms: 140,
      },
    ],
    listRecentIncidents: async () => [
      {
        id: 77,
        monitor_id: 'secret-uuid-monitor-2',
        opened_at: '2026-12-28T11:50:00.000Z',
        resolved_at: null,
        summary: 'HTTP 503 (expected 200)',
      },
      {
        id: 78,
        monitor_id: 'secret-uuid-monitor-3', // private monitor incident must be filtered out
        opened_at: '2026-12-28T11:55:00.000Z',
        resolved_at: null,
        summary: 'Private outage MUST NOT leak',
      },
    ],
    ...overrides,
  };
}

describe('isValidStatusSlug', () => {
  it('accepts clean lowercase slugs and rejects malformed inputs', () => {
    expect(isValidStatusSlug('acme-status-1')).toBe(true);
    expect(isValidStatusSlug('ab')).toBe(false);
    expect(isValidStatusSlug('ACME')).toBe(false);
    expect(isValidStatusSlug('../etc/passwd')).toBe(false);
    expect(isValidStatusSlug(null)).toBe(false);
  });
});

describe('GET /api/status', () => {
  it('returns edge-cached strict allowlisted DTO with zero leaked private fields', async () => {
    const res = await handleGetStatus(
      new Request('https://pingjar.example/api/status?slug=acme'),
      { store: makeStore(), now: () => NOW },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(
      'public, s-maxage=30, stale-while-revalidate=60',
    );

    const rawText = await res.text();
    for (const forbidden of [
      'secret-user-uuid-999',
      'owner-secret@example.com',
      'webhook',
      'SUPERSECRET',
      'HIDDEN',
      'internal db hiccup',
      'Private Admin Panel',
      'Private outage MUST NOT leak',
      'secret-uuid-monitor-1',
      'secret-uuid-monitor-2',
      'secret-uuid-monitor-3',
      '/internal?token',
      'private-worker.acme.example',
      'PRIVATE_HEALTH_TOKEN',
      'ssl_expires_at',
      '2027-01-05T00:00:00.000Z',
    ]) {
      expect(rawText).not.toContain(forbidden);
    }

    const dto = JSON.parse(rawText) as {
      overallStatus: string;
      monitors: Array<{
        name: string;
        displayHost: string | null;
        uptime30dPct: number | null;
        bars30d: Array<{ day: string; totalChecks: number; upChecks: number }>;
      }>;
      incidents: Array<{ monitorName: string; summary: string }>;
    };

    expect(dto.overallStatus).toBe('partial_outage');
    expect(dto.monitors).toHaveLength(2);
    expect(dto.monitors[0]?.name).toBe('Public API');
    expect(dto.monitors[0]?.displayHost).toBe('api.acme.example');
    expect(dto.monitors[1]?.displayHost).toBeNull();
    expect(dto.monitors[0]?.bars30d).toHaveLength(30);

    // Live raw checks for 2026-12-28 (2/2) override stale rollup (0/1) with no double-counting.
    const todayBar = dto.monitors[0]?.bars30d.find((b) => b.day === '2026-12-28');
    expect(todayBar).toMatchObject({ totalChecks: 2, upChecks: 2 });
    expect(dto.monitors[0]?.uptime30dPct).toBe(100);

    expect(dto.incidents).toHaveLength(1);
    expect(dto.incidents[0]?.monitorName).toBe('Hidden Host Worker');
  });

  it('reports degraded overallStatus when a public monitor has 1 failed check and none are down', () => {
    const dto = buildPublicStatusDto(
      { user_id: 'u1', slug: 'acme', title: 'Acme', description: '', is_enabled: true },
      [
        {
          id: 'm1',
          name: 'API',
          url: 'https://api.acme.example/',
          is_public: true,
          show_url_publicly: false,
          current_status: 'degraded',
          last_latency_ms: 150,
          last_checked_at: '2026-12-28T11:58:00.000Z',
        },
        {
          id: 'm2',
          name: 'Web',
          url: 'https://acme.example/',
          is_public: true,
          show_url_publicly: false,
          current_status: 'up',
          last_latency_ms: 80,
          last_checked_at: '2026-12-28T11:58:00.000Z',
        },
      ],
      [],
      [],
      [],
      NOW,
    );
    expect(dto?.overallStatus).toBe('degraded');
  });

  it('redacts sensitive hostnames/IPs from public incident summaries and prefers rollups for past days', async () => {
    const { loadPublicStatus, sanitizePublicIncidentSummary } = await import(
      '../../api/_lib/public-status.js'
    );
    expect(sanitizePublicIncidentSummary('DNS resolution failed for secret.internal.example.')).toBe(
      'DNS lookup failed',
    );
    expect(sanitizePublicIncidentSummary('Resolved IP address is blocked (10.0.0.42).')).toBe(
      'Target blocked by policy',
    );
    expect(sanitizePublicIncidentSummary('connect ECONNREFUSED 198.51.100.10:443')).toBe(
      'Connection failed',
    );
    expect(sanitizePublicIncidentSummary('Timed out after 10000ms.')).toBe('Request timed out');
    expect(sanitizePublicIncidentSummary('Expected HTTP 200, got 502')).toBe(
      'HTTP 502 (expected 200)',
    );
    expect(sanitizePublicIncidentSummary('Custom upstream error leaking /secret?k=1')).toBe(
      'Check failed',
    );

    let capturedSinceIso = '';
    const store = makeStore({
      listRecentChecks: async (_ids, sinceIso) => {
        capturedSinceIso = sinceIso;
        return [
          {
            monitor_id: 'secret-uuid-monitor-1',
            checked_at: '2026-12-10T10:00:00.000Z',
            is_up: false, // Partial past-day raw check must NOT overwrite 100/100 rollup!
            latency_ms: 999,
          },
          {
            monitor_id: 'secret-uuid-monitor-1',
            checked_at: '2026-12-28T11:00:00.000Z',
            is_up: true,
            latency_ms: 100,
          },
        ];
      },
      listRecentIncidents: async () => [
        {
          id: 90,
          monitor_id: 'secret-uuid-monitor-2',
          opened_at: '2026-12-28T11:50:00.000Z',
          resolved_at: null,
          summary: 'DNS resolution failed for hidden-worker.internal.acme.example.',
        },
      ],
    });

    const dto = await loadPublicStatus('acme', { store, now: () => NOW });
    expect(capturedSinceIso).toBe('2026-12-28T00:00:00.000Z');
    expect(dto?.incidents[0]?.summary).toBe('DNS lookup failed');
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain('hidden-worker.internal.acme.example');
    const pastDay = dto?.monitors[0]?.bars30d.find((b) => b.day === '2026-12-10');
    expect(pastDay).toMatchObject({ totalChecks: 100, upChecks: 100 });
  });

  it('returns 404 with noindex header when slug is disabled, missing, or invalid', async () => {
    const missing = await handleGetStatus(
      new Request('https://pingjar.example/api/status?slug=unknown-page'),
      { store: makeStore(), now: () => NOW },
    );
    expect(missing.status).toBe(404);
    expect(missing.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

    const invalid = await handleGetStatus(
      new Request('https://pingjar.example/api/status?slug=BAD_SLUG!'),
      { store: makeStore(), now: () => NOW },
    );
    expect(invalid.status).toBe(404);

    const disabled = buildPublicStatusDto(
      { user_id: 'u1', slug: 'acme', title: 'Acme', description: '', is_enabled: false },
      [],
      [],
      [],
      [],
      NOW,
    );
    expect(disabled).toBeNull();
  });
});
