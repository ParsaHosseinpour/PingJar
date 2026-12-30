import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type tls from 'node:tls';

export type SsrfErrorCode =
  | 'INVALID_URL'
  | 'BLOCKED_SCHEME'
  | 'USERINFO_FORBIDDEN'
  | 'BLOCKED_PORT'
  | 'BLOCKED_HOST'
  | 'BLOCKED_IP'
  | 'DNS_FAILED'
  | 'REDIRECT_BLOCKED'
  | 'TOO_MANY_REDIRECTS'
  | 'TIMEOUT'
  | 'NETWORK_ERROR';

export class SsrfError extends Error {
  public readonly code: SsrfErrorCode;

  constructor(code: SsrfErrorCode, message: string) {
    super(message);
    this.name = 'SsrfError';
    this.code = code;
  }
}

export interface DnsAddress {
  address: string;
  family: 4 | 6;
}

export type LookupFn = (hostname: string) => Promise<DnsAddress[]>;

export interface SafeRequestOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string | Buffer | Uint8Array;
  timeoutMs?: number;
  maxRedirects?: number;
  drainBody?: boolean;
  maxBodyBytes?: number;
}

export interface SafeResponse {
  url: string;
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  redirectCount: number;
  latencyMs: number;
  sslExpiresAt?: string | null;
}

export interface SocketRequestOptions {
  protocol: 'http:' | 'https:';
  hostname: string;
  hostHeader: string;
  port: number;
  path: string;
  method: string;
  headers: Record<string, string>;
  body?: string | Buffer | Uint8Array;
  timeoutMs: number;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
  drainBody: boolean;
  maxBodyBytes: number;
}

export interface RawSocketResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  sslExpiresAt?: string | null;
}

export interface SsrfDeps {
  lookup?: LookupFn;
  sendSocketRequest?: (options: SocketRequestOptions) => Promise<RawSocketResponse>;
  now?: () => number;
  dnsTimeoutMs?: number;
}

export interface ResolvedTarget {
  url: URL;
  port: 80 | 443;
  addresses: DnsAddress[];
  pinned: DnsAddress;
}

interface CidrBlock {
  base: bigint;
  mask: bigint;
}

const MAX_URL_LENGTH = 2048;
const DEFAULT_MAX_BODY_BYTES = 4096;
const DEFAULT_DNS_TIMEOUT_MS = 5000;
const SENSITIVE_CROSS_ORIGIN_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
]);

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.home.arpa',
];

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

function ipv4ToBigInt(ip: string): bigint | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function parseIpv4Cidr(cidr: string): CidrBlock {
  const [rawIp, rawPrefix] = cidr.split('/');
  if (!rawIp || rawPrefix === undefined) {
    throw new Error(`Invalid IPv4 CIDR: ${cidr}`);
  }
  const base = ipv4ToBigInt(rawIp);
  const prefix = Number(rawPrefix);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    throw new Error(`Invalid IPv4 CIDR: ${cidr}`);
  }
  const shift = BigInt(32 - prefix);
  const mask = prefix === 0 ? 0n : (0xffffffffn << shift) & 0xffffffffn;
  return { base: base & mask, mask };
}

