import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { appLink, installedRoute } from './links';
import { associationFiles } from '../../app-associations';
import apps from '../../mobile-apps.json';

const origin = 'https://bamrak.example';

describe('external destinations', () => {
  it.each(['aleppo/hamdaniya', 'aleppo/hamdaniya-second/ac-repair'])(
    'accepts a signed customer neighborhood handoff for %s but never a push destination',
    (tail) => {
      const path = '/r/customer/neighborhood/' + tail;
      expect(appLink(origin + path, origin, 'seeker')).toBe(path);
      expect(appLink(origin + path, origin, 'unified')).toBe(path);
      expect(appLink(origin + path, origin, 'provider')).toBeNull();
      expect(appLink(origin + '.evil.com' + path, origin, 'unified')).toBeNull();
      expect(installedRoute(path, 'unified')).toBeNull();
    },
  );
  it.each([
    'aleppo',
    'aleppo//electrical',
    'aleppo/Hamdaniya',
    'aleppo/hamdaniya--second',
    'aleppo/hamdaniya/%2e%2e',
    'aleppo/hamdaniya%2Fother',
    'aleppo/hamdaniya/electrical/more',
    'aleppo/hamdaniya?address=private',
    'aleppo/hamdaniya#private',
    'aleppo/' + 'a'.repeat(65),
  ])('refuses noncanonical or augmented neighborhood paths %s', (tail) => {
    expect(appLink(origin + '/r/customer/neighborhood/' + tail, origin, 'unified')).toBeNull();
  });
  it.each([
    ['/home/bookings/abc', 'seeker'],
    ['/provider/messages/abc', 'provider'],
    ['/home/requests/r1/bids/b1', 'seeker'],
    ['/provider/bids/xyz', 'provider'],
    ['/provider/requests/nearby', 'provider'],
  ])('uses the same path for a push tap and a signed application link %s', (path, surface) => {
    expect(appLink(origin + path, origin, surface)).toBe(path);
    expect(installedRoute(path, surface)).toBe(path);
    expect(installedRoute(path, 'unified')).toBe(path);
    expect(appLink(origin + path, origin, 'unified')).toBe(path);
    expect(appLink(origin + path, origin, 'admin')).toBeNull();
    expect(installedRoute(path, surface === 'seeker' ? 'provider' : 'seeker')).toBeNull();
  });
  it.each([
    '//untrusted.example',
    '/admin/reports',
    '/provider?token=forbidden',
    '/homepage',
    '/provider-other',
    '/provider/requests/abc/confirm',
    '/home/bookings/abc?secret=x',
    '/home/bookings/abc#h',
    '/home/bookings/%2f',
    '/home/messages/../bookings/a',
    '/provider/messages/a\\b',
    '/home/messages/',
    '/r/customer/../../admin',
    '/r/provider/private%2fother',
    '/r/admin/offer',
    '/provider/annual-plans',
    '/login',
  ])('rejects %s', (path) => {
    expect(installedRoute(path, undefined)).toBeNull();
    expect(appLink(origin + path, origin, undefined)).toBeNull();
    expect(installedRoute(path, 'unified')).toBeNull();
    expect(appLink(origin + path, origin, 'unified')).toBeNull();
  });
  it.each(['customer', 'provider'])(
    'filters query parameters on %s links in the shared app',
    (role) => {
      const path = '/r/' + role + '/offer';
      expect(
        appLink(origin + path + '?token=secret&utm_medium=social#frag', origin, 'unified'),
      ).toBe(path + '?utm_medium=social');
      expect(installedRoute(path, 'unified')).toBeNull();
    },
  );
  it('refuses other origins and unconfigured environments', () => {
    for (const host of [origin + '.evil.com', origin + '@evil.com', 'http://bamrak.example', '']) {
      expect(appLink(host + '/home/bookings/b', origin, 'seeker')).toBeNull();
    }
    expect(appLink('/home/messages/m', '', 'seeker')).toBeNull();
  });
  it('routes all published link scopes to the unified app and keeps legacy handlers narrow', () => {
    expect(apps).toHaveLength(1);
    const [{ surface, paths }] = apps;
    expect(surface).toBe('unified');
    for (const pattern of paths) {
      const path = pattern.replaceAll('*', 'sample-1');
      expect(appLink(origin + path, origin, surface)).toBe(path);
      const provider =
        path === '/provider' || path.startsWith('/provider/') || path.startsWith('/r/provider/');
      expect(appLink(origin + path, origin, provider ? 'seeker' : 'provider')).toBeNull();
    }
  });
  it('emits only configured platform associations and rejects malformed certificate digests', () => {
    expect(associationFiles({})).toEqual({});
    const digest = Array(32).fill('FF').join(':');
    const files = associationFiles({ APPLE_TEAM_ID: 'A123456789', CLIENT_ANDROID_SHA256: digest });
    expect(files['apple-app-site-association']).toEqual({
      applinks: {
        apps: [],
        details: [{ appID: 'A123456789.com.bamrak.client', paths: apps[0].paths }],
      },
    });
    expect(files['assetlinks.json']).toEqual([
      expect.objectContaining({
        target: {
          namespace: 'android_app',
          package_name: 'com.bamrak.client',
          sha256_cert_fingerprints: [digest],
        },
      }),
    ]);
    expect(() => associationFiles({ CLIENT_ANDROID_SHA256: 'bad' })).toThrow('Invalid');
  });
  it('worker never opens a payload URL and keeps the selected route for the guarded loader', () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const showNotification = vi.fn();
    const openWindow = vi.fn();
    const self = {
      addEventListener: (name: string, fn: (event: unknown) => void) => listeners.set(name, fn),
      clients: { openWindow },
      registration: { showNotification },
    };
    runInNewContext(readFileSync('public/push-worker.js', 'utf8'), { self });
    const path = '/home/bookings/abc';
    listeners.get('push')?.({
      data: { json: () => ({ title: 'BAmrak', body: 'Update', path }) },
      waitUntil: vi.fn(),
    });
    const notification = showNotification.mock.calls[0][1];
    listeners.get('notificationclick')?.({
      notification: { ...notification, close: vi.fn() },
      waitUntil: vi.fn(),
    });
    expect(openWindow).toHaveBeenCalledWith('/open?path=' + encodeURIComponent(path));
    listeners.get('notificationclick')?.({
      notification: { data: { path: 'https://untrusted.example' }, close: vi.fn() },
      waitUntil: vi.fn(),
    });
    expect(openWindow).toHaveBeenLastCalledWith('/open?path=https%3A%2F%2Funtrusted.example');
  });
});
