/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkOnly } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope;

self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Always fetch live API, public status pages, and Supabase auth/data from the network.
registerRoute(
  ({ url }) =>
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/status/') ||
    url.hostname.endsWith('.supabase.co'),
  new NetworkOnly(),
);

// Preserve SPA navigation fallback for app routes without intercepting /api/* or /status/*.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api\//, /^\/status\//],
  }),
);

interface PushMessagePayload {
  title?: unknown;
  body?: unknown;
  url?: unknown;
  tag?: unknown;
}

function sanitizeNotificationUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/dashboard';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/dashboard';
  }
  try {
    const resolved = new URL(trimmed, self.location.origin);
    if (resolved.origin !== self.location.origin) return '/dashboard';
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/dashboard';
  }
}

self.addEventListener('push', (event) => {
  let title = 'PingJar alert';
  let body = 'Check your monitors for details.';
  let url = '/dashboard';
  let tag = 'pingjar-alert';

  if (event.data) {
    try {
      const parsed = event.data.json() as PushMessagePayload;
      if (typeof parsed.title === 'string' && parsed.title.trim()) {
        title = parsed.title.trim().slice(0, 80);
      }
      if (typeof parsed.body === 'string' && parsed.body.trim()) {
        body = parsed.body.trim().slice(0, 200);
      }
      if (typeof parsed.tag === 'string' && parsed.tag.trim()) {
        tag = parsed.tag.trim().slice(0, 80);
      }
      url = sanitizeNotificationUrl(parsed.url);
    } catch {
      const fallback = event.data.text().trim();
      if (fallback) {
        body = fallback.slice(0, 200);
      }
    }
  }

  const notificationOptions: NotificationOptions & { renotify?: boolean } = {
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag,
    renotify: true,
    data: { url },
  };

  event.waitUntil(self.registration.showNotification(title, notificationOptions));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = sanitizeNotificationUrl(
    (event.notification.data as { url?: unknown } | undefined)?.url,
  );
  const parsedTarget = new URL(targetPath, self.location.origin);
  const targetUrl =
    parsedTarget.origin === self.location.origin
      ? parsedTarget.href
      : `${self.location.origin}/dashboard`;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          await client.focus();
          if ('navigate' in client && client.url !== targetUrl) {
            await client.navigate(targetUrl);
          }
          return;
        }
      }

      await self.clients.openWindow(targetUrl);
    })(),
  );
});
