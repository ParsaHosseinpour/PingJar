// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  createPinnedLookup,
  isBlockedIp,
  parseAndValidateUrl,
  safeRequest,
  SsrfError,
  validateAndResolveUrl,
  type DnsAddress,
  type SocketRequestOptions,
} from '../../../api/_lib/ssrf.js';

describe('isBlockedIp', () => {
  const blockedCases = [
    // Unspecified, loopback, RFC 1918, CGNAT, link-local / cloud metadata
    '0.0.0.0',
    '0.10.20.30',
    '10.0.0.1',
    '10.255.255.254',
    '100.64.0.1',
    '100.127.255.254',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '169.254.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.0.1',
    '192.168.1.42',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    // IPv6 unspecified, loopback, mapped, NAT64, ULA, link-local, multicast, zone ID
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    '::127.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.5',
    '::ffff:192.168.1.1',
    '::ffff:93.184.216.34',
    '64:ff9b::127.0.0.1',
    '64:ff9b:1::10.0.0.1',
    '100::1',
    '2001::1',
    '2001:db8::1',
    '2002:7f00:1::',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'fec0::1',
    'ff02::1',
    // Invalid strings
    '',
    'not-an-ip',
  ];

  const allowedCases = [
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '100.63.255.255',
    '100.128.0.1',
    '172.15.255.255',
    '172.32.0.1',
    '192.167.255.255',
    '192.169.0.1',
    '2606:2800:220:1:248:1893:25c8:1946',
    '2606:4700:4700::1111',
  ];

  it.each(blockedCases)('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(allowedCases)('allows public IP %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe('parseAndValidateUrl', () => {
  it('accepts standard HTTP(S) URLs on default or explicit ports 80 and 443', () => {
    expect(parseAndValidateUrl('https://example.com/health').port).toBe(443);
    expect(parseAndValidateUrl('https://example.com:443/health').port).toBe(443);
    expect(parseAndValidateUrl('http://example.com/health').port).toBe(80);
    expect(parseAndValidateUrl('http://example.com:80/health').port).toBe(80);
    expect(parseAndValidateUrl('https://93.184.216.34/').port).toBe(443);
  });

  it.each([
    ['ftp://example.com/file', 'BLOCKED_SCHEME'],
    ['file:///etc/passwd', 'BLOCKED_SCHEME'],
    ['gopher://127.0.0.1:6379/', 'BLOCKED_SCHEME'],
    ['javascript:alert(1)', 'BLOCKED_SCHEME'],
    ['https://user:pass@example.com/', 'USERINFO_FORBIDDEN'],
    ['https://token@example.com/', 'USERINFO_FORBIDDEN'],
    ['http://example.com:8080/', 'BLOCKED_PORT'],
    ['https://example.com:8443/', 'BLOCKED_PORT'],
    ['http://example.com:22/', 'BLOCKED_PORT'],
    ['http://example.com:443/', 'BLOCKED_PORT'],
    ['https://example.com:80/', 'BLOCKED_PORT'],
    ['http://localhost/', 'BLOCKED_HOST'],
    ['http://localhost./', 'BLOCKED_HOST'],
    ['http://app.localhost/', 'BLOCKED_HOST'],
    ['http://printer.local/', 'BLOCKED_HOST'],
    ['http://metadata.google.internal/computeMetadata/v1/', 'BLOCKED_HOST'],
    ['http://redis/', 'BLOCKED_HOST'],
    ['http://127.0.0.1/', 'BLOCKED_IP'],
    ['http://127.1/', 'BLOCKED_IP'],
    ['http://2130706433/', 'BLOCKED_IP'],
    ['http://0x7f000001/', 'BLOCKED_IP'],
    ['http://0177.0.0.1/', 'BLOCKED_IP'],
    ['http://169.254.169.254/latest/meta-data/', 'BLOCKED_IP'],
    ['http://[::1]/', 'BLOCKED_IP'],
    ['http://[::ffff:127.0.0.1]/', 'BLOCKED_IP'],
    ['http://[::ffff:169.254.169.254]/', 'BLOCKED_IP'],
    ['http://[fe80::1%25eth0]/', 'INVALID_URL'],
    ['not a url', 'INVALID_URL'],
    ['https://example.com/\nfoo', 'INVALID_URL'],
  ])('rejects %s with %s', (rawUrl, expectedCode) => {
    try {
      parseAndValidateUrl(rawUrl);
      expect.unreachable(`Expected ${rawUrl} to fail with ${expectedCode}`);
    } catch (err) {
      expect(err).toBeInstanceOf(SsrfError);
      expect((err as SsrfError).code).toBe(expectedCode);
    }
  });
});

describe('validateAndResolveUrl', () => {
  it('pins to the resolved public IP and rejects if any DNS record is private', async () => {
    const publicTarget = await validateAndResolveUrl('https://status.example.com/ping', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(publicTarget.pinned).toEqual({ address: '93.184.216.34', family: 4 });

    await expect(
      validateAndResolveUrl('https://dual-record.example.com/', {
        lookup: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.5', family: 4 },
        ],
      }),
    ).rejects.toMatchObject({ code: 'BLOCKED_IP' });
  });

  it('supports both single-address and { all: true } lookup callbacks for IP pinning', () => {
    const lookup = createPinnedLookup({ address: '93.184.216.34', family: 4 });

    const singleCb = vi.fn();
    lookup('evil-rebinding.example', {}, singleCb);
    expect(singleCb).toHaveBeenCalledWith(null, '93.184.216.34', 4);

    const allCb = vi.fn();
    lookup('evil-rebinding.example', { all: true }, allCb);
    expect(allCb).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }]);
  });
});

