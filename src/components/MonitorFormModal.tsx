import { useEffect, useState, type FormEvent } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import type { MonitorRecord } from '../lib/types';
import { monitorFormSchema, type MonitorFormValues } from '../lib/validation';
import { MorphButton, type MorphPhase } from './MorphButton';
import { ToggleSwitch } from './ToggleSwitch';

interface MonitorFormModalProps {
  open: boolean;
  initialMonitor: MonitorRecord | null;
  triggerOrigin?: string;
  onClose: () => void;
  onSave: (values: MonitorFormValues, editingId: string | null) => Promise<void>;
}

interface UrlCheckState {
  phase: MorphPhase;
  message: string | null;
}

interface MonitorFormDialogProps {
  initialMonitor: MonitorRecord | null;
  triggerOrigin?: string;
  onClose: () => void;
  onSave: (values: MonitorFormValues, editingId: string | null) => Promise<void>;
}

function MonitorFormDialog({
  initialMonitor,
  triggerOrigin = 'center center',
  onClose,
  onSave,
}: MonitorFormDialogProps) {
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
  const [savePhase, setSavePhase] = useState<MorphPhase>('idle');
  const [urlCheck, setUrlCheck] = useState<UrlCheckState>({ phase: 'idle', message: null });

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const handleCheckUrl = async () => {
    if (!session?.access_token) {
      setUrlCheck({ phase: 'error', message: 'Sign in again to validate URLs.' });
      return;
    }

    setUrlCheck({ phase: 'loading', message: 'Running SSRF & DNS check…' });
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
          phase: 'success',
          message: `Allowed (${data.hostname}:${data.port} passed SSRF & DNS checks).`,
        });
      } else {
        setUrlCheck({
          phase: 'error',
          message: data.error ?? 'URL failed SSRF validation.',
        });
      }
    } catch {
      setUrlCheck({ phase: 'error', message: 'Could not reach /api/monitors/check-url.' });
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

    setSavePhase('loading');
    try {
      await onSave(parsed.data, initialMonitor?.id ?? null);
      setSavePhase('success');
      window.setTimeout(() => onClose(), 220);
    } catch (err) {
      setSavePhase('error');
      setError(err instanceof Error ? err.message : 'Failed to save monitor.');
    }
  };

  return (
    <div
      className="pj-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-ink/35 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="monitor-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="pj-modal-in jar-card-active max-h-[90vh] w-full max-w-lg overflow-y-auto p-5 sm:p-6"
        style={{ transformOrigin: triggerOrigin }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line pb-3.5">
          <div className="min-w-0">
            <h2 id="monitor-modal-title" className="text-lg font-semibold tracking-tight">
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
            className="shrink-0 rounded-[4px] p-1 text-ink-muted transition-colors hover:bg-sunken hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-[5px] border border-down/40 bg-down-tint px-3 py-2 text-xs text-down-ink"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="mon-name" className="block text-xs font-medium text-ink">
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
              className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 text-sm text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
            />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="mon-url" className="block text-xs font-medium text-ink">
                URL
              </label>
              <MorphButton
                type="button"
                variant="quiet"
                phase={urlCheck.phase}
                idleLabel="Check URL safety"
                loadingLabel="Checking…"
                successLabel="URL allowed"
                errorLabel="Blocked — retry"
                onClick={() => void handleCheckUrl()}
              />
            </div>
            <input
              id="mon-url"
              type="url"
              required
              maxLength={2048}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setUrlCheck({ phase: 'idle', message: null });
              }}
              placeholder="https://api.example.com/health"
              className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
            />
            {urlCheck.message && (
              <p
                className={`mt-1.5 flex items-center gap-1.5 text-xs ${
                  urlCheck.phase === 'error' ? 'text-down-ink' : 'text-ink-muted'
                }`}
              >
                {urlCheck.phase === 'error' && (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="break-words">{urlCheck.message}</span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="mon-status" className="block text-xs font-medium text-ink">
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
                className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 font-mono text-sm text-ink tabular-nums transition-colors focus:border-ink focus:bg-surface focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="mon-timeout" className="block text-xs font-medium text-ink">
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
                className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 font-mono text-sm text-ink tabular-nums transition-colors focus:border-ink focus:bg-surface focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-3.5 rounded-[5px] border border-line bg-canvas p-3.5">
            <ToggleSwitch
              id="mon-public"
              checked={isPublic}
              onChange={(next) => {
                setIsPublic(next);
                if (!next) setShowUrlPublicly(false);
              }}
              label="Show on public status page"
              description="Only name, status, uptime bars, and latency appear unless you opt in below."
            />

            {isPublic && (
              <div className="border-t border-line pt-3">
                <ToggleSwitch
                  id="mon-show-host"
                  checked={showUrlPublicly}
                  onChange={setShowUrlPublicly}
                  label="Display sanitized hostname"
                  description="Shows host only — never paths or query strings."
                />
              </div>
            )}

            {initialMonitor && (
              <div className="border-t border-line pt-3">
                <ToggleSwitch
                  id="mon-paused"
                  checked={isPaused}
                  onChange={setIsPaused}
                  label="Pause checks"
                  description="Skipped by the runner without opening or resolving incidents."
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="jar-btn jar-btn-surface px-4 py-2 text-sm"
            >
              Cancel
            </button>
            <MorphButton
              type="submit"
              phase={savePhase}
              idleLabel={initialMonitor ? 'Save changes' : 'Create monitor'}
              loadingLabel="Saving…"
              successLabel="Saved"
              errorLabel={initialMonitor ? 'Retry save' : 'Retry create'}
            />
          </div>
        </form>
      </div>
    </div>
  );
}

export function MonitorFormModal({
  open,
  initialMonitor,
  triggerOrigin,
  onClose,
  onSave,
}: MonitorFormModalProps) {
  if (!open) return null;
  return (
    <MonitorFormDialog
      key={initialMonitor?.id ?? 'new'}
      initialMonitor={initialMonitor}
      triggerOrigin={triggerOrigin}
      onClose={onClose}
      onSave={onSave}
    />
  );
}