function expandIpv6ToBigInt(rawIp: string): bigint | null {
  if (rawIp.includes('%')) return null; // Zone IDs are never public.
  if (!net.isIPv6(rawIp)) return null;

  let ip = rawIp.toLowerCase();
  // Normalize embedded trailing IPv4 (e.g. ::ffff:127.0.0.1) to two 16-bit hextets.
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const ipv4 = ipv4ToBigInt(tail);
    if (ipv4 === null) return null;
    const high = ((ipv4 >> 16n) & 0xffffn).toString(16);
    const low = (ipv4 & 0xffffn).toString(16);
    ip = `${ip.slice(0, lastColon)}:${high}:${low}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) {
    return null;
  }

  const groups = [
    ...left,
    ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'),
    ...right,
  ];
  if (groups.length !== 8) return null;

  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(Number.parseInt(group, 16));
  }
  return value;
}

function parseIpv6Cidr(cidr: string): CidrBlock {
  const [rawIp, rawPrefix] = cidr.split('/');
  if (!rawIp || rawPrefix === undefined) {
    throw new Error(`Invalid IPv6 CIDR: ${cidr}`);
  }
  const base = expandIpv6ToBigInt(rawIp);
  const prefix = Number(rawPrefix);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 128) {
    throw new Error(`Invalid IPv6 CIDR: ${cidr}`);
  }
  const fullMask = (1n << 128n) - 1n;
  const shift = BigInt(128 - prefix);
  const mask = prefix === 0 ? 0n : (fullMask << shift) & fullMask;
  return { base: base & mask, mask };
}

const BLOCKED_IPV4_CIDRS: CidrBlock[] = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
].map(parseIpv4Cidr);

const BLOCKED_IPV6_CIDRS: CidrBlock[] = [
  '::/128',
  '::1/128',
  '::/96',
  '::ffff:0:0/96',
  '::ffff:0:0:0/96',
  '64:ff9b::/96',
  '64:ff9b:1::/48',
  '100::/64',
  '2001::/32',
  '2001:db8::/32',
  '2002::/16',
  'fc00::/7',
  'fe80::/10',
  'fec0::/10',
  'ff00::/8',
].map(parseIpv6Cidr);

function matchesAnyCidr(value: bigint, blocks: CidrBlock[]): boolean {
  return blocks.some((block) => (value & block.mask) === block.base);
}

/**
 * Returns true if the supplied IPv4 or IPv6 literal is unparseable, carries a zone ID,
 * or belongs to any non-public / loopback / private / metadata / mapped range.
 */
export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim();
  if (!ip || ip.includes('%')) return true;

  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    const ipv4 = ipv4ToBigInt(ip);
    return ipv4 === null || matchesAnyCidr(ipv4, BLOCKED_IPV4_CIDRS);
  }
  if (ipVersion === 6) {
    const ipv6 = expandIpv6ToBigInt(ip);
    return ipv6 === null || matchesAnyCidr(ipv6, BLOCKED_IPV6_CIDRS);
  }
  return true;
}

function normalizeHostname(rawHostname: string): string {
  const strippedBrackets =
    rawHostname.startsWith('[') && rawHostname.endsWith(']')
      ? rawHostname.slice(1, -1)
      : rawHostname;
  return strippedBrackets.toLowerCase().replace(/\.+$/, '');
}

/**
 * Validates URL syntax, scheme, absence of credentials, allowed port (80 or 443 only),
 * and hostname policy without performing DNS resolution.
 */
export function parseAndValidateUrl(rawUrl: string): {
  url: URL;
  hostname: string;
  port: 80 | 443;
} {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new SsrfError('INVALID_URL', 'URL is required.');
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new SsrfError('INVALID_URL', `URL exceeds maximum length of ${MAX_URL_LENGTH} characters.`);
  }
  // Reject ASCII control characters and DEL inside raw URL strings.
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new SsrfError('INVALID_URL', 'URL contains invalid control characters.');
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SsrfError('INVALID_URL', 'URL could not be parsed.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfError('BLOCKED_SCHEME', 'Only http:// and https:// URLs are allowed.');
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new SsrfError('USERINFO_FORBIDDEN', 'URLs must not include embedded credentials.');
  }

  const port: 80 | 443 =
    parsed.protocol === 'http:'
      ? parsed.port === '' || parsed.port === '80'
        ? 80
        : (() => {
            throw new SsrfError(
              'BLOCKED_PORT',
              'Only standard HTTP (80) and HTTPS (443) ports are allowed.',
            );
          })()
      : parsed.port === '' || parsed.port === '443'
        ? 443
        : (() => {
            throw new SsrfError(
              'BLOCKED_PORT',
              'Only standard HTTP (80) and HTTPS (443) ports are allowed.',
            );
          })();

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) {
    throw new SsrfError('BLOCKED_HOST', 'URL hostname is empty.');
  }

  if (hostname.includes('%')) {
    throw new SsrfError('BLOCKED_IP', 'IPv6 zone identifiers are not allowed.');
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new SsrfError('BLOCKED_IP', `Target IP address is blocked (${hostname}).`);
    }
    return { url: parsed, hostname, port };
  }

  if (
    BLOCKED_EXACT_HOSTS.has(hostname) ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new SsrfError('BLOCKED_HOST', `Hostname is not allowed (${hostname}).`);
  }

  if (!hostname.includes('.')) {
    throw new SsrfError('BLOCKED_HOST', 'Single-label hostnames are not allowed.');
  }

  return { url: parsed, hostname, port };
}

async function defaultLookup(hostname: string): Promise<DnsAddress[]> {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));
}

/**
 * Validates the URL, resolves all A/AAAA records (when not an IP literal), rejects if
 * any record is blocked, and returns the pinned address to bind the outbound socket to.
 */
export async function validateAndResolveUrl(
  rawUrl: string,
  deps: SsrfDeps = {},
  options: { timeoutMs?: number } = {},
): Promise<ResolvedTarget> {
  const { url, hostname, port } = parseAndValidateUrl(rawUrl);
  const ipVersion = net.isIP(hostname);

  if (ipVersion === 4 || ipVersion === 6) {
    const pinned: DnsAddress = { address: hostname, family: ipVersion };
    return { url, port, addresses: [pinned], pinned };
  }

  const lookup = deps.lookup ?? defaultLookup;
  const timeoutMs = Math.max(1, options.timeoutMs ?? deps.dnsTimeoutMs ?? DEFAULT_DNS_TIMEOUT_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let addresses: DnsAddress[];
  try {
    addresses = await Promise.race([
      lookup(hostname),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new SsrfError('TIMEOUT', `DNS lookup timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    if (err instanceof SsrfError) throw err;
    throw new SsrfError('DNS_FAILED', `DNS resolution failed for ${hostname}.`);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  if (addresses.length === 0) {
    throw new SsrfError('DNS_FAILED', `No DNS records found for ${hostname}.`);
  }

  for (const record of addresses) {
    if (isBlockedIp(record.address)) {
      throw new SsrfError(
        'BLOCKED_IP',
        `Resolved IP address is blocked (${record.address}).`,
      );
    }
  }

  const pinned = addresses[0];
  if (!pinned) {
    throw new SsrfError('DNS_FAILED', `No DNS records found for ${hostname}.`);
  }

  return { url, port, addresses, pinned };
}

