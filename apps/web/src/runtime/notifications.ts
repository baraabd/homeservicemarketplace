import type { PushChannel, PushRegistration, PushStatus } from '@homeservicemarketplace/contracts';
import type { PluginListenerHandle } from '@capacitor/core';
import { api } from '../lib/api';
import { authRequestScope, isLocallySignedOut } from '../lib/auth-session-boundary';
import { runtimeEnvironment } from './environment';

const RESOURCE = '/v1/me/push';

export function pushChannel(): PushChannel | null {
  switch (runtimeEnvironment) {
    case 'mobile-ios':
      return 'apns';
    case 'mobile-android':
      // A server can support FCM while an unsigned local build lacks Firebase.
      return import.meta.env.VITE_NATIVE_FCM === 'true' ? 'fcm' : null;
    case 'web':
      return 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator
        ? 'web'
        : null;
    default:
      return null;
  }
}

export async function pushStatus(signal: AbortSignal) {
  const channel = pushChannel();
  if (!channel) return null;
  const { data } = await api.get<PushStatus>(RESOURCE, { params: { channel }, signal });
  return data;
}

export class PushPermissionDenied extends Error {}

// A native prompt may outlive the account which opened it. Like an API retry,
// the operation must not continue under a different signed-in identity.
function bindSession(signal: AbortSignal) {
  const owner = authRequestScope();
  const check = () => {
    signal.throwIfAborted();
    if (owner !== authRequestScope() || isLocallySignedOut()) throw new Error('Session changed');
  };
  check();
  return check;
}

function nativeSurface(): PushRegistration['surface'] {
  switch (import.meta.env.VITE_APP_SURFACE) {
    case 'unified':
      return 'both';
    case 'seeker':
    case 'provider':
      return import.meta.env.VITE_APP_SURFACE;
    default:
      throw new Error('Unrecognized mobile surface');
  }
}

// Upgrading the original customer package preserves an existing opt-in.
// Never ask for permission, obtain a token or create a registration on launch.
export async function upgradeCustomerPush(signal: AbortSignal) {
  const channel = pushChannel();
  if (import.meta.env.VITE_APP_SURFACE !== 'unified' || !channel || channel === 'web') return;
  const current = bindSession(signal);
  const { PushNotifications } = await import('@capacitor/push-notifications');
  if ((await PushNotifications.checkPermissions()).receive !== 'granted') return;
  current();
  await api.post(RESOURCE + '/unified', { channel }, { signal });
}

async function subscribeBrowser(applicationServerKey: string | undefined) {
  if (!applicationServerKey) throw new Error('Missing application server key');
  // Permission requests must be triggered directly by a user gesture.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new PushPermissionDenied();
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration?.active) throw new Error('Service worker is not active');
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
  const keys = subscription.toJSON().keys;
  if (!keys?.auth || !keys.p256dh) throw new Error('Missing subscription keys');
  return { address: subscription.endpoint, auth: keys.auth, p256dh: keys.p256dh };
}

async function nativeAddress(current: () => void) {
  const { PushNotifications } = await import('@capacitor/push-notifications');
  current();
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== 'granted') throw new PushPermissionDenied();
  current();

  const handles: Promise<PluginListenerHandle>[] = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      handles.push(
        PushNotifications.addListener('registration', ({ value }) => resolve(value)),
        PushNotifications.addListener('registrationError', () =>
          reject(new Error('Push registration failed')),
        ),
      );
      timeout = setTimeout(() => reject(new Error('Push registration timed out')), 15_000);
      void Promise.all(handles)
        .then(() => {
          current();
          return PushNotifications.register();
        })
        .catch(reject);
    });
  } finally {
    clearTimeout(timeout);
    for (const handle of handles) void handle.then((h) => h.remove()).catch(() => undefined);
  }
}

export async function enablePush(status: PushStatus, language: 'ar' | 'en', signal: AbortSignal) {
  const channel = pushChannel();
  if (!channel || !status.available) throw new Error('Push unavailable');
  const current = bindSession(signal);
  const device: PushRegistration =
    channel === 'web'
      ? {
          channel,
          language,
          surface: 'both',
          ...(await subscribeBrowser(status.applicationServerKey)),
        }
      : {
          channel,
          language,
          surface: nativeSurface(),
          address: await nativeAddress(current),
        };
  current();
  await api.post(RESOURCE, device, { signal });
}

export async function disablePush(signal: AbortSignal) {
  // Server-side revocation is authoritative even when OS permission has
  // already been withdrawn or the local token is no longer available.
  const current = bindSession(signal);
  await api.delete(RESOURCE, { signal });
  current();
  const channel = pushChannel();
  if (!channel) return;
  if (channel === 'web') {
    await navigator.serviceWorker
      .getRegistration('/')
      .then(async (registration) =>
        (await registration?.pushManager.getSubscription())?.unsubscribe(),
      )
      .catch(() => undefined);
  } else {
    await import('@capacitor/push-notifications')
      .then(({ PushNotifications }) => {
        current();
        return PushNotifications.unregister();
      })
      .catch(() => undefined);
  }
}
