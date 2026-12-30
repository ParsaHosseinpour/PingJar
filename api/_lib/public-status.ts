import { createAdminClient } from './supabase.js';

export type PublicMonitorStatus = 'unknown' | 'up' | 'degraded' | 'down' | 'paused';
export type OverallStatus =
  | 'operational'
  | 'degraded'
  | 'partial_outage'
  | 'major_outage'
  | 'pending'
  | 'empty';

export interface PublicDailyBar {
  day: string;
  state: 'up' | 'degraded' | 'down' | 'empty';
  totalChecks: number;
  upChecks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
}

export interface PublicMonitorDto {
  key: string;
  name: string;
  displayHost: string | null;
  currentStatus: PublicMonitorStatus;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  uptime30dPct: number | null;
  bars30d: PublicDailyBar[];
}

export interface PublicIncidentDto {
  key: string;
  monitorName: string;
  openedAt: string;
  resolvedAt: string | null;
  summary: string;
}

export interface PublicStatusDto {
  slug: string;
  title: string;
  description: string;
  overallStatus: OverallStatus;
  generatedAt: string;
  monitors: PublicMonitorDto[];
  incidents: PublicIncidentDto[];
}

export interface RawStatusPageRow {
  user_id: string;
  slug: string;
  title: string;
  description: string;
  is_enabled: boolean;
}

export interface RawPublicMonitorRow {
  id: string;
  name: string;
  url: string;
  is_public: boolean;
  show_url_publicly: boolean;
  current_status: PublicMonitorStatus;
  last_latency_ms: number | null;
  last_checked_at: string | null;
}

export interface RawRollupRow {
  monitor_id: string;
  day: string;
  total_checks: number;
  up_checks: number;
  latency_sum_ms: number;
  latency_count: number;
}

export interface RawCheckRow {
  monitor_id: string;
  checked_at: string;
  is_up: boolean;
  latency_ms: number | null;
}

export interface RawIncidentRow {
  id: number;
  monitor_id: string;
  opened_at: string;
  resolved_at: string | null;
  summary: string;
}

export interface PublicStatusStore {
  getEnabledPageBySlug(slug: string): Promise<RawStatusPageRow | null>;
  listPublicMonitors(userId: string): Promise<RawPublicMonitorRow[]>;
  listRollups(monitorIds: string[], sinceDay: string): Promise<RawRollupRow[]>;
  listRecentChecks(monitorIds: string[], sinceIso: string): Promise<RawCheckRow[]>;
  listRecentIncidents(monitorIds: string[], sinceIso: string): Promise<RawIncidentRow[]>;
}

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,47}$/;

export function isValidStatusSlug(raw: string | null): raw is string {
  return typeof raw === 'string' && SLUG_REGEX.test(raw);
}

function classifyUptimeState(
  totalChecks: number,
  upChecks: number,
): 'up' | 'degraded' | 'down' | 'empty' {
  if (totalChecks === 0) return 'empty';
  const ratio = upChecks / totalChecks;
  if (ratio >= 0.999) return 'up';
  if (ratio >= 0.8) return 'degraded';
  return 'down';
}

function extractSafeHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return parsed.host || null;
  } catch {
    return null;
  }
}

export function computeOverallStatus(
  monitors: readonly Pick<PublicMonitorDto, 'currentStatus'>[],
): OverallStatus {
  if (monitors.length === 0) return 'empty';
  const active = monitors.filter((m) => m.currentStatus !== 'paused');
  if (active.length === 0) return 'pending';
  const downCount = active.filter((m) => m.currentStatus === 'down').length;
  if (downCount === active.length) return 'major_outage';
  if (downCount > 0) return 'partial_outage';
  const degradedCount = active.filter((m) => m.currentStatus === 'degraded').length;
  if (degradedCount > 0) return 'degraded';
  const upCount = active.filter((m) => m.currentStatus === 'up').length;
  if (upCount === 0) return 'pending';
  return 'operational';
}

export function overallStatusLabel(status: OverallStatus): string {
  switch (status) {
    case 'operational':
      return 'All systems operational';
    case 'degraded':
      return 'Degraded performance';
    case 'partial_outage':
      return 'Partial outage';
    case 'major_outage':
      return 'Major outage';
    case 'pending':
      return 'Awaiting initial checks';
    case 'empty':
      return 'No public monitors yet';
  }
}

/**
 * Maps internal incident summaries to generic, non-leaking public messages so hidden
 * monitor hostnames, IPs, paths, or upstream error details are never exposed on `/status/:slug`.
 */
