import { afterEach, describe, expect, it, vi } from 'vitest';
import { invalidateAuthRequests } from '../lib/auth-session-boundary';
import {
  disablePush,
  enablePush,
  pushChannel,
  PushPermissionDenied,
  pushStatus,
  upgradeCustomerPush,
} from './notifications';

const mock = vi.hoisted(() => ({
  environment: 'web',
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
  remove: vi.fn(),
  registered: new Map<string, (token: { value: string }) => void>(),
  requestPermissions: vi.fn(),
  checkPermissions: vi.fn(),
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
    checkPermissions: mock.checkPermissions,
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
    ['mobile-ios', 'apns', 'provider', 'provider'],
    ['mobile-android', 'fcm', 'seeker', 'seeker'],
    ['mobile-ios', 'apns', 'unified', 'both'],
    ['mobile-android', 'fcm', 'unified', 'both'],
  ])(
    'routes %s tokens in %s, %s and removes registration listeners',
    async (environment, channel, build, surface) => {
      mock.environment = environment;
      vi.stubEnv('VITE_APP_SURFACE', build);
      vi.stubEnv('VITE_NATIVE_FCM', 'true');
      mock.requestPermissions.mockResolvedValue({ receive: 'granted' });
      expect(pushChannel()).toBe(channel);
      await enablePush(status, 'en', signal);
      expect(mock.post).toHaveBeenCalledWith(
        '/v1/me/push',
        { channel, language: 'en', surface, address: 'new-device-token' },
        { signal },
      );
      expect(mock.remove).toHaveBeenCalledTimes(2);
      await disablePush(signal);
      expect(mock.unregister).toHaveBeenCalledTimes(1);
    },
  );
  it('only upgrades existing opt-ins with granted OS permission and never prompts on launch', async () => {
    mock.environment = 'mobile-ios';
    vi.stubEnv('VITE_APP_SURFACE', 'unified');
    for (const receive of ['denied', 'prompt', 'granted']) {
      mock.checkPermissions.mockResolvedValueOnce({ receive });
      await upgradeCustomerPush(signal);
    }
    expect(mock.requestPermissions).not.toHaveBeenCalled();
    expect(mock.post).toHaveBeenCalledExactlyOnceWith(
      '/v1/me/push/unified',
      { channel: 'apns' },
      { signal },
    );
  });
  it('does not reassign permissions to another user after a delayed OS response', async () => {
    mock.environment = 'mobile-android';
    vi.stubEnv('VITE_APP_SURFACE', 'unified');
    vi.stubEnv('VITE_NATIVE_FCM', 'true');
    const changeSession = async () => {
      invalidateAuthRequests();
      return { receive: 'granted' };
    };
    mock.requestPermissions.mockImplementationOnce(changeSession);
    await expect(enablePush(status, 'ar', signal)).rejects.toThrow('Session changed');
    mock.checkPermissions.mockImplementationOnce(changeSession);
    await expect(upgradeCustomerPush(signal)).rejects.toThrow('Session changed');
    expect(mock.post).not.toHaveBeenCalled();
  });
  it('never accesses Firebase when the Android artifact lacks a matching client', async () => {
    mock.environment = 'mobile-android';
    vi.stubEnv('VITE_APP_SURFACE', 'unified');
    vi.stubEnv('VITE_NATIVE_FCM', 'false');
    await upgradeCustomerPush(signal);
    expect(mock.checkPermissions).not.toHaveBeenCalled();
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
