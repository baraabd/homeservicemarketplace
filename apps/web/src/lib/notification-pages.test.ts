import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import type {
  NotificationListResponse,
  NotificationSummary,
} from '@homeservicemarketplace/contracts';
import { api } from './api';
import { invalidateAuthRequests } from './auth-session-boundary';
import { markAllNotificationsRead } from './seeker/notifications-api';
import { markAllProviderNotificationsRead } from './provider/provider-notifications-api';
import {
  flattenNotificationPages,
  markShownNotificationsRead,
  newestNotificationPage,
  validateNotificationPage,
} from './notification-pages';

let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

describe('notification page boundaries', () => {
  it.each([
    undefined,
    {},
    { items: [] },
    { items: {}, nextCursor: null },
    { items: [{ id: 'a' }], nextCursor: 'other' },
    { items: [], nextCursor: 'missing' },
  ])('rejects a malformed page instead of announcing the end of history', (value) => {
    expect(() => validateNotificationPage(value)).toThrow(
      'The notification page could not be confirmed.',
    );
  });

  it('keeps server ordering while suppressing a repeated page-boundary row', () => {
    const row = (id: string) => ({ id }) as NotificationSummary;
    expect(
      flattenNotificationPages([
        { items: [row('a'), row('b')], nextCursor: 'b' },
        { items: [row('b'), row('c')], nextCursor: null },
      ]).map((item) => item.id),
    ).toEqual(['a', 'b', 'c']);
  });

  it('only exposes the newest page to arrival detection and accepts an old flat cache', () => {
    const newest: NotificationListResponse = { items: [], nextCursor: 'older' };
    expect(newestNotificationPage(newest)).toBe(newest);
    expect(
      newestNotificationPage({
        pages: [newest, { items: [], nextCursor: null }],
        pageParams: [undefined, 'older'],
      }),
    ).toBe(newest);
  });

  it.each([
    ['seeker', markAllNotificationsRead],
    ['provider', markAllProviderNotificationsRead],
  ] as const)(
    'marks 205 shown %s notifications in bounded batches without adding unseen ids',
    async (experience, mark) => {
      const ids = Array.from({ length: 205 }, (_, index) => `notice-${index}`);
      const requests: string[][] = [];
      mock.onPost('/v1/me/notifications/read-all').reply((config) => {
        expect(config.params).toEqual({ experience });
        const batch = (JSON.parse(config.data as string) as { ids: string[] }).ids;
        requests.push(batch);
        return [200, { updatedCount: batch.length }];
      });
      expect(await mark([...ids, ids[0]])).toEqual({ updatedCount: 205 });
      expect(requests.map((batch) => batch.length)).toEqual([100, 100, 5]);
      expect(requests.flat()).toEqual(ids);
    },
  );

  it('stops after a failed batch and keeps a later batch unsent', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ updatedCount: 100 })
      .mockRejectedValueOnce(new Error('Temporary failure'));
    await expect(
      markShownNotificationsRead(
        Array.from({ length: 205 }, (_, i) => `n${i}`),
        send,
      ),
    ).rejects.toThrow('Temporary failure');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('never continues an old selection after the authenticated session changes', async () => {
    const send = vi.fn().mockImplementationOnce(async () => {
      invalidateAuthRequests();
      return { updatedCount: 100 };
    });
    await expect(
      markShownNotificationsRead(
        Array.from({ length: 101 }, (_, i) => `n${i}`),
        send,
      ),
    ).rejects.toThrow('Notification session changed.');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
