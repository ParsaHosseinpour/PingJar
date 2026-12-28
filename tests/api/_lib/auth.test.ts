// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { extractBearerToken, requireAuthenticatedUser } from '../../../api/_lib/auth.js';

describe('extractBearerToken', () => {
  it('extracts valid Bearer tokens and rejects malformed headers', () => {
    expect(extractBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(extractBearerToken('  Bearer tok123  ')).toBe('tok123');
    expect(extractBearerToken('Basic abc')).toBeNull();
    expect(extractBearerToken('Bearer ')).toBeNull();
    expect(extractBearerToken(null)).toBeNull();
  });
});

describe('requireAuthenticatedUser', () => {
  it('returns 401 when Authorization header is missing', async () => {
    const getUser = vi.fn();
    const res = await requireAuthenticatedUser(
      new Request('https://pingjar.example/api/account'),
      getUser,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(401);
      expect(res.response.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(getUser).not.toHaveBeenCalled();
  });

  it('returns 401 when getUser rejects the token', async () => {
    const res = await requireAuthenticatedUser(
      new Request('https://pingjar.example/api/account', {
        headers: { authorization: 'Bearer invalid-jwt' },
      }),
      async () => null,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(401);
    }
  });

  it('returns 500 when auth verification throws unexpectedly', async () => {
    const res = await requireAuthenticatedUser(
      new Request('https://pingjar.example/api/account', {
        headers: { authorization: 'Bearer some-jwt' },
      }),
      async () => {
        throw new Error('upstream down');
      },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(500);
    }
  });

  it('returns authenticated user and token on valid JWT', async () => {
    const res = await requireAuthenticatedUser(
      new Request('https://pingjar.example/api/account', {
        headers: { authorization: 'Bearer good-jwt' },
      }),
      async () => ({ id: 'user-123', email: 'dev@example.com' }),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.user).toEqual({ id: 'user-123', email: 'dev@example.com' });
      expect(res.token).toBe('good-jwt');
    }
  });
});
