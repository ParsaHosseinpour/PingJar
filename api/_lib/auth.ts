import { createAdminClient } from './supabase.js';

export interface AuthenticatedUser {
  id: string;
  email: string | null;
}

export type AuthResult =
  | { ok: true; user: AuthenticatedUser; token: string }
  | { ok: false; response: Response };

export type GetUserFn = (token: string) => Promise<AuthenticatedUser | null>;

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer (\S+)$/.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

async function defaultGetUser(token: string): Promise<AuthenticatedUser | null> {
  const client = createAdminClient();
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    return null;
  }
  return {
    id: data.user.id,
    email: data.user.email ?? null,
  };
}

/**
 * Verifies the caller's Supabase JWT server-side via `auth.getUser(token)`.
 * Returns a 401 Response with `Cache-Control: no-store` on missing or invalid tokens.
 */
export async function requireAuthenticatedUser(
  request: Request,
  getUser: GetUserFn = defaultGetUser,
): Promise<AuthResult> {
  const token = extractBearerToken(request.headers.get('authorization'));
  if (!token) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      ),
    };
  }

  let user: AuthenticatedUser | null;
  try {
    user = await getUser(token);
  } catch {
    return {
      ok: false,
      response: Response.json(
        { error: 'Authentication service unavailable.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      ),
    };
  }

  if (!user) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      ),
    };
  }

  return { ok: true, user, token };
}

export async function readJsonBody(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
