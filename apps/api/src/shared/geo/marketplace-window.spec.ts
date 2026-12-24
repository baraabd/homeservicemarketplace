import {
  deliveryTime,
  publicCutoff,
  publicMapArea,
  type MarketplaceWindow,
} from './marketplace-window';
import { matchServiceArea } from './service-area';
import { eligibleSpecialties } from '../../modules/provider/available-requests/feed-category-scope';
import { orderByForSort } from '../../infrastructure/persistence/bids/bid.repository';

const now = new Date('2026-01-01T10:15:00Z');
const createdAt = new Date('2026-01-01T10:00:00Z');
const request = { createdAt, targetProviderId: null, scheduledAt: null };
const basic: MarketplaceWindow = {
  providerId: 'provider',
  canStart: true,
  canQueue: false,
  directBookingEnabled: false,
  mapDelayMinutes: 15,
  maxRadiusKm: 3,
  now,
};
const area = { lat: 36.2, lng: 37.16, countryCode: 'SY', cityKey: 'aleppo', radiusKm: 20 };

describe('annual marketplace visibility', () => {
  it('unlocks a public request at the exact configured minute and respects the narrower area', () => {
    expect(publicCutoff(basic)).toEqual(createdAt);
    expect(deliveryTime(request, basic)).toEqual(now);
    expect(deliveryTime(request, { ...basic, mapDelayMinutes: 0 })).toEqual(createdAt);
    const nearby = { ...area, lat: 36.2271 };
    expect(matchServiceArea(area, nearby).matches).toBe(true);
    expect(matchServiceArea(publicMapArea(area, basic), nearby).matches).toBe(false);
    expect(publicMapArea({ ...area, radiusKm: 2 }, basic).radiusKm).toBe(2);
    expect(publicMapArea(area, { ...basic, maxRadiusKm: null })).toEqual(area);
  });
  it('does not send an embargoed private invitation to a different or downgraded account', () => {
    const direct = { ...request, targetProviderId: 'provider' };
    expect(deliveryTime(direct)).toBeNull();
    expect(deliveryTime(direct, basic)).toBeNull();
    const upgraded = { ...basic, directBookingEnabled: true };
    expect(deliveryTime(direct, upgraded)).toEqual(createdAt);
    expect(deliveryTime(direct, { ...upgraded, providerId: 'other' })).toBeNull();
  });
  it('limits full crews to scheduled and private invitations only when the queue has room', () => {
    const busy = { ...basic, canStart: false, directBookingEnabled: true };
    const scheduled = { ...request, scheduledAt: new Date('2026-01-05') };
    const direct = { ...request, targetProviderId: 'provider' };
    for (const job of [request, scheduled, direct]) expect(deliveryTime(job, busy)).toBeNull();
    const queue = { ...busy, canQueue: true };
    expect(deliveryTime(request, queue)).toBeNull();
    expect(deliveryTime(scheduled, queue)).toEqual(now);
    expect(deliveryTime(direct, queue)).toEqual(createdAt);
  });
  it('prefers only approved primary skills and keeps a stable remainder on downgrade', () => {
    expect(eligibleSpecialties(['c', 'a', 'b'], 'c', 1)).toEqual(['c']);
    expect(eligibleSpecialties(['c', 'a', 'b'], 'c', 2)).toEqual(['c', 'a']);
    expect(eligibleSpecialties(['c', 'a', 'b'], 'd', 1)).toEqual(['a']);
    expect(eligibleSpecialties(['c', 'a', 'b'], null, null)).toEqual(['a', 'b', 'c']);
  });
  it('prioritizes only recommended quotes, never an explicit customer sort', () => {
    expect(orderByForSort('recommended')[0]).toEqual({ isPriorityRanked: 'desc' });
    expect(orderByForSort('recommended')).not.toContainEqual({ amount: 'asc' });
    expect(orderByForSort('price')).toEqual([
      { amountScale: { sort: 'asc', nulls: 'last' } },
      { currency: 'asc' },
      { pricingType: 'desc' },
      { amount: 'asc' },
      { id: 'asc' },
    ]);
    expect(orderByForSort('rating')[0]).toEqual({ provider: { ratingAvg: 'desc' } });
    expect(orderByForSort('submittedAt')[0]).toEqual({ submittedAt: 'desc' });
  });
});
