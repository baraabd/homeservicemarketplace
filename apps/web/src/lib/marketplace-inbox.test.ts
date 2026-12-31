import { afterAll, describe, expect, it, vi } from 'vitest';
import { inboxDestination, noticeLabel } from './marketplace-inbox';
import { providerQueryKeys } from './provider/query-keys';
import { seekerQueryKeys } from './seeker/query-keys';
import {
  readNotificationBaseline,
  writeNotificationBaseline,
} from './realtime/notification-baseline';
import { listNotifications, markAllNotificationsRead } from './seeker/notifications-api';
import {
  getProviderUnreadNotificationsCount,
  listProviderNotifications,
} from './provider/provider-notifications-api';

const http = vi.hoisted(() => {
  vi.stubEnv('VITE_APP_SURFACE', 'unified');
  return {
    get: vi.fn().mockResolvedValue({ data: { items: [], count: 0 } }),
    post: vi.fn().mockResolvedValue({ data: { updatedCount: 1 } }),
  };
});
vi.mock('./api', () => ({ api: http }));
afterAll(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe('one native participant inbox', () => {
  it('uses the same participant scope, cache and visible selection across switches', async () => {
    await listNotifications();
    await listProviderNotifications({ cursor: 'cursor-2' });
    await getProviderUnreadNotificationsCount();
    await markAllNotificationsRead(['first']);
    expect(http.get.mock.calls.map(([, options]) => options.params)).toEqual([
      { experience: 'marketplace' },
      { experience: 'marketplace', cursor: 'cursor-2' },
      { experience: 'marketplace' },
    ]);
    expect(http.post).toHaveBeenCalledWith(
      '/v1/me/notifications/read-all',
      { ids: ['first'] },
      { params: { experience: 'marketplace' } },
    );
    expect(providerQueryKeys.notifications.unreadCount()).toEqual(
      seekerQueryKeys.notifications.unreadCount(),
    );
    expect(providerQueryKeys.notifications.list()).toEqual(seekerQueryKeys.notifications.list());
  });

  it('does not present the same backlog again after switching roles', () => {
    const time = '2026-01-19T13:00:00Z';
    writeNotificationBaseline('seeker', 'user-1', time);
    expect(readNotificationBaseline('provider', 'user-1')?.lastSeenCreatedAt).toBe(time);
    expect(readNotificationBaseline('provider', 'user-2')).toBeNull();
  });

  it.each([
    '/home/requests/r1/bids/b2',
    '/provider/bids/b2',
    '/provider/requests/r1',
    '/provider/profile/work-area',
    '/provider/profile-corrections',
    '/provider/bookings/b3',
    '/home/messages/m1',
    '/provider/onboarding',
    '/disputes/d1',
  ])('opens %s from either workspace', (path) => {
    expect(inboxDestination(path)).toBe(path);
  });

  it('labels each role and contains sensitive or untrusted destinations', () => {
    expect(noticeLabel('/home/messages/m', 'ar')).toContain('العميل');
    expect(noticeLabel('/provider/bids/b', 'en')).toContain('Professional');
    expect(inboxDestination('/provider/manual-payments/receipt')).toBe('/provider/annual-plans');
    expect(inboxDestination('/provider/my-plan?subscriptionId=s1')).toBe('/provider/annual-plans');
    for (const path of [
      '/admin',
      '/admin/providers',
      '/login',
      '/provider/../admin',
      '//example.org',
      '/home/messages/m?token=x',
      '/provider/manual-payments/p/confirm',
    ])
      expect(inboxDestination(path)).toBeNull();
  });
});
