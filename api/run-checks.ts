import { runDueChecks, verifyRunnerSecret } from './_lib/check-runner.js';

export async function POST(request: Request): Promise<Response> {
  const expectedSecret = process.env.CHECK_RUNNER_SECRET;
  if (!expectedSecret) {
    return Response.json(
      { error: 'Check runner secret is not configured.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const authHeader = request.headers.get('authorization');
  if (!verifyRunnerSecret(authHeader, expectedSecret)) {
    return Response.json(
      { error: 'Unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const summary = await runDueChecks();
    return Response.json(summary, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Check run failed.';
    console.error('run-checks failed:', message);
    return Response.json(
      { error: 'Check run failed.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
