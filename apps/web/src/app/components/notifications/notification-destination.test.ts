import { describe, expect, it } from 'vitest';
import type { NotificationSummary } from '@homeservicemarketplace/contracts';
import { notificationDestination } from './notification-destination';

function notification(patch: Partial<NotificationSummary>): NotificationSummary {
  return {
    id: 'n',
    type: 'SYSTEM',
    title: 'Notice',
    body: 'Body',
    resourceType: null,
    resourceId: null,
    deepLink: null,
    metadata: null,
    readAt: null,
    createdAt: '2026-11-30T00:00:00Z',
    ...patch,
  } as NotificationSummary;
}

describe('notification destinations', () => {
  it('opens the accepted booking and actual provider conversation route', () => {
    expect(
      notificationDestination(
        notification({
          type: 'BID_ACCEPTED',
          resourceType: 'BID',
          resourceId: 'bid-1',
          metadata: { bookingId: 'booking-1' },
        }),
        'provider',
      ),
    ).toBe('/provider/bookings/booking-1');
    expect(
      notificationDestination(
        notification({ resourceType: 'CONVERSATION', resourceId: 'thread-1' }),
        'provider',
      ),
    ).toBe('/provider/messages/thread-1');
  });

  it('opens existing onboarding, job and administrative destinations', () => {
    expect(
      notificationDestination(notification({ deepLink: '/provider/onboarding' }), 'provider'),
    ).toBe('/provider/onboarding');
    expect(
      notificationDestination(
        notification({ deepLink: '/admin/providers/profile-1?returnTo=%2Fadmin%2Freviews' }),
        'admin',
      ),
    ).toBe('/admin/providers/profile-1?returnTo=%2Fadmin%2Freviews');
    expect(
      notificationDestination(notification({ deepLink: '/admin/financial-operations' }), 'admin'),
    ).toBe('/admin/financial-operations');
    expect(
      notificationDestination(
        notification({ resourceType: 'REQUEST', resourceId: 'request-1' }),
        'provider',
      ),
    ).toBe('/provider/requests/request-1');
    for (const link of ['/provider/profile/work-area', '/provider/profile-corrections']) {
      expect(notificationDestination(notification({ deepLink: link }), 'provider')).toBe(link);
    }
  });

  it.each([
    '/provider/requests/request-1/accept',
    '/provider/requests/unknown/private',
    'https://outside.example/',
    '//outside.example/',
    '/\\outside.example/',
    'javascript:alert(1)',
    '/admin/users',
    '/home/profile',
    '/provider/unknown',
    '/provider/%2e%2e/admin/users',
  ])('rejects unsafe or cross-experience provider link %s', (deepLink) => {
    expect(notificationDestination(notification({ deepLink }), 'provider')).toBeNull();
  });

  it('rejects provider and unknown routes in the admin drawer', () => {
    expect(
      notificationDestination(notification({ deepLink: '/provider/bookings/booking-1' }), 'admin'),
    ).toBeNull();
    expect(
      notificationDestination(notification({ deepLink: '/admin/no-such-workspace' }), 'admin'),
    ).toBeNull();
  });
});
