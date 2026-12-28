import { z } from 'zod';

const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.localdomain', '.internal', '.home.arpa'];

/**
 * Fast client-side URL pre-validation matching PingJar's v1 SSRF policy:
 * http/https only, ports 80/443 only, no embedded credentials, no obvious local hosts.
 * Full DNS resolution, IP pinning, and redirect validation run server-side.
 */
export function validateClientUrl(rawUrl: string): { ok: true; normalized: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'URL is required.' };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: 'URL must be 2048 characters or fewer.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid URL starting with https:// or http://.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'URLs must not include embedded credentials.' };
  }

  if (
    (parsed.protocol === 'http:' && parsed.port !== '' && parsed.port !== '80') ||
    (parsed.protocol === 'https:' && parsed.port !== '' && parsed.port !== '443')
  ) {
    return { ok: false, error: 'Only standard HTTP (80) and HTTPS (443) ports are allowed in v1.' };
  }

  const hostname = parsed.hostname
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/\.+$/, '');

  if (
    !hostname ||
    BLOCKED_HOSTS.has(hostname) ||
    BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix)) ||
    (!hostname.includes('.') && !hostname.includes(':'))
  ) {
    return { ok: false, error: 'Local or single-label hostnames are not allowed.' };
  }

  return { ok: true, normalized: parsed.href };
}

const HAS_SCHEME_REGEX = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//;
const NON_HTTP_SCHEME_REGEX = /^(javascript|data|vbscript|mailto|tel|blob|file):/i;

/**
 * Trims whitespace and auto-prepends `https://` when a user types a bare domain
 * such as `mysite.com` or `mysite.com/health`. Existing schemes (including disallowed
 * ones like `ftp://` or `javascript:`) pass through unchanged so validation rejects them.
 */
export function normalizeMonitorUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (HAS_SCHEME_REGEX.test(trimmed) || NON_HTTP_SCHEME_REGEX.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export const publicUrlSchema = z
  .string()
  .trim()
  .min(1, 'URL is required.')
  .max(2048, 'URL must be 2048 characters or fewer.')
  .superRefine((value, ctx) => {
    const check = validateClientUrl(value);
    if (!check.ok) {
      ctx.addIssue({ code: 'custom', message: check.error });
    }
  });

export const monitorFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Monitor name is required.')
    .max(80, 'Name must be 80 characters or fewer.'),
  url: z.string().transform(normalizeMonitorUrl).pipe(publicUrlSchema),
  expected_status: z.coerce
    .number()
    .int('Enter a whole HTTP status code.')
    .min(100, 'Status code must be between 100 and 599.')
    .max(599, 'Status code must be between 100 and 599.'),
  expected_keyword: z
    .string()
    .trim()
    .max(100, 'Text must be 100 characters or fewer.')
    .transform((value) => (value.length > 0 ? value : null)),
  timeout_ms: z.coerce
    .number()
    .int('Enter a whole millisecond value.')
    .min(1000, 'Timeout must be at least 1000 ms.')
    .max(15000, 'Timeout must be 15000 ms or less.'),
  is_public: z.boolean(),
  show_url_publicly: z.boolean(),
  is_paused: z.boolean(),
});

export type MonitorFormValues = z.output<typeof monitorFormSchema>;

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9-]{2,47}$/,
    'Use 3–48 lowercase letters, numbers, or hyphens (start with a letter or number).',
  );

export const statusPageFormSchema = z.object({
  slug: slugSchema,
  title: z
    .string()
    .trim()
    .min(1, 'Status page title is required.')
    .max(80, 'Title must be 80 characters or fewer.'),
  description: z
    .string()
    .trim()
    .max(240, 'Description must be 240 characters or fewer.'),
  is_enabled: z.boolean(),
});

export type StatusPageFormValues = z.output<typeof statusPageFormSchema>;

export const alertChannelFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Channel name is required.')
    .max(60, 'Name must be 60 characters or fewer.'),
  channel_type: z.enum(['discord', 'slack', 'webhook']),
  webhook_url: publicUrlSchema,
  is_enabled: z.boolean(),
});

export type AlertChannelFormValues = z.output<typeof alertChannelFormSchema>;