export function sanitizePublicIncidentSummary(summary: string): string {
  const trimmed = summary.trim();
  if (!trimmed) return 'Check failed';

  const expectedGot = /^Expected HTTP (\d{3}), got (\d{3})$/i.exec(trimmed);
  if (expectedGot) {
    return `HTTP ${expectedGot[2]} (expected ${expectedGot[1]})`;
  }

  const httpExpected = /^HTTP (\d{3}) \(expected (\d{3})\)$/i.exec(trimmed);
  if (httpExpected) {
    return `HTTP ${httpExpected[1]} (expected ${httpExpected[2]})`;
  }

  const httpOnly = /^HTTP (\d{3})$/i.exec(trimmed);
  if (httpOnly) {
    return `HTTP ${httpOnly[1]}`;
  }

  const recoveredHttp = /^Recovered \(HTTP (\d{3})\)$/i.exec(trimmed);
  if (recoveredHttp) {
    return `Recovered (HTTP ${recoveredHttp[1]})`;
  }

  if (/^Recovered$/i.test(trimmed)) return 'Recovered';
  if (/^Keyword not found$/i.test(trimmed)) return 'Keyword not found';

  const lower = trimmed.toLowerCase();
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return 'Request timed out';
  }
  if (lower.includes('dns resolution failed') || lower.includes('no dns records') || lower.includes('dns lookup failed')) {
    return 'DNS lookup failed';
  }
  if (
    lower.includes('blocked') ||
    lower.includes('not allowed') ||
    lower.includes('forbidden') ||
    lower.includes('zone identifiers') ||
    lower.includes('exceeded maximum redirect') ||
    lower.includes('redirect location') ||
    lower.includes('only standard http')
  ) {
    return 'Target blocked by policy';
  }
  if (
    lower.includes('network error') ||
    lower.includes('connection') ||
    lower.includes('econn') ||
    lower.includes('enotfound') ||
    lower.includes('ehostunreach') ||
    lower.includes('enetunreach') ||
    lower.includes('socket') ||
    lower.includes('request failed') ||
    lower.includes('response stream failed') ||
    lower.includes('certificate') ||
    lower.includes('tls') ||
    lower.includes('ssl')
  ) {
    return 'Connection failed';
  }

  return 'Check failed';
}

function buildMonitorBars(
  monitorId: string,
  rollups: readonly RawRollupRow[],
  checks: readonly RawCheckRow[],
  now: Date,
): PublicDailyBar[] {
  const rollupByDay = new Map<string, RawRollupRow>();
  for (const row of rollups) {
    if (row.monitor_id === monitorId) {
      rollupByDay.set(row.day.slice(0, 10), row);
    }
  }

  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const todayDay = new Date(todayStart).toISOString().slice(0, 10);

  const rawByDay = new Map<
    string,
    { total: number; up: number; latencySum: number; latencyCount: number }
  >();
  for (const check of checks) {
    if (check.monitor_id !== monitorId) continue;
    const day = new Date(check.checked_at).toISOString().slice(0, 10);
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
  const bars: PublicDailyBar[] = [];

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
          avgLatencyMs: raw.latencyCount > 0 ? Math.round(raw.latencySum / raw.latencyCount) : null,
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

/**
 * Strictly builds an allowlisted public DTO.
 * Never copies/spreads raw DB rows so user IDs, emails, raw URLs, private monitors,
 * webhook URLs, and internal errors can never leak onto `/status/:slug`.
 */
export function buildPublicStatusDto(
  page: RawStatusPageRow,
  monitors: readonly RawPublicMonitorRow[],
  rollups: readonly RawRollupRow[],
  checks: readonly RawCheckRow[],
  incidents: readonly RawIncidentRow[],
  now: Date = new Date(),
): PublicStatusDto | null {
  if (!page.is_enabled) return null;

  const optedInMonitors = monitors.filter((m) => m.is_public);
  const nameByMonitorId = new Map<string, string>();

  const publicMonitors: PublicMonitorDto[] = optedInMonitors.map((monitor, index) => {
    nameByMonitorId.set(monitor.id, monitor.name);
    const bars30d = buildMonitorBars(monitor.id, rollups, checks, now);
    let total = 0;
    let up = 0;
    for (const bar of bars30d) {
      total += bar.totalChecks;
      up += bar.upChecks;
    }

    return {
      key: `m-${index + 1}`,
      name: monitor.name,
      displayHost: monitor.show_url_publicly ? extractSafeHost(monitor.url) : null,
      currentStatus: monitor.current_status,
      lastLatencyMs: monitor.last_latency_ms,
      lastCheckedAt: monitor.last_checked_at,
      uptime30dPct: total > 0 ? Math.round((up / total) * 10000) / 100 : null,
      bars30d,
    };
  });

  const publicIncidents: PublicIncidentDto[] = incidents
    .filter((incident) => nameByMonitorId.has(incident.monitor_id))
    .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))
    .map((incident, index) => ({
      key: `i-${index + 1}`,
      monitorName: nameByMonitorId.get(incident.monitor_id) ?? 'Monitor',
      openedAt: incident.opened_at,
      resolvedAt: incident.resolved_at,
      summary: sanitizePublicIncidentSummary(incident.summary),
    }));

  return {
    slug: page.slug,
    title: page.title,
    description: page.description,
    overallStatus: computeOverallStatus(publicMonitors),
    generatedAt: now.toISOString(),
    monitors: publicMonitors,
    incidents: publicIncidents,
  };
}

