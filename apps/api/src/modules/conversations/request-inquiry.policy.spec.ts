import { ProviderCapability } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';

import * as contact from '../../infrastructure/persistence/conversations/customer-contact';
import * as market from '../provider/available-requests/marketplace-access';
import { RequestInquiryPolicy } from './request-inquiry.policy';

const user = {
  _count: { userRoles: 1 },
  status: 'ACTIVE',
  isActive: true,
  deletedAt: null,
  customerRoleRevokedAt: null,
};
const common = { user, createdAt: new Date(), lastReadAt: null };
const provider = {
  ...common,
  id: 'p1',
  userId: 'provider',
  role: 'PROVIDER',
  providerProfileId: 'p',
} as const;
const seeker = {
  ...common,
  id: 's1',
  userId: 'seeker',
  role: 'SEEKER',
  providerProfileId: null,
} as const;
const context = {
  participants: [provider, seeker],
  request: { category: { labelEn: 'Plumbing', labelAr: 'السباكة' } },
};
const tx = {} as PrismaTx;

function fixture() {
  const conversations = {
    inquiryContext: jest.fn().mockResolvedValue(context),
    messageContext: jest.fn().mockResolvedValue({
      bookingId: 'booking',
      participants: context.participants.map(({ role, userId, providerProfileId }) => ({
        role,
        userId,
        providerProfileId,
      })),
    }),
    bookedMessageLink: jest.fn(),
    findLiveBookingRoom: jest.fn().mockResolvedValue(null),
    lockBookingStatus: jest.fn().mockResolvedValue('SCHEDULED'),
    requestLink: jest.fn().mockResolvedValue({
      _count: { bids: 0 },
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
    lockProvidersForShare: jest.fn(),
    holdersAmong: jest.fn().mockResolvedValue(new Set([provider.userId])),
  };
  const policy = new RequestInquiryPolicy(
    conversations as never,
    requests as never,
    providers as never,
    capabilities as never,
  );
  const contacted = jest
    .spyOn(contact, 'customerContactedRequests')
    .mockResolvedValue(new Set<string>());
  const access = jest.spyOn(market, 'loadMapAccess');
  const messaging = jest.spyOn(market, 'canMessageOnPlan');
  function setPlan(annualPriceSyp: number) {
    messaging.mockResolvedValue(annualPriceSyp > 0);
    const plan = { code: annualPriceSyp > 0 ? 'pro' : 'basic', annualPriceSyp, maxSpecialties: 1 };
    const window = { providerId: 'p' };
    access.mockResolvedValue(new Map([['p', { plan, window } as market.MarketplaceAccess]]));
  }
  setPlan(1_000_000);
  return {
    policy,
    requests,
    capabilities,
    conversations,
    providers,
    setPlan,
    contacted,
    messaging,
  };
}

describe('RequestInquiryPolicy', () => {
  afterEach(() => jest.restoreAllMocks());

  it('authorizes a reply from live room evidence without loading profiles for display or subscription history', async () => {
    const { policy, conversations, capabilities, requests, contacted, messaging, providers } =
      fixture();
    const participant = { ...provider, conversationId: 'c' };
    const lockedProfile = { id: 'p', userId: 'provider', user };
    const booking = {
      id: 'booking',
      providerId: 'p',
      seekerUserId: 'seeker',
      status: 'IN_PROGRESS',
    };
    const link = {
      seekerUserId: 'seeker',
      status: 'BID_ACCEPTED',
      bookings: [booking],
      lockedProfile,
    };
    conversations.bookedMessageLink.mockResolvedValue(link);
    contacted.mockResolvedValue(new Set(['r']));
    await expect(policy.authorizeSend(participant, 'r', tx)).resolves.toEqual({
      recipientUserId: 'seeker',
    });
    expect(conversations.inquiryContext).not.toHaveBeenCalled();
    expect(messaging).not.toHaveBeenCalled();
    expect(requests.lockForLifecycle).toHaveBeenCalledWith('r', tx);
    expect(capabilities.lockProvidersForShare).toHaveBeenCalledWith(['provider'], tx);
    expect(conversations.bookedMessageLink).toHaveBeenCalledWith(
      'r',
      'provider',
      'booking',
      'c',
      tx,
    );
    expect(capabilities.holdersAmong).toHaveBeenCalledWith(
      ['provider'],
      ProviderCapability.ManageBookings,
      tx,
      [lockedProfile],
    );
    const order = [
      requests.lockForLifecycle,
      capabilities.lockProvidersForShare,
      conversations.bookedMessageLink,
      capabilities.holdersAmong,
    ].map((fn) => fn.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(capabilities.canInTransaction).not.toHaveBeenCalled();
    expect(providers.findMarketplaceProfileByUserId).not.toHaveBeenCalled();
    expect(conversations.lockBookingStatus).not.toHaveBeenCalled();
    expect(contacted).toHaveBeenCalledWith(tx, expect.objectContaining({ id: 'p' }), ['r'], 'c');

    contacted.mockResolvedValue(new Set());
    messaging.mockResolvedValue(false);
    await expect(policy.authorizeSend(participant, 'r', tx)).rejects.toMatchObject({
      status: 403,
      details: { reason: 'CUSTOMER_MESSAGE_REQUIRED' },
    });
    messaging.mockResolvedValue(true);
    await expect(policy.authorizeSend(participant, 'r', tx)).resolves.toMatchObject({
      recipientUserId: 'seeker',
    });
    const closed = { status: 403, details: { reason: 'INQUIRY_CLOSED' } };
    for (const invalid of [
      null, // the booking is missing or concurrently being updated
      { ...link, bookings: [{ ...booking, status: 'COMPLETED' }] },
      { ...link, bookings: [{ ...booking, id: 'another' }] },
      { ...link, bookings: [{ ...booking, seekerUserId: 'another' }] },
      { ...link, lockedProfile: { ...lockedProfile, id: 'another' } },
      { ...link, targetProviderId: 'another' },
    ]) {
      conversations.bookedMessageLink.mockResolvedValueOnce(invalid);
      await expect(policy.authorizeSend(participant, 'r', tx)).rejects.toMatchObject(closed);
    }
    expect(conversations.requestLink).not.toHaveBeenCalled();
    capabilities.holdersAmong.mockResolvedValue(new Set());
    for (const side of [provider, seeker]) {
      await expect(
        policy.authorizeSend({ ...side, conversationId: 'c' }, 'r', tx),
      ).rejects.toMatchObject(closed);
    }
    conversations.messageContext.mockResolvedValue(null);
    await expect(policy.authorizeSend(participant, 'r', tx)).rejects.toMatchObject({ status: 404 });
  });

  it('uses the bid capability and the same strict visibility scope as request detail', async () => {
    const { policy, requests, capabilities } = fixture();
    await expect(policy.open('provider', 'r', tx, { side: 'PROVIDER' })).resolves.toMatchObject({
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
    await expect(policy.open('provider', 'r', tx, { side: 'PROVIDER' })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('does not disclose hidden requests to free users', async () => {
    const { policy, requests, setPlan } = fixture();
    setPlan(0);
    await expect(policy.open('provider', 'r', tx, { side: 'PROVIDER' })).rejects.toMatchObject({
      status: 403,
      details: { reason: 'PAID_PLAN_REQUIRED' },
    });
    requests.findAvailableForProvider.mockResolvedValue(null);
    await expect(policy.open('provider', 'r', tx, { side: 'PROVIDER' })).rejects.toMatchObject({
      status: 404,
    });
  });

  it.each([provider, seeker])(
    'rechecks the provider when $role writes and keeps the history readable after expiry',
    async (side) => {
      const { policy, capabilities, requests, setPlan } = fixture();
      const participant = { ...side, conversationId: 'c' };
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
      setPlan(1_000_000);
      requests.findAvailableForProvider.mockResolvedValue(null);
      await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
        status: 403,
      });
    },
  );

  it.each([provider, seeker])(
    'continues the same conversation for $role after bid and acceptance',
    async (side) => {
      const { policy, requests, capabilities, conversations } = fixture();
      const participant = { ...side, conversationId: 'c' };
      const pending = { id: 'bid', providerId: 'p' };
      const accepted = {
        id: 'booking',
        providerId: 'p',
        seekerUserId: 'seeker',
        bidId: 'bid',
        status: 'SCHEDULED',
      };
      conversations.requestLink.mockResolvedValue({
        seekerUserId: 'seeker',
        status: 'OPEN_FOR_BIDS',
        bids: [pending],
        bookings: [],
      });
      await expect(policy.inspect(participant, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { requestId: 'r', phase: 'BID', canReply: true, canCall: true },
      });
      expect(requests.findAvailableForProvider).not.toHaveBeenCalled();
      expect(capabilities.canInTransaction).toHaveBeenCalledWith(
        'provider',
        ProviderCapability.SubmitBid,
        tx,
      );
      conversations.requestLink.mockResolvedValue({
        seekerUserId: 'seeker',
        status: 'BOOKED',
        bids: [],
        bookings: [accepted],
      });
      await expect(
        policy.open('provider', 'r', tx, { side: 'SEEKER', seekerUserId: 'seeker', bidId: 'bid' }),
      ).resolves.toMatchObject({
        bookingId: 'booking',
        phase: 'BOOKING',
      });
      await expect(policy.inspect(participant, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { canReply: true, canCall: true, phase: 'BOOKING' },
        attachBookingId: 'booking',
      });
      expect(capabilities.canInTransaction).toHaveBeenCalledWith(
        'provider',
        ProviderCapability.ManageBookings,
        tx,
      );
    },
  );

  it.each(['BID', 'BOOKING'] as const)(
    'lets only the customer start a free %s conversation, then permits replies in that room',
    async (phase) => {
      const { policy, conversations, setPlan, contacted, messaging, capabilities } = fixture();
      const booked = phase === 'BOOKING';
      conversations.requestLink.mockResolvedValue({
        seekerUserId: 'seeker',
        status: booked ? 'BOOKED' : 'OPEN_FOR_BIDS',
        bids: booked ? [] : [{ id: 'bid', providerId: 'p' }],
        bookings: booked
          ? [
              {
                id: 'booking',
                providerId: 'p',
                seekerUserId: 'seeker',
                bidId: 'bid',
                status: 'SCHEDULED',
              },
            ]
          : [],
      });
      setPlan(0);
      const customer = { ...seeker, conversationId: 'c' };
      const bidder = { ...provider, conversationId: 'c' };
      const denied = { status: 403, details: { reason: 'CUSTOMER_MESSAGE_REQUIRED' } };
      await expect(
        policy.open('provider', 'r', tx, {
          side: 'SEEKER',
          seekerUserId: 'seeker',
          bidId: 'bid',
        }),
      ).resolves.toMatchObject({ allowed: true, phase });
      await expect(policy.inspect(customer, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { canReply: true, phase },
      });
      expect(messaging).not.toHaveBeenCalled();
      expect(contacted).not.toHaveBeenCalled();
      await expect(
        policy.open('provider', 'r', tx, {
          side: 'PROVIDER',
          ...(booked && { bookingId: 'booking', seekerUserId: 'seeker' }),
        }),
      ).rejects.toMatchObject(denied);
      await expect(policy.inspect(bidder, 'r', 'read', tx)).resolves.toMatchObject({
        inquiry: { canReply: false, canCall: false, phase, reason: 'CUSTOMER_MESSAGE_REQUIRED' },
      });
      await expect(policy.inspect(bidder, 'r', 'call', tx)).resolves.toMatchObject({
        inquiry: { canCall: false },
      });
      await expect(policy.inspect(bidder, 'r', 'answer', tx)).resolves.toMatchObject({
        inquiry: { canCall: true },
      });
      await expect(policy.inspect(bidder, 'r', 'write', tx)).rejects.toMatchObject(denied);
      expect(contacted).toHaveBeenLastCalledWith(
        tx,
        expect.objectContaining({ id: 'p', userId: 'provider' }),
        ['r'],
        'c',
      );
      contacted.mockResolvedValue(new Set(['r']));
      await expect(policy.inspect(bidder, 'r', 'write', tx)).resolves.toMatchObject({
        inquiry: { canReply: true, phase },
      });
      capabilities.canInTransaction.mockResolvedValue(false);
      for (const participant of [bidder, customer]) {
        await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
          status: 403,
          details: { reason: 'INQUIRY_CLOSED' },
        });
      }
    },
  );

  it.each([
    ['COMPLETED', 'BID_ACCEPTED'],
    ['CANCELLED', 'BOOKED'],
    ['IN_PROGRESS', 'CANCELLED'],
    ['SCHEDULED', 'COMPLETED'],
  ])('closes both sides when booking is %s and request is %s', async (status, requestStatus) => {
    const { policy, conversations } = fixture();
    conversations.requestLink.mockResolvedValue({
      seekerUserId: 'seeker',
      status: requestStatus,
      bids: [],
      bookings: [{ id: 'booking', providerId: 'p', seekerUserId: 'seeker', bidId: 'bid', status }],
    });
    for (const side of [provider, seeker]) {
      const participant = { ...side, conversationId: 'c' };
      for (const mode of ['read', 'call', 'answer'] as const) {
        await expect(policy.inspect(participant, 'r', mode, tx)).resolves.toMatchObject({
          inquiry: { canReply: false, canCall: false, reason: 'UNAVAILABLE' },
        });
      }
      await expect(policy.inspect(participant, 'r', 'write', tx)).rejects.toMatchObject({
        status: 403,
        details: { reason: 'INQUIRY_CLOSED' },
      });
    }
    await expect(
      policy.open('provider', 'r', tx, { side: 'PROVIDER', bookingId: 'booking' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('does not grant a paid pre-bid inquiry after a withdrawn offer', async () => {
    const { policy, conversations, requests } = fixture();
    conversations.requestLink.mockResolvedValue({
      _count: { bids: 1 },
      seekerUserId: 'seeker',
      status: 'OPEN_FOR_BIDS',
      bookings: [],
      bids: [],
    });
    await expect(policy.open('provider', 'r', tx, { side: 'PROVIDER' })).rejects.toMatchObject({
      status: 404,
    });
    expect(requests.findAvailableForProvider).not.toHaveBeenCalled();
  });

  it('denies a voice call when the peer has lost access or the room is not one-to-one', async () => {
    const { policy, conversations } = fixture();
    const participant = { ...provider, conversationId: 'c' };
    conversations.requestLink.mockResolvedValue({
      seekerUserId: 'seeker',
      status: 'OPEN_FOR_BIDS',
      bookings: [],
      bids: [{ id: 'bid', providerId: 'p' }],
    });
    for (const participants of [
      [provider, { ...seeker, user: { ...user, isActive: false } }],
      [{ ...provider, user: { ...user, _count: { userRoles: 0 } } }, seeker],
      [provider, { ...seeker, user: { ...user, customerRoleRevokedAt: new Date() } }],
      [provider, seeker, { ...seeker, userId: 'other' }],
    ]) {
      conversations.inquiryContext.mockResolvedValue({ ...context, participants });
      await expect(policy.inspect(participant, 'r', 'call', tx)).resolves.toMatchObject({
        inquiry: { canCall: false },
      });
    }
  });

  it('keeps a legacy split inquiry read-only when another room already serves the booking', async () => {
    const { policy, conversations } = fixture();
    const participant = { ...seeker, conversationId: 'original' };
    conversations.requestLink.mockResolvedValue({
      seekerUserId: 'seeker',
      status: 'BOOKED',
      bids: [],
      bookings: [
        {
          id: 'booking',
          providerId: 'p',
          seekerUserId: 'seeker',
          bidId: 'bid',
          status: 'SCHEDULED',
        },
      ],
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
    await expect(
      policy.open('provider', 'r', tx, {
        side: 'SEEKER',
        seekerUserId: 'seeker',
        bidId: 'withdrawn',
      }),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      policy.open('provider', 'r', tx, { side: 'SEEKER', seekerUserId: 'other' }),
    ).rejects.toMatchObject({ status: 404 });
    conversations.requestLink.mockResolvedValue({
      seekerUserId: 'seeker',
      status: 'BOOKED',
      bids: [],
      bookings: [],
    });
    await expect(policy.open('provider', 'r', tx, { side: 'PROVIDER' })).rejects.toMatchObject({
      status: 404,
    });
  });
});
