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
    <div className="min-h-screen w-full overflow-x-clip bg-canvas text-ink">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
        <Link to="/" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <BrandMark className="h-7 w-7" />
          <span className="text-[16px]">PingJar</span>
        </Link>
        <nav className="flex shrink-0 items-center gap-3" aria-label="Primary">
          <a
            href="https://github.com/ParsaHosseinpour/PingJar"
            target="_blank"
            rel="noreferrer"
            className="hidden rounded-[5px] px-2.5 py-1.5 text-sm font-medium text-ink-muted transition-colors hover:text-ink sm:inline-flex"
          >
            GitHub
          </a>
          <Link to="/login" className="jar-btn jar-btn-surface whitespace-nowrap px-3.5 py-1.5 text-xs sm:text-sm">
            Sign in
          </Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pb-16 pt-8 sm:px-6 sm:pb-20 sm:pt-14">
        <section className="grid w-full min-w-0 items-center gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:gap-12">
          <div className="min-w-0">
            <h1 className="text-[2rem] font-semibold leading-[1.08] tracking-[-0.03em] text-ink sm:text-[3rem]">
              Know when your app goes down. Pay $0.
            </h1>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink-muted sm:text-base">
              Simple HTTP checks, incident logs, webhook alerts, and a shareable status page.
              Runs free on Vercel and Supabase.
            </p>

            <div className="mt-7 flex flex-row flex-wrap items-center gap-4">
              <Link
                to="/login"
                className="jar-btn jar-btn-primary whitespace-nowrap px-4 py-2 text-sm"
              >
                Get started
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                to="/status/demo"
                className="whitespace-nowrap py-1.5 text-sm font-medium text-ink underline decoration-line underline-offset-4 transition-colors hover:decoration-ink"
              >
                Preview status
              </Link>
            </div>
          </div>

          <aside className="jar-card w-full min-w-0 p-4 sm:p-5" aria-label="Sample status card">
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-ink-subtle">
                  Sample telemetry
                </p>
                <p className="mt-0.5 truncate font-mono text-[13px] font-semibold text-ink sm:text-sm">
                  my-app.example/api/health
                </p>
              </div>
              <StatusPill status="up" />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] sm:text-xs">
              <span className="text-ink-muted">Last 30 days</span>
              <span className="font-semibold text-ink tabular-nums">99.64% uptime</span>
            </div>

            <div
              className="mt-2 flex w-full min-w-0 items-stretch gap-[2px] sm:gap-[3px]"
              role="img"
              aria-label="Sample 30-day uptime bar showing 28 operational days, 1 degraded day, and 1 outage day"
            >
              {SAMPLE_BARS.map((state, index) => (
                <span
                  key={index}
                  className={`h-7 min-w-0 flex-1 rounded-[2px] sm:h-8 ${
                    state === 'up'
                      ? 'bg-up'
                      : state === 'degraded'
                        ? 'bg-degraded'
                        : 'bg-down'
                  }`}
                />
              ))}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 font-mono text-[11px] sm:text-xs">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-ink-subtle">Latency</p>
                <p className="mt-0.5 truncate font-medium text-ink tabular-nums">142 ms</p>
              </div>
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-ink-subtle">Expect</p>
                <p className="mt-0.5 truncate font-medium text-ink tabular-nums">200 OK</p>
              </div>
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-ink-subtle">Retention</p>
                <p className="mt-0.5 truncate font-medium text-ink tabular-nums">14d / 1y</p>
              </div>
            </div>
          </aside>
        </section>

        <section
          aria-label="How PingJar works"
          className="mt-14 border-t border-ink pt-1 sm:mt-20"
        >
          <dl className="divide-y divide-line">
            {SPECS.map((spec) => (
              <div
                key={spec.index}
                className="grid gap-1.5 py-5 sm:grid-cols-[14rem_1fr] sm:items-baseline sm:gap-8 sm:py-6"
              >
                <dt className="flex min-w-0 items-baseline gap-3">
                  <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
                    {spec.index}
                  </span>
                  <span className="text-[15px] font-semibold tracking-tight text-ink">
                    {spec.title}
                  </span>
                </dt>
                <dd className="max-w-2xl text-sm leading-relaxed text-ink-muted">{spec.body}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-ink-subtle sm:px-6">
          <p>PingJar · AGPL-3.0</p>
          <a
            href="https://github.com/ParsaHosseinpour/PingJar"
            target="_blank"
            rel="noreferrer"
            className="font-mono transition-colors hover:text-ink"
          >
            Source on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