/**
 * Creates a Node.js `net.lookup` callback pinned to a single validated IP address.
 * Handles both `{ all: true }` and single-result call forms used by Node 22+.
 */
export function createPinnedLookup(pinned: DnsAddress) {
  return (
    _hostname: string,
    options: unknown,
    callback: (...args: unknown[]) => void,
  ): void => {
    const wantsAll =
      typeof options === 'object' &&
      options !== null &&
      'all' in options &&
      Boolean((options as { all?: unknown }).all);

    if (wantsAll) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}

function extractSslExpiresAt(
  res: http.IncomingMessage,
  protocol: 'http:' | 'https:',
): string | null {
  if (protocol !== 'https:') return null;
  try {
    const socket = res.socket as tls.TLSSocket | null;
    if (!socket || typeof socket.getPeerCertificate !== 'function') return null;
    const cert = socket.getPeerCertificate();
    if (!cert || !cert.valid_to) return null;
    const parsedMs = Date.parse(cert.valid_to);
    if (!Number.isFinite(parsedMs)) return null;
    return new Date(parsedMs).toISOString();
  } catch {
    return null;
  }
}

function defaultSendSocketRequest(options: SocketRequestOptions): Promise<RawSocketResponse> {
  return new Promise<RawSocketResponse>((resolve, reject) => {
    let settled = false;
    const finishResolve = (value: RawSocketResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const finishReject = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    const transport = options.protocol === 'https:' ? https : http;
    const requestOptions: https.RequestOptions = {
      protocol: options.protocol,
      hostname: options.hostname,
      port: options.port,
      path: options.path,
      method: options.method,
      headers: {
        ...options.headers,
        host: options.hostHeader,
      },
      agent: false,
      lookup: createPinnedLookup({
        address: options.pinnedAddress,
        family: options.pinnedFamily,
      }) as http.RequestOptions['lookup'],
      ...(options.protocol === 'https:'
        ? {
            ...(net.isIP(options.hostname) === 0 ? { servername: options.hostname } : {}),
            rejectUnauthorized: true,
          }
        : {}),
    };

    const req = transport.request(requestOptions, (res) => {
      const statusCode = res.statusCode ?? 0;
      const sslExpiresAt = extractSslExpiresAt(res, options.protocol);
      const isRedirectWithLocation =
        REDIRECT_STATUS_CODES.has(statusCode) && Boolean(res.headers.location);

      if (options.drainBody || isRedirectWithLocation) {
        // Immediately discard the response body once headers arrive to avoid egress/memory abuse.
        res.destroy();
        finishResolve({ statusCode, headers: res.headers, body: '', sslExpiresAt });
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on('data', (chunk: Buffer) => {
        if (totalBytes >= options.maxBodyBytes) {
          res.destroy();
          return;
        }
        const remaining = options.maxBodyBytes - totalBytes;
        chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
        totalBytes += Math.min(chunk.length, remaining);
        if (totalBytes >= options.maxBodyBytes) {
          res.destroy();
        }
      });

      res.on('end', () => {
        finishResolve({
          statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          sslExpiresAt,
        });
      });

      res.on('close', () => {
        finishResolve({
          statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          sslExpiresAt,
        });
      });

      res.on('error', (err) => {
        finishReject(new SsrfError('NETWORK_ERROR', err.message || 'Response stream failed.'));
      });
    });

    const timer = setTimeout(() => {
      req.destroy();
      finishReject(new SsrfError('TIMEOUT', `Timed out after ${options.timeoutMs}ms.`));
    }, options.timeoutMs);

    req.on('error', (err) => {
      if (settled) return;
      finishReject(new SsrfError('NETWORK_ERROR', err.message || 'Request failed.'));
    });

    if (options.body !== undefined && options.method !== 'GET' && options.method !== 'HEAD') {
      req.write(options.body);
    }
    req.end();
  });
}

function stripSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_CROSS_ORIGIN_HEADERS.has(key.toLowerCase())) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower !== 'host') {
      normalized[lower] = value;
    }
  }
  return normalized;
}

