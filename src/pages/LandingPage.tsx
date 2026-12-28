import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { StatusPill } from '../components/StatusPill';

const SAMPLE_BARS = Array.from({ length: 30 }, (_, index) => {
  if (index === 11) return 'degraded';
  if (index === 22) return 'down';
  return 'up';
});

const SPECS = [
  {
    index: '01',
    title: '5-min checks',
    body: 'GitHub Actions pings a secret-protected runner roughly every 5 minutes, with a 10s timeout and 1 retry before opening an incident. Actual check timestamps are always shown.',
  },
  {
    index: '02',
    title: 'Public status page',
    body: 'Share a clean /status/you link with 30-day uptime bars and recent incidents. Get alerted on downtime and recovery via Discord, Slack, or any JSON webhook.',
  },
  {
    index: '03',
    title: 'Self-contained & safe',
    body: 'Outbound checks and webhooks are SSRF-guarded on ports 80 and 443. Your data stays behind strict Supabase RLS, and the whole thing is open-source under AGPL-3.0.',
  },
];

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

      <main className="mx-auto max-w-5xl px-6 pb-20 pt-8 sm:pt-14">
        <section className="grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12">
          <div>
            <h1 className="text-[2.25rem] font-bold leading-[1.06] tracking-[-0.025em] sm:text-5xl">
              Know when your app goes down. Pay $0.
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-ink-muted sm:text-lg">
              Simple HTTP checks, incident logs, webhook alerts, and a shareable status page.
              Runs free on Vercel and Supabase.
            </p>

            <div className="mt-7 flex flex-row flex-wrap items-center gap-4">
              <Link
                to="/login"
                className="jar-button whitespace-nowrap bg-ink px-4.5 py-2.5 text-sm text-surface"
              >
                Get started
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/status/demo"
                className="whitespace-nowrap py-2 text-sm font-medium text-ink underline decoration-ink/35 underline-offset-4 transition hover:decoration-ink"
              >
                Preview status
              </Link>
            </div>
          </div>

          <aside className="jar-card p-5" aria-label="Sample status card">
            <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
                  Sample
                </p>
                <p className="mt-0.5 truncate text-base font-bold">my-app.example/api/health</p>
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

            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 font-mono text-xs">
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

        <section
          aria-label="How PingJar works"
          className="mt-16 border-t-[1.5px] border-ink pt-2 sm:mt-20"
        >
          <dl className="divide-y divide-line">
            {SPECS.map((spec) => (
              <div
                key={spec.index}
                className="grid gap-2 py-5 sm:grid-cols-[14rem_1fr] sm:items-baseline sm:gap-8 sm:py-6"
              >
                <dt className="flex items-baseline gap-3">
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {spec.index}
                  </span>
                  <span className="text-base font-bold tracking-tight text-ink">{spec.title}</span>
                </dt>
                <dd className="max-w-2xl text-sm leading-relaxed text-ink-muted sm:text-[15px]">
                  {spec.body}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-5 text-xs text-ink-muted">
          <p>PingJar · AGPL-3.0</p>
          <a
            href="https://github.com/ParsaHosseinpour/PingJar"
            target="_blank"
            rel="noreferrer"
            className="font-mono transition hover:text-ink"
          >
            Source on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
