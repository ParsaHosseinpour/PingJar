import { z } from 'zod';
import { readJsonBody, requireAuthenticatedUser, type GetUserFn } from '../_lib/auth.js';
import { runSingleMonitorCheck, type SingleCheckDeps } from '../_lib/check-runner.js';

const checkNowSchema = z.object({
  monitorId: z.string().uuid('Invalid monitor ID.'),
});

export interface CheckNowDeps extends SingleCheckDeps {
  getUser?: GetUserFn;
}

export async function handleCheckNow(
  request: Request,
  deps: CheckNowDeps = {},
): Promise<Response> {
  const auth = await requireAuthenticatedUser(request, deps.getUser);
  if (!auth.ok) return auth.response;

  const rawBody = await readJsonBody(request);
  const parsed = checkNowSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const result = await runSingleMonitorCheck(parsed.data.monitorId, auth.user.id, deps);

    if (result.status === 'not_found') {
      return Response.json(
        { ok: false, error: 'Monitor not found.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (result.status === 'paused') {
      return Response.json(
        { ok: false, error: 'Resume this monitor before checking it.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (result.status === 'cooldown') {
      return Response.json(
        {
          ok: false,
          code: 'COOLDOWN',
          retryAfterSec: result.retryAfterSec,
          error: `Checked recently — try again in ${result.retryAfterSec}s.`,
        },
        {
          status: 429,
          headers: {
            'Cache-Control': 'no-store',
            'Retry-After': String(result.retryAfterSec),
          },
        },
      );
    }

    if (result.status === 'in_progress') {
      return Response.json(
        {
          ok: false,
          code: 'IN_PROGRESS',
          error: 'A check is already running. Try again shortly.',
        },
        { status: 429, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return Response.json(
      {
        ok: true,
        isUp: result.isUp,
        nextStatus: result.nextStatus,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        error: result.error,
        attempts: result.attempts,
        checkedAt: result.checkedAt,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Check failed.';
    console.error('check-now failed:', message);
    return Response.json(
      { ok: false, error: 'Could not run check right now.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleCheckNow(request);
}
