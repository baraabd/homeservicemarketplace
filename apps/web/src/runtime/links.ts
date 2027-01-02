// The selector and session restore must not load the server CommonJS barrel,
// including when Vite auto-discovers an older generated config.
import { notificationRoute } from '../../../../packages/contracts/src/notification-route';
import type { PluginListenerHandle } from '@capacitor/core';
import { invitationDestination } from '../lib/provider-invitation';
import { campaign } from '../lib/tracking/attribution';
import { getChoice } from '../lib/tracking/consent';
import { parseNeighborhoodRequest } from './neighborhood-route';

// A build may accept one legacy namespace or the unified set. No surface
// grants access to the underlying resource; routing and API guards still run.
function accepts(surface: unknown, target: 'seeker' | 'provider') {
  return surface === undefined || surface === '' || surface === 'unified' || surface === target;
}

export function installedRoute(raw: unknown, surface: unknown): string | null {
  const path = notificationRoute(raw);
  return path && accepts(surface, path.startsWith('/home/') ? 'seeker' : 'provider') ? path : null;
}

export function appLink(raw: string, origin: string, surface: unknown): string | null {
  if (!origin || !origin.startsWith('https://') || !raw.startsWith(origin + '/')) return null;
  // Match before URL normalization to reject encoded and relative segments.
  const path = raw.slice(origin.length);
  if (parseNeighborhoodRequest(path)) return accepts(surface, 'seeker') ? path : null;
  // Welcome messages link to a workspace root. Leave all authorization
  // and onboarding state decisions to the normal guarded route.
  if (path === '/home' || path === '/provider')
    return accepts(surface, path === '/home' ? 'seeker' : 'provider') ? path : null;
  const smart = /^\/r\/(customer|provider)\/[a-z0-9][a-z0-9-]{1,62}(?=\?|$)/u.exec(path);
  if (smart) {
    const expected = smart[1] === 'provider' ? 'provider' : 'seeker';
    if (!accepts(surface, expected)) return null;
    const invitation = invitationDestination(smart[0], new URL(raw).search);
    if (invitation) return invitation;
    // Do not hand arbitrary query values or fragments to the app router.
    const tags = campaign(new URL(raw).searchParams, getChoice().marketing);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(tags))
      query.set(key.endsWith('clid') ? key : 'utm_' + key, value);
    return smart[0] + (query.size ? '?' + query.toString() : '');
  }
  return installedRoute(path, surface);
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
