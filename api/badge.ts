import { escapeHtml, loadPublicStatus, type OverallStatus, type PublicStatusStore } from './_lib/public-status.js';

export interface BadgeHandlerDeps {
  store?: PublicStatusStore;
  now?: () => Date;
}

interface BadgeAppearance {
  statusText: string;
  dotColor: string;
  textColor: string;
}

const MAX_BADGE_LABEL_CHARS = 28;
const BADGE_HEIGHT = 22;

const STATUS_BADGES: Record<OverallStatus, BadgeAppearance> = {
  operational: {
    statusText: 'Operational',
    dotColor: '#16a34a',
    textColor: '#15803d',
  },
  degraded: {
    statusText: 'Degraded',
    dotColor: '#d97706',
    textColor: '#b45309',
  },
  partial_outage: {
    statusText: 'Degraded',
    dotColor: '#d97706',
    textColor: '#b45309',
  },
  major_outage: {
    statusText: 'Down',
    dotColor: '#dc2626',
    textColor: '#b91c1c',
  },
  pending: {
    statusText: 'Pending',
    dotColor: '#6e6e68',
    textColor: '#52524e',
  },
  empty: {
    statusText: 'No monitors',
    dotColor: '#6e6e68',
    textColor: '#52524e',
  },
};

const UNKNOWN_BADGE: BadgeAppearance = {
  statusText: 'unknown',
  dotColor: '#6e6e68',
  textColor: '#52524e',
};

function sanitizeBadgeText(raw: string, maxChars: number): string {
  // Strip ASCII control characters so XML 1.0 serialization is always valid.
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      cleaned += raw[i];
    }
  }
  const normalized = cleaned.trim().replace(/\s+/g, ' ');
  if (!normalized) return 'PingJar';
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1).trimEnd()}…`;
}

function estimateTextWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if ('ilI.,:;!\'|'.includes(ch)) {
      width += 3.5;
    } else if ('mwMW'.includes(ch)) {
      width += 8.6;
    } else if (ch === ' ') {
      width += 3.5;
    } else if (ch >= 'A' && ch <= 'Z') {
      width += 7.0;
    } else {
      width += 6.1;
    }
  }
  return Math.ceil(width);
}

export function renderStatusBadgeSvg(rawLabel: string, appearance: BadgeAppearance): string {
  const label = sanitizeBadgeText(rawLabel, MAX_BADGE_LABEL_CHARS);
  const statusText = appearance.statusText;

  const leftTextWidth = estimateTextWidth(label);
  const rightTextWidth = estimateTextWidth(statusText);

  const leftWidth = Math.max(54, leftTextWidth + 18);
  const dotSize = 6;
  const dotGap = 6;
  const rightWidth = Math.max(66, rightTextWidth + dotSize + dotGap + 18);
  const totalWidth = leftWidth + rightWidth;

  const safeLabel = escapeHtml(label);
  const safeStatus = escapeHtml(statusText);
  const ariaLabel = escapeHtml(`${label}: ${statusText}`);
  const leftCenterX = Math.round((leftWidth / 2) * 10) / 10;
  const dotCenterX = leftWidth + 9 + dotSize / 2;
  const statusTextX = leftWidth + 9 + dotSize + dotGap;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${BADGE_HEIGHT}" viewBox="0 0 ${totalWidth} ${BADGE_HEIGHT}" role="img" aria-label="${ariaLabel}">
  <title>${ariaLabel}</title>
  <clipPath id="pj-badge-clip">
    <rect width="${totalWidth}" height="${BADGE_HEIGHT}" rx="4" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#pj-badge-clip)">
    <rect width="${leftWidth}" height="${BADGE_HEIGHT}" fill="#141413"/>
    <rect x="${leftWidth}" width="${rightWidth}" height="${BADGE_HEIGHT}" fill="#ffffff"/>
    <circle cx="${dotCenterX}" cy="${BADGE_HEIGHT / 2}" r="${dotSize / 2}" fill="${appearance.dotColor}"/>
  </g>
  <rect x="0.5" y="0.5" width="${totalWidth - 1}" height="${BADGE_HEIGHT - 1}" rx="3.5" fill="none" stroke="#d8d8d2"/>
  <g font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="600" text-rendering="geometricPrecision">
    <text x="${leftCenterX}" y="14.5" text-anchor="middle" fill="#ffffff">${safeLabel}</text>
    <text x="${statusTextX}" y="14.5" text-anchor="start" fill="${appearance.textColor}">${safeStatus}</text>
  </g>
</svg>`;
}

export async function handleGetBadge(
  request: Request,
  deps: BadgeHandlerDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug');

  try {
    const dto = await loadPublicStatus(slug, deps);
    if (!dto) {
      return new Response(renderStatusBadgeSvg('PingJar', UNKNOWN_BADGE), {
        status: 404,
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
          'X-Content-Type-Options': 'nosniff',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    const appearance = STATUS_BADGES[dto.overallStatus] ?? UNKNOWN_BADGE;
    return new Response(renderStatusBadgeSvg(dto.title || 'PingJar', appearance), {
      status: 200,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not render status badge.';
    console.error('GET /api/badge failed:', message);
    return new Response(renderStatusBadgeSvg('PingJar', UNKNOWN_BADGE), {
      status: 500,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
}

export async function GET(request: Request): Promise<Response> {
  return handleGetBadge(request);
}
