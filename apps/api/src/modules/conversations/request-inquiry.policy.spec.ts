import { ProviderCapability } from '@homeservicemarketplace/contracts';
import type { ConversationParticipant, PrismaTx } from '@homeservicemarketplace/database';

import * as market from '../provider/available-requests/marketplace-access';
import { RequestInquiryPolicy } from './request-inquiry.policy';

const provider = { userId: 'provider', role: 'PROVIDER', providerProfileId: 'p' };
const seeker = { userId: 'seeker', role: 'SEEKER', providerProfileId: null };
const context = {
  participants: [provider, seeker],
  request: { category: { labelEn: 'Plumbing', labelAr: 'السباكة' } },
};
const tx = {} as PrismaTx;

function fixture() {
  const conversations = {
    inquiryContext: jest.fn().mockResolvedValue(context),
    findLiveBookingRoom: jest.fn().mockResolvedValue(null),
    requestLink: jest.fn().mockResolvedValue({
      seekerUserId: 'seeker',
      status: 'OPEN_FOR_BIDS',
      bids: [],
      bookings: [],
    }),
  };
  const requests = {
    lockForLifecycle: jest.fn().mockResolvedValue(true),
    findAvailableForProvider: jest.fn().mockResolvedValue({ seekerUserId: seeker.userId }),
  };
  const providers = {
    findMarketplaceProfileByUserId: jest.fn().mockResolvedValue({
      id: 'p',
      userId: provider.userId,
      serviceAreaCountryCode: 'SY',
      serviceAreaCity: 'Aleppo',
      serviceCategories: [{ serviceCategoryId: 'plumbing' }],
    }),
  };
  const capabilities = {
    canInTransaction: jest.fn().mockResolvedValue(true),
    holdersAmong: jest.fn().mockResolvedValue(new Set([provider.userId])),
  };
  const policy = new RequestInquiryPolicy(
    conversations as never,
    requests as never,
    providers as never,
    capabilities as never,
  );
  const access = jest.spyOn(market, 'loadMapAccess');
  const messaging = jest.spyOn(market, 'canMessageOnPlan');
  function setPlan(annualPriceUsd: number) {
    messaging.mockResolvedValue(annualPriceUsd > 0);
    const plan = { code: annualPriceUsd > 0 ? 'pro' : 'basic', annualPriceUsd, maxSpecialties: 1 };
    const window = { providerId: 'p' };
    access.mockResolvedValue(new Map([['p', { plan, window } as market.MarketplaceAccess]]));
  }
  setPlan(80);
  return { policy, requests, capabilities, conversations, setPlan };
}