describe('safeRequest', () => {
  it('follows up to 3 valid redirects, re-validates DNS on each hop, and strips cross-origin secrets', async () => {
    const seenRequests: SocketRequestOptions[] = [];
    const lookup = vi.fn(async (hostname: string): Promise<DnsAddress[]> => {
      if (hostname === 'a.example.com') return [{ address: '93.184.216.34', family: 4 }];
      if (hostname === 'b.example.com') return [{ address: '93.184.216.35', family: 4 }];
      throw new Error(`Unexpected host ${hostname}`);
    });

    const sendSocketRequest = vi.fn(async (opts: SocketRequestOptions) => {
      seenRequests.push(opts);
      if (opts.hostname === 'a.example.com' && opts.path === '/start') {
        return {
          statusCode: 302,
          headers: { location: '/same-origin' },
          body: '',
        };
      }
      if (opts.hostname === 'a.example.com' && opts.path === '/same-origin') {
        return {
          statusCode: 302,
          headers: { location: 'https://b.example.com/final' },
          body: '',
        };
      }
      return { statusCode: 200, headers: {}, body: '' };
    });

    const result = await safeRequest(
      'https://a.example.com/start',
      {
        headers: {
          Authorization: 'Bearer top-secret',
          Cookie: 'session=abc',
          'User-Agent': 'PingJar-Test',
        },
        maxRedirects: 3,
      },
      { lookup, sendSocketRequest, now: () => 1000 },
    );

    expect(result.statusCode).toBe(200);
    expect(result.redirectCount).toBe(2);
    expect(seenRequests).toHaveLength(3);
    // Same-origin hop keeps Authorization and Cookie.
    expect(seenRequests[1]?.headers.authorization).toBe('Bearer top-secret');
    expect(seenRequests[1]?.headers.cookie).toBe('session=abc');
    // Cross-origin hop strips Authorization and Cookie while keeping User-Agent.
    expect(seenRequests[2]?.headers.authorization).toBeUndefined();
    expect(seenRequests[2]?.headers.cookie).toBeUndefined();
    expect(seenRequests[2]?.headers['user-agent']).toBe('PingJar-Test');
    // Pinned IP matches each hop's DNS lookup.
    expect(seenRequests[0]?.pinnedAddress).toBe('93.184.216.34');
    expect(seenRequests[2]?.pinnedAddress).toBe('93.184.216.35');
  });

  it('blocks a redirect targeting an internal IP or metadata endpoint', async () => {
    const sendSocketRequest = vi.fn(async () => ({
      statusCode: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      body: '',
    }));

    await expect(
      safeRequest(
        'https://public.example.com/',
        { maxRedirects: 3 },
        {
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          sendSocketRequest,
        },
      ),
    ).rejects.toMatchObject({ code: 'BLOCKED_IP' });
    expect(sendSocketRequest).toHaveBeenCalledTimes(1);
  });

  it('blocks redirects entirely when maxRedirects is 0 (webhooks)', async () => {
    const sendSocketRequest = vi.fn(async () => ({
      statusCode: 307,
      headers: { location: 'https://other.example.com/hook' },
      body: '',
    }));

    await expect(
      safeRequest(
        'https://hooks.example.com/abc',
        { method: 'POST', body: '{}', maxRedirects: 0 },
        {
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          sendSocketRequest,
        },
      ),
    ).rejects.toMatchObject({ code: 'REDIRECT_BLOCKED' });
  });

  it('enforces the max 3 redirect hops limit', async () => {
    let step = 0;
    const sendSocketRequest = vi.fn(async () => {
      step += 1;
      return {
        statusCode: 302,
        headers: { location: `https://loop.example.com/hop-${step}` },
        body: '',
      };
    });

    await expect(
      safeRequest(
        'https://loop.example.com/start',
        { maxRedirects: 3 },
        {
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          sendSocketRequest,
        },
      ),
    ).rejects.toMatchObject({ code: 'TOO_MANY_REDIRECTS' });
    expect(sendSocketRequest).toHaveBeenCalledTimes(4);
  });

  it('blocks DNS rebinding when a second resolution switches to a private IP', async () => {
    const lookup = vi
      .fn<() => Promise<DnsAddress[]>>()
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);

    const sendSocketRequest = vi.fn(async () => ({
      statusCode: 302,
      headers: { location: 'https://rebind.example.com/step2' },
      body: '',
    }));

    await expect(
      safeRequest(
        'https://rebind.example.com/step1',
        { maxRedirects: 3 },
        { lookup, sendSocketRequest },
      ),
    ).rejects.toMatchObject({ code: 'BLOCKED_IP' });
  });

  it('times out slow DNS lookups using remaining timeout budget and cleans up timer', async () => {
    vi.useFakeTimers();
    try {
      const slowLookup = () => new Promise<DnsAddress[]>(() => {});
      const promise = safeRequest(
        'https://slow-dns.example.com/',
        { timeoutMs: 250 },
        { lookup: slowLookup, sendSocketRequest: vi.fn() },
      );
      const assertion = expect(promise).rejects.toMatchObject({ code: 'TIMEOUT' });
      await vi.advanceTimersByTimeAsync(250);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards binary Buffer request bodies intact without string coercion', async () => {
    const payload = Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x42]);
    const sendSocketRequest = vi.fn<
      (opts: SocketRequestOptions) => Promise<{
        statusCode: number;
        headers: Record<string, never>;
        body: string;
      }>
    >(async () => ({
      statusCode: 201,
      headers: {},
      body: '',
    }));

    await safeRequest(
      'https://fcm.googleapis.com/fcm/send/bin',
      { method: 'POST', body: payload, maxRedirects: 0 },
      {
        lookup: async () => [{ address: '142.250.190.46', family: 4 }],
        sendSocketRequest,
      },
    );

    const sentBody = sendSocketRequest.mock.calls[0]?.[0]?.body;
    expect(Buffer.isBuffer(sentBody)).toBe(true);
    expect(sentBody).toEqual(payload);
  });
});
