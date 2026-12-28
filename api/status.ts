import { loadPublicStatus, type PublicStatusStore } from './_lib/public-status.js';

export interface StatusHandlerDeps {
  store?: PublicStatusStore;
  now?: () => Date;
}

export async function handleGetStatus(
  request: Request,
  deps: StatusHandlerDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug');

  try {
    const dto = await loadPublicStatus(slug, deps);
    if (!dto) {
      return Response.json(
        { error: 'Status page not found.' },
        {
          status: 404,
          headers: {
            'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        },
      );
    }

    return Response.json(dto, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load status page.';
    console.error('GET /api/status failed:', message);
    return Response.json(
      { error: 'Could not load status page.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function GET(request: Request): Promise<Response> {
  return handleGetStatus(request);
}
