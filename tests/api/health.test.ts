// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GET } from '../../api/health.js';

describe('GET /api/health', () => {
  it('returns 200 ok with an ISO timestamp and no-store cache header', async () => {
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toContain('application/json');

    const body = (await response.json()) as { status: string; timestamp: string };
    expect(body.status).toBe('ok');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
    expect(Object.keys(body).sort()).toEqual(['status', 'timestamp']);
  });
});