function createSupabasePublicStatusStore(): PublicStatusStore {
  const client = createAdminClient();

  return {
    async getEnabledPageBySlug(slug) {
      const { data, error } = await client
        .from('status_pages')
        .select('user_id, slug, title, description, is_enabled')
        .eq('slug', slug)
        .eq('is_enabled', true)
        .maybeSingle();
      if (error) throw new Error(`Failed to fetch status page: ${error.message}`);
      return (data as RawStatusPageRow | null) ?? null;
    },

    async listPublicMonitors(userId) {
      const { data, error } = await client
        .from('monitors')
        .select('id, name, url, is_public, show_url_publicly, current_status, last_latency_ms, last_checked_at')
        .eq('user_id', userId)
        .eq('is_public', true)
        .order('created_at', { ascending: true });
      if (error) throw new Error(`Failed to fetch public monitors: ${error.message}`);
      return (data ?? []) as RawPublicMonitorRow[];
    },

    async listRollups(monitorIds, sinceDay) {
      if (monitorIds.length === 0) return [];
      const { data, error } = await client
        .from('monitor_daily_rollups')
        .select('monitor_id, day, total_checks, up_checks, latency_sum_ms, latency_count')
        .in('monitor_id', monitorIds)
        .gte('day', sinceDay);
      if (error) throw new Error(`Failed to fetch daily rollups: ${error.message}`);
      return (data ?? []) as RawRollupRow[];
    },

    async listRecentChecks(monitorIds, sinceIso) {
      if (monitorIds.length === 0) return [];
      const { data, error } = await client
        .from('monitor_checks')
        .select('monitor_id, checked_at, is_up, latency_ms')
        .in('monitor_id', monitorIds)
        .gte('checked_at', sinceIso)
        .order('checked_at', { ascending: false })
        .limit(10000);
      if (error) throw new Error(`Failed to fetch recent checks: ${error.message}`);
      return (data ?? []) as RawCheckRow[];
    },

    async listRecentIncidents(monitorIds, sinceIso) {
      if (monitorIds.length === 0) return [];
      const { data, error } = await client
        .from('incidents')
        .select('id, monitor_id, opened_at, resolved_at, summary')
        .in('monitor_id', monitorIds)
        .or(`resolved_at.is.null,opened_at.gte.${sinceIso}`)
        .order('opened_at', { ascending: false })
        .limit(25);
      if (error) throw new Error(`Failed to fetch public incidents: ${error.message}`);
      return (data ?? []) as RawIncidentRow[];
    },
  };
}

export async function loadPublicStatus(
  rawSlug: string | null,
  deps: { store?: PublicStatusStore; now?: () => Date } = {},
): Promise<PublicStatusDto | null> {
  if (!isValidStatusSlug(rawSlug)) return null;

  const store = deps.store ?? createSupabasePublicStatusStore();
  const now = (deps.now ?? (() => new Date()))();

  const page = await store.getEnabledPageBySlug(rawSlug);
  if (!page || !page.is_enabled) return null;

  const monitors = await store.listPublicMonitors(page.user_id);
  const publicMonitorIds = monitors.filter((m) => m.is_public).map((m) => m.id);

  const since30dIso = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since30dDay = since30dIso.slice(0, 10);
  const todayStartIso = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();

  const [rollups, checks, incidents] = await Promise.all([
    store.listRollups(publicMonitorIds, since30dDay),
    store.listRecentChecks(publicMonitorIds, todayStartIso),
    store.listRecentIncidents(publicMonitorIds, since30dIso),
  ]);

  return buildPublicStatusDto(page, monitors, rollups, checks, incidents, now);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface StatusMetaTags {
  title: string;
  description: string;
  canonicalUrl: string | null;
  noindex?: boolean;
}

/**
 * Injects escaped SEO/OpenGraph tags into the built SPA HTML shell using callback
 * replacers so `$` sequences in user-provided text are never interpreted as backreferences.
 */
export function injectStatusMetaHtml(templateHtml: string, meta: StatusMetaTags): string {
  const safeTitle = escapeHtml(meta.title);
  const safeDescription = escapeHtml(meta.description);
  const safeCanonical = meta.canonicalUrl ? escapeHtml(meta.canonicalUrl) : null;

  let html = templateHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="description" content="${safeDescription}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:title" content="${safeTitle}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta property="og:description" content="${safeDescription}" />`,
  );
  html = html.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="twitter:title" content="${safeTitle}" />`,
  );
  html = html.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="twitter:description" content="${safeDescription}" />`,
  );

  const extraTags: string[] = [];
  if (safeCanonical) {
    extraTags.push(`<link rel="canonical" href="${safeCanonical}" />`);
    extraTags.push(`<meta property="og:url" content="${safeCanonical}" />`);
  }
  if (meta.noindex) {
    extraTags.push('<meta name="robots" content="noindex, nofollow" />');
  }

  if (extraTags.length > 0) {
    const injection = `    ${extraTags.join('\n    ')}\n  </head>`;
    html = html.replace(/<\/head>/i, () => injection);
  }

  return html;
}
