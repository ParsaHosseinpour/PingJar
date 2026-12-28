import { describe, expect, it } from 'vitest';
import {
  alertChannelFormSchema,
  monitorFormSchema,
  normalizeMonitorUrl,
  slugSchema,
  statusPageFormSchema,
  validateClientUrl,
} from './validation';

describe('validateClientUrl', () => {
  it('accepts standard HTTP(S) URLs on ports 80 and 443', () => {
    expect(validateClientUrl('https://api.example.com/health').ok).toBe(true);
    expect(validateClientUrl('http://example.com:80/').ok).toBe(true);
    expect(validateClientUrl('https://example.com:443/').ok).toBe(true);
  });

  it.each([
    'ftp://example.com',
    'https://user:pass@example.com',
    'http://example.com:8080',
    'https://example.com:8443',
    'http://localhost/',
    'http://app.local/',
    'http://internal-service/',
  ])('rejects %s', (url) => {
    expect(validateClientUrl(url).ok).toBe(false);
  });
});

describe('normalizeMonitorUrl', () => {
  it('prepends https:// for bare domains and trims whitespace while keeping explicit schemes', () => {
    expect(normalizeMonitorUrl('  mysite.com  ')).toBe('https://mysite.com');
    expect(normalizeMonitorUrl('mysite.com/health')).toBe('https://mysite.com/health');
    expect(normalizeMonitorUrl('http://mysite.com')).toBe('http://mysite.com');
    expect(normalizeMonitorUrl('https://mysite.com')).toBe('https://mysite.com');
    expect(normalizeMonitorUrl('ftp://example.com')).toBe('ftp://example.com');
    expect(normalizeMonitorUrl('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(normalizeMonitorUrl('   ')).toBe('');
  });
});

describe('schemas', () => {
  it('coerces and validates monitor form values including bare domains and optional keyword', () => {
    const parsed = monitorFormSchema.parse({
      name: '  API  ',
      url: '  example.com/health ',
      expected_status: '204',
      expected_keyword: '   ',
      timeout_ms: '8000',
      is_public: true,
      show_url_publicly: false,
      is_paused: false,
    });
    expect(parsed.name).toBe('API');
    expect(parsed.url).toBe('https://example.com/health');
    expect(parsed.expected_status).toBe(204);
    expect(parsed.expected_keyword).toBeNull();
    expect(parsed.timeout_ms).toBe(8000);

    const withKeyword = monitorFormSchema.parse({
      name: 'API',
      url: 'example.com/health',
      expected_status: 200,
      expected_keyword: '  ok  ',
      timeout_ms: 8000,
      is_public: false,
      show_url_publicly: false,
      is_paused: false,
    });
    expect(withKeyword.expected_keyword).toBe('ok');
  });

  it('rejects out-of-bounds monitor timeouts and oversized keywords', () => {
    const res = monitorFormSchema.safeParse({
      name: 'API',
      url: 'https://example.com',
      expected_status: 200,
      expected_keyword: '',
      timeout_ms: 500,
      is_public: false,
      show_url_publicly: false,
      is_paused: false,
    });
    expect(res.success).toBe(false);

    const tooLong = monitorFormSchema.safeParse({
      name: 'API',
      url: 'https://example.com',
      expected_status: 200,
      expected_keyword: 'a'.repeat(101),
      timeout_ms: 5000,
      is_public: false,
      show_url_publicly: false,
      is_paused: false,
    });
    expect(tooLong.success).toBe(false);
  });

  it('validates status page slugs and descriptions', () => {
    expect(slugSchema.safeParse('My-App-1').success).toBe(true);
    expect(slugSchema.safeParse('ab').success).toBe(false);
    expect(slugSchema.safeParse('-bad').success).toBe(false);
    expect(
      statusPageFormSchema.safeParse({
        slug: 'acme-status',
        title: 'Acme Status',
        description: 'Live status',
        is_enabled: true,
      }).success,
    ).toBe(true);
  });

  it('validates alert channel payloads with SSRF URL pre-check', () => {
    expect(
      alertChannelFormSchema.safeParse({
        name: 'Discord Ops',
        channel_type: 'discord',
        webhook_url: 'https://discord.com/api/webhooks/123/abc',
        is_enabled: true,
      }).success,
    ).toBe(true);
    expect(
      alertChannelFormSchema.safeParse({
        name: 'Bad Port',
        channel_type: 'webhook',
        webhook_url: 'https://example.com:8443/hook',
        is_enabled: true,
      }).success,
    ).toBe(false);
  });
});
