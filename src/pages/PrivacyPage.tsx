import { useEffect } from 'react';
import { LegalLayout } from '../components/LegalLayout';

export function PrivacyPage() {
  useEffect(() => {
    document.title = 'Privacy Policy — PingJar';
  }, []);

  return (
    <LegalLayout
      title="Privacy Policy"
      updatedAt="December 29, 2026"
      summary="PingJar stores only what is needed to run your uptime checks, show your opted-in status page, and deliver outage alerts. No ads, no trackers, no data resale."
    >
      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">1. Data collected</h2>
        <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-muted">
          <li>
            <strong className="font-medium text-ink">Account &amp; authentication:</strong> Your
            email address and account identifiers managed through Supabase Auth.
          </li>
          <li>
            <strong className="font-medium text-ink">Monitors &amp; configuration:</strong> Names,
            monitored HTTP(S) URLs, expected status codes, optional keyword text, timeout values,
            public visibility toggles, and TLS certificate expiration timestamps for HTTPS monitors.
          </li>
          <li>
            <strong className="font-medium text-ink">Check logs &amp; incidents:</strong> Raw check
            results (timestamp, HTTP status, latency, error summary) are retained for{' '}
            <span className="font-mono text-xs text-ink tabular-nums">14 days</span>. Daily UTC
            rollups and resolved incidents are retained for{' '}
            <span className="font-mono text-xs text-ink tabular-nums">365 days</span>.
          </li>
          <li>
            <strong className="font-medium text-ink">Optional alert channels:</strong> Webhook URLs
            you add for Discord, Slack, or generic JSON notifications.
          </li>
          <li>
            <strong className="font-medium text-ink">Optional Web Push subscriptions:</strong> When
            you enable browser/phone alerts, PingJar stores your push{' '}
            <code className="font-mono text-xs text-ink">endpoint</code>, encryption keys (
            <code className="font-mono text-xs text-ink">p256dh</code>,{' '}
            <code className="font-mono text-xs text-ink">auth</code>), and an optional short device
            label.
          </li>
        </ul>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">
          2. Sub-processors &amp; infrastructure
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          PingJar relies on the following services to operate:
        </p>
        <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-muted">
          <li>
            <strong className="font-medium text-ink">Vercel:</strong> Frontend hosting and
            serverless API execution.
          </li>
          <li>
            <strong className="font-medium text-ink">Supabase:</strong> User authentication and
            PostgreSQL database storage with row-level security.
          </li>
          <li>
            <strong className="font-medium text-ink">Scheduled check trigger:</strong> A configured
            cron caller (such as cron-job.org or GitHub Actions) invokes{' '}
            <code className="font-mono text-xs text-ink">POST /api/run-checks</code> using a shared
            bearer secret without receiving account or monitor lists.
          </li>
        </ul>
        <p className="mt-2.5 text-sm leading-relaxed text-ink-muted">
          Alerts are only sent to destinations you configure—such as Discord, Slack, your own webhook
          endpoint, or your browser vendor&apos;s Web Push service.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">3. Project separation</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          PingJar is a standalone, isolated application built by Parsa Hosseinpour. It does{' '}
          <strong className="font-medium text-ink">not</strong> share accounts, databases, or user
          data with Forage or Forage Check.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">
          4. Cookies &amp; local storage
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          PingJar uses strictly necessary browser storage only: your sign-in session and dismissed
          UI preferences (for example, hiding the app-install prompt). There are no ad networks, no
          tracking cookies, and no third-party analytics scripts, so no cookie consent popup is
          shown.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">5. Data deletion</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          You can permanently delete your account and all associated data—monitors, check logs,
          rollups, incidents, public status page, webhook channels, and push subscriptions—at any
          time under{' '}
          <strong className="font-medium text-ink">Settings → Danger zone → Delete account</strong>.
          You can also disable individual push devices directly from Settings or revoke browser
          notification permissions.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">6. Contact &amp; security</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          To report a security issue privately, see the{' '}
          <a
            href="https://github.com/ParsaHosseinpour/PingJar/security"
            target="_blank"
            rel="noreferrer"
            className="text-ink underline decoration-line underline-offset-4 transition-colors hover:decoration-ink"
          >
            GitHub Security Policy
          </a>
          . For privacy questions or general issues, open an issue on{' '}
          <a
            href="https://github.com/ParsaHosseinpour/PingJar/issues"
            target="_blank"
            rel="noreferrer"
            className="text-ink underline decoration-line underline-offset-4 transition-colors hover:decoration-ink"
          >
            GitHub Issues
          </a>
          .
        </p>
      </section>
    </LegalLayout>
  );
}
