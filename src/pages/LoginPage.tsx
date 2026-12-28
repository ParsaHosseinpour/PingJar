import { useState, type FormEvent } from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { TurnstileWidget } from '../components/TurnstileWidget';
import { useAuth } from '../hooks/useAuth';
import { supabase, turnstileSiteKey } from '../lib/supabase';

type AuthMode = 'signin' | 'signup' | 'reset';

export function LoginPage() {
  const { user, loading, isConfigured, isPasswordRecovery, clearPasswordRecovery } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-12">
        <p className="font-mono text-sm text-ink-muted">Loading session...</p>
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

    setSubmitting(true);
    try {
      const captchaOpt = captchaToken ? { captchaToken } : undefined;

      if (mode === 'signin') {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
          options: captchaOpt,
        });
        if (signInError) throw signInError;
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
        setNotice('If an account exists for that email, a password reset link is on its way.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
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

    setSubmitting(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      clearPasswordRecovery();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSubmitting(false);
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

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 py-12">
      <div className="w-full max-w-md">
        <Link
          to="/"
          className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to PingJar
        </Link>

        <section className="jar-card p-6">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8" />
            <div>
              <h1 className="text-lg font-bold leading-tight tracking-tight">PingJar</h1>
              <p className="text-xs text-ink-muted">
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
              className="mt-5 rounded-lg border-[1.5px] border-degraded bg-degraded-tint px-3.5 py-2.5 text-xs leading-relaxed text-ink"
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
              className="mt-4 rounded-lg border-[1.5px] border-down bg-down-tint px-3 py-2 text-sm text-down"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-4 rounded-lg border-[1.5px] border-up bg-up-tint px-3 py-2 text-sm text-up"
            >
              {notice}
            </div>
          )}

          {isPasswordRecovery ? (
            <form onSubmit={(e) => void handleUpdatePassword(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="new-password" className="block text-sm font-semibold">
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
                  className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || !isConfigured}
                className="jar-button w-full bg-ink px-4 py-2.5 text-sm text-surface disabled:opacity-60"
              >
                {submitting ? 'Updating...' : 'Update password'}
              </button>
            </form>
          ) : (
            <>
              <div className="mt-5 grid grid-cols-3 gap-1 rounded-lg border border-line bg-sunken p-1 text-xs font-semibold">
                {(
                  [
                    ['signin', 'Sign in'],
                    ['signup', 'Sign up'],
                    ['reset', 'Reset'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setMode(value);
                      setError(null);
                      setNotice(null);
                    }}
                    className={`rounded-md py-1.5 transition ${
                      mode === value
                        ? 'border-[1.5px] border-ink bg-surface text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <form onSubmit={(e) => void handlePasswordSubmit(e)} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="auth-email" className="block text-sm font-semibold">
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
                    className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
                  />
                </div>

                {mode !== 'reset' && (
                  <div>
                    <label htmlFor="auth-password" className="block text-sm font-semibold">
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
                      className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
                    />
                  </div>
                )}

                <TurnstileWidget onTokenChange={setCaptchaToken} />

                <button
                  type="submit"
                  disabled={submitting || !isConfigured}
                  className="jar-button w-full bg-ink px-4 py-2.5 text-sm text-surface disabled:opacity-60"
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  {submitting
                    ? 'Please wait...'
                    : mode === 'signin'
                      ? 'Sign in with email'
                      : mode === 'signup'
                        ? 'Create account'
                        : 'Send reset link'}
                </button>
              </form>

              {mode !== 'reset' && (
                <>
                  <div className="my-4 flex items-center gap-3 text-xs text-ink-muted">
                    <span className="h-px flex-1 bg-line" />
                    <span>or</span>
                    <span className="h-px flex-1 bg-line" />
                  </div>

                  <button
                    type="button"
                    disabled={!isConfigured}
                    onClick={() => void handleGoogleSignIn()}
                    className="jar-button w-full bg-surface px-4 py-2.5 text-sm text-ink disabled:opacity-60"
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
