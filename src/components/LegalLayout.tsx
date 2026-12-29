import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from './BrandMark';
import { FooterLinks } from './FooterLinks';

interface LegalLayoutProps {
  title: string;
  updatedAt: string;
  summary?: string;
  children: ReactNode;
}

export function LegalLayout({ title, updatedAt, summary, children }: LegalLayoutProps) {
  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-canvas text-ink">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
            <BrandMark className="h-6 w-6 sm:h-7 sm:w-7" />
            <span className="text-[15px]">PingJar</span>
          </Link>
          <Link
            to="/login"
            className="jar-btn jar-btn-surface whitespace-nowrap px-3 py-1.5 text-xs"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full min-w-0 max-w-3xl flex-1 px-4 pb-16 pt-8 sm:px-6 sm:pt-10">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to home
        </Link>

        <div className="mt-5">
          <p className="font-mono text-[11px] uppercase tracking-wider text-ink-subtle tabular-nums">
            Last updated: {updatedAt}
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {title}
          </h1>
          {summary && (
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">{summary}</p>
          )}
        </div>

        <article className="jar-card mt-5 divide-y divide-line px-5 sm:px-7">{children}</article>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-6">
          <p className="font-mono text-[11px] text-ink-subtle">PingJar</p>
          <FooterLinks />
        </div>
      </footer>
    </div>
  );
}
