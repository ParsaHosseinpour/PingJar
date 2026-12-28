# Contributing to PingJar

Thank you for contributing to PingJar! Keep changes small, focused, and honest—no bloat, no unnecessary dependencies, and no speculative abstractions.

## Local Development

Requirements: Node.js 22+ and npm.

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Always point local development and tests at an isolated Supabase project (never share another app's production database).

## Before Opening a Pull Request

All four checks must pass locally and in CI:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

### Guidelines

- **SSRF changes:** Any modification to URL validation, DNS resolution, IP blocking, or redirect handling must include unit tests covering both allowed and blocked cases (IPv4, IPv6, IPv4-mapped IPv6, redirects, and ports).
- **Database changes:** Add imperative SQL migrations under `supabase/migrations/`. Every table in `public` must enable RLS, revoke `anon` privileges unless explicitly needed, wrap `(select auth.uid())`, and specify both `USING` and `WITH CHECK` on `UPDATE` policies.
- **No secrets:** Never commit `.env*` files, API keys, service/secret tokens, or webhook URLs.

## License

By contributing to PingJar, you agree that your contributions will be licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [LICENSE](LICENSE).
