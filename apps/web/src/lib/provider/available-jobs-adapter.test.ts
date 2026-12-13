import type { ProviderAvailableRequestSummary } from '@homeservicemarketplace/contracts';
import { describe, expect, it } from 'vitest';
import { mapAvailableJobToLegacy } from './available-jobs-adapter';

const request: ProviderAvailableRequestSummary = {
  id: 'r1',
  category: null,
  customServiceText: 'Plumbing',
  description: 'Leak under the sink',
  media: [],
  scheduleType: 'ASAP',
  scheduledAt: null,
  location: { city: 'Aleppo', country: 'SY', lat: 36.2, lng: 37.14 },
  distanceKm: null,
  estimatedDistanceKm: 1.4,
  seeker: { publicLabel: 'Customer', rating: null },
  bidsCount: 10000,
  createdAt: '2026-12-01T10:00:00Z',
};

describe('mapAvailableJobToLegacy', () => {
  it('preserves a busy feed count without materialising placeholder bid objects', () => {
    expect(mapAvailableJobToLegacy(request)).toMatchObject({
      bidsCount: 10000,
      bids: [],
      status: 'bidding',
      distanceKm: null,
      estimatedDistanceKm: 1.4,
    });
  });

  it('carries zero distance independently of the bid count', () => {
    expect(
      mapAvailableJobToLegacy({
        ...request,
        distanceKm: 0,
        estimatedDistanceKm: null,
        bidsCount: 0,
      }),
    ).toMatchObject({
      status: 'pending',
      distanceKm: 0,
      estimatedDistanceKm: null,
    });
  });
});
