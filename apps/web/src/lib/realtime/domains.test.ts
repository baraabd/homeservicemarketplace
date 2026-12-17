import { QueryClient, type QueryKey } from '@tanstack/react-query';
import {
  DEFAULT_REALTIME_POLICY,
  type RealtimeDomain,
  type RealtimeEvent,
} from '@homeservicemarketplace/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { providerQueryKeys as provider } from '../provider/query-keys';
import { seekerQueryKeys as seeker } from '../seeker/query-keys';
import { realtimeDomainForKey } from './domains';
import { applyRealtimePolicy, resetRealtimePolicy } from './policy';
import { dispatchInvalidations } from './query-invalidation';

function event(domain: RealtimeDomain): RealtimeEvent {
  return {
    v: 1,
    userId: 'owner',
    occurredAt: new Date().toISOString(),
    type: 'resource.changed',
    payload: { domain },
  };
}

const keys = {
  notifications: seeker.notifications.unreadCount(),
  jobs: provider.availableRequests.pages(),
  offer: provider.bids.pages(),
  booking: seeker.bookings.detail('booking'),
  providerChat: provider.chat.messages('room'),
  customerChat: seeker.conversations.messages('room'),
  otherChat: seeker.conversations.messages('other'),
  authority: provider.capabilities.get(),
  profile: provider.profile.get(),
  audit: ['admin', 'audit-logs'],
};
const client = new QueryClient();
function changed(...events: RealtimeEvent[]) {
  for (const key of Object.values(keys)) client.setQueryData(key, {});
  dispatchInvalidations(client, events);
  return Object.entries(keys)
    .filter(([, key]) => client.getQueryState(key)?.isInvalidated)
    .map(([name]) => name);
}

afterEach(() => {
  client.clear();
  resetRealtimePolicy();
});

describe('resource updates', () => {
  it.each<[QueryKey, RealtimeDomain | undefined]>([
    [seeker.requests.detail('request'), 'jobs'],
    [seeker.bids.list('request'), 'jobs'],
    [provider.bookings.timeline('booking'), 'jobs'],
    [provider.jobs.available(), 'jobs'],
    [provider.chat.messages('room'), 'chat'],
    [seeker.conversations.list(), 'chat'],
    [['admin', 'notifications', 'unread-count'], 'notifications'],
    [provider.notifications.list(), 'notifications'],
    [provider.capabilities.get(), 'capabilities'],
    [['provider', 'verification', 'case'], undefined],
    [['admin', 'audit-logs'], undefined],
  ])('classifies %j without broadening access', (key, domain) => {
    expect(realtimeDomainForKey(key)).toBe(domain);
  });

  it('updates chat access on both sides when a job closes', () => {
    expect(changed(event('jobs'))).toEqual([
      'jobs',
      'offer',
      'booking',
      'providerChat',
      'customerChat',
      'otherChat',
    ]);
  });

  it('refreshes capabilities and dependent provider surfaces without domain-wide recovery', () => {
    expect(changed(event('capabilities'))).toEqual([
      'jobs',
      'offer',
      'providerChat',
      'customerChat',
      'otherChat',
      'authority',
      'profile',
    ]);
  });

  it('isolates new read positions and notification changes from other resources', () => {
    expect(changed(event('notifications'))).toEqual(['notifications']);
    expect(changed(event('chat'))).toEqual(['providerChat', 'customerChat', 'otherChat']);
  });

  it('honors policy per target, even under a broader verification prefix', () => {
    applyRealtimePolicy({
      ...DEFAULT_REALTIME_POLICY,
      version: 1,
      jobs: { mode: 'polling', intervalSeconds: 30 },
      notifications: { mode: 'polling', intervalSeconds: 20 },
      capabilities: { events: false, intervalSeconds: 30 },
    });
    const review = {
      ...event('notifications'),
      type: 'notification.created' as const,
      payload: { id: 'notice', resourceType: 'REVIEW' },
    };
    expect(changed(event('jobs'), review)).toEqual([
      'providerChat',
      'customerChat',
      'otherChat',
      'profile',
    ]);
  });

  it('updates the affected thread and only booking reads waiting for customer contact', () => {
    const waiting = provider.bookings.detail('waiting');
    const eligible = provider.bookings.detail('eligible');
    client.setQueryData(waiting, { messageUnavailableReason: 'CUSTOMER_MESSAGE_REQUIRED' });
    client.setQueryData(eligible, { canMessage: true });
    const message = {
      ...event('chat'),
      type: 'message.created' as const,
      payload: { conversationId: 'room' },
    };
    expect(changed(message)).toEqual(['providerChat', 'customerChat']);
    expect(client.getQueryState(waiting)?.isInvalidated).toBe(true);
    expect(client.getQueryState(eligible)?.isInvalidated).toBe(false);
  });
});
