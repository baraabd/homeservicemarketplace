import { notificationRoute } from '@homeservicemarketplace/contracts';
import type { PluginListenerHandle } from '@capacitor/core';

export function installedRoute(raw: unknown, surface: unknown): string | null {
  const path = notificationRoute(raw);
  if (!path) return null;
  if (surface === 'seeker' && !path.startsWith('/home/')) return null;
  if (surface === 'provider' && !path.startsWith('/provider/')) return null;
  return path;
}

export function appLink(raw: string, origin: string, surface: unknown): string | null {
  if (!origin || !origin.startsWith('https://') || !raw.startsWith(origin + '/')) return null;
  // Match before URL normalization to reject encoded and relative segments.
  return installedRoute(raw.slice(origin.length), surface);
}

let coldStartConsumed = false;

export function subscribeToLinks(open: (path: string) => void) {
  let active = true;
  const handles: PluginListenerHandle[] = [];
  const track = (handle: PluginListenerHandle) => {
    if (active) handles.push(handle);
    else void handle.remove().catch(() => undefined);
  };
  const surface = import.meta.env.VITE_APP_SURFACE;
  const follow = (path: string | null) => {
    if (!active || !path) return;
    // A buffered tap or appUrlOpen may arrive before getLaunchUrl resolves.
    // Never replay the startup URL over a route already chosen by the user.
    coldStartConsumed = true;
    open(path);
  };
  const followLink = (url: string) =>
    follow(appLink(url, import.meta.env.VITE_CANONICAL_WEB_ORIGIN, surface));

  // Independent plugins: unavailable push must not break signed URL handling.
  void import('@capacitor/app')
    .then(async ({ App }) => {
      if (!active) return;
      track(await App.addListener('appUrlOpen', ({ url }) => followLink(url)));
      if (!active || coldStartConsumed) return;
      const launch = await App.getLaunchUrl();
      if (!active || coldStartConsumed) return;
      coldStartConsumed = true;
      if (launch?.url) followLink(launch.url);
    })
    .catch(() => undefined);

  void import('@capacitor/push-notifications')
    .then(async ({ PushNotifications }) => {
      if (!active) return;
      track(
        await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
          if (action.actionId !== 'tap') return;
          follow(installedRoute(action.notification.data?.path, surface));
        }),
      );
    })
    .catch(() => undefined);

  return () => {
    active = false;
    for (const handle of handles) void handle.remove().catch(() => undefined);
  };
}
