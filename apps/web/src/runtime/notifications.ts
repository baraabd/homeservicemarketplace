import type { PushChannel, PushRegistration, PushStatus } from '@homeservicemarketplace/contracts';
import type { PluginListenerHandle } from '@capacitor/core';
import { api } from '../lib/api';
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

async function nativeAddress() {
  const { PushNotifications } = await import('@capacitor/push-notifications');
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== 'granted') throw new PushPermissionDenied();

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
        .then(() => PushNotifications.register())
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
          surface: import.meta.env.VITE_APP_SURFACE === 'provider' ? 'provider' : 'seeker',
          address: await nativeAddress(),
        };
  signal.throwIfAborted();
  await api.post(RESOURCE, device, { signal });
}

export async function disablePush(signal: AbortSignal) {
  // Server-side revocation is authoritative even when OS permission has
  // already been withdrawn or the local token is no longer available.
  await api.delete(RESOURCE, { signal });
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
      .then(({ PushNotifications }) => PushNotifications.unregister())
      .catch(() => undefined);
  }
}
