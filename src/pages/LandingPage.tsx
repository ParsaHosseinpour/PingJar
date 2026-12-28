import { ArrowRight, Clock, ShieldCheck, Webhook } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { StatusPill } from '../components/StatusPill';

const SAMPLE_BARS = Array.from({ length: 30 }, (_, index) => {
  if (index === 11) return 'degraded';
  if (index === 22) return 'down';
  return 'up';
});

export function LandingPage() {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
        <Link to="/" className="flex items-center gap-2.5 font-bold tracking-tight">
          <BrandMark className="h-8 w-8" />
          <span className="text-lg">PingJar</span>
        </Link>
        <nav className="flex items-center gap-3" aria-label="Primary">
          <a
            href="https://github.com/ParsaHosseinpour/PingJar"
            target="_blank"
            rel="noreferrer"
            className="hidden rounded-lg px-3 py-1.5 text-sm font-medium text-ink-muted transition hover:text-ink sm:inline-flex"
          >
            GitHub
          </a>
          <Link to="/login" className="jar-button bg-surface px-4 py-1.5 text-sm text-ink">
            Sign in
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-6 pb-20 pt-10 sm:pt-16">
        <section className="grid items-start gap-10 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-ink bg-sunken px-3 py-1 font-mono text-xs font-medium text-ink">
              AGPL-3.0 · Runs free on Vercel + Supabase
            </p>
            <h1 className="mt-5 text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl">
              Calm uptime monitoring for indie devs.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
              Keep HTTP(S) monitors in one tidy jar. Get incident timelines, webhook alerts,
              and a shareable public status page—with no bloat, no fake AI summaries, and a
              schema built to stay inside free-tier limits.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/login" className="jar-button bg-ink px-5 py-2.5 text-sm text-surface">
                Get started
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/status/demo"
                className="jar-button bg-surface px-5 py-2.5 text-sm text-ink"
              >
                Preview status route
              </Link>
            </div>

            <p className="mt-5 font-mono text-xs text-ink-muted">
              Checked ~every 5 min via GitHub Actions · 10s timeout + 1 retry · Ports 80/443 only
            </p>
          </div>

          <aside className="jar-card p-5" aria-label="Sample status card">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                  Sample status card
                </p>
                <p className="mt-0.5 text-base font-bold">acme-api.example</p>
              </div>
              <StatusPill status="up" />
            </div>

            <div className="mt-4 flex items-end justify-between font-mono text-xs">
              <span className="text-ink-muted">Last 30 days</span>
              <span className="font-semibold text-up tabular-nums">99.64% uptime</span>
            </div>
            <div
              className="mt-2 grid grid-cols-30 gap-1"
              role="img"
              aria-label="Sample 30-day uptime bar showing 28 operational days, 1 degraded day, and 1 outage day"
            >
              {SAMPLE_BARS.map((state, index) => (
                <span
                  key={index}
                  className={`h-7 rounded-[3px] border border-ink/20 ${
                    state === 'up'
                      ? 'bg-up'
                      : state === 'degraded'
                        ? 'bg-degraded'
                        : 'bg-down'
                  }`}
                />
              ))}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-line bg-sunken/70 p-3 font-mono text-xs">
              <div>
                <p className="text-ink-muted">Latency</p>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">142 ms</p>
              </div>
              <div>
                <p className="text-ink-muted">Expect</p>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">HTTP 200</p>
              </div>
              <div>
                <p className="text-ink-muted">Retention</p>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">14d / 1y</p>
              </div>
            </div>
          </aside>
        </section>

        <section className="mt-16 grid gap-5 sm:grid-cols-3">
          <article className="jar-card p-5">
            <Clock className="h-5 w-5 text-ink" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold">Honest $0 scheduling</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
              GitHub Actions triggers a secret-protected runner every ~5 minutes. Actual check
              timestamps are always shown because free cron runners can drift slightly.
            </p>
          </article>

          <article className="jar-card p-5">
            <ShieldCheck className="h-5 w-5 text-ink" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold">Strict SSRF &amp; RLS walls</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
              Blocks loopback, private RFC 1918, metadata, and link-local IPs across DNS lookup
              and manual redirects on ports 80/443. Private data never leaks to status pages.
            </p>
          </article>

          <article className="jar-card p-5">
            <Webhook className="h-5 w-5 text-ink" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold">Clean incidents &amp; rollups</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
              Opens an incident on confirmed down, closes on recovery, fires Discord/Slack/JSON
              webhooks, and rolls raw checks into compact daily rows after 14 days.
            </p>
          </article>
        </section>
      </main>

      <footer className="border-t-[1.5px] border-ink bg-sunken/60">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-5 text-xs text-ink-muted">
          <p>PingJar · Open-source under AGPL-3.0</p>
          <p className="font-mono">No tracking pixels · No AI bloat</p>
        </div>
      </footer>
    </div>
  );
}
