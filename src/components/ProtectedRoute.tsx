import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { BrandMark } from './BrandMark';

interface ProtectedRouteProps {
  children: ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, loading, isConfigured } = useAuth();

  if (!isConfigured) {
    return (
      <main className="flex min-h-screen w-full items-center justify-center overflow-x-clip bg-canvas px-4 py-12 sm:px-6">
        <section className="jar-card w-full max-w-md min-w-0 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-6 w-6" />
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-ink-muted">
              Unavailable
            </span>
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">
            {import.meta.env.DEV
              ? "Connect PingJar's Supabase project"
              : "Auth isn't connected yet"}
          </h1>
          <p className="mt-2 break-words text-sm leading-relaxed text-ink-muted">
            {import.meta.env.DEV ? (
              <>
                Set <code className="font-mono text-xs text-ink">VITE_SUPABASE_URL</code> and{' '}
                <code className="font-mono text-xs text-ink">VITE_SUPABASE_PUBLISHABLE_KEY</code>{' '}
                in <code className="font-mono text-xs text-ink">.env.local</code> pointing to a
                dedicated PingJar project, then apply{' '}
                <code className="break-all font-mono text-xs text-ink">
                  supabase/migrations/0001_initial_schema.sql
                </code>
                .
              </>
            ) : (
              'Sign-in and your dashboard will be available once this deployment is connected.'
            )}
          </p>
        </section>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
        <p className="font-mono text-xs text-ink-muted">Loading session…</p>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
