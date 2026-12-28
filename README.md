# PingJar

[![CI](https://github.com/ParsaHosseinpour/PingJar/actions/workflows/ci.yml/badge.svg)](https://github.com/ParsaHosseinpour/PingJar/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-141413)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22-141413)](package.json)

Lightweight, self-hostable HTTP(S) uptime monitoring and public status pages built to run on $0 free tiers (Vercel + Supabase + GitHub Actions).

## Features

- **HTTP(S) monitoring** — Configurable expected HTTP status code, timeout, pause/resume toggle, and optional case-insensitive **keyword check** against the first 64 KB of the response body.
- **False-alarm damping** — Each check run retries once on transient failure, and a monitor must fail **2 consecutive check runs** before opening an incident or firing a down alert. The first failure immediately surfaces a `Degraded` state without alert noise.
- **On-demand checks** — Trigger an immediate `Check now` from the dashboard or monitor detail view with a per-monitor cooldown.
- **SSL/TLS certificate expiry** — Captures the leaf certificate expiration date during existing HTTPS checks (no extra requests) and highlights certs with `< 14` days remaining or expired in owner views.
- **Webhook alerts** — Send outage and recovery notifications to Discord, Slack, or generic JSON endpoints, with a built-in **Send test** action.
- **Public status pages** — One shareable `/status/:slug` page per account with opted-in monitors only, 30-day daily uptime bars, latency, recent incidents, and dynamic OpenGraph/canonical meta tags.
- **Embeddable SVG status badge** — Edge-cached `GET /api/badge/:slug` badge ready for READMEs, with one-click status URL and Markdown badge copy buttons in Settings.
- **Installable PWA** — Caches only the static app shell (`NetworkOnly` for live API, status, and auth requests) and shows an offline banner so stale status is never presented as live.
- **Automatic free-tier storage hygiene** — Retains raw check rows for **14 days** and lossless UTC daily rollups plus resolved incidents for **365 days** via a nightly schedule.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | Vite 8, React 19, TypeScript, Tailwind CSS v4, React Router v7 |
| API / Serverless | Vercel Node.js ESM functions (`api/*.ts`, 10 deployable functions) |
| Database & Auth | Supabase (PostgreSQL with strict RLS, Email + Google OAuth, optional Turnstile) |
| Scheduling | GitHub Actions cron (`*/5 * * * *`) + nightly Vercel Schedule (`15 3 * * *` UTC) |
| Testing & Quality | Vitest, Testing Library, ESLint (flat config), TypeScript strict mode (`NodeNext` for API) |

## Security Model

- **SSRF protection (`api/_lib/ssrf.ts`)** — Allows `http:` on port `80` and `https:` on port `443` only; rejects embedded credentials; blocks localhost, loopback, RFC 1918, CGNAT, link-local, metadata, multicast, reserved, and IPv4-mapped IPv6 addresses; resolves all A/AAAA DNS records and pins the outbound socket IP; validates redirects manually (`max 3` hops for monitors, `0` for webhooks) and strips sensitive headers across origins.
- **Row-Level Security & column grants** — Every table enables RLS with zero `anon` grants. Clients only read/write rows they own via `(select auth.uid()) = user_id`. Server-managed fields (`current_status`, `consecutive_failures`, `ssl_expires_at`, check telemetry, rollups, incidents) are writable only by `service_role`.
- **Strict public DTO allowlist** — `/api/status` and `/api/badge` expose only opted-in public monitors on enabled status pages. Emails, user IDs, raw monitor URLs (unless hostname-only display is enabled), private monitors, webhook URLs, expected keywords, and certificate metadata are never returned publicly.
- **Constant-time runner auth** — `POST /api/run-checks` verifies `CHECK_RUNNER_SECRET` with SHA-256 + `crypto.timingSafeEqual` and fails closed when unconfigured.
- **Account deletion** — `DELETE /api/account` removes the authenticated user via the Supabase Admin API, cascading all owned data.

## Local Development

### Prerequisites

- Node.js `>= 22` and `npm`
- A dedicated [Supabase](https://supabase.com/) project

### Setup

```bash
git clone https://github.com/ParsaHosseinpour/PingJar.git
cd PingJar
npm ci
cp .env.example .env.local
npm run dev
```

Fill in `.env.local` using your Supabase project values (see [`.env.example`](.env.example) for client vs. server-only variables).

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run lint` | Run ESLint across the repository |
| `npm run typecheck` | Run strict TypeScript checks (`tsconfig.json` and `tsconfig.api.json`) |
| `npm test` | Run the Vitest suite |
| `npm run build` | Build the production bundle and service worker into `dist/` |
| `npm run preview` | Preview the production build locally |

## Self-Hosting ($0 Free Tiers)

### 1. Create a Supabase project & apply migrations

1. Create a new Supabase project for PingJar.
2. Open **Settings → API Keys** and copy your **Project URL**, **Publishable key** (`sb_publishable_...`), and **Secret key** (`sb_secret_...`).
3. In **SQL Editor**, run the migrations in order:
   1. [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql)
   2. [`supabase/migrations/0002_accuracy_and_ssl.sql`](supabase/migrations/0002_accuracy_and_ssl.sql)
4. Run Supabase's **Security Advisor** to confirm RLS is enabled on all tables and `anon` holds no table grants.

### 2. Configure Auth (and optional Turnstile)

1. Under **Authentication → URL Configuration**:
   - Set **Site URL** to your production origin (e.g. `https://your-app.vercel.app`).
   - Add redirect URLs for both production and local development:
     - `https://your-app.vercel.app/dashboard`
     - `https://your-app.vercel.app/login`
     - `http://localhost:5173/dashboard`
     - `http://localhost:5173/login`
2. Under **Authentication → Sign In / Providers**, enable **Email** and optionally **Google** (callback URL: `https://<project-ref>.supabase.co/auth/v1/callback`).
3. *(Optional)* Enable **Cloudflare Turnstile** in **Authentication → Attack Protection** with your Turnstile secret key, and set `VITE_TURNSTILE_SITE_KEY` in Vercel.

### 3. Deploy to Vercel

1. Import this repository into Vercel (framework preset: **Vite**, Node.js **22.x**).
2. Configure environment variables (**never** prefix server-only secrets with `VITE_`):

   **Client (`VITE_*`)**
   - `VITE_SUPABASE_URL` — Supabase project URL
   - `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase publishable key (`sb_publishable_...`)
   - `VITE_TURNSTILE_SITE_KEY` — *(optional)* Cloudflare Turnstile site key

   **Server-only**
   - `SUPABASE_URL` — Supabase project URL
   - `SUPABASE_SECRET_KEY` — Supabase secret key (`sb_secret_...`)
   - `CHECK_RUNNER_SECRET` — Random secret generated with `openssl rand -hex 32`
   - `PUBLIC_SITE_URL` — Canonical site origin (e.g. `https://your-app.vercel.app`) for `/status/:slug` OpenGraph and canonical URLs

3. Deploy and verify `GET /api/health` returns `{"status":"ok","timestamp":"..."}`.
4. Confirm the nightly **`prune-checks`** schedule (`15 3 * * *` UTC) is registered under **Vercel → Project → Schedules**.

### 4. Enable the 5-minute check runner

1. In GitHub **Settings → Secrets and variables → Actions**, add:
   - `PINGJAR_APP_URL` — Deployed origin without a trailing slash (e.g. `https://your-app.vercel.app`)
   - `CHECK_RUNNER_SECRET` — Must match the value configured in Vercel
2. Open **Actions → Run Uptime Checks** and click **Run workflow** once to confirm a `200 OK` JSON summary.

> **Note:** GitHub Actions scheduled workflows run free on public repositories, though cron timing can drift a few minutes under load. PingJar always records and displays actual `last_checked_at` timestamps.

### 5. Verify end to end

- Sign up on `/login`, add a monitor (use **Test URL** to verify SSRF checks), and confirm private/disallowed URLs like `http://169.254.169.254/` or `https://example.com:8443/` are rejected.
- Enable your public status page on `/settings`, publish a monitor, visit `/status/<slug>`, and confirm private monitors and account details do not appear in `/api/status?slug=<slug>`.
- Confirm `GET /api/badge/<slug>` renders an SVG badge (`image/svg+xml`) and an unknown slug returns `404` with `X-Robots-Tag: noindex, nofollow`.
- Send a test ping to a Discord, Slack, or generic JSON webhook via **Send test**.

## API Reference

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Lightweight liveness probe (no database query) |
| `GET` | `/api/status?slug=<slug>` | Public | Edge-cached status page JSON snapshot |
| `GET` | `/api/status-meta?slug=<slug>` | Public | HTML shell with live OpenGraph and canonical tags for `/status/:slug` |
| `GET` | `/api/badge/:slug` | Public | Edge-cached SVG status badge (rewritten to `/api/badge?slug=:slug`) |
| `POST` | `/api/run-checks` | `CHECK_RUNNER_SECRET` | Runs due checks with leases, retries, incidents, and webhook alerts |
| `POST` | `/api/prune-checks` | Vercel Schedule | Rolls up daily metrics and prunes expired rows |
| `POST` | `/api/monitors/check-now` | Supabase JWT | Runs an immediate single-monitor check (with cooldown) |
| `POST` | `/api/monitors/check-url` | Supabase JWT | Validates a target URL against SSRF policy before saving |
| `POST` | `/api/webhooks/test` | Supabase JWT | Sends an SSRF-guarded test payload to a webhook URL |
| `DELETE` | `/api/account` | Supabase JWT | Deletes the authenticated user and cascades owned rows |

## Project Structure

```text
api/                  Vercel serverless endpoints (10 deployable functions)
  _lib/               Shared SSRF guard, state machine, runner, alerts, public DTO
  monitors/           Authenticated monitor actions (check-now, check-url)
  webhooks/           Authenticated webhook test handler
public/               Web manifest, icons, favicon, robots.txt
src/
  components/         Shared UI components, modals, status bars, offline banner
  hooks/              Auth and PWA install hooks
  lib/                Supabase client, validation schemas, uptime/SSL helpers
  pages/              Landing, Login, Dashboard, Monitor Detail, Settings, Public Status
supabase/migrations/  Versioned PostgreSQL schema, RLS policies, and rollup function
tests/api/            API and backend unit tests (kept outside api/ for Vercel deploys)
.github/workflows/    CI (lint, typecheck, test, build) and 5-minute check runner
```

## Contributing & Security

- Contributions are welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md).
- To report a security vulnerability privately, please read [`SECURITY.md`](SECURITY.md).

## License

PingJar is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [`LICENSE`](LICENSE) for details.
