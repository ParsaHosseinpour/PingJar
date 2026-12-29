import type { ReactNode } from 'react';
import { LogOut, Settings } from 'lucide-react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { BrandMark } from './BrandMark';
import { FooterLinks } from './FooterLinks';
import { OfflineBanner } from './OfflineBanner';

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
    <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-canvas text-ink">
      <OfflineBanner />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-nowrap items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-6">
            <Link
              to="/dashboard"
              className="flex shrink-0 items-center gap-1.5 font-semibold tracking-tight sm:gap-2"
            >
              <BrandMark className="h-6 w-6 sm:h-7 sm:w-7" />
              <span className="text-[15px]">PingJar</span>
            </Link>
            <nav className="flex min-w-0 items-center gap-0.5 sm:gap-1" aria-label="Workspace">
              <NavLink
                to="/dashboard"
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-[5px] border px-2 py-1 text-xs font-medium transition-colors sm:px-3 sm:py-1.5 sm:text-sm ${
                    isActive
                      ? 'border-line bg-sunken text-ink'
                      : 'border-transparent text-ink-muted hover:bg-sunken/70 hover:text-ink'
                  }`
                }
              >
                Monitors
              </NavLink>
              <NavLink
                to="/settings"
                className={({ isActive }) =>
                  `inline-flex items-center gap-1 whitespace-nowrap rounded-[5px] border px-2 py-1 text-xs font-medium transition-colors sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-sm ${
                    isActive
                      ? 'border-line bg-sunken text-ink'
                      : 'border-transparent text-ink-muted hover:bg-sunken/70 hover:text-ink'
                  }`
                }
              >
                <Settings className="hidden h-3.5 w-3.5 sm:inline" aria-hidden="true" />
                Settings
              </NavLink>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {user?.email && (
              <span className="hidden max-w-[14rem] truncate font-mono text-xs text-ink-muted md:inline">
                {user.email}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleSignOut()}
              aria-label="Sign out"
              title="Sign out"
              className="jar-btn jar-btn-surface p-1.5 text-xs sm:px-3 sm:py-1.5"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full min-w-0 max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-4 font-mono text-[11px] text-ink-subtle sm:px-6">
          <span>Checks run every ~5 minutes · automatic retry</span>
          <FooterLinks />
        </div>
      </footer>
    </div>
  );
}
