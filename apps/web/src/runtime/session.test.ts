import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../lib/api';
import { logout, verifyOtp, getSession, refresh } from '../lib/auth-api';
import {
  AUTH_BOUNDARY_KEY,
  recordLocalLogout,
  recordVerifiedLogin,
} from '../lib/auth-session-boundary';
import { currentAccessToken, forgetSession, refreshCredential, sessionRevision } from './session';

const vault = vi.hoisted(() => ({
  available: true,
  offline: false,
  stored: null as unknown,
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('./environment', () => ({ nativeRuntime: true, runtimeEnvironment: 'mobile-ios' }));
vi.mock('./connectivity', () => ({ isOffline: () => vault.offline }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => vault.available },
}));
vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: vault,
  KeychainAccess: { whenUnlockedThisDeviceOnly: 1 },
}));

let transport: MockAdapter;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  transport = new MockAdapter(api);
  vault.available = true;
  vault.offline = false;
  vault.stored = null;
  vault.get.mockImplementation(async () => vault.stored);
  vault.set.mockImplementation(async (_key, value) => {
    vault.stored = value;
  });
  vault.remove.mockImplementation(async () => {
    vault.stored = null;
  });
});
afterEach(async () => {
  transport.restore();
  vault.available = true;
  await forgetSession();
  vi.unstubAllGlobals();
  recordVerifiedLogin();
  localStorage.clear();
  vi.clearAllMocks();
});
const issued = () => ({
  tokens: { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 600 },
});
it('persists only the refresh credential in a native vault and uses bearer for API calls', async () => {
  transport.onPost('/v1/auth/verify-otp').reply(200, issued());
  await verifyOtp('challenge', '123456');
  expect(vault.set).toHaveBeenCalledWith(expect.any(String), 'refresh-1', false, false, 1);
  expect(currentAccessToken()).toBe('access-1');
  expect(sessionRevision()).not.toContain('access-1');
  transport.onGet('/v1/auth/session').reply((config) => {
    expect(config.withCredentials).toBe(false);
    expect(config.headers?.['X-Client-Kind']).toBe('mobile');
    expect(config.headers?.Authorization).toBe('Bearer access-1');
    expect(config.headers?.['X-Refresh-Token']).toBeUndefined();
    return [200, { id: 'user' }];
  });
  await expect(getSession()).resolves.toEqual({ id: 'user' });
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/access-1|refresh-1/);
  await expect(api.get('https://outside.example/v1/test')).rejects.toThrow('Untrusted');
  transport.onPost('/v1/auth/mobile/logout').reply((config) => {
    expect(config.headers?.Authorization).toBeUndefined();
    expect(config.headers?.['X-Refresh-Token']).toBe('refresh-1');
    return [204];
  });
  await logout();
  expect(vault.remove).toHaveBeenCalled();
  expect(currentAccessToken()).toBeNull();
});
it('rotates on cold start with no cookies and never returns credentials to the caller', async () => {
  vault.stored = 'old';
  transport.onGet('/v1/auth/session').replyOnce(200, null);
  transport.onPost('/v1/auth/refresh').reply((config) => {
    expect(config.headers?.['X-Refresh-Token']).toBe('old');
    expect(config.headers?.['X-CSRF-Token']).toBeUndefined();
    return [200, issued()];
  });
  transport.onGet('/v1/auth/session').reply(200, { id: 'me' });
  await expect(getSession()).resolves.toEqual({ id: 'me' });
  expect(currentAccessToken()).toBe('access-1');
  expect(transport.history.post).toHaveLength(1);
});
it('does not silently use the browser implementation if the plugin is missing', async () => {
  vault.available = false;
  await expect(getSession()).rejects.toThrow('Secure storage unavailable');
  expect(vault.get).not.toHaveBeenCalled();
  expect(transport.history.get).toHaveLength(0);
});

it('cannot restore after offline sign-out with denied localStorage, but can retry revocation on restart', async () => {
  transport.onPost('/v1/auth/verify-otp').reply(200, issued());
  await verifyOtp('challenge', '123456');
  const previous = localStorage.getItem(AUTH_BOUNDARY_KEY);
  const denied = vi.fn(() => {
    throw new DOMException('Denied', 'QuotaExceededError');
  });
  vi.stubGlobal(
    'localStorage',
    new Proxy(localStorage, {
      get: (storage, key) => (key === 'setItem' ? denied : Reflect.get(storage, key)),
    }),
  );
  vault.offline = true;
  recordLocalLogout();
  expect(denied).toHaveBeenCalled();
  expect(localStorage.getItem(AUTH_BOUNDARY_KEY)).toBe(previous);
  const attempt = logout();
  expect(currentAccessToken()).toBeNull();
  expect(sessionRevision()).toBeUndefined();
  await expect(attempt).rejects.toThrow('Offline');
  expect(transport.history.post).toHaveLength(1);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toMatch(/access-1|refresh-1/);

  // Reload all page state. Only the device vault and the pre-logout,
  // still-readable browser marker survive the restart.
  vi.resetModules();
  vault.offline = false;
  const next = await import('../lib/auth-api');
  const session = await import('./session');
  const reboot = new MockAdapter((await import('../lib/api')).api);
  try {
    reboot.onGet('/v1/auth/session').reply(200, null);
    await expect(next.getSession()).resolves.toBeNull();
    expect(session.deviceLogoutPending()).toBe(true);
    expect(session.sessionRevision()).toBeUndefined();
    await expect(next.refresh()).rejects.toThrow('No device session');
    expect(reboot.history.post).toHaveLength(0);
    reboot.onPost('/v1/auth/mobile/logout').reply((config) => {
      expect(config.headers?.['X-Refresh-Token']).toBe('refresh-1');
      expect(config.headers?.Authorization).toBeUndefined();
      return [204];
    });
    await next.logout('recovery');
    expect(vault.stored).toBeNull();
    expect(session.deviceLogoutPending()).toBe(false);
  } finally {
    reboot.restore();
  }
});

it('uses a rotated token for sign-out if a vault write is in flight, without restoring access', async () => {
  vault.stored = 'old';
  let release!: () => void;
  const writing = new Promise<void>((resolve) => {
    vault.set.mockImplementationOnce(
      (_key, token) =>
        new Promise<void>((finish) => {
          release = () => {
            vault.stored = token;
            finish();
          };
          resolve();
        }),
    );
  });
  transport.onPost('/v1/auth/refresh').reply(200, issued());
  transport.onPost('/v1/auth/mobile/logout').reply((config) => {
    expect(config.headers?.['X-Refresh-Token']).toBe('refresh-1');
    expect(currentAccessToken()).toBeNull();
    return [204];
  });
  const rotating = refresh();
  await writing;
  recordLocalLogout();
  const ending = logout();
  release();
  await expect(rotating).rejects.toThrow('Session changed');
  await ending;
  expect(vault.stored).toBeNull();
  expect(currentAccessToken()).toBeNull();
});

it('removes a live credential if the vault rejects the revocation-only write', async () => {
  vault.stored = 'old';
  vault.set.mockRejectedValueOnce(new Error('Write denied'));
  transport.onPost('/v1/auth/mobile/logout').replyOnce(503);
  await expect(logout()).rejects.toThrow('503');
  expect(vault.stored).toBeNull();
  await expect(refreshCredential()).resolves.toBeNull();
  transport.onPost('/v1/auth/mobile/logout').reply((config) => {
    expect(config.headers?.['X-Refresh-Token']).toBe('old');
    return [204];
  });
  await logout('recovery');
});
