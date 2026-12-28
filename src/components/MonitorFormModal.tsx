import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, ShieldAlert, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import type { MonitorRecord } from '../lib/types';
import { monitorFormSchema, type MonitorFormValues } from '../lib/validation';

interface MonitorFormModalProps {
  open: boolean;
  initialMonitor: MonitorRecord | null;
  onClose: () => void;
  onSave: (values: MonitorFormValues, editingId: string | null) => Promise<void>;
}

interface UrlCheckState {
  status: 'idle' | 'checking' | 'ok' | 'error';
  message: string | null;
}

interface MonitorFormDialogProps {
  initialMonitor: MonitorRecord | null;
  onClose: () => void;
  onSave: (values: MonitorFormValues, editingId: string | null) => Promise<void>;
}

function MonitorFormDialog({ initialMonitor, onClose, onSave }: MonitorFormDialogProps) {
  const { session } = useAuth();
  const [name, setName] = useState(initialMonitor?.name ?? '');
  const [url, setUrl] = useState(initialMonitor?.url ?? 'https://');
  const [expectedStatus, setExpectedStatus] = useState(
    String(initialMonitor?.expected_status ?? 200),
  );
  const [timeoutMs, setTimeoutMs] = useState(String(initialMonitor?.timeout_ms ?? 10000));
  const [isPublic, setIsPublic] = useState(initialMonitor?.is_public ?? false);
  const [showUrlPublicly, setShowUrlPublicly] = useState(
    initialMonitor?.show_url_publicly ?? false,
  );
  const [isPaused, setIsPaused] = useState(initialMonitor?.is_paused ?? false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [urlCheck, setUrlCheck] = useState<UrlCheckState>({ status: 'idle', message: null });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const handleCheckUrl = async () => {
    if (!session?.access_token) {
      setUrlCheck({ status: 'error', message: 'Sign in again to validate URLs.' });
      return;
    }

    setUrlCheck({ status: 'checking', message: 'Running server SSRF & DNS check...' });
    try {
      const response = await fetch('/api/monitors/check-url', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ url }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        hostname?: string;
        port?: number;
        error?: string;
      };
      if (data.ok) {
        setUrlCheck({
          status: 'ok',
          message: `Allowed (${data.hostname}:${data.port} passed SSRF & DNS checks).`,
        });
      } else {
        setUrlCheck({
          status: 'error',
          message: data.error ?? 'URL failed SSRF validation.',
        });
      }
    } catch {
      setUrlCheck({ status: 'error', message: 'Could not reach /api/monitors/check-url.' });
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const parsed = monitorFormSchema.safeParse({
      name,
      url,
      expected_status: expectedStatus,
      timeout_ms: timeoutMs,
      is_public: isPublic,
      show_url_publicly: isPublic ? showUrlPublicly : false,
      is_paused: isPaused,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the monitor fields.');
      return;
    }

    setSaving(true);
    try {
      await onSave(parsed.data, initialMonitor?.id ?? null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save monitor.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 px-4 py-8"
      role="dialog"
      aria-modal="true"
      aria-labelledby="monitor-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="jar-card max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4 border-b border-line pb-3">
          <div>
            <h2 id="monitor-modal-title" className="text-xl font-bold tracking-tight">
              {initialMonitor ? 'Edit monitor' : 'Add HTTP(S) monitor'}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Ports 80 and 443 only. Server re-validates DNS and redirects on every check.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-ink-muted hover:bg-sunken hover:text-ink"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg border-[1.5px] border-down bg-down-tint px-3 py-2 text-sm text-down"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="mon-name" className="block text-sm font-semibold">
              Name
            </label>
            <input
              id="mon-name"
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme API"
              className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="mon-url" className="block text-sm font-semibold">
                URL
              </label>
              <button
                type="button"
                onClick={() => void handleCheckUrl()}
                disabled={urlCheck.status === 'checking'}
                className="font-mono text-xs font-medium text-ink underline underline-offset-2 hover:text-up disabled:opacity-60"
              >
                {urlCheck.status === 'checking' ? 'Checking...' : 'Check URL safety'}
              </button>
            </div>
            <input
              id="mon-url"
              type="url"
              required
              maxLength={2048}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setUrlCheck({ status: 'idle', message: null });
              }}
              placeholder="https://api.example.com/health"
              className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ink"
            />
            {urlCheck.message && (
              <p
                className={`mt-1.5 flex items-center gap-1.5 text-xs ${
                  urlCheck.status === 'ok'
                    ? 'text-up'
                    : urlCheck.status === 'error'
                      ? 'text-down'
                      : 'text-ink-muted'
                }`}
              >
                {urlCheck.status === 'ok' && (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {urlCheck.status === 'error' && (
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {urlCheck.message}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="mon-status" className="block text-sm font-semibold">
                Expected HTTP status
              </label>
              <input
                id="mon-status"
                type="number"
                min={100}
                max={599}
                required
                value={expectedStatus}
                onChange={(e) => setExpectedStatus(e.target.value)}
                className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 font-mono text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ink"
              />
            </div>

            <div>
              <label htmlFor="mon-timeout" className="block text-sm font-semibold">
                Timeout (ms)
              </label>
              <input
                id="mon-timeout"
                type="number"
                min={1000}
                max={15000}
                step={500}
                required
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(e.target.value)}
                className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 font-mono text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ink"
              />
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-line bg-sunken/50 p-3.5 text-sm">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => {
                  setIsPublic(e.target.checked);
                  if (!e.target.checked) setShowUrlPublicly(false);
                }}
                className="mt-0.5 h-4 w-4 accent-ink"
              />
              <span>
                <strong className="font-semibold">Show on public status page</strong>
                <span className="block text-xs text-ink-muted">
                  Only name, status, uptime bars, and latency appear unless you opt into the host
                  below.
                </span>
              </span>
            </label>

            {isPublic && (
              <label className="flex cursor-pointer items-start gap-2.5 pl-6">
                <input
                  type="checkbox"
                  checked={showUrlPublicly}
                  onChange={(e) => setShowUrlPublicly(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-ink"
                />
                <span className="text-xs text-ink-muted">
                  Display sanitized hostname (never query strings or paths) on the public page
                </span>
              </label>
            )}

            {initialMonitor && (
              <label className="flex cursor-pointer items-start gap-2.5 border-t border-line pt-2.5">
                <input
                  type="checkbox"
                  checked={isPaused}
                  onChange={(e) => setIsPaused(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-ink"
                />
                <span>
                  <strong className="font-semibold">Pause checks</strong>
                  <span className="block text-xs text-ink-muted">
                    Skipped by the runner without opening or resolving incidents.
                  </span>
                </span>
              </label>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="jar-button bg-surface px-4 py-2 text-sm text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="jar-button bg-ink px-4 py-2 text-sm text-surface disabled:opacity-60"
            >
              {saving ? 'Saving...' : initialMonitor ? 'Save changes' : 'Create monitor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MonitorFormModal({
  open,
  initialMonitor,
  onClose,
  onSave,
}: MonitorFormModalProps) {
  if (!open) return null;
  return (
    <MonitorFormDialog
      key={initialMonitor?.id ?? 'new'}
      initialMonitor={initialMonitor}
      onClose={onClose}
      onSave={onSave}
    />
  );
}
