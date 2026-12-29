import { useEffect, useState, type FormEvent } from 'react';
import { ChevronDown, ShieldAlert, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import type { MonitorRecord } from '../lib/types';
import {
  monitorFormSchema,
  normalizeMonitorUrl,
  type MonitorFormValues,
} from '../lib/validation';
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
  const [url, setUrl] = useState(initialMonitor?.url ?? '');
  const [expectedStatus, setExpectedStatus] = useState(
    String(initialMonitor?.expected_status ?? 200),
  );
  const [expectedKeyword, setExpectedKeyword] = useState(initialMonitor?.expected_keyword ?? '');
  const [timeoutMs, setTimeoutMs] = useState(String(initialMonitor?.timeout_ms ?? 10000));
  const [isPublic, setIsPublic] = useState(initialMonitor?.is_public ?? false);
  const [showUrlPublicly, setShowUrlPublicly] = useState(
    initialMonitor?.show_url_publicly ?? false,
  );
  const [isPaused, setIsPaused] = useState(initialMonitor?.is_paused ?? false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savePhase, setSavePhase] = useState<MorphPhase>('idle');
  const [urlCheck, setUrlCheck] = useState<UrlCheckState>({ phase: 'idle', message: null });

  const hasCustomAdvanced =
    expectedStatus !== '200' ||
    expectedKeyword.trim().length > 0 ||
    timeoutMs !== '10000' ||
    showUrlPublicly ||
    isPaused;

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

    const normalized = normalizeMonitorUrl(url);
    if (!normalized) {
      setUrlCheck({ phase: 'error', message: 'Enter a website address first.' });
      return;
    }
    setUrl(normalized);

    setUrlCheck({ phase: 'loading', message: 'Checking URL safety…' });
    try {
      const response = await fetch('/api/monitors/check-url', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ url: normalized }),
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
          message: `Ready to monitor (${data.hostname}).`,
        });
      } else {
        setUrlCheck({
          phase: 'error',
          message: data.error ?? 'URL is not allowed.',
        });
      }
    } catch {
      setUrlCheck({ phase: 'error', message: 'Could not reach safety check right now.' });
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const normalizedUrl = normalizeMonitorUrl(url);
    if (normalizedUrl !== url) {
      setUrl(normalizedUrl);
    }

    const parsed = monitorFormSchema.safeParse({
      name,
      url: normalizedUrl,
      expected_status: expectedStatus,
      expected_keyword: expectedKeyword,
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
      className="pj-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-backdrop)] px-4 py-6"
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
              {initialMonitor ? 'Edit monitor' : 'Add monitor'}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Enter any website or API URL. We&apos;ll add https:// automatically if needed.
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
              placeholder="My website"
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
                idleLabel="Test URL"
                loadingLabel="Checking…"
                successLabel="URL OK"
                errorLabel="Blocked — retry"
                onClick={() => void handleCheckUrl()}
              />
            </div>
            <input
              id="mon-url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              maxLength={2048}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setUrlCheck({ phase: 'idle', message: null });
              }}
              placeholder="mysite.com"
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

          <div className="rounded-[5px] border border-line bg-canvas p-3.5">
            <ToggleSwitch
              id="mon-public"
              checked={isPublic}
              onChange={(next) => {
                setIsPublic(next);
                if (!next) setShowUrlPublicly(false);
              }}
              label="Show on public status page"
              description="Shares name, status, uptime bars, and response time on your /status page."
            />
          </div>

          {/* Collapsible Advanced options */}
          <div className="rounded-[5px] border border-line bg-surface">
            <button
              type="button"
              aria-expanded={advancedOpen}
              aria-controls="mon-advanced-panel"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:bg-canvas"
            >
              <span className="inline-flex items-center gap-2">
                Advanced options
                {hasCustomAdvanced && !advancedOpen && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-ink"
                    aria-label="Customized"
                    title="Customized"
                  />
                )}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-ink-muted transition-transform duration-200 ${
                  advancedOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {advancedOpen && (
              <div
                id="mon-advanced-panel"
                className="pj-fade-in space-y-4 border-t border-line bg-canvas/50 p-3.5"
              >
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
                      className="mt-1.5 w-full rounded-[5px] border border-line bg-surface px-3 py-2 font-mono text-sm text-ink tabular-nums transition-colors focus:border-ink focus:outline-none"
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
                      className="mt-1.5 w-full rounded-[5px] border border-line bg-surface px-3 py-2 font-mono text-sm text-ink tabular-nums transition-colors focus:border-ink focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="mon-keyword" className="block text-xs font-medium text-ink">
                    Text that must appear (optional)
                  </label>
                  <input
                    id="mon-keyword"
                    type="text"
                    maxLength={100}
                    value={expectedKeyword}
                    onChange={(e) => setExpectedKeyword(e.target.value)}
                    placeholder="ok"
                    className="mt-1.5 w-full rounded-[5px] border border-line bg-surface px-3 py-2 font-mono text-xs text-ink transition-colors focus:border-ink focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Checks the first 64 KB of the response (case-insensitive), e.g.{' '}
                    <code className="font-mono text-ink">ok</code> for JSON health endpoints.
                  </p>
                </div>

                {isPublic && (
                  <div className="border-t border-line pt-3">
                    <ToggleSwitch
                      id="mon-show-host"
                      checked={showUrlPublicly}
                      onChange={setShowUrlPublicly}
                      label="Show domain only (hide page path)"
                      description="Hide the rest of the URL so only the domain appears on your public status page."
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
                      description="Temporarily stop checking without opening or closing incidents."
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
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
              idleLabel={initialMonitor ? 'Save changes' : 'Add monitor'}
              loadingLabel="Saving…"
              successLabel="Saved"
              errorLabel={initialMonitor ? 'Retry save' : 'Retry'}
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
