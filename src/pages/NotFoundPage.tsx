import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12">
      <section className="jar-card w-full max-w-md p-6">
        <p className="font-mono text-xs font-semibold text-ink-muted">HTTP 404</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink">Page not found</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          That route does not exist on PingJar. Check the URL or head back home.
        </p>
        <Link to="/" className="jar-button mt-6 bg-ink px-4 py-2 text-sm text-surface">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to home
        </Link>
      </section>
    </main>
  );
}
