import { notificationRoute } from '@homeservicemarketplace/contracts';
import { marketplaceVars } from './definition';
import { marketplacePath } from './links';

describe('marketplace message destinations', () => {
  it.each([
    [{ event: 'registered', audience: 'customer' }, '/home'],
    [{ event: 'registered', audience: 'provider' }, '/provider'],
    [{ event: 'registered', audience: 'admin' }, '/admin'],
    [{ event: 'registered', audience: 'admin', registeredAs: 'provider' }, '/admin/users'],
    [{ event: 'published', audience: 'customer', requestId: 'r1' }, '/home/requests/r1'],
    [{ event: 'published', audience: 'admin', requestId: 'r1' }, '/admin/marketplace/requests/r1'],
    [
      { event: 'bidReceived', audience: 'customer', requestId: 'r1', bidId: 'b1' },
      '/home/requests/r1/bids/b1',
    ],
    [
      { event: 'bidReceived', audience: 'admin', requestId: 'r1', bidId: 'b1' },
      '/admin/marketplace/bids/b1',
    ],
    [
      { event: 'bidAccepted', audience: 'customer', requestId: 'r1', bookingId: 'k1' },
      '/home/bookings/k1',
    ],
    [
      { event: 'bidAccepted', audience: 'provider', requestId: 'r1', bookingId: 'k1' },
      '/provider/bookings/k1',
    ],
    [
      { event: 'bidAccepted', audience: 'admin', requestId: 'r1', bookingId: 'k1' },
      '/admin/marketplace/bookings/k1',
    ],
  ] as const)('maps %j to %s', (input, path) => {
    const actual = marketplacePath(marketplaceVars.parse(input));
    expect(actual).toBe(path);
    if (input.audience !== 'admin' && input.event !== 'registered')
      expect(notificationRoute(actual)).toBe(path);
  });

  it.each([undefined, '', '..', 'a/b', '%2f', 'bid?x', 'bid#x', 'b'.repeat(129)])(
    'refuses a missing or invalid ID (%s)',
    (bidId) => {
      expect(
        marketplaceVars.safeParse({
          event: 'bidReceived',
          audience: 'customer',
          requestId: 'r',
          bidId,
        }).success,
      ).toBe(false);
    },
  );

  it('cannot point the professional at another account’s request', () => {
    expect(
      marketplaceVars.safeParse({ event: 'published', audience: 'provider', requestId: 'r' })
        .success,
    ).toBe(false);
  });
});
