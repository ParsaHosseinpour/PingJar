# PingJar

Clean, fast, **$0-friendly** HTTP(S) uptime monitoring and public status pages for indie devs. No bloat, no fake AI features, open-source under **AGPL-3.0**.

## Stack

- **Frontend:** Vite, React 19, TypeScript, Tailwind CSS v4, React Router v7
- **Backend / API:** Vercel Node.js serverless functions (`api/*.ts`, Web `Request`/`Response` handlers)
- **Database & Auth:** Dedicated **Supabase** project (strict RLS, zero `anon` grants on private tables)
- **Scheduling:** GitHub Actions cron (`*/5 * * * *`) hitting secret-protected `POST /api/run-checks` (with honest `last_checked_at` timestamps since free cron runners can drift slightly) + nightly Vercel static Schedule (`api/prune-checks.ts`) for rollups and pruning
- **Tests & Tooling:** Vitest, Testing Library, ESLint (flat config), TypeScript strict mode

## v1 Design Guarantees

- **Strict SSRF protection:** `http:` on port `80` and `https:` on port `443` only; no embedded credentials; blocks localhost/loopback/RFC 1918/CGNAT/link-local/metadata/multicast/reserved/IPv4-mapped IPv6 addresses; resolves all DNS A/AAAA records and pins the outbound socket IP; manually validates redirects (`max 3` hops for checks, `0` for webhooks) with cross-origin header stripping.
- **Isolated Supabase project:** Always run PingJar on its own Supabase project—never reuse another app's project (such as Forage's `vgwtbfnccxiaplhhhzqd`).
- **One shareable `/status/:slug` per user:** Edge-cached (`s-maxage=30, stale-while-revalidate=60`) allowlisted DTO exposing only opted-in public monitors (never emails, `user_id`, internal UUIDs, private monitors, raw URLs, or webhook URLs). Live OpenGraph/canonical tags are injected by `/api/status-meta`, and missing/disabled slugs return `404` with `X-Robots-Tag: noindex, nofollow`.
- **Free-tier DB hygiene:** Raw checks kept **14 days**; exact UTC daily rollups and resolved incidents kept **365 days**. At 100 monitors checked every 5 minutes, 14 days of raw checks uses roughly ~65 MB (well inside Supabase's 500 MB free tier).
- **Lightweight health check:** `GET /api/health` returns `{ "status": "ok", "timestamp": "..." }` (`200 OK`, `Cache-Control: no-store`) with zero DB queries.

## Local Setup

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Fill in `.env.local` using values from your dedicated PingJar Supabase project. See [`.env.example`](.env.example) for client vs. server-only variables.

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite dev server |
| `npm run lint` | Run ESLint across `src/` and `api/` |
| `npm run typecheck` | Run strict TypeScript checks (`tsconfig.json` + `tsconfig.api.json`) |
| `npm test` | Run Vitest unit & component tests (158 tests across 13 suites) |
| `npm run build` | Production build to `dist/` |

## $0 Deploy Checklist (Vercel + Supabase + GitHub Actions)

### 1. Create an isolated Supabase project

1. In Supabase Dashboard, create a **brand-new Free-tier project** named `pingjar` (do **not** reuse Forage's `vgwtbfnccxiaplhhhzqd`).
2. Copy the **Project URL**, **Publishable key** (`sb_publishable_...`), and **Secret key** (`sb_secret_...`) from **Settings → API Keys**.
3. Open **SQL Editor** and execute [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql) once.
4. Run **Security Advisor** and **Performance Advisor** in Supabase Studio to confirm zero unexpected warnings (`anon` has zero table grants; all tables have RLS enabled; `public.rollup_and_prune_checks` is restricted to `service_role`).

### 2. Configure Auth providers & optional Turnstile

1. In **Authentication → URL Configuration**:
   - Set **Site URL** to your production domain (e.g. `https://your-app.vercel.app`).
   - Add **Redirect URLs**:
     - `https://your-app.vercel.app/dashboard`
     - `https://your-app.vercel.app/login`
     - `http://localhost:5173/dashboard` (local dev)
     - `http://localhost:5173/login` (local dev)
2. In **Authentication → Sign In / Providers**:
   - Enable **Email** (email/password + confirmation).
   - Enable **Google** OAuth using a Google Cloud OAuth 2.0 Web Client whose authorized redirect URI is `https://<your-pingjar-ref>.supabase.co/auth/v1/callback`.
3. *(Optional)* **Cloudflare Turnstile:**
   - Create a Turnstile widget for your domain + `localhost`.
   - Paste the **Secret Key** into **Supabase → Authentication → Attack Protection** (enable CAPTCHA protection with provider *Turnstile*).
   - Set `VITE_TURNSTILE_SITE_KEY` in Vercel (step 3). Omit it locally if you want auth forms without CAPTCHA in dev.

### 3. Deploy to Vercel (Hobby / Free)

1. Import `ParsaHosseinpour/PingJar` into Vercel (framework preset: **Vite**, Node.js version: **22.x** or **24.x**).
2. Add **Environment Variables** in Vercel (**never** prefix server secrets with `VITE_`):
   - **Client (Production + Preview):**
     - `VITE_SUPABASE_URL` — your PingJar Supabase project URL
     - `VITE_SUPABASE_PUBLISHABLE_KEY` — `sb_publishable_...`
     - `VITE_TURNSTILE_SITE_KEY` *(optional)*
   - **Server-only (Production + Preview):**
     - `SUPABASE_URL` — your PingJar Supabase project URL
     - `SUPABASE_SECRET_KEY` — `sb_secret_...`
     - `CHECK_RUNNER_SECRET` — generate with `openssl rand -hex 32`
     - `PUBLIC_SITE_URL` — e.g. `https://your-app.vercel.app` (used for canonical URLs & OG tags on `/status/:slug`)
3. Deploy to production. Confirm `GET /api/health` returns `{"status":"ok","timestamp":"..."}`.
4. Confirm the nightly static schedule **`prune-checks`** (`15 3 * * *` UTC) appears under **Vercel → Project → Schedules**.

### 4. Enable GitHub Actions 5-minute check runner

1. In GitHub repo **Settings → Secrets and variables → Actions**, add two repository secrets:
   - `PINGJAR_APP_URL` — your production origin without trailing slash (e.g. `https://your-app.vercel.app`)
   - `CHECK_RUNNER_SECRET` — the exact same secret set in Vercel
2. Open **Actions → Run Uptime Checks** and click **Run workflow** once to verify it returns `200 OK` with the runner JSON summary.
   - *Honest free-tier note:* GitHub Actions cron (`*/5 * * * *`) is unlimited/free on public repos, though scheduled runs can drift a few minutes during peak UTC load. PingJar always displays real `last_checked_at` timestamps.

### 5. Smoke-test end to end

- Sign up on `/login`, create a monitor targeting `https://example.com` (click **Check URL safety** first).
- Confirm `http://169.254.169.254/` and `https://example.com:8443/` are rejected by `/api/monitors/check-url`.
- Enable your public status page on `/settings`, toggle a monitor public, visit `/status/<slug>`, and verify private monitors and your email do **not** appear in `/api/status?slug=<slug>`.
- Test a Discord/Slack/JSON webhook via **Send test**.
- Verify `curl -I https://your-app.vercel.app/status/does-not-exist` returns `404` with `X-Robots-Tag: noindex, nofollow`.

## GitHub Repo Metadata Suggestions

For the repository **About** sidebar on GitHub:

- **Description:** `Calm, fast, $0-friendly HTTP(S) uptime monitoring & public status pages for indie devs. Runs free on Vercel + Supabase (AGPL-3.0).`
- **Website:** your live Vercel URL (e.g. `https://pingjar.vercel.app`)
- **Topics:** `uptime-monitoring`, `status-page`, `indie-dev`, `supabase`, `vercel`, `react`, `typescript`, `tailwindcss`, `github-actions`, `ssrf-protection`, `agpl-3`, `self-hosted`

## License

PingJar is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [`LICENSE`](LICENSE) for the full text.
