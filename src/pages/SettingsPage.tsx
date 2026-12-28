import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Copy,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  Send,
  Smartphone,
  X,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { HoldConfirmButton } from '../components/HoldConfirmButton';
import { MorphButton, type MorphPhase } from '../components/MorphButton';
import { SettingsSkeleton } from '../components/Skeleton';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { useAuth } from '../hooks/useAuth';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { supabase } from '../lib/supabase';
import type { AlertChannelRecord, AlertChannelType, StatusPageRecord } from '../lib/types';
import { maskWebhookUrl } from '../lib/uptime';
import { alertChannelFormSchema, statusPageFormSchema } from '../lib/validation';

const CHANNEL_TYPE_LABELS: Record<AlertChannelType, string> = {
  discord: 'Discord',
  slack: 'Slack',
  webhook: 'Generic JSON',
};

export function SettingsPage() {
  const { user, session, signOut } = useAuth();
  const { canInstall, isInstalled, promptInstall, dismiss: dismissInstall } = useInstallPrompt();
  const push = usePushNotifications(session?.access_token);
  const navigate = useNavigate();

  // Push notifications feedback
  const [pushEnablePhase, setPushEnablePhase] = useState<MorphPhase>('idle');
  const [pushTestPhase, setPushTestPhase] = useState<MorphPhase>('idle');
  const [pushDisableBusy, setPushDisableBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Status page state
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isEnabled, setIsEnabled] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [pageSavePhase, setPageSavePhase] = useState<MorphPhase>('idle');
  const [copiedKey, setCopiedKey] = useState<'url' | 'badge' | null>(null);

  // Alert channels state
  const [channels, setChannels] = useState<AlertChannelRecord[]>([]);
  const [editingChannelId, setEditingChannelId] = useState<number | null>(null);
  const [channelName, setChannelName] = useState('');
  const [channelType, setChannelType] = useState<AlertChannelType>('discord');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [channelEnabled, setChannelEnabled] = useState(true);
  const [channelMsg, setChannelMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [channelSavePhase, setChannelSavePhase] = useState<MorphPhase>('idle');
  const [testState, setTestState] = useState<{ key: string; phase: MorphPhase }>({
    key: '',
    phase: 'idle',
  });

  // Danger zone state
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deletePhase, setDeletePhase] = useState<MorphPhase>('idle');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);

  const fetchSettings = useCallback(async () => {
    if (!supabase || !user) return null;
    const [pageRes, channelsRes] = await Promise.all([
      supabase.from('status_pages').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('alert_channels').select('*').order('created_at', { ascending: false }),
    ]);
    return { pageRes, channelsRes };
  }, [user]);

  const applySettings = useCallback(
    (payload: NonNullable<Awaited<ReturnType<typeof fetchSettings>>>) => {
      if (!payload.pageRes.error && payload.pageRes.data) {
        const page = payload.pageRes.data as StatusPageRecord;
        setSlug(page.slug);
        setTitle(page.title);
        setDescription(page.description);
        setIsEnabled(page.is_enabled);
      }
      if (!payload.channelsRes.error) {
        setChannels((payload.channelsRes.data ?? []) as AlertChannelRecord[]);
      }
      setLoading(false);
    },
    [],
  );

  const loadSettings = useCallback(async () => {
    const payload = await fetchSettings();
    if (payload) applySettings(payload);
  }, [fetchSettings, applySettings]);

  useEffect(() => {
    let cancelled = false;
    void fetchSettings().then((payload) => {
      if (!cancelled && payload) applySettings(payload);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchSettings, applySettings]);

  const handleSaveStatusPage = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase || !user) return;
    setStatusMessage(null);

    const parsed = statusPageFormSchema.safeParse({
      slug,
      title,
      description,
      is_enabled: isEnabled,
    });
    if (!parsed.success) {
      setStatusMessage({
        kind: 'err',
        text: parsed.error.issues[0]?.message ?? 'Invalid status page settings.',
      });
      return;
    }

    setPageSavePhase('loading');
    const { error } = await supabase.from('status_pages').upsert(
      {
        user_id: user.id,
        slug: parsed.data.slug,
        title: parsed.data.title,
        description: parsed.data.description,
        is_enabled: parsed.data.is_enabled,
      },
      { onConflict: 'user_id' },
    );

    if (error) {
      setPageSavePhase('error');
      setStatusMessage({
        kind: 'err',
        text:
          error.code === '23505'
            ? 'That slug is already taken. Try a different one.'
            : error.message,
      });
      return;
    }
    setSlug(parsed.data.slug);
    setPageSavePhase('success');
    setStatusMessage({ kind: 'ok', text: 'Status page settings saved.' });
  };

  const handleCopyShare = async (kind: 'url' | 'badge') => {
    if (!slug || !isEnabled) return;
    const origin = window.location.origin;
    const statusUrl = `${origin}/status/${slug}`;
    const safeAlt = title.trim().replace(/[[\]]/g, '') || 'PingJar';
    const text =
      kind === 'url'
        ? statusUrl
        : `[![${safeAlt} status](${origin}/api/badge/${slug})](${statusUrl})`;

    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === kind ? null : prev));
      }, 2000);
    } catch {
      setStatusMessage({
        kind: 'err',
        text: 'Clipboard access was blocked. Copy the link manually from your status page.',
      });
    }
  };

  const resetChannelForm = () => {
    setEditingChannelId(null);
    setChannelName('');
    setChannelType('discord');
    setWebhookUrl('');
    setChannelEnabled(true);
    setChannelSavePhase('idle');
  };

  const handleSaveChannel = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase || !user) return;
    setChannelMsg(null);

    const parsed = alertChannelFormSchema.safeParse({
      name: channelName,
      channel_type: channelType,
      webhook_url: webhookUrl,
      is_enabled: channelEnabled,
    });
    if (!parsed.success) {
      setChannelMsg({
        kind: 'err',
        text: parsed.error.issues[0]?.message ?? 'Invalid webhook settings.',
      });
      return;
    }

    setChannelSavePhase('loading');
    const result = editingChannelId
      ? await supabase
          .from('alert_channels')
          .update({
            name: parsed.data.name,
            channel_type: parsed.data.channel_type,
            webhook_url: parsed.data.webhook_url,
            is_enabled: parsed.data.is_enabled,
          })
          .eq('id', editingChannelId)
      : await supabase.from('alert_channels').insert({
          user_id: user.id,
          name: parsed.data.name,
          channel_type: parsed.data.channel_type,
          webhook_url: parsed.data.webhook_url,
          is_enabled: parsed.data.is_enabled,
        });

    if (result.error) {
      setChannelSavePhase('error');
      setChannelMsg({ kind: 'err', text: result.error.message });
      return;
    }

    resetChannelForm();
    setChannelSavePhase('success');
    setChannelMsg({ kind: 'ok', text: 'Alert channel saved.' });
    await loadSettings();
  };

  const handleTestWebhook = async (
    key: string,
    payload:
      | { channelId: number }
      | { channelType: AlertChannelType; webhookUrl: string; name?: string },
  ) => {
    if (!session?.access_token) {
      setChannelMsg({ kind: 'err', text: 'Sign in again to send a test alert.' });
      return;
    }

    setTestState({ key, phase: 'loading' });
    setChannelMsg(null);
    try {
      const response = await fetch('/api/webhooks/test', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        statusCode?: number | null;
        error?: string | null;
      };
      if (response.ok && data.ok) {
        setTestState({ key, phase: 'success' });
        setChannelMsg({
          kind: 'ok',
          text: `Test ping delivered (HTTP ${data.statusCode ?? 200}).`,
        });
      } else {
        setTestState({ key, phase: 'error' });
        setChannelMsg({
          kind: 'err',
          text: data.error ?? 'Test ping failed.',
        });
      }
      if ('channelId' in payload) {
        await loadSettings();
      }
    } catch {
      setTestState({ key, phase: 'error' });
      setChannelMsg({ kind: 'err', text: 'Could not reach /api/webhooks/test.' });
    }
  };

  const handleDeleteChannel = async (channel: AlertChannelRecord) => {
    if (!supabase) return;
    const { error } = await supabase.from('alert_channels').delete().eq('id', channel.id);
    if (error) {
      setChannelMsg({ kind: 'err', text: error.message });
      return;
    }
    if (editingChannelId === channel.id) resetChannelForm();
    await loadSettings();
  };

  const handleDeleteAccount = async (event: FormEvent) => {
    event.preventDefault();
    if (!session?.access_token || deleteConfirm !== 'DELETE') return;
    setDeleteError(null);
    setDeletePhase('loading');

    try {
      const response = await fetch('/api/account', {
        method: 'DELETE',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error ?? 'Could not delete account.');
      }
      setDeletePhase('success');
      await signOut();
      navigate('/', { replace: true });
    } catch (err) {
      setDeletePhase('error');
      setDeleteError(err instanceof Error ? err.message : 'Account deletion failed.');
    }
  };

  return (
    <AppShell>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings &amp; alerts</h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          Configure your shareable status page, webhook alert channels, and account.
        </p>
      </div>

      {loading ? (
        <SettingsSkeleton />
      ) : (
        <div className="pj-fade-in mt-6 space-y-5">
          {/* Status page settings */}
          <section className="jar-card min-w-0 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink">Public status page</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  One shareable URL showing only monitors marked public. Emails, user IDs, and
                  webhooks are never exposed.
                </p>
              </div>
              {slug && isEnabled && (
                <Link
                  to={`/status/${slug}`}
                  className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-medium text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
                >
                  /status/{slug}
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              )}
            </div>

            {statusMessage && (
              <div
                role={statusMessage.kind === 'err' ? 'alert' : 'status'}
                className={`mt-4 rounded-[5px] border px-3 py-2 text-xs ${
                  statusMessage.kind === 'err'
                    ? 'border-down/40 bg-down-tint text-down-ink'
                    : 'border-line bg-sunken text-ink'
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveStatusPage(e)} className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="sp-slug" className="block text-xs font-medium text-ink">
                    URL slug
                  </label>
                  <div className="mt-1.5 flex min-w-0 items-center rounded-[5px] border border-line bg-canvas focus-within:border-ink focus-within:bg-surface">
                    <span className="shrink-0 border-r border-line px-2.5 py-2 font-mono text-xs text-ink-muted">
                      /status/
                    </span>
                    <input
                      id="sp-slug"
                      type="text"
                      required
                      maxLength={48}
                      value={slug}
                      onChange={(e) => {
                        setSlug(e.target.value.toLowerCase());
                        setPageSavePhase('idle');
                      }}
                      placeholder="my-apps"
                      className="min-w-0 flex-1 rounded-r-[5px] bg-transparent px-2.5 py-2 font-mono text-xs text-ink focus:outline-none"
                    />
                  </div>
                </div>
                <div className="min-w-0">
                  <label htmlFor="sp-title" className="block text-xs font-medium text-ink">
                    Page title
                  </label>
                  <input
                    id="sp-title"
                    type="text"
                    required
                    maxLength={80}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setPageSavePhase('idle');
                    }}
                    placeholder="Acme Service Status"
                    className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 text-sm text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="sp-desc" className="block text-xs font-medium text-ink">
                  Short description
                </label>
                <input
                  id="sp-desc"
                  type="text"
                  maxLength={240}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setPageSavePhase('idle');
                  }}
                  placeholder="Live uptime for our web app and API."
                  className="mt-1.5 w-full rounded-[5px] border border-line bg-canvas px-3 py-2 text-sm text-ink transition-colors focus:border-ink focus:bg-surface focus:outline-none"
                />
              </div>

              <div className="rounded-[5px] border border-line bg-canvas p-3.5">
                <ToggleSwitch
                  id="sp-enabled"
                  checked={isEnabled}
                  onChange={(next) => {
                    setIsEnabled(next);
                    setPageSavePhase('idle');
                  }}
                  label="Enable public status page"
                  description="When disabled, /status/:slug returns 404 with noindex headers."
                />
              </div>

              <MorphButton
                type="submit"
                phase={pageSavePhase}
                idleLabel="Save status page"
                loadingLabel="Saving…"
                successLabel="Saved"
              />
            </form>

            {slug && isEnabled && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink">Share &amp; README badge</p>
                  <p className="mt-0.5 text-[11px] text-ink-muted">
                    Link your live status page or embed an SVG badge in your README.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyShare('url')}
                    className="jar-btn jar-btn-surface px-3 py-1.5 text-xs"
                  >
                    {copiedKey === 'url' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-up-ink" aria-hidden="true" />
                        Copied URL
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy status URL
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyShare('badge')}
                    className="jar-btn jar-btn-surface px-3 py-1.5 text-xs"
                  >
                    {copiedKey === 'badge' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-up-ink" aria-hidden="true" />
                        Copied badge
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Copy Markdown badge
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Alert channels */}
          <section className="jar-card min-w-0 p-5 sm:p-6">
            <div className="border-b border-line pb-3.5">
              <h2 className="text-base font-semibold text-ink">Webhook alert channels</h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                Sent on confirmed down and recovery. Guarded by the same SSRF rules (0 redirects,
                ports 80/443 only).
              </p>
            </div>

            {channelMsg && (
              <div
                role={channelMsg.kind === 'err' ? 'alert' : 'status'}
                className={`mt-4 rounded-[5px] border px-3 py-2 text-xs ${
                  channelMsg.kind === 'err'
                    ? 'border-down/40 bg-down-tint text-down-ink'
                    : 'border-line bg-sunken text-ink'
                }`}
              >
                {channelMsg.text}
              </div>
            )}

            {channels.length > 0 && (
              <ul className="mt-4 divide-y divide-line rounded-[5px] border border-line bg-canvas">
                {channels.map((ch) => (
                  <li
                    key={ch.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="font-medium text-ink">{ch.name}</strong>
                        <span className="rounded-[4px] border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                          {CHANNEL_TYPE_LABELS[ch.channel_type]}
                        </span>
                        {!ch.is_enabled && (
                          <span className="font-mono text-[10px] text-ink-subtle">(disabled)</span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                        {maskWebhookUrl(ch.webhook_url)}
                      </p>
                      {ch.last_error && (
                        <p className="mt-0.5 break-words font-mono text-[11px] text-down-ink">
                          Last error: {ch.last_error}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <MorphButton
                        type="button"
                        variant="surface"
                        size="sm"
                        phase={testState.key === `ch-${ch.id}` ? testState.phase : 'idle'}
                        idleLabel="Send test"
                        loadingLabel="Sending…"
                        successLabel="Sent"
                        errorLabel="Failed"
                        icon={<Send className="h-3 w-3" aria-hidden="true" />}
                        onClick={() => void handleTestWebhook(`ch-${ch.id}`, { channelId: ch.id })}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setEditingChannelId(ch.id);
                          setChannelName(ch.name);
                          setChannelType(ch.channel_type);
                          setWebhookUrl(ch.webhook_url);
                          setChannelEnabled(ch.is_enabled);
                          setChannelSavePhase('idle');
                        }}
                        aria-label={`Edit ${ch.name}`}
                        className="jar-btn jar-btn-surface p-1.5"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <HoldConfirmButton
                        compact
                        label="Delete"
                        holdingLabel="Hold…"
                        ariaLabel={`Delete ${ch.name}`}
                        onConfirm={() => void handleDeleteChannel(ch)}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form
              onSubmit={(e) => void handleSaveChannel(e)}
              className="mt-5 space-y-4 rounded-[5px] border border-line bg-canvas p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">
                  {editingChannelId ? 'Edit alert channel' : 'Add alert channel'}
                </h3>
                {editingChannelId && (
                  <button
                    type="button"
                    onClick={resetChannelForm}
                    className="text-xs font-medium text-ink-muted underline underline-offset-2 hover:text-ink"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="ch-name" className="block text-xs font-medium text-ink">
                    Label
                  </label>
                  <input
                    id="ch-name"
                    type="text"
                    required
                    maxLength={60}
                    value={channelName}
                    onChange={(e) => {
                      setChannelName(e.target.value);
                      setChannelSavePhase('idle');
                    }}
                    placeholder="Ops Discord"
                    className="mt-1 w-full rounded-[5px] border border-line bg-surface px-3 py-1.5 text-sm text-ink focus:border-ink focus:outline-none"
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="ch-type" className="block text-xs font-medium text-ink">
                    Format
                  </label>
                  <select
                    id="ch-type"
                    value={channelType}
                    onChange={(e) => setChannelType(e.target.value as AlertChannelType)}
                    className="mt-1 w-full rounded-[5px] border border-line bg-surface px-3 py-1.5 text-sm text-ink focus:border-ink focus:outline-none"
                  >
                    <option value="discord">Discord webhook</option>
                    <option value="slack">Slack webhook</option>
                    <option value="webhook">Generic JSON</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ch-url" className="block text-xs font-medium text-ink">
                  Webhook URL
                </label>
                <input
                  id="ch-url"
                  type="url"
                  required
                  maxLength={2048}
                  value={webhookUrl}
                  onChange={(e) => {
                    setWebhookUrl(e.target.value);
                    setChannelSavePhase('idle');
                    if (testState.key === 'draft') setTestState({ key: '', phase: 'idle' });
                  }}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="mt-1 w-full rounded-[5px] border border-line bg-surface px-3 py-1.5 font-mono text-xs text-ink focus:border-ink focus:outline-none"
                />
              </div>

              <ToggleSwitch
                id="ch-enabled"
                checked={channelEnabled}
                onChange={setChannelEnabled}
                label="Enabled"
              />

              <div className="flex flex-wrap gap-2">
                <MorphButton
                  type="submit"
                  size="sm"
                  phase={channelSavePhase}
                  idleLabel={editingChannelId ? 'Save channel' : 'Add channel'}
                  loadingLabel="Saving…"
                  successLabel="Saved"
                  icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                />
                <MorphButton
                  type="button"
                  variant="surface"
                  size="sm"
                  disabled={!webhookUrl.trim()}
                  phase={testState.key === 'draft' ? testState.phase : 'idle'}
                  idleLabel="Send test"
                  loadingLabel="Sending…"
                  successLabel="Sent"
                  errorLabel="Failed"
                  icon={<Send className="h-3 w-3" aria-hidden="true" />}
                  onClick={() =>
                    void handleTestWebhook('draft', {
                      channelType,
                      webhookUrl,
                      name: channelName.trim() || 'Test webhook',
                    })
                  }
                />
              </div>
            </form>
          </section>

          {/* Phone push alerts */}
          <section className="jar-card min-w-0 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink">Phone push alerts</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Native browser notifications on confirmed outages and recovery. No extra apps or
                  webhooks required.
                </p>
              </div>
              {push.status === 'enabled' && (
                <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[4px] border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-up-ink">
                  <span className="h-1.5 w-1.5 rounded-full bg-up" aria-hidden="true" />
                  Active on this device
                </span>
              )}
            </div>

            {(pushMessage || push.error) && (
              <div
                role={pushMessage?.kind === 'err' || push.error ? 'alert' : 'status'}
                className={`mt-4 rounded-[5px] border px-3 py-2 text-xs ${
                  pushMessage?.kind === 'err' || push.error
                    ? 'border-down/40 bg-down-tint text-down-ink'
                    : 'border-line bg-sunken text-ink'
                }`}
              >
                {pushMessage?.text ?? push.error}
              </div>
            )}

            <div className="mt-4">
              {push.status === 'unsupported' ? (
                <p className="text-xs leading-relaxed text-ink-muted">
                  This browser does not support Web Push notifications here. On iPhone or iPad,
                  install PingJar to your Home Screen first (Share → Add to Home Screen), then open
                  it from there to enable alerts.
                </p>
              ) : push.status === 'unconfigured' ? (
                <p className="text-xs leading-relaxed text-ink-muted">
                  Push notifications aren&apos;t connected on this deployment yet.
                </p>
              ) : push.status === 'denied' ? (
                <div className="flex items-start gap-2.5 text-xs leading-relaxed text-ink-muted">
                  <BellOff className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                  <p>
                    Notifications are blocked for PingJar. Re-enable notifications in your browser
                    or device site settings, then reload this page.
                  </p>
                </div>
              ) : push.status === 'loading' ? (
                <p className="font-mono text-xs text-ink-subtle">Checking device status…</p>
              ) : push.status === 'enabled' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <MorphButton
                    type="button"
                    variant="surface"
                    size="sm"
                    phase={pushTestPhase}
                    idleLabel="Send test"
                    loadingLabel="Sending…"
                    successLabel="Sent"
                    errorLabel="Retry test"
                    icon={<Send className="h-3 w-3" aria-hidden="true" />}
                    onClick={() => {
                      setPushTestPhase('loading');
                      setPushMessage(null);
                      void push.sendTest().then((res) => {
                        setPushTestPhase(res.ok ? 'success' : 'error');
                        setPushMessage({ kind: res.ok ? 'ok' : 'err', text: res.message });
                      });
                    }}
                  />
                  <button
                    type="button"
                    disabled={pushDisableBusy}
                    onClick={() => {
                      setPushDisableBusy(true);
                      setPushMessage(null);
                      void push.disable().then((res) => {
                        setPushDisableBusy(false);
                        setPushEnablePhase('idle');
                        setPushTestPhase('idle');
                        if (res.message) {
                          setPushMessage({ kind: res.ok ? 'ok' : 'err', text: res.message });
                        }
                      });
                    }}
                    className="jar-btn jar-btn-surface px-3 py-1.5 text-xs disabled:opacity-50"
                  >
                    <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Disable
                  </button>
                </div>
              ) : (
                <MorphButton
                  type="button"
                  size="sm"
                  phase={pushEnablePhase}
                  idleLabel="Enable push notifications"
                  loadingLabel="Enabling…"
                  successLabel="Enabled"
                  errorLabel="Try again"
                  icon={<Bell className="h-3.5 w-3.5" aria-hidden="true" />}
                  onClick={() => {
                    setPushEnablePhase('loading');
                    setPushMessage(null);
                    void push.enable().then((res) => {
                      setPushEnablePhase(res.ok ? 'success' : 'error');
                      if (res.message) {
                        setPushMessage({ kind: res.ok ? 'ok' : 'err', text: res.message });
                      }
                    });
                  }}
                />
              )}
            </div>
          </section>

          {/* Install app (hidden once installed in standalone mode) */}
          {!isInstalled && (
            <section className="jar-card px-5 py-4 sm:px-6">
              {canInstall ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold text-ink">Install app</h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Add PingJar to your home screen or dock for quick access. Live status always
                      loads from the network.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void promptInstall()}
                      className="jar-btn jar-btn-surface px-3 py-1.5 text-xs"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Install
                    </button>
                    <button
                      type="button"
                      onClick={dismissInstall}
                      aria-label="Dismiss install prompt"
                      className="rounded-[4px] p-1.5 text-ink-muted transition-colors hover:bg-sunken hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3">
                  <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                  <div className="min-w-0 space-y-1.5">
                    <h2 className="text-sm font-semibold text-ink">Install app</h2>
                    <p className="text-xs text-ink-muted">
                      Add PingJar to your home screen for quick access. Live status always loads
                      from the network.
                    </p>
                    <ul className="space-y-1 pt-0.5 text-xs text-ink-muted">
                      <li>
                        <strong className="font-medium text-ink">Android / Chrome:</strong> Tap the
                        3-dot menu (⋮) → Install app or Add to Home screen
                      </li>
                      <li>
                        <strong className="font-medium text-ink">iPhone / Safari:</strong> Tap Share
                        → Add to Home Screen
                      </li>
                    </ul>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Danger zone */}
          <section className="rounded-[6px] border border-down/35 bg-down-tint/50 p-5 sm:p-6">
            <h2 className="text-base font-semibold text-down-ink">Danger zone</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Permanently delete your account, status page, monitors, check history, rollups,
              incidents, and alert channels. This cannot be undone.
            </p>

            {deleteError && (
              <div
                role="alert"
                className="mt-3 rounded-[5px] border border-down/40 bg-surface px-3 py-2 text-xs text-down-ink"
              >
                {deleteError}
              </div>
            )}

            <form
              onSubmit={(e) => void handleDeleteAccount(e)}
              className="mt-4 flex flex-wrap items-end gap-3"
            >
              <div>
                <label htmlFor="delete-confirm" className="block text-xs font-medium text-ink">
                  Type <code className="font-mono">DELETE</code> to confirm
                </label>
                <input
                  id="delete-confirm"
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder="DELETE"
                  className="mt-1 w-44 rounded-[5px] border border-down/50 bg-surface px-3 py-2 font-mono text-sm text-ink focus:border-down focus:outline-none"
                />
              </div>
              <MorphButton
                type="submit"
                disabled={deleteConfirm !== 'DELETE'}
                phase={deletePhase}
                idleLabel="Delete account"
                loadingLabel="Deleting…"
                successLabel="Deleted"
                className="border-down bg-down text-surface hover:border-down-ink hover:bg-down-ink"
              />
            </form>
          </section>
        </div>
      )}
    </AppShell>
  );
}
