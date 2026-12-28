import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <main className="flex min-h-screen w-full items-center justify-center overflow-x-clip bg-canvas px-4 py-12 sm:px-6">
      <section className="jar-card w-full max-w-md min-w-0 p-5 sm:p-6">
        <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-ink-subtle">
          HTTP 404
        </p>
        <h1 className="mt-2 text-xl font-semibold tracking-tight text-ink">Page not found</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          That route does not exist on PingJar. Check the URL or head back home.
        </p>
        <Link to="/" className="jar-btn jar-btn-primary mt-6 px-4 py-2 text-sm">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to home
        </Link>
      </section>
    </main>
  );
}
