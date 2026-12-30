import type { MarketplaceVars } from './definition';

/** The strict envelope supplies only opaque IDs. The target app rechecks access. */
export function marketplacePath(target: MarketplaceVars): string {
  const { audience } = target;
  switch (target.event) {
    case 'registered':
      if (audience === 'admin') return 'registeredAs' in target ? '/admin/users' : '/admin';
      // The provider workspace opens activation, onboarding or jobs based on live status.
      return audience === 'provider' ? '/provider' : '/home';
    case 'published':
      return audience === 'admin'
        ? `/admin/marketplace/requests/${target.requestId}`
        : `/home/requests/${target.requestId}`;
    case 'bidReceived':
      return audience === 'admin'
        ? `/admin/marketplace/bids/${target.bidId}`
        : `/home/requests/${target.requestId}/bids/${target.bidId}`;
    case 'bidAccepted':
      if (audience === 'admin') return `/admin/marketplace/bookings/${target.bookingId}`;
      return `/${audience === 'provider' ? 'provider' : 'home'}/bookings/${target.bookingId}`;
  }
}