/**
 * Performs an SSRF-hardened HTTP(S) request with DNS validation, socket IP pinning,
 * port 80/443 restriction, and manual redirect verification with cross-origin header stripping.
 */
export async function safeRequest(
  rawUrl: string,
  options: SafeRequestOptions = {},
  deps: SsrfDeps = {},
): Promise<SafeResponse> {
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxRedirects = options.maxRedirects ?? 3;
  const drainBody = options.drainBody ?? true;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const sendSocketRequest = deps.sendSocketRequest ?? defaultSendSocketRequest;
  const now = deps.now ?? (() => Date.now());

  const startTime = now();
  const deadline = startTime + timeoutMs;

  let currentUrl = rawUrl;
  let method: string = options.method ?? 'GET';
  let headers = normalizeHeaders(options.headers ?? {});
  let body = options.body;
  let redirectCount = 0;

  while (true) {
    const remainingMs = deadline - now();
    if (remainingMs <= 0) {
      throw new SsrfError('TIMEOUT', `Timed out after ${timeoutMs}ms.`);
    }

    const target = await validateAndResolveUrl(currentUrl, deps, {
      timeoutMs: Math.max(1, remainingMs),
    });
    const requestHostname =
      target.pinned.family === 6 && target.url.hostname.startsWith('[')
        ? target.url.hostname.slice(1, -1)
        : target.url.hostname;

    const rawResponse = await sendSocketRequest({
      protocol: target.url.protocol as 'http:' | 'https:',
      hostname: requestHostname,
      hostHeader: target.url.host,
      port: target.port,
      path: `${target.url.pathname}${target.url.search}`,
      method,
      headers,
      body,
      timeoutMs: Math.max(1, remainingMs),
      pinnedAddress: target.pinned.address,
      pinnedFamily: target.pinned.family,
      drainBody,
      maxBodyBytes,
    });

    const locationHeader = rawResponse.headers.location;
    const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;

    if (REDIRECT_STATUS_CODES.has(rawResponse.statusCode) && location) {
      if (maxRedirects === 0) {
        throw new SsrfError('REDIRECT_BLOCKED', 'Redirects are not allowed for this request.');
      }
      if (redirectCount >= maxRedirects) {
        throw new SsrfError(
          'TOO_MANY_REDIRECTS',
          `Exceeded maximum redirect limit (${maxRedirects}).`,
        );
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, target.url);
      } catch {
        throw new SsrfError('REDIRECT_BLOCKED', 'Redirect Location header is invalid.');
      }

      if (nextUrl.origin !== target.url.origin) {
        headers = stripSensitiveHeaders(headers);
      }

      if (
        rawResponse.statusCode === 303 ||
        ((rawResponse.statusCode === 301 || rawResponse.statusCode === 302) &&
          method !== 'GET' &&
          method !== 'HEAD')
      ) {
        method = 'GET';
        body = undefined;
        delete headers['content-length'];
        delete headers['content-type'];
      }

      currentUrl = nextUrl.href;
      redirectCount += 1;
      continue;
    }

    return {
      url: target.url.href,
      statusCode: rawResponse.statusCode,
      headers: rawResponse.headers,
      body: rawResponse.body,
      redirectCount,
      latencyMs: Math.max(0, Math.round(now() - startTime)),
      sslExpiresAt: rawResponse.sslExpiresAt ?? null,
    };
  }
}
