import { Link } from 'react-router-dom';

export function FooterLinks() {
  return (
    <nav
      aria-label="Footer"
      className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-ink-subtle"
    >
      <Link to="/privacy" className="whitespace-nowrap transition-colors hover:text-ink">
        Privacy
      </Link>
      <span aria-hidden="true">·</span>
      <Link to="/terms" className="whitespace-nowrap transition-colors hover:text-ink">
        Terms
      </Link>
      <span aria-hidden="true">·</span>
      <a
        href="https://github.com/ParsaHosseinpour/PingJar/security"
        target="_blank"
        rel="noreferrer"
        className="whitespace-nowrap transition-colors hover:text-ink"
      >
        Security
      </a>
      <span aria-hidden="true">·</span>
      <a
        href="https://github.com/ParsaHosseinpour/PingJar"
        target="_blank"
        rel="noreferrer"
        className="whitespace-nowrap transition-colors hover:text-ink"
      >
        Source (AGPL-3.0)
      </a>
    </nav>
  );
}
