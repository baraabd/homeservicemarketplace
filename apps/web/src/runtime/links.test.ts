import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { appLink, installedRoute } from './links';
import { associationFiles } from '../../app-associations';
import apps from '../../mobile-apps.json';

const origin = 'https://bamrak.example';

describe('external destinations', () => {
  it.each([
    ['/home/bookings/abc', 'seeker'],
    ['/provider/messages/abc', 'provider'],
    ['/home/requests/r1/bids/b1', 'seeker'],
    ['/provider/bids/xyz', 'provider'],
  ])('uses the same path for a push tap and a signed application link %s', (path, surface) => {
    expect(appLink(origin + path, origin, surface)).toBe(path);
    expect(installedRoute(path, surface)).toBe(path);
    expect(installedRoute(path, surface === 'seeker' ? 'provider' : 'seeker')).toBeNull();
  });
  it.each([
    '//untrusted.example',
    '/admin/reports',
    '/home/bookings/abc?secret=x',
    '/home/bookings/abc#h',
    '/home/bookings/%2f',
    '/home/messages/../bookings/a',
    '/provider/messages/a\\b',
    '/home/messages/',
  ])('rejects %s', (path) => {
    expect(installedRoute(path, undefined)).toBeNull();
    expect(appLink(origin + path, origin, undefined)).toBeNull();
  });
  it('refuses other origins and unconfigured environments', () => {
    for (const host of [origin + '.evil.com', origin + '@evil.com', 'http://bamrak.example', '']) {
      expect(appLink(host + '/home/bookings/b', origin, 'seeker')).toBeNull();
    }
    expect(appLink('/home/messages/m', '', 'seeker')).toBeNull();
  });
  it('routes each published link scope exclusively to the matching installed app', () => {
    for (const { surface, paths } of apps) {
      for (const pattern of paths) {
        const path = pattern.replaceAll('*', 'sample-1');
        expect(appLink(origin + path, origin, surface)).toBe(path);
        expect(
          appLink(origin + path, origin, surface === 'seeker' ? 'provider' : 'seeker'),
        ).toBeNull();
      }
    }
  });
  it('emits only configured platform associations and rejects malformed certificate digests', () => {
    expect(associationFiles({})).toEqual({});
    const digest = Array(32).fill('FF').join(':');
    const files = associationFiles({ APPLE_TEAM_ID: 'A123456789', CLIENT_ANDROID_SHA256: digest });
    expect(JSON.stringify(files['apple-app-site-association'])).toContain(
      'A123456789.com.bamrak.professional',
    );
    expect(files['assetlinks.json']).toEqual([
      expect.objectContaining({
        target: {
          namespace: 'android_app',
          package_name: 'com.bamrak.client',
          sha256_cert_fingerprints: [digest],
        },
      }),
    ]);
    expect(() => associationFiles({ PROFESSIONAL_ANDROID_SHA256: 'bad' })).toThrow('Invalid');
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
      data: { json: () => ({ title: 'Bamrak', body: 'Update', path }) },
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