describe('RequestInquiryPolicy', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses the bid capability and the same strict visibility scope as request detail', async () => {
    const { policy, requests, capabilities } = fixture();
    await expect(policy.open('provider', 'r', tx)).resolves.toMatchObject({
      providerId: 'p',
      seekerUserId: 'seeker',
    });
    expect(requests.lockForLifecycle).toHaveBeenCalledWith('r', tx);
    expect(capabilities.canInTransaction).toHaveBeenCalledWith(
      'provider',
      ProviderCapability.SubmitBid,
      tx,
    );
    expect(requests.findAvailableForProvider).toHaveBeenCalledWith(
      'r',
      expect.objectContaining({
        categoryIds: ['plumbing'],
        excludeSeekerUserId: 'provider',
        excludeBidsByProviderId: 'p',
        serviceArea: expect.objectContaining({ countryCode: 'SY', cityKey: 'aleppo' }),
        access: { providerId: 'p' },
      }),
      tx,
    );
    capabilities.canInTransaction.mockResolvedValue(false);
    await expect(policy.open('provider', 'r', tx)).rejects.toMatchObject({ status: 404 });
  });

  it('does not disclose hidden requests to free users', async () => {
    const { policy, requests, setPlan } = fixture();
    setPlan(0);
    await expect(policy.open('provider', 'r', tx)).rejects.toMatchObject({
      status: 403,
      details: { reason: 'PAID_PLAN_REQUIRED' },
    });
    requests.findAvailableForProvider.mockResolvedValue(null);
    await expect(policy.open('provider', 'r', tx)).rejects.toMatchObject({ status: 404 });
  });

  it.each([provider, seeker])(
    'rechecks the provider when $role writes and keeps the history readable after expiry',
    async (side) => {
      const { policy, capabilities, requests, setPlan } = fixture();
      const participant = { ...side, conversationId: 'c' } as ConversationParticipant;
      await expect(policy.inspect(participant, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { canReply: true },
        recipientUserId: side.role === 'PROVIDER' ? 'seeker' : 'provider',
      });
      expect(capabilities.canInTransaction).toHaveBeenCalledWith(
        'provider',
        ProviderCapability.SubmitBid,
        tx,
      );
      setPlan(0);
      await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
        status: 403,
        details: { reason: 'PAID_PLAN_REQUIRED' },
      });
      await expect(policy.inspect(participant, 'r', 'read', tx)).resolves.toMatchObject({
        inquiry: { canReply: false, serviceName: 'Plumbing', serviceNameAr: 'السباكة' },
      });
      // A renewed plan never grants access to a request no longer visible.
      setPlan(100);
      requests.findAvailableForProvider.mockResolvedValue(null);
      await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
        status: 403,
      });
    },
  );

  it.each([provider, seeker])(
    'continues the same conversation for $role after bid and acceptance',
    async (side) => {
      const { policy, requests, capabilities, conversations, setPlan } = fixture();
      const participant = { ...side, conversationId: 'c' } as ConversationParticipant;
      const pending = { id: 'bid', providerId: 'p' };
      const accepted = { id: 'booking', providerId: 'p', seekerUserId: 'seeker', bidId: 'bid' };
      conversations.requestLink.mockResolvedValue({
        seekerUserId: 'seeker',
        status: 'OPEN_FOR_BIDS',
        bids: [pending],
        bookings: [],
      });
      await expect(policy.inspect(participant, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { requestId: 'r', phase: 'BID', canReply: true },
      });
      expect(requests.findAvailableForProvider).not.toHaveBeenCalled();
      expect(capabilities.canInTransaction).toHaveBeenCalledWith(
        'provider',
        ProviderCapability.SubmitBid,
        tx,
      );
      setPlan(0);
      await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
        status: 403,
        details: { reason: 'PAID_PLAN_REQUIRED' },
      });
      setPlan(100);
      conversations.requestLink.mockResolvedValue({
        seekerUserId: 'seeker',
        status: 'BOOKED',
        bids: [],
        bookings: [accepted],
      });
      await expect(policy.open('provider', 'r', tx, { bidId: 'bid' })).resolves.toMatchObject({
        bookingId: 'booking',
        phase: 'BOOKING',
      });
      await expect(policy.inspect(participant, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { canReply: true, phase: 'BOOKING' },
        attachBookingId: 'booking',
      });
      expect(capabilities.canInTransaction).toHaveBeenCalledWith(
        'provider',
        ProviderCapability.ManageBookings,
        tx,
      );
      setPlan(0);
      await expect(policy.inspect(participant, 'r', 'read', tx)).resolves.toMatchObject({
        inquiry: { canReply: false, phase: 'BOOKING', reason: 'PAID_PLAN_REQUIRED' },
      });
      await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
        status: 403,
      });
    },
  );

  it('keeps a legacy split inquiry read-only when another room already serves the booking', async () => {
    const { policy, conversations } = fixture();
    const participant = { ...seeker, conversationId: 'original' } as ConversationParticipant;
    conversations.requestLink.mockResolvedValue({
      seekerUserId: 'seeker',
      status: 'BOOKED',
      bids: [],
      bookings: [{ id: 'booking', providerId: 'p', seekerUserId: 'seeker', bidId: 'bid' }],
    });
    conversations.findLiveBookingRoom.mockResolvedValue({ id: 'booking-room' });
    await expect(policy.inspect(participant, 'r', 'read', tx)).resolves.toMatchObject({
      inquiry: { canReply: false, reason: 'UNAVAILABLE' },
    });
    await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
      status: 403,
      details: { reason: 'INQUIRY_CLOSED' },
    });
    // Concurrent opening from a booking page has already attached this very room.
    conversations.findLiveBookingRoom.mockResolvedValue({ id: 'original' });
    await expect(policy.inspect(participant, 'r', 'write', tx)).resolves.toMatchObject({
      inquiry: { canReply: true },
      attachBookingId: undefined,
    });
  });

  it('refuses stale bid opens, losing providers, and a participant mismatch', async () => {
    const { policy, conversations } = fixture();
    await expect(policy.open('provider', 'r', tx, { bidId: 'withdrawn' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(policy.open('provider', 'r', tx, { seekerUserId: 'other' })).rejects.toMatchObject(
      { status: 404 },
    );
    conversations.requestLink.mockResolvedValue({
      seekerUserId: 'seeker',
      status: 'BOOKED',
      bids: [],
      bookings: [],
    });
    await expect(policy.open('provider', 'r', tx)).rejects.toMatchObject({ status: 404 });
  });
});
