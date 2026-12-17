import type { QueryKey } from '@tanstack/react-query';
import type { RealtimeDomain, RealtimePolicy } from '@homeservicemarketplace/contracts';

/** Shared by event invalidation and recovery. A resource outside this set
 * keeps its existing lifecycle, including explicit-only audit log reads. */
export function realtimeDomainForKey([owner, collection, resource]: QueryKey):
  | RealtimeDomain
  | undefined {
  if (
    collection === 'notifications' &&
    (owner === 'seeker' || owner === 'provider' || owner === 'admin')
  )
    return 'notifications';
  if (owner === 'seeker') {
    if (collection === 'requests' || collection === 'bookings') return 'jobs';
    if (collection === 'conversations') return 'chat';
  }
  if (owner === 'provider') {
    if (collection === 'verification' && resource === 'capabilities') return 'capabilities';
    if (collection === 'chat') return 'chat';
    if (
      collection === 'jobs' ||
      collection === 'available-requests' ||
      collection === 'bids' ||
      collection === 'bookings'
    )
      return 'jobs';
  }
  return undefined;
}

export function acceptsSocketUpdate(key: QueryKey, policy: RealtimePolicy): boolean {
  const domain = realtimeDomainForKey(key);
  if (!domain) return true;
  return domain === 'capabilities' ? policy.capabilities.events : policy[domain].mode !== 'polling';
}
