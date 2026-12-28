import { useCallback, useEffect, useState } from 'react';

export type PushUiStatus =
  | 'loading'
  | 'unsupported'
  | 'unconfigured'
  | 'denied'
  | 'disabled'
  | 'enabled';

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64String.trim();
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function keysMatch(
  existingKey: ArrayBuffer | null | undefined,
  expectedKey: Uint8Array,
): boolean {
  if (!existingKey) return true;
  const existingBytes = new Uint8Array(existingKey);
  if (existingBytes.length !== expectedKey.length) return false;
  for (let i = 0; i < existingBytes.length; i += 1) {
    if (existingBytes[i] !== expectedKey[i]) return false;
  }
  return true;
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser';
  const ua = navigator.userAgent;
  const device = /iPhone/i.test(ua)
    ? 'iPhone'
    : /iPad/i.test(ua)
      ? 'iPad'
      : /Android/i.test(ua)
        ? 'Android'
        : /Macintosh/i.test(ua)
          ? 'Mac'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${device} · ${browser}`.slice(0, 80);
}

function isPushApiSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'PushManager' in window &&
    'serviceWorker' in navigator
  );
}

export function usePushNotifications(accessToken: string | undefined) {
  const vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() ?? '';
  const [status, setStatus] = useState<PushUiStatus>(() => {
    if (!isPushApiSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    if (!vapidPublicKey) return 'unconfigured';
    return 'loading';
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isPushApiSupported()) return;
    if (Notification.permission === 'denied') return;
    if (!vapidPublicKey) return;

    let cancelled = false;
    let expectedKey: Uint8Array<ArrayBuffer> | null = null;
    try {
      expectedKey = urlBase64ToUint8Array(vapidPublicKey);
    } catch {
      expectedKey = null;
    }

    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => (reg ? reg.pushManager.getSubscription() : null))
      .then((sub) => {
        if (cancelled) return;
        if (!sub) {
          setStatus('disabled');
          return;
        }
        if (expectedKey && !keysMatch(sub.options?.applicationServerKey, expectedKey)) {
          setStatus('disabled');
          return;
        }
        setStatus('enabled');
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('disabled');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [vapidPublicKey]);

  const enable = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    setError(null);
    if (!isPushApiSupported()) {
      setStatus('unsupported');
      return { ok: false, message: 'Push notifications are not supported in this browser.' };
    }
    if (!vapidPublicKey) {
      setStatus('unconfigured');
      return { ok: false, message: 'Push notifications are not configured yet.' };
    }
    if (!accessToken) {
      const message = 'Sign in again to enable phone push alerts.';
      setError(message);
      return { ok: false, message };
    }

    const permission = await Notification.requestPermission();
    if (permission === 'denied') {
      setStatus('denied');
      return { ok: false, message: 'Notifications are blocked in browser settings.' };
    }
    if (permission !== 'granted') {
      setStatus('disabled');
      return { ok: false, message: 'Notification permission was dismissed.' };
    }

    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      const message = 'Service worker is not ready yet. Reload the app and try again.';
      setError(message);
      setStatus('disabled');
      return { ok: false, message };
    }

    try {
      const expectedKey = urlBase64ToUint8Array(vapidPublicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (subscription && !keysMatch(subscription.options?.applicationServerKey, expectedKey)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKey,
        });
      }

      const jsonSub = subscription.toJSON();
      const response = await fetch('/api/push', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: 'subscribe',
          subscription: {
            endpoint: jsonSub.endpoint,
            keys: jsonSub.keys,
          },
          deviceLabel: detectDeviceLabel(),
        }),
      });

      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) {
        const message = data.error ?? 'Could not save push subscription.';
        setError(message);
        setStatus('disabled');
        return { ok: false, message };
      }

      setStatus('enabled');
      return { ok: true, message: 'Push notifications enabled on this device.' };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not enable push notifications.';
      setError(message);
      setStatus('disabled');
      return { ok: false, message };
    }
  }, [accessToken, vapidPublicKey]);

  const sendTest = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    setError(null);
    if (!accessToken) {
      const message = 'Sign in again to send a test alert.';
      setError(message);
      return { ok: false, message };
    }

    try {
      const response = await fetch('/api/push', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ action: 'test' }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        attempted?: number;
        sent?: number;
        failed?: number;
        pruned?: number;
        errorStatusCodes?: number[];
        error?: string;
      };
      if (!response.ok || !data.ok) {
        const codeHint =
          data.errorStatusCodes && data.errorStatusCodes.length > 0
            ? ` (HTTP ${data.errorStatusCodes.join(', ')})`
            : '';
        const message = `${data.error ?? 'Could not deliver test push notification.'}${codeHint}`;
        setError(message);
        return { ok: false, message };
      }

      const sent = data.sent ?? 0;
      const failed = data.failed ?? 0;
      const pruned = data.pruned ?? 0;
      const base = `Test push sent to ${sent} ${sent === 1 ? 'device' : 'devices'}.`;
      if (failed > 0) {
        const codeNote =
          data.errorStatusCodes && data.errorStatusCodes.length > 0
            ? ` — HTTP ${data.errorStatusCodes.join(', ')}`
            : '';
        const prunedNote = pruned > 0 ? `, ${pruned} expired removed` : '';
        return {
          ok: true,
          message: `${base} (${failed} failed${codeNote}${prunedNote})`,
        };
      }
      return { ok: true, message: base };
    } catch {
      const message = 'Could not reach /api/push.';
      setError(message);
      return { ok: false, message };
    }
  }, [accessToken]);

  const disable = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    setError(null);
    try {
      const registration = isPushApiSupported()
        ? await navigator.serviceWorker.getRegistration()
        : undefined;
      const subscription = registration ? await registration.pushManager.getSubscription() : null;

      if (subscription && accessToken) {
        const response = await fetch('/api/push', {
          method: 'DELETE',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          setError(data.error ?? 'Removed locally; server cleanup failed.');
        }
      }

      if (subscription) {
        await subscription.unsubscribe();
      }
      setStatus('disabled');
      return { ok: true, message: 'Push notifications disabled on this device.' };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not disable push notifications.';
      setError(message);
      return { ok: false, message };
    }
  }, [accessToken]);

  return {
    status,
    error,
    enable,
    sendTest,
    disable,
  };
}
