import { useState, type FormEvent } from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { MorphButton, type MorphPhase } from '../components/MorphButton';
import { SegmentedTabs } from '../components/SegmentedTabs';
import { TurnstileWidget } from '../components/TurnstileWidget';
import { useAuth } from '../hooks/useAuth';
import { supabase, turnstileSiteKey } from '../lib/supabase';

type AuthMode = 'signin' | 'signup' | 'reset';

const AUTH_TABS = [
  { value: 'signin', label: 'Sign in' },
  { value: 'signup', label: 'Sign up' },
  { value: 'reset', label: 'Reset' },
] as const;

export function LoginPage() {
  const { user, loading, isConfigured, isPasswordRecovery, clearPasswordRecovery } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [submitPhase, setSubmitPhase] = useState<MorphPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
        <p className="font-mono text-xs text-ink-muted">Loading session…</p>
      </main>
    );
  }

  if (user && !isPasswordRecovery) {
    return <Navigate to="/dashboard" replace />;
  }

  const requireCaptchaIfEnabled = (): boolean => {
    if (turnstileSiteKey && !captchaToken) {
      setError('Please complete the verification check first.');
      return false;
    }
    return true;
  };

  const handlePasswordSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    setError(null);
    setNotice(null);

    if (!requireCaptchaIfEnabled()) return;

    setSubmitPhase('loading');
    try {
      const captchaOpt = captchaToken ? { captchaToken } : undefined;

      if (mode === 'signin') {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
          options: captchaOpt,
        });
        if (signInError) throw signInError;
        setSubmitPhase('success');
        navigate('/dashboard', { replace: true });
      } else if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            ...captchaOpt,
            emailRedirectTo: `${window.location.origin}/dashboard`,
          },
        });
        if (signUpError) throw signUpError;
        setSubmitPhase('success');
        if (data.session) {
          navigate('/dashboard', { replace: true });
        } else {
          setNotice('Check your inbox for a confirmation link to activate your account.');
        }
      } else {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/login`,
          ...captchaOpt,
        });
        if (resetError) throw resetError;
        setSubmitPhase('success');
        setNotice('If an account exists for that email, a password reset link is on its way.');
      }
    } catch (err) {
      setSubmitPhase('error');
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    }
  };

  const handleUpdatePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    setError(null);
    setNotice(null);

    if (newPassword.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }

    setSubmitPhase('loading');
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      setSubmitPhase('success');
      clearPasswordRecovery();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setSubmitPhase('error');
      setError(err instanceof Error ? err.message : 'Could not update password.');
    }
  };

  const handleGoogleSignIn = async () => {
    if (!supabase) return;
    setError(null);
    setNotice(null);

    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/dashboard`,
      },
    });
    if (oauthError) {
      setError(oauthError.message);
    }
  };

  const idleLabel =
    mode === 'signin'
      ? 'Sign in with email'
      : mode === 'signup'
        ? 'Create account'
        : 'Send reset link';

  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center overflow-x-clip bg-canvas px-4 py-10 sm:px-6">
      <div className="w-full max-w-[400px] min-w-0">
        <Link
          to="/"
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to PingJar
        </Link>

        <section className="jar-card w-full min-w-0 p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7 shrink-0" />
            <div className="min-w-0">
              <h1 className="text-base font-semibold leading-tight tracking-tight text-ink">
                PingJar
              </h1>
              <p className="truncate text-xs text-ink-muted">
                {isPasswordRecovery
                  ? 'Set a new password'
                  : mode === 'signin'
                    ? 'Sign in to your monitors'
                    : mode === 'signup'
                      ? 'Create a free account'
                      : 'Reset your password'}
              </p>
            </div>
          </div>

          {!isConfigured && (
            <div
              role="alert"
              className="mt-5 rounded-[5px] border border-line bg-sunken px-3 py-2.5 text-xs leading-relaxed text-ink"
            >
              {import.meta.env.DEV ? (
                <>
                  <strong>Supabase not linked yet.</strong> Add{' '}
                  <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
                  <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> to{' '}
                  <code className="font-mono">.env.local</code> for PingJar&apos;s dedicated
                  project.
                </>
              ) : (
                <>
                  <strong>Auth isn&apos;t connected yet.</strong> Sign-in will be available once
                  this deployment is connected.
                </>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-[5px] border border-down/40 bg-down-tint px-3 py-2 text-xs text-down-ink"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-4 rounded-[5px] border border-line bg-sunken px-3 py-2 text-xs text-ink"
            >
              {notice}
            </div>
          )}

          {isPasswordRecovery ? (
            <form onSubmit={(e) => void handleUpdatePassword(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="new-password" className="block text-xs font-medium text-ink">
                  New password
                </label>
                <input
                  id="new-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 text-sm text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
                />
              </div>
              <MorphButton
                type="submit"
                disabled={!isConfigured}
                phase={submitPhase}
                idleLabel="Update password"
                loadingLabel="Updating…"
                successLabel="Updated"
                className="w-full"
              />
            </form>
          ) : (
            <>
              <div className="mt-5">
                <SegmentedTabs
                  ariaLabel="Authentication mode"
                  tabs={AUTH_TABS}
                  value={mode}
                  onChange={(next) => {
                    setMode(next);
                    setSubmitPhase('idle');
                    setError(null);
                    setNotice(null);
                  }}
                />
              </div>

              <form onSubmit={(e) => void handlePasswordSubmit(e)} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-ink">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 text-sm text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
                  />
                </div>

                {mode !== 'reset' && (
                  <div>
                    <label htmlFor="auth-password" className="block text-xs font-medium text-ink">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={mode === 'signup' ? 8 : 1}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'At least 8 characters' : '••••••••'}
                      className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 text-sm text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
                    />
                  </div>
                )}

                <TurnstileWidget onTokenChange={setCaptchaToken} />

                <MorphButton
                  type="submit"
                  disabled={!isConfigured}
                  phase={submitPhase}
                  idleLabel={idleLabel}
                  loadingLabel="Please wait…"
                  successLabel={mode === 'reset' ? 'Link sent' : 'Done'}
                  icon={<Mail className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="w-full"
                />
              </form>

              {mode !== 'reset' && (
                <>
                  <div className="my-4 flex items-center gap-3 text-[11px] text-ink-subtle">
                    <span className="h-px flex-1 bg-line" />
                    <span>or</span>
                    <span className="h-px flex-1 bg-line" />
                  </div>

                  <button
                    type="button"
                    disabled={!isConfigured}
                    onClick={() => void handleGoogleSignIn()}
                    className="jar-btn jar-btn-surface w-full px-4 py-2 text-sm disabled:opacity-55"
                  >
                    Continue with Google
                  </button>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
