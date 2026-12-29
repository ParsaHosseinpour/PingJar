import { useEffect } from 'react';
import { LegalLayout } from '../components/LegalLayout';

export function TermsPage() {
  useEffect(() => {
    document.title = 'Terms of Service — PingJar';
  }, []);

  return (
    <LegalLayout
      title="Terms of Service"
      updatedAt="December 29, 2026"
      summary="Plain-language terms for using PingJar. Monitor only endpoints you control, treat alerts as best-effort, and respect the open-source license."
    >
      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">1. Acceptable use</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          You may only add monitors and webhook URLs for services you own or have explicit
          permission to check. Do not use PingJar for unauthorized probing, scanning, abuse,
          denial-of-service attempts, bypassing access controls, or monitoring illegal targets.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">
          2. Best-effort &ldquo;as is&rdquo; service
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          PingJar is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; on a best-effort
          basis, without warranties of any kind. There is no uptime SLA, and PingJar and its
          maintainer are not liable for missed alerts, delayed checks, false positives or negatives,
          or any downtime or data loss.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">
          3. Suspension &amp; removal
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          Monitors or accounts that abuse the service, target unauthorized systems, generate
          excessive load, or violate these terms may be paused, suspended, or removed without prior
          notice.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">4. Open-source license</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          PingJar&apos;s source code is licensed under the{' '}
          <a
            href="https://github.com/ParsaHosseinpour/PingJar/blob/main/LICENSE"
            target="_blank"
            rel="noreferrer"
            className="text-ink underline decoration-line underline-offset-4 transition-colors hover:decoration-ink"
          >
            GNU Affero General Public License v3.0 (AGPL-3.0)
          </a>
          . You are free to inspect, fork, and self-host PingJar under the terms of that license.
        </p>
      </section>

      <section className="py-5 sm:py-6">
        <h2 className="text-sm font-semibold tracking-tight text-ink">5. Questions &amp; security</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          For vulnerability reports, review the{' '}
          <a
            href="https://github.com/ParsaHosseinpour/PingJar/security"
            target="_blank"
            rel="noreferrer"
            className="text-ink underline decoration-line underline-offset-4 transition-colors hover:decoration-ink"
          >
            GitHub Security Policy
          </a>
          . For questions about these terms, open an issue on{' '}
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
