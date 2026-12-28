import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  injectStatusMetaHtml,
  loadPublicStatus,
  overallStatusLabel,
  type PublicStatusStore,
} from './_lib/public-status.js';

export interface StatusMetaDeps {
  store?: PublicStatusStore;
  now?: () => Date;
  readTemplateHtml?: () => Promise<string>;
  publicSiteUrl?: string;
}

const FALLBACK_TEMPLATE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>PingJar — Calm uptime monitoring for indie devs</title>
    <meta name="description" content="Clean, fast, $0-friendly HTTP(S) uptime monitoring." />
    <meta property="og:title" content="PingJar" />
    <meta property="og:description" content="Clean, fast, $0-friendly HTTP(S) uptime monitoring." />
    <meta name="twitter:title" content="PingJar" />
    <meta name="twitter:description" content="Clean, fast, $0-friendly HTTP(S) uptime monitoring." />
  </head>
  <body><div id="root"></div></body>
</html>`;

async function defaultReadTemplateHtml(): Promise<string> {
  const candidates = [
    path.join(process.cwd(), 'dist', 'index.html'),
    path.join(process.cwd(), 'index.html'),
  ];
  for (const filePath of candidates) {
    try {
      return await readFile(filePath, 'utf8');
    } catch {
      // Try next candidate.
    }
  }
  return FALLBACK_TEMPLATE;
}

function resolveCanonicalOrigin(requestUrl: URL, configuredSiteUrl?: string): string {
  const candidate = configuredSiteUrl ?? process.env.PUBLIC_SITE_URL;
  if (candidate) {
    try {
      return new URL(candidate).origin;
    } catch {
      // Fall through to request origin if env var is malformed.
    }
  }
  return requestUrl.origin;
}

export async function handleStatusMeta(
  request: Request,
  deps: StatusMetaDeps = {},
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const slug = requestUrl.searchParams.get('slug');
  const readTemplate = deps.readTemplateHtml ?? defaultReadTemplateHtml;
  const templateHtml = await readTemplate();

  try {
    const dto = await loadPublicStatus(slug, { store: deps.store, now: deps.now });
    if (!dto) {
      const notFoundHtml = injectStatusMetaHtml(templateHtml, {
        title: 'Status page not found — PingJar',
        description: 'This status page does not exist or is currently disabled.',
        canonicalUrl: null,
        noindex: true,
      });
      return new Response(notFoundHtml, {
        status: 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    const origin = resolveCanonicalOrigin(requestUrl, deps.publicSiteUrl);
    const canonicalUrl = `${origin}/status/${encodeURIComponent(dto.slug)}`;
    const statusText = overallStatusLabel(dto.overallStatus);
    const description = dto.description
      ? `${statusText} · ${dto.description}`
      : `${statusText} · Live uptime & incident history via PingJar.`;

    const html = injectStatusMetaHtml(templateHtml, {
      title: `${dto.title} — Status`,
      description,
      canonicalUrl,
    });

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Status meta error.';
    console.error('GET /api/status-meta failed:', message);
    return new Response(templateHtml, {
      status: 500,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }
}

export async function GET(request: Request): Promise<Response> {
  return handleStatusMeta(request);
}
