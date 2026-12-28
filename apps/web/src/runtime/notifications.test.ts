import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  disablePush,
  enablePush,
  pushChannel,
  PushPermissionDenied,
  pushStatus,
} from './notifications';

const mock = vi.hoisted(() => ({
  environment: 'web',
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
  remove: vi.fn(),
  registered: new Map<string, (token: { value: string }) => void>(),
  requestPermissions: vi.fn(),
  unregister: vi.fn(),
}));

vi.mock('./environment', () => ({
  get runtimeEnvironment() {
    return mock.environment;
  },
}));
vi.mock('../lib/api', () => ({ api: mock }));
vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    requestPermissions: mock.requestPermissions,
    unregister: mock.unregister,
    addListener: async (name: string, fn: (token: { value: string }) => void) => {
      mock.registered.set(name, fn);
      return {
        remove: async () => {
          mock.registered.delete(name);
          mock.remove();
        },
      };
    },
    register: async () => mock.registered.get('registration')?.({ value: 'new-device-token' }),
  },
}));

const status = { available: true, enabled: false, applicationServerKey: 'public-key' };
const signal = new AbortController().signal;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mock.environment = 'web';
});

describe('device alerts', () => {
  it('enrols only after explicit permission, using the active web worker', async () => {
    const requestPermission = vi.fn().mockResolvedValueOnce('denied').mockResolvedValue('granted');
    const unsubscribe = vi.fn();
    const subscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/xyz',
      toJSON: () => ({ keys: { auth: 'key', p256dh: 'public' } }),
      unsubscribe,
    };
    const pushManager = {
      subscribe: vi.fn().mockResolvedValue(subscription),
      getSubscription: async () => subscription,
    };
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { requestPermission });
    vi.stubGlobal('navigator', {
      serviceWorker: { getRegistration: async () => ({ active: true, pushManager }) },
    });
    mock.get.mockResolvedValue({ data: status });
    expect(await pushStatus(signal)).toEqual(status);
    expect(requestPermission).not.toHaveBeenCalled();
    await expect(enablePush(status, 'ar', signal)).rejects.toBeInstanceOf(PushPermissionDenied);
    expect(mock.post).not.toHaveBeenCalled();
    await enablePush(status, 'ar', signal);
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: 'public-key',
    });
    expect(mock.post).toHaveBeenCalledWith(
      '/v1/me/push',
      {
        channel: 'web',
        surface: 'both',
        language: 'ar',
        address: subscription.endpoint,
        auth: 'key',
        p256dh: 'public',
      },
      { signal },
    );
    await disablePush(signal);
    expect(mock.delete).toHaveBeenCalledWith('/v1/me/push', { signal });
    expect(unsubscribe).toHaveBeenCalled();
  });
  it.each([
    ['mobile-ios', 'apns'],
    ['mobile-android', 'fcm'],
  ])('routes %s tokens and removes registration listeners', async (environment, channel) => {
    mock.environment = environment;
    vi.stubEnv('VITE_APP_SURFACE', 'provider');
    vi.stubEnv('VITE_NATIVE_FCM', 'true');
    mock.requestPermissions.mockResolvedValue({ receive: 'granted' });
    expect(pushChannel()).toBe(channel);
    await enablePush(status, 'en', signal);
    expect(mock.post).toHaveBeenCalledWith(
      '/v1/me/push',
      { channel, language: 'en', surface: 'provider', address: 'new-device-token' },
      { signal },
    );
    expect(mock.remove).toHaveBeenCalledTimes(2);
    await disablePush(signal);
    expect(mock.unregister).toHaveBeenCalledTimes(1);
  });
  it('never accesses Firebase when the Android artifact lacks a matching client', async () => {
    mock.environment = 'mobile-android';
    vi.stubEnv('VITE_NATIVE_FCM', 'false');
    expect(await pushStatus(signal)).toBeNull();
    await expect(enablePush(status, 'ar', signal)).rejects.toThrow('Push unavailable');
    await disablePush(signal);
    expect(mock.requestPermissions).not.toHaveBeenCalled();
    expect(mock.unregister).not.toHaveBeenCalled();
  });
  it('does not silently use web permissions in an unknown container', async () => {
    mock.environment = 'native';
    expect(await pushStatus(signal)).toBeNull();
    expect(mock.get).not.toHaveBeenCalled();
  });
});
