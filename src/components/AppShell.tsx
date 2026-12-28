import type { ReactNode } from 'react';
import { LogOut, Settings } from 'lucide-react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { BrandMark } from './BrandMark';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="border-b-[1.5px] border-ink bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3.5">
          <div className="flex items-center gap-6">
            <Link to="/dashboard" className="flex items-center gap-2 font-bold tracking-tight">
              <BrandMark className="h-7 w-7" />
              <span className="text-base">PingJar</span>
            </Link>
            <nav className="flex items-center gap-1" aria-label="Workspace">
              <NavLink
                to="/dashboard"
                className={({ isActive }) =>
                  `rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive
                      ? 'border-[1.5px] border-ink bg-sunken text-ink'
                      : 'text-ink-muted hover:bg-sunken/70 hover:text-ink'
                  }`
                }
              >
                Monitors
              </NavLink>
              <NavLink
                to="/settings"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive
                      ? 'border-[1.5px] border-ink bg-sunken text-ink'
                      : 'text-ink-muted hover:bg-sunken/70 hover:text-ink'
                  }`
                }
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                Settings
              </NavLink>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {user?.email && (
              <span className="hidden font-mono text-xs text-ink-muted sm:inline">
                {user.email}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="jar-button bg-canvas px-3 py-1.5 text-xs text-ink"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">{children}</main>

      <footer className="border-t border-line bg-sunken/50">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-6 py-4 font-mono text-[11px] text-ink-muted">
          <span>Checks run ~every 5 min via GitHub Actions · 10s timeout + 1 retry</span>
          <span>Raw checks: 14d · Daily rollups: 365d · AGPL-3.0</span>
        </div>
      </footer>
    </div>
  );
}
