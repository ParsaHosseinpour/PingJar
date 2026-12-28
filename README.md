# PingJar

Clean, fast, **$0-friendly** HTTP(S) uptime monitoring and public status pages for indie devs. No bloat, no fake AI features, open-source under **AGPL-3.0**.

> **Status:** Milestone 1 (repo foundation, config, health endpoint, landing shell, and initial SQL migration) is in place. Check runner, SSRF guard, auth/dashboard CRUD, and live public status pages land in Milestones 2–4.

## Stack

- **Frontend:** Vite, React 19, TypeScript, Tailwind CSS v4, React Router v7
- **Backend / API:** Vercel Node.js serverless functions (`api/*.ts`, Web `Request`/`Response` handlers)
- **Database & Auth:** Dedicated **Supabase** project (strict RLS, zero `anon` grants on private tables)
- **Scheduling:** GitHub Actions cron (`*/5 * * * *`) hitting secret-protected `POST /api/run-checks` (with honest `last_checked_at` timestamps since free cron runners can drift slightly) + nightly rollup/pruning
- **Tests & Tooling:** Vitest, Testing Library, ESLint (flat config), TypeScript strict mode

## v1 Design Guarantees

- **Strict SSRF protection:** `http:`/`https:` only, ports **80** and **443** only, no embedded credentials, blocks localhost/loopback/RFC 1918/CGNAT/link-local/metadata/multicast/reserved/IPv4-mapped IPv6 addresses, validates resolved DNS records with IP pinning, and manually validates redirects (`max 3` hops for checks, `0` for webhooks).
- **Isolated Supabase project:** Always run PingJar on its own Supabase project—never reuse another app's project (such as Forage's `vgwtbfnccxiaplhhhzqd`).
- **One shareable `/status/:slug` per user:** Edge-cached read-only DTO exposing only opted-in public monitors (never emails, `user_id`, private monitors, or webhook URLs).
- **Free-tier DB hygiene:** Raw checks kept **14 days**; exact UTC daily rollups and resolved incidents kept **365 days**. At 100 monitors checked every 5 minutes, 14 days of raw checks uses roughly ~65 MB (well inside Supabase's 500 MB free tier).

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
| `npm test` | Run Vitest unit & component tests |
| `npm run build` | Production build to `dist/` |

## Database Migration

Apply [`supabase/migrations/0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql) to a fresh Supabase project created exclusively for PingJar.

## Lightweight Health Check

`GET /api/health` returns a fast liveness response (`200 OK`, `Cache-Control: no-store`) with no database query:

```json
{
  "status": "ok",
  "timestamp": "2026-12-28T00:00:00.000Z"
}
```

## License

PingJar is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [`LICENSE`](LICENSE) for the full text.
