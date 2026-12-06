import { AdminProviderReviewEventsHandler } from './provider-review.events-handler';
import { PROVIDER_REVIEW_DECIDED_EVENT } from './provider-review.service';
import { PROFILE_CORRECTION_NOTIFICATION_EVENT } from '../../provider/profile-corrections/profile-correction.policy';

it.each([PROVIDER_REVIEW_DECIDED_EVENT, PROFILE_CORRECTION_NOTIFICATION_EVENT])(
  'dispatches %s through the registered review handler after outbox commit',
  async (eventType) => {
    const realtime = { publishFor: jest.fn() };
    const handler = new AdminProviderReviewEventsHandler(realtime as never);
    expect(handler.eventTypes).toContain(eventType);
    const createdAt = new Date('2026-09-15T12:00:00Z');
    const tx = {
      notification: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'n1',
          userId: 'provider-1',
          type: 'SYSTEM',
          title: 'Application needs changes',
          body: 'Open your application.',
          resourceType: 'REVIEW',
          resourceId: 'profile-1',
          deepLink: '/provider/onboarding',
          metadata: null,
          readAt: null,
          createdAt,
        }),
      },
    };
    const result = await handler.handle(
      { eventType, payload: { notificationId: 'n1', actorUserId: 'admin-1' } } as never,
      tx as never,
    );
    expect(realtime.publishFor).not.toHaveBeenCalled();
    await result?.afterCommit?.();
    expect(realtime.publishFor).toHaveBeenCalledWith(
      'provider-1',
      'notification.created',
      expect.objectContaining({ id: 'n1', createdAt: createdAt.toISOString() }),
      { actorUserId: 'admin-1' },
    );
  },
);
