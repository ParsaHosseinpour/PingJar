import { z } from 'zod';
import { readJsonBody, requireAuthenticatedUser, type GetUserFn } from '../_lib/auth.js';
import { SsrfError, validateAndResolveUrl, type SsrfDeps } from '../_lib/ssrf.js';

const checkUrlSchema = z.object({
  url: z.string().trim().min(1, 'URL is required.').max(2048, 'URL is too long.'),
});

export interface CheckUrlDeps {
  getUser?: GetUserFn;
  ssrf?: SsrfDeps;
}

export async function handleCheckUrl(
  request: Request,
  deps: CheckUrlDeps = {},
): Promise<Response> {
  const auth = await requireAuthenticatedUser(request, deps.getUser);
  if (!auth.ok) return auth.response;

  const rawBody = await readJsonBody(request);
  const parsed = checkUrlSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const resolved = await validateAndResolveUrl(parsed.data.url, deps.ssrf);
    return Response.json(
      {
        ok: true,
        normalizedUrl: resolved.url.href,
        hostname: resolved.url.hostname,
        port: resolved.port,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    if (err instanceof SsrfError) {
      const safeError =
        err.code === 'BLOCKED_IP'
          ? 'Target IP address is blocked by policy.'
          : err.message;
      return Response.json(
        { ok: false, code: err.code, error: safeError },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return Response.json(
      { ok: false, error: 'Could not validate URL.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleCheckUrl(request);
}
