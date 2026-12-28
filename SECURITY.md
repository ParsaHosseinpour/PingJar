# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in PingJar (especially SSRF bypasses, DNS rebinding issues, RLS leaks, or authentication bugs), please report it privately via **GitHub Security Advisories** on this repository:

<https://github.com/ParsaHosseinpour/PingJar/security/advisories/new>

Please do not open a public issue for undisclosed vulnerabilities. Include:

- A concise description of the issue and potential impact
- Minimal reproduction steps or proof-of-concept payload
- Any affected endpoint, SQL policy, or configuration setting

We aim to acknowledge reports within 72 hours and ship a fix as promptly as possible.

## Threat Model & Built-in Protections

- **SSRF protection (monitors & webhooks):** Only `http:` and `https:` schemes on ports **80** and **443** are allowed in v1. Embedded credentials, localhost/local domains, loopback, RFC 1918 private networks, CGNAT (`100.64.0.0/10`), link-local/cloud metadata (`169.254.0.0/16`), multicast, reserved, and IPv4-mapped IPv6 addresses are rejected. DNS answers are validated and pinned on outbound sockets to prevent DNS rebinding, with manual redirect validation (`max 3` hops for checks, `0` hops for webhooks).
- **Database isolation & RLS:** Every table in `public` enables Row Level Security with zero `anon` privileges. Authenticated users can only access rows they own via `(select auth.uid())`, and telemetry/rollup/incident tables are read-only for clients.
- **Public status pages:** `/status/:slug` serves strictly non-sensitive DTO fields via an edge-cached serverless endpoint (`GET /api/status`) and never exposes emails, user IDs, private monitors, webhook URLs, or opted-out target URLs.
- **Runner authentication:** Scheduled runner endpoints authenticate with a constant-time Bearer token check (`CHECK_RUNNER_SECRET`) and never accept secrets in query strings.
- **Client security headers:** `vercel.json` sets a strict CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.

## Supported Versions

Security fixes are applied to the latest commit on the `main` branch.
