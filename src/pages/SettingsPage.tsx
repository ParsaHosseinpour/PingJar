import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../hooks/useAuth';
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
  const navigate = useNavigate();

  // Status page state
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isEnabled, setIsEnabled] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [savingPage, setSavingPage] = useState(false);

  // Alert channels state
  const [channels, setChannels] = useState<AlertChannelRecord[]>([]);
  const [editingChannelId, setEditingChannelId] = useState<number | null>(null);
  const [channelName, setChannelName] = useState('');
  const [channelType, setChannelType] = useState<AlertChannelType>('discord');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [channelEnabled, setChannelEnabled] = useState(true);
  const [channelMsg, setChannelMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [savingChannel, setSavingChannel] = useState(false);
  const [testingKey, setTestingKey] = useState<string | null>(null);

  // Danger zone state
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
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

    setSavingPage(true);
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
    setSavingPage(false);

    if (error) {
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
    setStatusMessage({ kind: 'ok', text: 'Status page settings saved.' });
  };

  const resetChannelForm = () => {
    setEditingChannelId(null);
    setChannelName('');
    setChannelType('discord');
    setWebhookUrl('');
    setChannelEnabled(true);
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

    setSavingChannel(true);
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
    setSavingChannel(false);

    if (result.error) {
      setChannelMsg({ kind: 'err', text: result.error.message });
      return;
    }

    resetChannelForm();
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

    setTestingKey(key);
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
        setChannelMsg({
          kind: 'ok',
          text: `Test ping delivered (HTTP ${data.statusCode ?? 200}).`,
        });
      } else {
        setChannelMsg({
          kind: 'err',
          text: data.error ?? 'Test ping failed.',
        });
      }
      if ('channelId' in payload) {
        await loadSettings();
      }
    } catch {
      setChannelMsg({ kind: 'err', text: 'Could not reach /api/webhooks/test.' });
    } finally {
      setTestingKey(null);
    }
  };

  const handleDeleteChannel = async (channel: AlertChannelRecord) => {
    if (!supabase) return;
    if (!window.confirm(`Delete alert channel "${channel.name}"?`)) return;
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
    setDeletingAccount(true);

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
      await signOut();
      navigate('/', { replace: true });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Account deletion failed.');
      setDeletingAccount(false);
    }
  };

  return (
    <AppShell>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings &amp; alerts</h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          Configure your shareable status page, webhook alert channels, and account.
        </p>
      </div>

      {loading ? (
        <p className="py-12 text-center font-mono text-sm text-ink-muted">Loading settings...</p>
      ) : (
        <div className="mt-6 space-y-6">
          {/* Status page settings */}
          <section className="jar-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
              <div>
                <h2 className="text-lg font-bold">Public status page</h2>
                <p className="text-xs text-ink-muted">
                  One shareable URL showing only monitors marked public. Emails, user IDs, and
                  webhooks are never exposed.
                </p>
              </div>
              {slug && isEnabled && (
                <Link
                  to={`/status/${slug}`}
                  className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-up underline underline-offset-2"
                >
                  /status/{slug}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>

            {statusMessage && (
              <div
                role={statusMessage.kind === 'err' ? 'alert' : 'status'}
                className={`mt-4 rounded-lg border-[1.5px] px-3 py-2 text-sm ${
                  statusMessage.kind === 'err'
                    ? 'border-down bg-down-tint text-down'
                    : 'border-up bg-up-tint text-up'
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveStatusPage(e)} className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="sp-slug" className="block text-sm font-semibold">
                    URL slug
                  </label>
                  <div className="mt-1 flex items-center rounded-lg border-[1.5px] border-ink bg-canvas">
                    <span className="border-r border-line px-2.5 py-2 font-mono text-xs text-ink-muted">
                      /status/
                    </span>
                    <input
                      id="sp-slug"
                      type="text"
                      required
                      maxLength={48}
                      value={slug}
                      onChange={(e) => setSlug(e.target.value.toLowerCase())}
                      placeholder="my-apps"
                      className="w-full rounded-r-lg bg-transparent px-2.5 py-2 font-mono text-xs focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="sp-title" className="block text-sm font-semibold">
                    Page title
                  </label>
                  <input
                    id="sp-title"
                    type="text"
                    required
                    maxLength={80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Acme Service Status"
                    className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="sp-desc" className="block text-sm font-semibold">
                  Short description
                </label>
                <input
                  id="sp-desc"
                  type="text"
                  maxLength={240}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Live uptime for our web app and API."
                  className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={isEnabled}
                  onChange={(e) => setIsEnabled(e.target.checked)}
                  className="h-4 w-4 accent-ink"
                />
                <span>Enable public status page</span>
              </label>

              <button
                type="submit"
                disabled={savingPage}
                className="jar-button bg-ink px-4 py-2 text-sm text-surface disabled:opacity-60"
              >
                {savingPage ? 'Saving...' : 'Save status page'}
              </button>
            </form>
          </section>

          {/* Alert channels */}
          <section className="jar-card p-6">
            <div className="border-b border-line pb-3">
              <h2 className="text-lg font-bold">Webhook alert channels</h2>
              <p className="text-xs text-ink-muted">
                Sent on confirmed down and recovery. Validated with the same strict SSRF guard (0
                redirects, ports 80/443 only).
              </p>
            </div>

            {channelMsg && (
              <div
                role={channelMsg.kind === 'err' ? 'alert' : 'status'}
                className={`mt-4 rounded-lg border-[1.5px] px-3 py-2 text-sm ${
                  channelMsg.kind === 'err'
                    ? 'border-down bg-down-tint text-down'
                    : 'border-up bg-up-tint text-up'
                }`}
              >
                {channelMsg.text}
              </div>
            )}

            {channels.length > 0 && (
              <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-canvas/50">
                {channels.map((ch) => (
                  <li
                    key={ch.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="font-semibold">{ch.name}</strong>
                        <span className="rounded-full border border-line bg-sunken px-2 py-0.5 font-mono text-[10px] text-ink-muted">
                          {CHANNEL_TYPE_LABELS[ch.channel_type]}
                        </span>
                        {!ch.is_enabled && (
                          <span className="font-mono text-[10px] text-ink-muted">(disabled)</span>
                        )}
                      </div>
                      <p className="truncate font-mono text-xs text-ink-muted">
                        {maskWebhookUrl(ch.webhook_url)}
                      </p>
                      {ch.last_error && (
                        <p className="mt-0.5 font-mono text-[11px] text-down">
                          Last error: {ch.last_error}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={testingKey === `ch-${ch.id}`}
                        onClick={() => void handleTestWebhook(`ch-${ch.id}`, { channelId: ch.id })}
                        className="jar-button bg-surface px-2.5 py-1 text-xs text-ink disabled:opacity-50"
                      >
                        <Send className="h-3 w-3" aria-hidden="true" />
                        {testingKey === `ch-${ch.id}` ? 'Sending...' : 'Send test'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingChannelId(ch.id);
                          setChannelName(ch.name);
                          setChannelType(ch.channel_type);
                          setWebhookUrl(ch.webhook_url);
                          setChannelEnabled(ch.is_enabled);
                        }}
                        aria-label={`Edit ${ch.name}`}
                        className="rounded-lg border border-line bg-canvas p-1.5 text-ink hover:border-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteChannel(ch)}
                        aria-label={`Delete ${ch.name}`}
                        className="rounded-lg border border-line bg-canvas p-1.5 text-down hover:border-down hover:bg-down-tint"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form
              onSubmit={(e) => void handleSaveChannel(e)}
              className="mt-5 space-y-4 rounded-lg border border-line bg-sunken/40 p-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">
                  {editingChannelId ? 'Edit alert channel' : 'Add alert channel'}
                </h3>
                {editingChannelId && (
                  <button
                    type="button"
                    onClick={resetChannelForm}
                    className="text-xs font-medium text-ink-muted underline"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="ch-name" className="block text-xs font-semibold">
                    Label
                  </label>
                  <input
                    id="ch-name"
                    type="text"
                    required
                    maxLength={60}
                    value={channelName}
                    onChange={(e) => setChannelName(e.target.value)}
                    placeholder="Ops Discord"
                    className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-1.5 text-sm focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="ch-type" className="block text-xs font-semibold">
                    Format
                  </label>
                  <select
                    id="ch-type"
                    value={channelType}
                    onChange={(e) => setChannelType(e.target.value as AlertChannelType)}
                    className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-1.5 text-sm focus:outline-none"
                  >
                    <option value="discord">Discord webhook</option>
                    <option value="slack">Slack webhook</option>
                    <option value="webhook">Generic JSON</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ch-url" className="block text-xs font-semibold">
                  Webhook URL
                </label>
                <input
                  id="ch-url"
                  type="url"
                  required
                  maxLength={2048}
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="mt-1 w-full rounded-lg border-[1.5px] border-ink bg-canvas px-3 py-1.5 font-mono text-xs focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={channelEnabled}
                  onChange={(e) => setChannelEnabled(e.target.checked)}
                  className="h-4 w-4 accent-ink"
                />
                <span>Enabled</span>
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={savingChannel}
                  className="jar-button bg-ink px-4 py-1.5 text-xs text-surface disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {savingChannel
                    ? 'Saving...'
                    : editingChannelId
                      ? 'Save channel'
                      : 'Add channel'}
                </button>
                <button
                  type="button"
                  disabled={!webhookUrl.trim() || testingKey === 'draft'}
                  onClick={() =>
                    void handleTestWebhook('draft', {
                      channelType,
                      webhookUrl,
                      name: channelName.trim() || 'Test webhook',
                    })
                  }
                  className="jar-button bg-surface px-3.5 py-1.5 text-xs text-ink disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  {testingKey === 'draft' ? 'Sending...' : 'Send test'}
                </button>
              </div>
            </form>
          </section>

          {/* Danger zone */}
          <section className="rounded-xl border-[1.5px] border-down bg-down-tint/40 p-6">
            <h2 className="text-lg font-bold text-down">Danger zone</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Permanently delete your account, status page, monitors, check history, rollups,
              incidents, and alert channels. This cannot be undone.
            </p>

            {deleteError && (
              <div
                role="alert"
                className="mt-3 rounded-lg border-[1.5px] border-down bg-surface px-3 py-2 text-sm text-down"
              >
                {deleteError}
              </div>
            )}

            <form
              onSubmit={(e) => void handleDeleteAccount(e)}
              className="mt-4 flex flex-wrap items-end gap-3"
            >
              <div>
                <label htmlFor="delete-confirm" className="block text-xs font-semibold text-ink">
                  Type <code className="font-mono">DELETE</code> to confirm
                </label>
                <input
                  id="delete-confirm"
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder="DELETE"
                  className="mt-1 w-48 rounded-lg border-[1.5px] border-down bg-surface px-3 py-2 font-mono text-sm focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={deleteConfirm !== 'DELETE' || deletingAccount}
                className="jar-button bg-down px-4 py-2 text-sm text-surface disabled:opacity-50"
              >
                {deletingAccount ? 'Deleting...' : 'Delete account'}
              </button>
            </form>
          </section>
        </div>
      )}
    </AppShell>
  );
}
