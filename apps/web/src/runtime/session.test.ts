import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../lib/api';
import { logout, verifyOtp, getSession } from '../lib/auth-api';
import { currentAccessToken, forgetSession, sessionRevision } from './session';

const vault = vi.hoisted(() => ({
  available: true,
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('./environment', () => ({ nativeRuntime: true, runtimeEnvironment: 'mobile-ios' }));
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
  vault.get.mockResolvedValue(null);
});
afterEach(async () => {
  transport.restore();
  vault.available = true;
  await forgetSession();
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
  vault.get.mockResolvedValue('refresh-1');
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
  vault.get.mockResolvedValue('old');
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
