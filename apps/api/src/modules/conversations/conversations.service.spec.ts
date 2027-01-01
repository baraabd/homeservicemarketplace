import type {
  Booking,
  Conversation,
  Message,
  ProviderProfile,
} from '@homeservicemarketplace/database';
import { ConversationParticipantRole } from '@homeservicemarketplace/database';
import { Prisma } from '@homeservicemarketplace/database';

import type { BookingRepository } from '../../infrastructure/persistence/bookings/booking.repository';
import type { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import type {
  ConversationRepository,
  ConversationWithRelations,
} from '../../infrastructure/persistence/conversations/conversation.repository';
import type {
  ConversationParticipantRepository,
  ParticipantWithContext,
} from '../../infrastructure/persistence/conversations/conversation-participant.repository';
import type { MessageRepository } from '../../infrastructure/persistence/conversations/message.repository';
import { withWriteRecheck } from '../../infrastructure/prisma/marketplace-write-admission';
import type { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import type { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import { AppError } from '../../shared/errors/app-error';
import { ConversationsService } from './conversations.service';
import type { RequestInquiryPolicy } from './request-inquiry.policy';

function makeTx(): TransactionRunner {
  return {
    run: <T>(fn: (tx: undefined) => Promise<T>) => fn(undefined),
  } as unknown as TransactionRunner;
}

function makeProvider(over: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    serviceAreaCityId: null,
    id: 'pp-omar',
    publicCode: 'P268K4M2P',
    userId: null,
    displayName: 'Omar Al-Khalid',
    initials: 'OK',
    avatarUrl: null,
    ratingAvg: 4.9,
    reviewCount: 312,
    completedJobs: 540,
    verified: true,
    topPro: true,
    bio: null,
    headline: null,
    phoneNumber: null,
    serviceAreaCity: null,
    serviceAreaCityKey: null,
    serviceAreaRevision: 0,
    annualEnrolled: false,
    directoryHandle: 'de092fa9-1408-4701-9ae3-411bd2baf974',
    // Sprint 7 — lifecycle axes; null until the backfill runs.
    onboardingState: null,
    verificationState: null,
    standingState: null,
    subscriptionTier: null,
    lifecycleSource: null,
    lifecycleSyncedAt: null,
    // Sprint 8 — onboarding journey fields; null until the wizard runs.
    providerType: null,
    legalBusinessName: null,
    phoneVerifiedAt: null,
    profileImageUrl: null,
    yearsOfExperience: null,
    professionSince: null,
    transportMode: null,
    // Sprint 9B.18 — the full set alongside the primary. Empty here: this
    // fixture predates the concept and asserts nothing about transport.
    // Sprint 9B.19 — the normalised country code beside the display name.
    serviceAreaCountryCode: null,
    transportModes: [],
    primaryServiceCategoryId: null,
    workshopAddressLine: null,
    workshopLat: null,
    workshopLng: null,
    additionalInformation: null,
    acceptedConsentVersion: null,
    consentAcceptedAt: null,
    serviceAreaCountry: null,
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    availability: 'OFFLINE',
    status: 'ACTIVE',
    reviewNotes: null,
    // Phase 4 onboarding lifecycle columns. An ACTIVE fixture is a provider
    // that already went through submit → approve, so it carries both stamps.
    submittedForReviewAt: new Date('2026-04-28T00:00:00.000Z'),
    reviewedAt: new Date('2026-04-28T00:00:00.000Z'),
    reviewedByUserId: null,
    rejectionReason: null,
    createdAt: new Date('2026-04-29T00:00:00.000Z'),
    updatedAt: new Date('2026-04-29T00:00:00.000Z'),
    deletedAt: null,
    ...over,
  };
}

function makeSeekerUser(over: Partial<{ id: string; firstName: string; lastName: string }> = {}): {
  id: string;
  firstName: string;
  lastName: string;
} {
  return {
    id: 'user-1',
    firstName: 'Layla',
    lastName: 'Mansour',
    ...over,
  };
}

function makeBooking(over: Partial<Booking> = {}): Booking {
  return {
    id: 'bk-1',
    publicCode: 'K268K4M2P',
    requestId: 'req-1',
    bidId: 'bid-1',
    seekerUserId: 'user-1',
    providerId: 'pp-omar',
    status: 'SCHEDULED',
    scheduledAt: null,
    priceAmount: 35,
    currency: 'USD',
    createdAt: new Date('2026-04-29T01:00:00.000Z'),
    updatedAt: new Date('2026-04-29T01:00:00.000Z'),
    deletedAt: null,
    ...over,
  } as Booking;
}

function makeConversation(over: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-1',
    publicCode: 'C268K4M2P',
    requestId: 'req-1',
    bookingId: 'bk-1',
    createdAt: new Date('2026-04-29T02:00:00.000Z'),
    updatedAt: new Date('2026-04-29T02:00:00.000Z'),
    deletedAt: null,
    ...over,
  } as Conversation;
}

function makeParticipant(over: Partial<ParticipantWithContext> = {}): ParticipantWithContext {
  return {
    id: 'pcp-self',
    conversation: { bookingId: 'bk-1', requestId: 'req-1' },
    conversationId: 'conv-1',
    userId: 'user-1',
    providerProfileId: null,
    role: 'SEEKER',
    lastReadAt: null,
    createdAt: new Date('2026-04-29T02:00:00.000Z'),
    ...over,
  };
}

// Default fixture: a SEEKER and PROVIDER both participate, the
// provider has a linked userId (slice 5.5 onwards), and the seeker's
// User row is loaded onto the participant for the role-aware summary.
function makeConvWithRels(
  over: Partial<Conversation> = {},
  messages: Message[] = [],
): ConversationWithRelations {
  return {
    ...makeConversation(over),
    participants: [
      {
        ...makeParticipant({ id: 'p-self', userId: 'user-1', role: 'SEEKER' }),
        provider: null,
        user: makeSeekerUser(),
      },
      {
        ...makeParticipant({
          id: 'p-prov',
          userId: 'user-prov-2',
          providerProfileId: 'pp-omar',
          role: 'PROVIDER',
        }),
        provider: makeProvider({ userId: 'user-prov-2' }),
        user: { id: 'user-prov-2', firstName: 'Omar', lastName: 'Al-Khalid' },
      },
    ],
    messages,
  } as unknown as ConversationWithRelations;
}

// Variant where the provider participant has NO linked userId — used
// for the legacy / unbacked branch of the toSummary mapper.
function makeConvWithUnlinkedProvider(): ConversationWithRelations {
  return {
    ...makeConversation(),
    participants: [
      {
        ...makeParticipant({ id: 'p-self', userId: 'user-1', role: 'SEEKER' }),
        provider: null,
        user: makeSeekerUser(),
      },
      {
        ...makeParticipant({
          id: 'p-prov',
          userId: null,
          providerProfileId: 'pp-omar',
          role: 'PROVIDER',
        }),
        provider: makeProvider(),
        user: null,
      },
    ],
    messages: [],
  } as unknown as ConversationWithRelations;
}

interface Mocks {
  inquiries: {
    open: jest.Mock;
    inspect: jest.Mock;
    authorizeSend: jest.Mock;
  };
  conversations: {
    create: jest.Mock;
    findInquiry: jest.Mock;
    findOwnedBid: jest.Mock;
    attachBooking: jest.Mock;
    findOwnedByUser: jest.Mock;
    findExistingForBooking: jest.Mock;
    listForUser: jest.Mock;
    inboxBids: jest.Mock;
    bumpUpdatedAt: jest.Mock;
  };
  participants: {
    create: jest.Mock;
    findByConversationAndUser: jest.Mock;
    advanceLastReadAt: jest.Mock;
  };
  messages: {
    create: jest.Mock;
    findByIdempotencyKey: jest.Mock;
    listForConversation: jest.Mock;
    countUnreadByConversation: jest.Mock;
    findInConversation: jest.Mock;
  };
  bookings: {
    findOwned: jest.Mock;
    findOwnedByProvider: jest.Mock;
  };
  providers: {
    findByUserId: jest.Mock;
  };
  realtime: {
    publishToRoom: jest.Mock;
    publishFor: jest.Mock;
    publish: jest.Mock;
  };
}

type MocksOverride = { [K in keyof Mocks]?: Partial<Mocks[K]> };

function makeMocks(over: MocksOverride = {}): Mocks {
  return {
    inquiries: {
      open: jest.fn().mockImplementation(async (_provider, _request, _tx, target) => ({
        providerId: target.providerId ?? 'pp-omar',
        seekerUserId: 'user-1',
        bookingId: target.bookingId ?? null,
      })),
      authorizeSend: jest.fn().mockResolvedValue({ recipientUserId: 'user-prov-2' }),
      inspect: jest.fn().mockResolvedValue({
        inquiry: { canReply: true, phase: 'BOOKING' },
        recipientUserId: 'user-prov-2',
      }),
      ...over.inquiries,
    },
    conversations: {
      create: jest.fn().mockResolvedValue(makeConversation()),
      findInquiry: jest.fn().mockResolvedValue(null),
      findOwnedBid: jest.fn().mockResolvedValue(null),
      attachBooking: jest.fn().mockResolvedValue({ id: 'conv-1' }),
      findOwnedByUser: jest.fn().mockResolvedValue(makeConvWithRels()),
      findExistingForBooking: jest.fn().mockResolvedValue(null),
      listForUser: jest.fn().mockResolvedValue([]),
      inboxBids: jest.fn().mockResolvedValue([]),
      bumpUpdatedAt: jest.fn().mockResolvedValue(makeConversation()),
      ...(over.conversations ?? {}),
    },
    participants: {
      create: jest.fn().mockResolvedValue(makeParticipant()),
      findByConversationAndUser: jest.fn().mockResolvedValue(makeParticipant()),
      advanceLastReadAt: jest.fn().mockResolvedValue(makeParticipant()),
      ...(over.participants ?? {}),
    },
    messages: {
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({
        id: 'msg-1',
        conversationId: 'conv-1',
        senderUserId: 'user-1',
        senderRole: 'SEEKER',
        body: 'hi',
        createdAt: new Date('2026-04-29T03:00:00.000Z'),
        deletedAt: null,
      } as unknown as Message),
      listForConversation: jest.fn().mockResolvedValue([]),
      countUnreadByConversation: jest.fn().mockResolvedValue(new Map()),
      findInConversation: jest.fn().mockResolvedValue(null),
      ...(over.messages ?? {}),
    },
    bookings: {
      findOwned: jest.fn().mockResolvedValue({
        ...makeBooking(),
        provider: makeProvider({ userId: 'user-prov-2' }),
      }),
      findOwnedByProvider: jest.fn().mockResolvedValue(null),
      ...(over.bookings ?? {}),
    },
    providers: {
      findByUserId: jest.fn().mockResolvedValue(null),
      ...(over.providers ?? {}),
    },
    realtime: {
      publishToRoom: jest.fn(),
      publishFor: jest.fn(),
      publish: jest.fn(),
      ...(over.realtime ?? {}),
    },
  };
}

function makeService(m: Mocks, tx = makeTx()) {
  return new ConversationsService(
    m.conversations as unknown as ConversationRepository,
    m.participants as unknown as ConversationParticipantRepository,
    m.messages as unknown as MessageRepository,
    m.bookings as unknown as BookingRepository,
    m.providers as unknown as ProviderProfileRepository,
    tx,
    m.realtime as unknown as RealtimeEventsPublisher,
    m.inquiries as unknown as RequestInquiryPolicy,
  );
}

describe('ConversationsService', () => {
  describe('private request inquiries', () => {
    const conversation = { requestId: 'req-1', bookingId: null };
    const inquiry = { canReply: true, serviceName: 'Plumbing', serviceNameAr: 'السباكة' };

    it('checks eligibility before looking up an existing inquiry', async () => {
      const m = makeMocks();
      m.inquiries.open.mockRejectedValue(new AppError('FORBIDDEN', 'Paid plan required.', 403));
      await expect(
        makeService(m).getOrCreateForRequest('user-prov-2', 'req-1'),
      ).rejects.toMatchObject({ status: 403 });
      expect(m.conversations.findInquiry).not.toHaveBeenCalled();
      expect(m.conversations.create).not.toHaveBeenCalled();
    });

    it('uses the authorized participant pair and reuses their request thread', async () => {
      const m = makeMocks();
      m.conversations.findOwnedByUser.mockResolvedValue(makeConvWithRels(conversation));
      const service = makeService(m);
      const opened = await service.getOrCreateForRequest('user-prov-2', 'req-1');
      expect(opened.conversation).toMatchObject({
        ...conversation,
        otherParticipant: { displayName: 'Layla M.' },
      });
      expect(m.conversations.findInquiry).toHaveBeenCalledWith(
        'req-1',
        'user-prov-2',
        'pp-omar',
        'user-1',
        undefined,
      );
      expect(m.conversations.create).toHaveBeenCalledWith(conversation, undefined);
      expect(m.participants.create).toHaveBeenCalledTimes(2);
      m.conversations.findInquiry.mockResolvedValue({ id: 'conv-1' });
      await expect(service.getOrCreateForRequest('user-prov-2', 'req-1')).resolves.toEqual(opened);
      expect(m.inquiries.open).toHaveBeenCalledTimes(2);
      expect(m.realtime.publishFor).not.toHaveBeenCalled();
      expect(m.conversations.create).toHaveBeenCalledTimes(1);
      expect(m.messages.create).not.toHaveBeenCalled();
    });

    it('resolves a customer-initiated room strictly from an owned bid', async () => {
      const m = makeMocks();
      const service = makeService(m);
      await expect(service.getOrCreateForBid('user-1', 'foreign')).rejects.toMatchObject({
        status: 404,
      });
      expect(m.inquiries.open).not.toHaveBeenCalled();
      m.conversations.findOwnedBid.mockResolvedValue({
        requestId: 'req-1',
        providerId: 'pp-omar',
        provider: { userId: 'user-prov-2' },
      });
      m.conversations.findOwnedByUser.mockResolvedValue(makeConvWithRels(conversation));
      await service.getOrCreateForBid('user-1', 'bid-1');
      expect(m.inquiries.open).toHaveBeenCalledWith(
        'user-prov-2',
        'req-1',
        undefined,
        expect.objectContaining({
          side: 'SEEKER',
          seekerUserId: 'user-1',
          providerId: 'pp-omar',
          bidId: 'bid-1',
        }),
      );
      expect(m.conversations.create).toHaveBeenCalledWith(conversation, undefined);
    });

    it('attaches a just-accepted booking and stores the first subsequent message atomically', async () => {
      const m = makeMocks();
      m.participants.findByConversationAndUser.mockResolvedValue(makeParticipant({ conversation }));
      m.inquiries.authorizeSend.mockResolvedValue({ attachBookingId: 'bk-1' });
      await makeService(m).sendMessage('user-1', 'conv-1', 'See you soon', 'SEEKER');
      expect(m.conversations.attachBooking).toHaveBeenCalledWith('conv-1', 'bk-1', undefined);
      expect(m.messages.create).toHaveBeenCalledTimes(1);
      expect(m.conversations.create).not.toHaveBeenCalled();
    });

    it('does not disclose recipient ids or send a message until the inquiry is writable', async () => {
      const m = makeMocks();
      const participant = makeParticipant({ conversation });
      m.participants.findByConversationAndUser.mockResolvedValue(participant);
      m.inquiries.inspect.mockResolvedValue({ inquiry, recipientUserId: 'user-prov-2' });
      const service = makeService(m);
      await expect(service.listMessages('user-1', 'conv-1', {}, 'SEEKER')).resolves.toEqual({
        items: [],
        nextCursor: null,
        inquiry,
      });
      m.inquiries.authorizeSend.mockRejectedValueOnce(new AppError('FORBIDDEN', 'Closed.', 403));
      await expect(service.sendMessage('user-1', 'conv-1', 'hi', 'SEEKER')).rejects.toMatchObject({
        status: 403,
      });
      expect(m.messages.create).not.toHaveBeenCalled();
      expect(m.realtime.publishFor).not.toHaveBeenCalled();
      await service.sendMessage('user-1', 'conv-1', 'hi', 'SEEKER');
      expect(m.inquiries.authorizeSend).toHaveBeenCalledWith(participant, 'req-1', undefined);
      expect(m.realtime.publishFor).toHaveBeenCalledWith('user-prov-2', 'message.created', {
        conversationId: 'conv-1',
      });
    });
  });

  // ─── list ──────────────────────────────────────────────────────────────
  describe('list', () => {
    it('seeker viewer sees the provider profile as the other participant', async () => {
      const m = makeMocks({
        conversations: { listForUser: jest.fn().mockResolvedValue([makeConvWithRels()]) },
        messages: {
          countUnreadByConversation: jest.fn().mockResolvedValue(new Map([['conv-1', 2]])),
        },
      });
      const out = await makeService(m).list('user-1', ConversationParticipantRole.SEEKER);
      expect(out.items).toHaveLength(1);
      const dto = out.items[0];
      expect(dto.otherParticipant.displayName).toBe('Omar Al-Khalid');
      expect(dto.otherParticipant.initials).toBe('OK');
      expect(dto.unreadCount).toBe(2);
      expect(dto).not.toHaveProperty('participants');
      expect(dto.otherParticipant).not.toHaveProperty('userId');
    });

    it('uses one unread query with independent read positions for multiple jobs with the same pair', async () => {
      const first = makeConvWithRels();
      const lastReadAt = new Date('2026-04-29T04:00:00Z');
      first.participants[0].lastReadAt = lastReadAt;
      const second = makeConvWithRels({ id: 'conv-2', bookingId: null, requestId: 'req-2' });
      const m = makeMocks();
      m.conversations.listForUser.mockResolvedValue([first, second]);
      m.messages.countUnreadByConversation.mockResolvedValue(new Map([['conv-2', 4]]));
      const { items } = await makeService(m).list('user-1', 'SEEKER');
      expect(m.messages.countUnreadByConversation).toHaveBeenCalledTimes(1);
      expect(m.messages.countUnreadByConversation).toHaveBeenCalledWith('user-1', [
        { conversationId: 'conv-1', lastReadAt },
        { conversationId: 'conv-2', lastReadAt: null },
      ]);
      expect(items).toMatchObject([
        { requestId: 'req-1', unreadCount: 0 },
        { requestId: 'req-2', unreadCount: 4 },
      ]);
    });

    it('provider viewer sees a seeker label (first name + last initial), not a provider placeholder', async () => {
      const m = makeMocks({
        conversations: { listForUser: jest.fn().mockResolvedValue([makeConvWithRels()]) },
      });
      const out = await makeService(m).list('user-prov-2', ConversationParticipantRole.PROVIDER);
      expect(out.items).toHaveLength(1);
      const dto = out.items[0];
      // Seeker is Layla Mansour — provider sees a privacy-friendly
      // "Layla M." label, NOT the legacy "Provider" placeholder and
      // NOT the seeker's full last name.
      expect(dto.otherParticipant.displayName).toBe('Layla M.');
      expect(dto.otherParticipant.initials).toBe('LM');
      expect(dto.otherParticipant.avatarUrl).toBeNull();
      // The seeker user's id and email are never on the wire.
      expect(dto.otherParticipant).not.toHaveProperty('userId');
      expect(dto.otherParticipant).not.toHaveProperty('email');
    });

    it('legacy unlinked provider participant still maps to provider profile for the seeker', async () => {
      const m = makeMocks({
        conversations: {
          listForUser: jest.fn().mockResolvedValue([makeConvWithUnlinkedProvider()]),
        },
      });
      const out = await makeService(m).list('user-1', ConversationParticipantRole.SEEKER);
      const dto = out.items[0];
      expect(dto.otherParticipant.displayName).toBe('Omar Al-Khalid');
    });

    it('empty list returns 200-shape with empty items', async () => {
      const m = makeMocks();
      const out = await makeService(m).list('user-1', ConversationParticipantRole.SEEKER);
      expect(out).toEqual({ items: [], nextCursor: null });
    });

    it('continues only from an owned cursor on the requested participant side', async () => {
      const m = makeMocks({
        conversations: {
          listForUser: jest
            .fn()
            .mockResolvedValue([makeConvWithRels({ id: 'c-2' }), makeConvWithRels({ id: 'c-3' })]),
        },
      });
      const result = await makeService(m).list('user-1', ConversationParticipantRole.SEEKER, {
        limit: 1,
        cursor: 'conv-1',
      });
      expect(result.items.map((item) => item.id)).toEqual(['c-2']);
      expect(result.nextCursor).toBe('c-2');
      expect(m.conversations.listForUser).toHaveBeenCalledWith({
        userId: 'user-1',
        role: 'SEEKER',
        take: 2,
        cursor: 'conv-1',
      });
    });

    it('refuses a missing, foreign or other-role cursor before listing', async () => {
      for (const anchor of [null, makeConvWithRels()]) {
        const m = makeMocks({
          conversations: { findOwnedByUser: jest.fn().mockResolvedValue(anchor) },
        });
        await expect(
          makeService(m).list('user-1', ConversationParticipantRole.PROVIDER, {
            cursor: 'foreign-or-other-side',
          }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(m.conversations.listForUser).not.toHaveBeenCalled();
      }
    });
  });

  // ─── getOrCreateForBooking ─────────────────────────────────────────────
  describe('getOrCreateForBooking', () => {
    it('returns the existing conversation when one already exists (idempotent)', async () => {
      const existing = makeConvWithRels();
      const m = makeMocks({
        conversations: { findExistingForBooking: jest.fn().mockResolvedValue(existing) },
      });
      const out = await makeService(m).getOrCreateForBooking(
        'user-1',
        'bk-1',
        ConversationParticipantRole.SEEKER,
      );
      expect(out.conversation.id).toBe('conv-1');
      expect(m.realtime.publishFor).not.toHaveBeenCalled();
      expect(m.conversations.create).not.toHaveBeenCalled();
      expect(m.participants.create).not.toHaveBeenCalled();
    });

    it('checks eligibility before re-opening an existing booking', async () => {
      const m = makeMocks();
      m.inquiries.open.mockRejectedValue(new AppError('FORBIDDEN', 'Not eligible.', 403));
      m.conversations.findExistingForBooking.mockResolvedValue(makeConvWithRels());
      await expect(
        makeService(m).getOrCreateForBooking('user-1', 'bk-1', 'SEEKER'),
      ).rejects.toMatchObject({ status: 403 });
      expect(m.conversations.findExistingForBooking).not.toHaveBeenCalled();
      expect(m.conversations.create).not.toHaveBeenCalled();
    });

    it('promotes only the winning provider’s room without replacing messages or read positions', async () => {
      const m = makeMocks();
      m.conversations.findInquiry.mockResolvedValue({ id: 'conv-1' });
      const opened = await makeService(m).getOrCreateForBooking('user-1', 'bk-1', 'SEEKER');
      expect(opened.conversation).toMatchObject({ bookingId: 'bk-1', id: 'conv-1' });
      expect(m.realtime.publishFor).toHaveBeenCalledTimes(2);
      expect(m.realtime.publishFor).toHaveBeenCalledWith('user-1', 'resource.changed', {
        domain: 'chat',
      });
      expect(m.realtime.publishFor).toHaveBeenCalledWith('user-prov-2', 'resource.changed', {
        domain: 'chat',
      });
      expect(m.conversations.findInquiry).toHaveBeenCalledWith(
        'req-1',
        'user-prov-2',
        'pp-omar',
        'user-1',
        undefined,
      );
      expect(m.conversations.attachBooking).toHaveBeenCalledWith('conv-1', 'bk-1', undefined);
      expect(m.conversations.create).not.toHaveBeenCalled();
      expect(m.participants.create).not.toHaveBeenCalled();
    });

    it('creates conversation + 2 participants in a transaction when none exists', async () => {
      const m = makeMocks();
      const out = await makeService(m).getOrCreateForBooking(
        'user-1',
        'bk-1',
        ConversationParticipantRole.SEEKER,
      );
      expect(out.conversation.id).toBe('conv-1');
      expect(m.participants.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          providerProfileId: null,
          role: 'SEEKER',
        }),
        undefined,
      );
      expect(m.participants.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-prov-2',
          providerProfileId: 'pp-omar',
          role: 'PROVIDER',
        }),
        undefined,
      );
    });

    it('rejects with NOT_FOUND on a foreign booking (no leak)', async () => {
      const m = makeMocks({
        conversations: { findExistingForBooking: jest.fn().mockResolvedValue(null) },
        bookings: {
          findOwned: jest.fn().mockResolvedValue(null),
          findOwnedByProvider: jest.fn().mockResolvedValue(null),
        },
        providers: { findByUserId: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        makeService(m).getOrCreateForBooking(
          'user-attacker',
          'bk-victim',
          ConversationParticipantRole.SEEKER,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
      expect(m.conversations.create).not.toHaveBeenCalled();
      expect(m.participants.create).not.toHaveBeenCalled();
    });

    it('seeker-initiated: provider participant userId tracks the provider profiles userId (slice 5.5)', async () => {
      const linkedProvider = makeProvider({ id: 'pp-linked', userId: 'user-prov-2' });
      const m = makeMocks({
        bookings: {
          findOwned: jest.fn().mockResolvedValue({
            ...makeBooking({ providerId: 'pp-linked' }),
            provider: linkedProvider,
          }),
        },
      });
      await makeService(m).getOrCreateForBooking(
        'user-1',
        'bk-1',
        ConversationParticipantRole.SEEKER,
      );
      expect(m.participants.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-prov-2',
          providerProfileId: 'pp-linked',
          role: 'PROVIDER',
        }),
        undefined,
      );
    });

    it('provider-initiated: resolves the booking via providerProfile and creates participants', async () => {
      const linkedProvider = makeProvider({ id: 'pp-prov', userId: 'user-prov-2' });
      const m = makeMocks({
        bookings: {
          findOwned: jest.fn().mockResolvedValue(null),
          findOwnedByProvider: jest.fn().mockResolvedValue({
            ...makeBooking({ providerId: 'pp-prov', seekerUserId: 'user-1' }),
            provider: linkedProvider,
          }),
        },
        providers: {
          findByUserId: jest.fn().mockResolvedValue({ id: 'pp-prov', userId: 'user-prov-2' }),
        },
      });
      const out = await makeService(m).getOrCreateForBooking(
        'user-prov-2',
        'bk-1',
        ConversationParticipantRole.PROVIDER,
      );
      expect(out.conversation.id).toBe('conv-1');
      expect(m.bookings.findOwnedByProvider).toHaveBeenCalledWith('bk-1', 'pp-prov', undefined);
      expect(m.participants.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-1', role: 'SEEKER' }),
        undefined,
      );
      expect(m.participants.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-prov-2',
          providerProfileId: 'pp-prov',
          role: 'PROVIDER',
        }),
        undefined,
      );
    });

    // Sprint 7.3 — DB-level race protection. Two concurrent
    // getOrCreate requests pass the fast-path existence check; the
    // loser's INSERT fires P2002 on the partial unique index and the
    // service re-fetches the winner instead of bubbling a Prisma
    // error to the client.
    it('resolves the concurrent-create race by re-fetching the winner on P2002', async () => {
      const winner = makeConvWithRels();
      // First call: existence check finds nothing (we're racing).
      // Second call: post-conflict re-fetch finds the winner.
      const findExisting = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(winner);

      // The conversation.create raises Prisma's unique-constraint
      // error tagged with the partial index name from the migration.
      const conflict = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: 'Conversation_bookingId_live_unique' },
      });
      const createConv = jest.fn().mockRejectedValue(conflict);

      const m = makeMocks({
        conversations: {
          findExistingForBooking: findExisting,
          create: createConv,
        },
      });

      const out = await makeService(m).getOrCreateForBooking(
        'user-1',
        'bk-1',
        ConversationParticipantRole.SEEKER,
      );
      expect(out.conversation.id).toBe('conv-1');
      // Loser must NOT call participants.create on the second pass —
      // the create call raised before participants were inserted.
      // We also expect the existence check to have run twice (fast
      // path + post-conflict re-fetch).
      expect(findExisting).toHaveBeenCalledTimes(2);
    });

    it('falls back to a stable CONFLICT when the post-race re-fetch returns nothing', async () => {
      const findExisting = jest.fn().mockResolvedValue(null);
      const conflict = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: 'Conversation_bookingId_live_unique' },
      });
      const m = makeMocks({
        conversations: {
          findExistingForBooking: findExisting,
          create: jest.fn().mockRejectedValue(conflict),
        },
      });
      await expect(
        makeService(m).getOrCreateForBooking('user-1', 'bk-1', ConversationParticipantRole.SEEKER),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        status: 409,
      });
    });
  });

  // ─── listMessages ──────────────────────────────────────────────────────
  describe('listMessages', () => {
    it('refuses a cursor outside the owned conversation before listing messages', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).listMessages(
          'user-1',
          'conv-1',
          {
            cursor: 'foreign-message',
          },
          ConversationParticipantRole.SEEKER,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(m.messages.findInConversation).toHaveBeenCalledWith('conv-1', 'foreign-message');
      expect(m.messages.listForConversation).not.toHaveBeenCalled();
    });
    it('rejects with NOT_FOUND on a non-participant conversation (no message leak)', async () => {
      const m = makeMocks({
        participants: { findByConversationAndUser: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        makeService(m).listMessages(
          'user-attacker',
          'conv-victim',
          {},
          ConversationParticipantRole.SEEKER,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(m.messages.listForConversation).not.toHaveBeenCalled();
    });

    it('returns oldest-first order with sentByMe derived from session', async () => {
      const messages: Message[] = [
        {
          id: 'm-2',
          conversationId: 'conv-1',
          senderUserId: 'user-1',
          senderRole: 'SEEKER',
          body: 'hello',
          createdAt: new Date('2026-04-29T03:00:00.000Z'),
          deletedAt: null,
        } as unknown as Message,
        {
          id: 'm-1',
          conversationId: 'conv-1',
          senderUserId: null,
          senderRole: 'PROVIDER',
          body: 'welcome',
          createdAt: new Date('2026-04-29T02:30:00.000Z'),
          deletedAt: null,
        } as unknown as Message,
      ];
      const m = makeMocks({
        messages: { listForConversation: jest.fn().mockResolvedValue(messages) },
      });
      const out = await makeService(m).listMessages(
        'user-1',
        'conv-1',
        {},
        ConversationParticipantRole.SEEKER,
      );
      expect(out.items.map((x) => x.id)).toEqual(['m-1', 'm-2']);
      expect(out.items[0].sentByMe).toBe(false);
      expect(out.items[1].sentByMe).toBe(true);
      expect(out.items[0]).not.toHaveProperty('senderUserId');
    });
  });

  // ─── sendMessage ───────────────────────────────────────────────────────
  describe('sendMessage', () => {
    describe('transaction interruption', () => {
      const lost = new Prisma.PrismaClientKnownRequestError('Transaction not found.', {
        code: 'P2028',
        clientVersion: 'test',
      });
      const busy = { status: 503, details: { reason: 'WRITE_CAPACITY', retryAfterSeconds: 2 } };
      const send = (m: Mocks, tx = makeTx()) =>
        makeService(m, tx).sendMessage('user-1', 'conv-1', 'hi', 'SEEKER', 'key-1');

      it('rechecks the session, membership and key before one fresh authorization', async () => {
        const m = makeMocks();
        m.inquiries.authorizeSend.mockRejectedValueOnce(lost);
        const recheck = jest.fn(async () => {
          expect(m.participants.findByConversationAndUser).toHaveBeenCalledTimes(1);
          expect(m.messages.create).not.toHaveBeenCalled();
        });
        await withWriteRecheck(recheck, () => send(m));
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(m.participants.findByConversationAndUser).toHaveBeenCalledTimes(2);
        expect(m.messages.findByIdempotencyKey).toHaveBeenCalledTimes(2);
        expect(m.inquiries.authorizeSend).toHaveBeenCalledTimes(2);
        expect(m.messages.create).toHaveBeenCalledTimes(1);
        expect(m.messages.create).toHaveBeenCalledWith(
          expect.objectContaining({ idempotencyKey: 'key-1' }),
          undefined,
        );
        expect(m.realtime.publishToRoom).toHaveBeenCalledTimes(1);
      });

      it('returns a concurrent winner without a second insert or broadcast', async () => {
        const m = makeMocks();
        m.inquiries.authorizeSend.mockRejectedValueOnce(lost);
        const prior = { id: 'm', body: 'hi', senderUserId: 'user-1', createdAt: new Date() };
        m.messages.findByIdempotencyKey.mockResolvedValueOnce(null).mockResolvedValueOnce(prior);
        await expect(
          withWriteRecheck(
            async () => {},
            () => send(m),
          ),
        ).resolves.toMatchObject({
          replayed: true,
          message: { id: 'm' },
        });
        expect(m.messages.create).not.toHaveBeenCalled();
        expect(m.realtime.publishToRoom).not.toHaveBeenCalled();
      });

      it('stops if the original session or room access was revoked', async () => {
        const m = makeMocks();
        const revoked = new AppError('FORBIDDEN', 'Revoked.', 403);
        m.inquiries.authorizeSend.mockRejectedValueOnce(lost);
        await expect(
          withWriteRecheck(jest.fn().mockRejectedValue(revoked), () => send(m)),
        ).rejects.toBe(revoked);
        expect(m.inquiries.authorizeSend).toHaveBeenCalledTimes(1);
        m.inquiries.authorizeSend.mockRejectedValueOnce(lost).mockRejectedValueOnce(revoked);
        await expect(
          withWriteRecheck(
            async () => {},
            () => send(m),
          ),
        ).rejects.toBe(revoked);
        expect(m.messages.create).not.toHaveBeenCalled();
        expect(m.realtime.publishToRoom).not.toHaveBeenCalled();
      });

      it('bounds recovery and never retries without a key and session recheck', async () => {
        const m = makeMocks();
        m.inquiries.authorizeSend.mockRejectedValue(lost);
        const recheck = jest.fn().mockResolvedValue(undefined);
        await expect(send(m)).rejects.toMatchObject(busy);
        await expect(
          withWriteRecheck(recheck, () =>
            makeService(m).sendMessage('user-1', 'conv-1', 'hi', 'SEEKER'),
          ),
        ).rejects.toMatchObject(busy);
        expect(m.inquiries.authorizeSend).toHaveBeenCalledTimes(2);
        expect(recheck).not.toHaveBeenCalled();
        await expect(withWriteRecheck(recheck, () => send(m))).rejects.toMatchObject(busy);
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(m.inquiries.authorizeSend).toHaveBeenCalledTimes(4);
        expect(m.messages.create).not.toHaveBeenCalled();
      });

      it.each(['attachBooking', 'create', 'bumpUpdatedAt', 'commit'])(
        'does not retry or relabel a lost %s',
        async (phase) => {
          const m = makeMocks();
          const tx = makeTx();
          if (phase === 'attachBooking') {
            m.inquiries.authorizeSend.mockResolvedValueOnce({ attachBookingId: 'bk-1' });
            m.conversations.attachBooking.mockRejectedValueOnce(lost);
          } else if (phase === 'create') m.messages.create.mockRejectedValueOnce(lost);
          else if (phase === 'bumpUpdatedAt')
            m.conversations.bumpUpdatedAt.mockRejectedValueOnce(lost);
          else {
            const run = tx.run;
            tx.run = async (fn) => {
              await run(fn);
              throw lost;
            };
          }
          const recheck = jest.fn().mockResolvedValue(undefined);
          await expect(withWriteRecheck(recheck, () => send(m, tx))).rejects.toBe(lost);
          expect(recheck).not.toHaveBeenCalled();
          expect(m.inquiries.authorizeSend).toHaveBeenCalledTimes(1);
          expect(m.messages.create).toHaveBeenCalledTimes(phase === 'attachBooking' ? 0 : 1);
          expect(m.realtime.publishToRoom).not.toHaveBeenCalled();
        },
      );
    });

    it('rejects with NOT_FOUND when the user is not a participant', async () => {
      const m = makeMocks({
        participants: { findByConversationAndUser: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        makeService(m).sendMessage(
          'user-attacker',
          'conv-victim',
          'hi',
          ConversationParticipantRole.SEEKER,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(m.messages.create).not.toHaveBeenCalled();
      expect(m.conversations.bumpUpdatedAt).not.toHaveBeenCalled();
      // No realtime fan-out on the rejection path.
      expect(m.realtime.publishToRoom).not.toHaveBeenCalled();
    });

    it('keeps unlinked legacy history read-only instead of bypassing plan checks', async () => {
      const m = makeMocks();
      m.participants.findByConversationAndUser.mockResolvedValue(
        makeParticipant({
          conversation: { requestId: null, bookingId: null },
        }),
      );
      const service = makeService(m);
      await expect(service.listMessages('user-1', 'conv-1', {}, 'SEEKER')).resolves.toMatchObject({
        items: [],
        inquiry: { canReply: false, reason: 'UNAVAILABLE' },
      });
      await expect(service.sendMessage('user-1', 'conv-1', 'new', 'SEEKER')).rejects.toMatchObject({
        status: 403,
      });
      expect(m.messages.create).not.toHaveBeenCalled();
    });

    it('seeker send: persists with senderRole=SEEKER derived from participant + publishes message.created', async () => {
      const m = makeMocks({
        participants: {
          findByConversationAndUser: jest
            .fn()
            .mockResolvedValue(makeParticipant({ userId: 'user-1', role: 'SEEKER' })),
        },
        messages: {
          create: jest.fn().mockResolvedValue({
            id: 'msg-1',
            conversationId: 'conv-1',
            senderUserId: 'user-1',
            senderRole: 'SEEKER',
            body: 'hi from seeker',
            createdAt: new Date('2026-04-29T03:00:00.000Z'),
            deletedAt: null,
          } as unknown as Message),
        },
      });
      const out = await makeService(m).sendMessage(
        'user-1',
        'conv-1',
        'hi from seeker',
        ConversationParticipantRole.SEEKER,
      );
      expect(m.messages.create).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: 'conv-1',
          senderUserId: 'user-1',
          senderRole: 'SEEKER',
          body: 'hi from seeker',
        }),
        undefined,
      );
      expect(m.conversations.bumpUpdatedAt).toHaveBeenCalledWith('conv-1', undefined);
      expect(out.message.sentByMe).toBe(true);
      // Realtime fan-out targets the conversation room, not a user
      // room (so both seeker + provider sockets receive it).
      expect(m.realtime.publishToRoom).toHaveBeenCalledWith(
        'conversation:conv-1',
        'message.created',
        expect.objectContaining({
          conversationId: 'conv-1',
          message: expect.objectContaining({
            id: 'msg-1',
            senderRole: 'SEEKER',
            body: 'hi from seeker',
          }),
        }),
      );
      // Broadcast payload MUST NOT leak senderUserId (PII boundary).
      const [, , payload] = m.realtime.publishToRoom.mock.calls[0];
      expect(payload.message).not.toHaveProperty('senderUserId');
      // Broadcast also drops sentByMe — receivers derive it client-side.
      expect(payload.message).not.toHaveProperty('sentByMe');
    });

    it('provider send: persists with senderRole=PROVIDER (NOT hardcoded SEEKER)', async () => {
      const providerParticipant = makeParticipant({
        id: 'p-prov',
        userId: 'user-prov-2',
        providerProfileId: 'pp-omar',
        role: 'PROVIDER',
      });
      const m = makeMocks({
        participants: {
          findByConversationAndUser: jest.fn().mockResolvedValue(providerParticipant),
        },
        messages: {
          create: jest.fn().mockResolvedValue({
            id: 'msg-prov-1',
            conversationId: 'conv-1',
            senderUserId: 'user-prov-2',
            senderRole: 'PROVIDER',
            body: 'on my way',
            createdAt: new Date('2026-04-29T03:30:00.000Z'),
            deletedAt: null,
          } as unknown as Message),
        },
      });
      const out = await makeService(m).sendMessage(
        'user-prov-2',
        'conv-1',
        'on my way',
        ConversationParticipantRole.PROVIDER,
      );
      expect(m.messages.create).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: 'conv-1',
          senderUserId: 'user-prov-2',
          senderRole: 'PROVIDER',
          body: 'on my way',
        }),
        undefined,
      );
      expect(out.message.sentByMe).toBe(true);
      expect(out.message.senderRole).toBe('PROVIDER');
      // Realtime envelope reflects the provider role.
      expect(m.realtime.publishToRoom).toHaveBeenCalledWith(
        'conversation:conv-1',
        'message.created',
        expect.objectContaining({
          message: expect.objectContaining({ senderRole: 'PROVIDER' }),
        }),
      );
    });
  });

  // ─── markRead ──────────────────────────────────────────────────────────
  describe('markRead', () => {
    it('sets the participants lastReadAt and returns ISO timestamp', async () => {
      const m = makeMocks();
      const out = await makeService(m).markRead(
        'user-1',
        'conv-1',
        ConversationParticipantRole.SEEKER,
      );
      expect(m.participants.advanceLastReadAt).toHaveBeenCalled();
      expect(typeof out.lastReadAt).toBe('string');
      expect(() => new Date(out.lastReadAt).toISOString()).not.toThrow();
    });

    it('rejects with NOT_FOUND when the user is not a participant', async () => {
      const m = makeMocks({
        participants: { findByConversationAndUser: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        makeService(m).markRead('user-attacker', 'conv-victim', ConversationParticipantRole.SEEKER),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(m.participants.advanceLastReadAt).not.toHaveBeenCalled();
    });

    it('R17: reads up to the named message at its stored time, not the clock', async () => {
      const seenAt = new Date('2026-04-29T03:00:00.000Z');
      const m = makeMocks({
        messages: {
          findInConversation: jest.fn().mockResolvedValue({ id: 'msg-9', createdAt: seenAt }),
        },
        participants: {
          advanceLastReadAt: jest.fn().mockResolvedValue(makeParticipant({ lastReadAt: seenAt })),
        },
      });
      const out = await makeService(m).markRead(
        'user-1',
        'conv-1',
        ConversationParticipantRole.SEEKER,
        'msg-9',
      );
      expect(m.messages.findInConversation).toHaveBeenCalledWith('conv-1', 'msg-9');
      expect(m.participants.advanceLastReadAt).toHaveBeenCalledWith('pcp-self', seenAt);
      expect(out).toEqual({ lastReadAt: seenAt.toISOString() });
    });

    it('R17: a message outside the conversation is NOT_FOUND and moves nothing', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).markRead('user-1', 'conv-1', ConversationParticipantRole.SEEKER, 'foreign'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(m.participants.advanceLastReadAt).not.toHaveBeenCalled();
    });

    it('R17: answers with the stored position when a newer read already happened', async () => {
      const newer = new Date('2026-04-29T05:00:00.000Z');
      const m = makeMocks({
        messages: {
          findInConversation: jest
            .fn()
            .mockResolvedValue({ id: 'msg-1', createdAt: new Date('2026-04-29T03:00:00.000Z') }),
        },
        participants: {
          advanceLastReadAt: jest.fn().mockResolvedValue(makeParticipant({ lastReadAt: newer })),
        },
      });
      const out = await makeService(m).markRead(
        'user-1',
        'conv-1',
        ConversationParticipantRole.SEEKER,
        'msg-1',
      );
      expect(out).toEqual({ lastReadAt: newer.toISOString() });
    });
  });

  // ─── error contract ────────────────────────────────────────────────────
  it('throws AppError on every error path (no raw Prisma errors leak)', async () => {
    const m = makeMocks({
      participants: { findByConversationAndUser: jest.fn().mockResolvedValue(null) },
      conversations: { findExistingForBooking: jest.fn().mockResolvedValue(null) },
      bookings: { findOwned: jest.fn().mockResolvedValue(null) },
    });
    const svc = makeService(m);
    await Promise.all([
      expect(
        svc.getOrCreateForBooking('u', 'b', ConversationParticipantRole.SEEKER),
      ).rejects.toBeInstanceOf(AppError),
      expect(
        svc.listMessages('u', 'c', {}, ConversationParticipantRole.SEEKER),
      ).rejects.toBeInstanceOf(AppError),
      expect(
        svc.sendMessage('u', 'c', 'x', ConversationParticipantRole.SEEKER),
      ).rejects.toBeInstanceOf(AppError),
      expect(svc.markRead('u', 'c', ConversationParticipantRole.SEEKER)).rejects.toBeInstanceOf(
        AppError,
      ),
    ]);
  });
});
