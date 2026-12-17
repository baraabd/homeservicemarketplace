import { randomUUID } from 'node:crypto';
import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { BidRepository } from '../../src/infrastructure/persistence/bids/bid.repository';
import { ProviderProfileRepository } from '../../src/infrastructure/persistence/bids/provider-profile.repository';
import { BookingEventRepository } from '../../src/infrastructure/persistence/bookings/booking-event.repository';
import { BookingRepository } from '../../src/infrastructure/persistence/bookings/booking.repository';
import { ConversationParticipantRepository } from '../../src/infrastructure/persistence/conversations/conversation-participant.repository';
import { ConversationRepository } from '../../src/infrastructure/persistence/conversations/conversation.repository';
import { MessageRepository } from '../../src/infrastructure/persistence/conversations/message.repository';
import { NotificationRepository } from '../../src/infrastructure/persistence/notifications/notification.repository';
import { ServiceRequestEventRepository } from '../../src/infrastructure/persistence/requests/service-request-event.repository';
import { ServiceRequestRepository } from '../../src/infrastructure/persistence/requests/service-request.repository';
import { ServiceCategoryRepository } from '../../src/infrastructure/persistence/services/service-category.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { BidsController } from '../../src/modules/bids/bids.controller';
import { BidsService } from '../../src/modules/bids/bids.service';
import { BookingsController } from '../../src/modules/bookings/bookings.controller';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { ConversationVoiceAccess } from '../../src/modules/conversations/conversation-voice-access';
import { ConversationsController } from '../../src/modules/conversations/conversations.controller';
import { ConversationsService } from '../../src/modules/conversations/conversations.service';
import { ProviderConversationsController } from '../../src/modules/conversations/provider-conversations.controller';
import { RequestInquiryPolicy } from '../../src/modules/conversations/request-inquiry.policy';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { AvailableRequestsService } from '../../src/modules/provider/available-requests/available-requests.service';
import { ProviderBidsController } from '../../src/modules/provider/bids/provider-bids.controller';
import { ProviderBidsService } from '../../src/modules/provider/bids/provider-bids.service';
import { ProviderBookingsController } from '../../src/modules/provider/bookings/provider-bookings.controller';
import { ProviderBookingsService } from '../../src/modules/provider/bookings/provider-bookings.service';
import { ProviderCapabilityService } from '../../src/modules/provider/capability/provider-capability.service';
import { RealtimeEventsPublisher } from '../../src/modules/realtime/realtime-events.publisher';
import type { IsolatedDatabase } from '../support/isolated-database';
import { createChatDatabase, grantChatPlan } from '../support/paid-chat';

// Use the real HTTP guards after session resolution, real visibility queries and
// the local annual-plan simulator. Its immutable rows live only in this test DB.
const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbDescribe('Request conversations (HTTP and PostgreSQL)', () => {
  let db: IsolatedDatabase;
  let app: INestApplication;
  const customers = ['owner', 'other', 'guest'];
  const freeProviders = ['free', 'free-booked'];
  const providers = [...freeProviders, 'first', 'second', 'expired', 'team', 'renewal'];
  const provider = '/v1/provider/conversations';
  const customer = '/v1/me/conversations';
  const inbox = jest.fn();

  beforeAll(async () => {
    db = await createChatDatabase('inquiry');
    const moduleRef = await Test.createTestingModule({
      controllers: [
        ProviderConversationsController,
        ConversationsController,
        BidsController,
        ProviderBidsController,
        BookingsController,
        ProviderBookingsController,
      ],
      providers: [
        AvailableRequestsService,
        ServiceCategoryRepository,
        BidsService,
        ProviderBidsService,
        BidRepository,
        BookingEventRepository,
        BookingsService,
        ProviderBookingsService,
        ServiceRequestEventRepository,
        NotificationsService,
        NotificationRepository,
        OutboxRepository,
        ConversationsService,
        ConversationVoiceAccess,
        RequestInquiryPolicy,
        ProviderCapabilityService,
        ConversationRepository,
        ConversationParticipantRepository,
        MessageRepository,
        ServiceRequestRepository,
        ProviderProfileRepository,
        BookingRepository,
        TransactionRunner,
        { provide: PrismaService, useValue: { client: db.prisma } },
        {
          provide: RealtimeEventsPublisher,
          useValue: { publishToRoom: jest.fn(), publishFor: inbox },
        },
        {
          provide: AppConfigService,
          useValue: { get: (key: string) => (key === 'AUTH_COOKIE_PREFIX' ? 'hsm' : undefined) },
        },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          const id = req.header('x-actor');
          req.authTransport = 'cookie';
          req.user = { id, roles: customers.includes(id) ? ['customer'] : ['provider'] };
          return Boolean(id);
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    // Concurrent clients issue a second request independently. Give them one
    // stable listener so Supertest cannot close it after the first response.
    await app.listen(0, '127.0.0.1');

    await db.prisma.user.createMany({
      data: [...customers, ...providers, 'admin'].map((id) => ({
        id,
        email: id + '@example.invalid',
        firstName: id,
        lastName: 'Fixture',
        status: 'ACTIVE' as const,
      })),
    });
    const role = await db.prisma.role.upsert({
      where: { name: 'provider' },
      create: { name: 'provider' },
      update: {},
    });
    await db.prisma.userRole.createMany({
      data: providers.map((userId) => ({ userId, roleId: role.id })),
    });
    await db.prisma.serviceCategory.create({
      data: { id: 'pipes', slug: 'pipes', labelEn: 'Plumbing', labelAr: 'السباكة', icon: 'wrench' },
    });
    const startsAt = new Date(Date.now() - 3_600_000);
    const city = await db.prisma.city.findFirstOrThrow({
      where: { countryCode: 'SY', cityKey: 'aleppo', isActive: true },
    });
    for (const id of providers) {
      await db.prisma.providerProfile.create({
        data: {
          id,
          userId: id,
          displayName: id,
          initials: 'P',
          status: 'ACTIVE',
          serviceAreaCountryCode: 'SY',
          serviceAreaCity: 'Aleppo',
          serviceAreaCityId: city.id,
          serviceAreaCityKey: 'aleppo',
          serviceAreaLat: 36.2,
          serviceAreaLng: 37.16,
          serviceAreaRadiusKm: 30,
          primaryServiceCategoryId: 'pipes',
          serviceCategories: { create: { serviceCategoryId: 'pipes' } },
        },
      });
      if (!freeProviders.includes(id)) await grantChatPlan(db, id, 'admin');
    }
    const jobs = [
      'visible',
      'private',
      'closed',
      'expiry',
      'quoted',
      'new-bid',
      'completed',
      'cancelled',
      'fresh-job',
      'withdrawn',
      'kitchen',
      'bathroom',
      'neighbor',
      'free-bid',
      'free-other',
      'free-booking',
      'renewal',
    ];
    await db.prisma.serviceRequest.createMany({
      data: jobs.map((id) => ({
        id,
        seekerUserId: id === 'neighbor' ? 'other' : id === 'visible' ? 'guest' : 'owner',
        categoryId: 'pipes',
        createdAt: startsAt,
        countryCode: 'SY',
        currency: 'SYP',
        locationLat: 36.201,
        locationLng: 37.16,
        locationCityKey: 'aleppo',
        scheduleType: 'ASAP' as const,
        addressSnapshot: { city: 'Aleppo', country: 'SY' },
        targetProviderId: id === 'private' ? 'second' : null,
      })),
    });
  }, 120_000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await db?.dispose();
    }
  });

  const get = (actor: string, url: string) =>
    request(app.getHttpServer()).get(url).set('x-actor', actor);
  const post = (actor: string, url: string) =>
    request(app.getHttpServer())
      .post(url)
      .set('x-actor', actor)
      .set('Cookie', 'hsm_csrf=test')
      .set('x-csrf-token', 'test');
  const open = (actor: string, job: string) => post(actor, provider + '/requests/' + job);
  const forBid = (bidId: string, actor = 'owner') => post(actor, customer + '/bids/' + bidId);
  const quote = async (actor: string, requestId: string): Promise<string> => {
    const res = await post(actor, '/v1/provider/bids')
      .send({ requestId, currency: 'SYP', amountDecimal: '50', pricingType: 'FIXED' })
      .expect(201);
    return res.body.bid.id;
  };
  const accept = async (requestId: string, bidId: string): Promise<string> => {
    const res = await post('owner', `/v1/me/requests/${requestId}/bids/${bidId}/accept`).expect(
      200,
    );
    return res.body.booking.id;
  };
  const expectBidAccess = async (
    actor: string,
    requestId: string,
    id: string,
    canMessage: boolean,
  ) => {
    const customerBids = await get('owner', `/v1/me/requests/${requestId}/bids`).expect(200);
    const providerBids = await get(actor, '/v1/provider/bids').expect(200);
    expect(customerBids.body.items).toContainEqual(
      expect.objectContaining({ id, canMessage: true }),
    );
    expect(providerBids.body.items).toContainEqual(expect.objectContaining({ id, canMessage }));
  };
  const expectBookingAccess = async (actor: string, bookingId: string, canMessage: boolean) => {
    const forOwner = await get('owner', `/v1/me/bookings/${bookingId}`).expect(200);
    const forProvider = await get(actor, `/v1/me/provider/bookings/${bookingId}`).expect(200);
    expect(forOwner.body.canMessage).toBe(true);
    expect(forProvider.body.canMessage).toBe(canMessage);
  };
  const expire = (providerProfileId: string) =>
    db.prisma.annualPlanSimulation.create({
      data: {
        providerProfileId,
        version: 2,
        action: 'EXPIRE',
        changedByAdminId: 'admin',
        reason: 'Test membership expiry',
      },
    });
  const messages = (id: string, asCustomer = false) =>
    (asCustomer ? customer : provider) + '/' + id + '/messages';

  it('refuses free, hidden and wrong-role requests and requires a CSRF token', async () => {
    await open('free', 'visible').expect(403);
    await open('free', 'private').expect(404);
    await open('first', 'private').expect(404);
    await open('owner', 'visible').expect(403);
    await request(app.getHttpServer())
      .post(provider + '/requests/visible')
      .set('x-actor', 'first')
      .expect(403);
    expect(await db.prisma.conversation.count({ where: { requestId: 'visible' } })).toBe(0);
  });

  it('serializes opening, isolates competing providers and only notifies after a real question', async () => {
    const results = await Promise.all(
      ['first', 'first', 'second'].map((actor) => open(actor, 'visible').expect(200)),
    );
    const [one, again, other] = results.map((r) => r.body.conversation);
    expect(one).toMatchObject({ bookingId: null, requestId: 'visible', id: again.id });
    expect(JSON.stringify(one)).not.toContain('@example.invalid');
    expect(one.canCall).toBe(false);
    expect(await app.get(ConversationVoiceAccess).authorize('first', one.id)).toBeNull();
    expect(other.id).not.toBe(one.id);
    expect((await get('guest', customer).expect(200)).body.items).toEqual([]);
    await post('guest', messages(one.id, true)).send({ body: 'Not invited yet' }).expect(404);
    expect(inbox).not.toHaveBeenCalled();
    await post('first', messages(one.id)).send({ body: 'Where is the leak?' }).expect(201);
    expect(inbox).toHaveBeenCalledWith('guest', 'message.created', { conversationId: one.id });
    const rows = (await get('guest', customer).expect(200)).body.items;
    expect(rows).toMatchObject([{ id: one.id, unreadCount: 1 }]);
    await get('second', messages(one.id)).expect(404);
    await post('first', messages(one.id, true)).send({ body: 'Wrong side' }).expect(404);
    await post('guest', messages(one.id, true)).send({ body: 'Under the sink' }).expect(201);
    const history = (await get('first', messages(one.id)).expect(200)).body;
    expect(history.inquiry).toMatchObject({
      phase: 'REQUEST',
      requestId: 'visible',
      canReply: true,
      canCall: false,
      serviceName: 'Plumbing',
      serviceNameAr: 'السباكة',
    });
    expect(history.items).toMatchObject([
      { senderRole: 'PROVIDER' },
      { senderRole: 'SEEKER', body: 'Under the sink' },
    ]);
    expect(await db.prisma.bid.count({ where: { requestId: 'visible' } })).toBe(0);
  });

  it.each(['expiry', 'closed'])(
    'rechecks both senders and preserves history after %s',
    async (job) => {
      const actor = job === 'expiry' ? 'expired' : 'first';
      const id = (await open(actor, job).expect(200)).body.conversation.id;
      const question = { body: 'What size?', idempotencyKey: randomUUID() };
      await post(actor, messages(id)).send(question).expect(201);
      if (job === 'expiry') {
        await expire(actor);
      } else {
        await db.prisma.serviceRequest.update({
          where: { id: job },
          data: { status: 'CANCELLED' },
        });
      }
      await open(actor, job).expect(job === 'expiry' ? 403 : 404);
      await post(actor, messages(id)).send({ body: 'New message' }).expect(403);
      await post('owner', messages(id, true)).send({ body: 'New reply' }).expect(403);
      expect((await post(actor, messages(id)).send(question).expect(201)).body.replayed).toBe(true);
      const history = (await get('owner', messages(id, true)).expect(200)).body;
      expect(history.inquiry.canReply).toBe(false);
      expect(history.items).toMatchObject([{ body: question.body }]);
    },
  );

  it('keeps inboxes, unread counts and reply history distinct by customer and request', async () => {
    const rooms = await Promise.all(
      ['kitchen', 'bathroom', 'neighbor'].map(async (requestId) => {
        const { conversation } = (await open('team', requestId).expect(200)).body;
        await post('team', messages(conversation.id)).send({ body: requestId }).expect(201);
        return conversation.id as string;
      }),
    );
    expect(new Set(rooms).size).toBe(3);
    const [kitchen, bathroom, neighbor] = rooms;
    const listed = (await get('team', provider).expect(200)).body.items;
    expect(listed).toHaveLength(3);
    for (const [id, requestId, displayName] of [
      [kitchen, 'kitchen', 'owner F.'],
      [bathroom, 'bathroom', 'owner F.'],
      [neighbor, 'neighbor', 'other F.'],
    ]) {
      expect(listed).toContainEqual(
        expect.objectContaining({
          id,
          requestId,
          lastMessageBody: requestId,
          serviceName: 'Plumbing',
          serviceNameAr: 'السباكة',
          otherParticipant: expect.objectContaining({ displayName }),
        }),
      );
    }
    await get('other', messages(kitchen, true)).expect(404);
    await post('owner', messages(neighbor, true)).send({ body: 'Wrong customer' }).expect(404);
    expect((await get('other', customer).expect(200)).body.items).toMatchObject([
      { id: neighbor, unreadCount: 1 },
    ]);
    await post('owner', customer + '/' + kitchen + '/read').expect(200);
    const ownerRows = (await get('owner', customer).expect(200)).body.items;
    expect(ownerRows).toContainEqual(expect.objectContaining({ id: kitchen, unreadCount: 0 }));
    expect(ownerRows).toContainEqual(expect.objectContaining({ id: bathroom, unreadCount: 1 }));
    expect(ownerRows).not.toContainEqual(expect.objectContaining({ id: neighbor }));
    await post('owner', messages(bathroom, true)).send({ body: 'Sink repair' }).expect(201);
    expect((await get('team', provider).expect(200)).body.items[0]).toMatchObject({
      id: bathroom,
      lastMessageBody: 'Sink repair',
      unreadCount: 1,
    });
    expect((await get('team', messages(kitchen)).expect(200)).body.items).toMatchObject([
      { body: 'kitchen' },
    ]);
  });

  it('allows the request owner to start a conversation with the right paid bidder', async () => {
    const hidden = (await open('second', 'new-bid').expect(200)).body.conversation;
    const bidId = await quote('first', 'new-bid');
    await forBid(bidId, 'other').expect(404);
    await forBid(bidId, 'first').expect(404);
    await get('owner', messages(hidden.id, true)).expect(404);
    const room = (await forBid(bidId).expect(200)).body.conversation;
    expect(room.id).not.toBe(hidden.id);
    expect(room.requestId).toBe('new-bid');
    await post('owner', messages(room.id, true)).send({ body: 'Is travel included?' }).expect(201);
    expect((await get('first', provider).expect(200)).body.items).toContainEqual(
      expect.objectContaining({
        id: room.id,
        unreadCount: 1,
        lastMessageBody: 'Is travel included?',
      }),
    );
    expect((await open('first', 'new-bid').expect(200)).body.conversation.id).toBe(room.id);
    await post('first', messages(room.id)).send({ body: 'Yes' }).expect(201);
    await get('second', messages(room.id)).expect(404);
  });

  it('continues the same paid room through bidding, acceptance, travel and work', async () => {
    const id = (await open('first', 'quoted').expect(200)).body.conversation.id;
    await post('first', messages(id)).send({ body: 'What size?' }).expect(201);
    const bidId = await quote('first', 'quoted');
    await expectBidAccess('first', 'quoted', bidId, true);
    expect((await forBid(bidId).expect(200)).body.conversation.id).toBe(id);
    expect((await get('owner', messages(id, true)).expect(200)).body.inquiry).toMatchObject({
      canReply: true,
      phase: 'BID',
    });
    await post('owner', messages(id, true)).send({ body: 'Large' }).expect(201);
    await post('first', messages(id)).send({ body: 'Price confirmed' }).expect(201);

    const rivalBid = await quote('second', 'quoted');
    const rival = (await forBid(rivalBid).expect(200)).body.conversation.id;
    await post('second', messages(rival)).send({ body: 'Separate quote' }).expect(201);
    const bookingId = await accept('quoted', bidId);
    await expectBookingAccess('first', bookingId, true);
    // A customer can reply from the existing thread before anyone opens
    // the booking page. Only the winning conversation may follow it.
    await post('owner', messages(id, true)).send({ body: 'See you soon' }).expect(201);
    expect((await get('owner', customer).expect(200)).body.items).toContainEqual(
      expect.objectContaining({ id, bookingId, requestId: 'quoted' }),
    );
    await post('second', messages(rival)).send({ body: 'Late message' }).expect(403);
    await post('owner', messages(rival, true)).send({ body: 'Late response' }).expect(403);
    await forBid(rivalBid).expect(404);
    await post('second', provider).send({ bookingId }).expect(404);

    const opened = await Promise.all([
      post('owner', customer).send({ bookingId }).expect(200),
      post('first', provider).send({ bookingId }).expect(200),
      forBid(bidId).expect(200),
    ]);
    for (const result of opened) {
      expect(result.body.conversation).toMatchObject({ id, requestId: 'quoted', bookingId });
    }
    await post('first', messages(id)).send({ body: 'On my way' }).expect(201);
    await post('first', `/v1/me/provider/bookings/${bookingId}/start`).expect(200);
    await post('owner', messages(id, true)).send({ body: 'Front door' }).expect(201);
    const history = (await get('first', messages(id)).expect(200)).body;
    expect(history.inquiry).toMatchObject({
      canReply: true,
      phase: 'BOOKING',
      requestId: 'quoted',
    });
    expect(history.items).toMatchObject([
      { body: 'What size?' },
      { body: 'Large' },
      { body: 'Price confirmed' },
      { body: 'See you soon' },
      { body: 'On my way' },
      { body: 'Front door' },
    ]);
    expect(await db.prisma.conversation.count({ where: { requestId: 'quoted' } })).toBe(2);
    expect((await get('second', messages(rival)).expect(200)).body.items).toMatchObject([
      { body: 'Separate quote' },
    ]);
  });

  it.each(['COMPLETED', 'CANCELLED'] as const)(
    'closes an existing room and calls for both sides on %s, even with a stale request',
    async (status) => {
      const job = status.toLowerCase();
      const access = app.get(ConversationVoiceAccess);
      const bidId = await quote('first', job);
      const bookingId = await accept(job, bidId);
      const room = (await forBid(bidId).expect(200)).body.conversation;
      expect(room).toMatchObject({ bookingId, canCall: true });
      await post('owner', messages(room.id, true)).send({ body: 'Welcome' }).expect(201);
      expect(await access.authorize('first', room.id)).toMatchObject({
        callerName: 'first',
        peerUserId: 'owner',
        peerName: 'owner F.',
        role: 'PROVIDER',
        bookingId,
      });
      // A concurrent completion holds the booking row without writing to ServiceRequest.
      await db.prisma.$transaction(async (tx) => {
        await tx.booking.update({ where: { id: bookingId }, data: { status } });
        await post('first', messages(room.id)).send({ body: 'Concurrent send' }).expect(403);
      });

      await forBid(bidId).expect(404);
      await open('first', job).expect(404);
      for (const [actor, base] of [
        ['first', provider],
        ['owner', customer],
      ]) {
        const url = messages(room.id, actor === 'owner');
        expect((await get(actor, base).expect(200)).body.items).toContainEqual(
          expect.objectContaining({ id: room.id, canReply: false, canCall: false }),
        );
        await post(actor, base).send({ bookingId }).expect(404);
        await post(actor, url).send({ body: 'Late message' }).expect(403);
        const history = (await get(actor, url).expect(200)).body;
        expect(history.inquiry).toMatchObject({
          canReply: false,
          canCall: false,
          reason: 'UNAVAILABLE',
        });
        expect(history.items).toMatchObject([{ body: 'Welcome' }]);
        expect(await access.authorize(actor, room.id)).toBeNull();
        expect(await access.authorize(actor, room.id, { answering: true })).toBeNull();
      }

      if (status === 'COMPLETED') {
        const another = await quote('first', 'fresh-job');
        const next = (await forBid(another).expect(200)).body.conversation;
        expect(next.id).not.toBe(room.id);
        expect(next.canCall).toBe(true);
        await post('first', messages(next.id)).send({ body: 'New offer' }).expect(201);
        await post('first', messages(room.id)).send({ body: 'Old job' }).expect(403);
      }
    },
  );

  it('requires a new offer after a paid bidder withdraws', async () => {
    const access = app.get(ConversationVoiceAccess);
    const bidId = await quote('first', 'withdrawn');
    const room = (await forBid(bidId).expect(200)).body.conversation.id;
    await post('first', messages(room)).send({ body: 'First quote' }).expect(201);
    await post('first', '/v1/provider/bids/' + bidId + '/withdraw').expect(200);
    const feed = app.get(AvailableRequestsService);
    expect((await feed.list('first', {})).items).toContainEqual(
      expect.objectContaining({ id: 'withdrawn', inquiryRequiresNewBid: true }),
    );
    expect((await feed.detail('first', 'withdrawn')).inquiryRequiresNewBid).toBe(true);
    expect((await feed.detail('second', 'withdrawn')).inquiryRequiresNewBid).toBeUndefined();
    await open('first', 'withdrawn').expect(404);
    await post('first', messages(room)).send({ body: 'Removed' }).expect(403);
    await post('owner', messages(room, true)).send({ body: 'Please respond' }).expect(403);
    expect(await access.authorize('owner', room)).toBeNull();
    expect((await get('first', provider).expect(200)).body.items).toContainEqual(
      expect.objectContaining({ id: room, canReply: false, canCall: false }),
    );
    const next = await quote('first', 'withdrawn');
    expect((await forBid(next).expect(200)).body.conversation).toMatchObject({
      id: room,
      canCall: true,
    });
    await forBid(bidId).expect(404);
    await post('first', messages(room)).send({ body: 'Revised quote' }).expect(201);
  });

  it('unlocks a free reply only after a real customer message to that bidder on that request', async () => {
    const bidId = await quote('free', 'free-bid');
    const otherBid = await quote('free', 'free-other');
    const otherRoom = (await forBid(otherBid).expect(200)).body.conversation.id;
    const rivalBid = await quote('second', 'free-bid');
    const rival = (await forBid(rivalBid).expect(200)).body.conversation.id;
    await post('owner', messages(rival, true)).send({ body: 'Which materials?' }).expect(201);

    await forBid(bidId, 'other').expect(404);
    const room = (await forBid(bidId).expect(200)).body.conversation.id;
    const access = app.get(ConversationVoiceAccess);
    expect(await access.authorize('owner', room)).toMatchObject({
      role: 'SEEKER',
      callerName: 'owner F.',
      peerUserId: 'free',
      requestId: 'free-bid',
    });
    expect(await access.authorize('other', room)).toBeNull();
    expect(await access.authorize('free', room)).toBeNull();
    expect(await access.authorize('free', room, { answering: true })).toMatchObject({
      role: 'PROVIDER',
      peerUserId: 'owner',
    });
    await expectBidAccess('free', 'free-bid', bidId, false);
    expect((await get('free', provider).expect(200)).body.items).toEqual([]);
    const denied = await open('free', 'free-bid')
      .send({ side: 'SEEKER', isPaid: true })
      .expect(403);
    expect(denied.body.error.details.reason).toBe('CUSTOMER_MESSAGE_REQUIRED');
    await post('free', messages(room, true)).send({ body: 'Wrong side' }).expect(404);
    await post('other', messages(room, true)).send({ body: 'Wrong customer' }).expect(404);
    await post('free', messages(room)).send({ body: 'Uninvited' }).expect(403);
    await post('owner', messages(room, true)).send({ body: '   ' }).expect(400);
    await post('owner', messages(room, true)).send({ body: '\u200b\u200d' }).expect(400);
    const blocked = await post('owner', messages(room, true))
      .send({ body: 'https://wa.me/1234567890' })
      .expect(400);
    expect(blocked.body.error.details.reason).toBe('EXTERNAL_CONTACT');
    await post('free', messages(room)).send({ body: 'Still uninvited' }).expect(403);
    expect(await db.prisma.message.count({ where: { conversationId: room } })).toBe(0);
    expect(inbox).not.toHaveBeenCalledWith('free', 'message.created', { conversationId: room });

    const question = { body: 'هل يشمل العرض تكلفة المواد؟', idempotencyKey: randomUUID() };
    await post('owner', messages(room, true)).send(question).expect(201);
    expect(
      (await post('owner', messages(room, true)).send(question).expect(201)).body.replayed,
    ).toBe(true);
    expect(inbox).toHaveBeenCalledWith('free', 'message.created', { conversationId: room });
    expect((await open('free', 'free-bid').expect(200)).body.conversation.id).toBe(room);
    await expectBidAccess('free', 'free-bid', bidId, true);
    await expectBidAccess('free', 'free-other', otherBid, false);
    await post('free', messages(otherRoom)).send({ body: 'Wrong request' }).expect(403);
    await post('free', messages(rival)).send({ body: 'Wrong provider' }).expect(404);
    await post('owner', messages(otherRoom, true)).send({ body: 'Is this available?' }).expect(201);
    await post('free', '/v1/provider/bids/' + otherBid + '/withdraw').expect(200);
    await forBid(otherBid).expect(404);
    await post('free', messages(otherRoom)).send({ body: 'After withdrawal' }).expect(403);
    await post('free', messages(room)).send({ body: 'اتصل بي على ٠٩١٢٣٤٥٦٧٨' }).expect(400);
    await post('free', messages(room)).send({ body: 'نعم، المواد مشمولة.' }).expect(201);

    const bookingId = await accept('free-bid', bidId);
    await expectBookingAccess('free', bookingId, true);
    expect(
      (await post('free', provider).send({ bookingId }).expect(200)).body.conversation.id,
    ).toBe(room);
    await post('free', messages(room)).send({ body: 'Ready to visit.' }).expect(201);
    expect((await get('owner', messages(room, true)).expect(200)).body.items).toMatchObject([
      { senderRole: 'SEEKER', body: question.body },
      { senderRole: 'PROVIDER', body: 'نعم، المواد مشمولة.' },
      { senderRole: 'PROVIDER', body: 'Ready to visit.' },
    ]);

    // A provider's own saved messages never grant permission by themselves.
    await db.prisma.message.updateMany({
      where: { conversationId: room, senderRole: 'SEEKER' },
      data: { deletedAt: new Date() },
    });
    await expectBookingAccess('free', bookingId, false);
    await post('free', messages(room)).send({ body: 'No active invitation' }).expect(403);
  });

  it('keeps an untouched free booking reply-only even if the customer opens it repeatedly', async () => {
    const bidId = await quote('free-booked', 'free-booking');
    const bookingId = await accept('free-booking', bidId);
    await expectBookingAccess('free-booked', bookingId, false);
    await post('free-booked', provider).send({ bookingId }).expect(403);
    const room = (await post('owner', customer).send({ bookingId }).expect(200)).body.conversation
      .id;
    expect((await forBid(bidId).expect(200)).body.conversation.id).toBe(room);
    await post('free-booked', provider).send({ bookingId }).expect(403);
    await open('free-booked', 'free-booking').expect(403);
    await post('free-booked', messages(room)).send({ body: 'Before contact' }).expect(403);

    // Older versions could create separate inquiry and booking rooms.
    // The superseded inquiry must not authorize the live booking room.
    const legacy = await db.prisma.conversation.create({
      data: {
        requestId: 'free-booking',
        participants: {
          create: [
            { role: 'PROVIDER', userId: 'free-booked', providerProfileId: 'free-booked' },
            { role: 'SEEKER', userId: 'owner' },
          ],
        },
        messages: { create: { senderRole: 'SEEKER', senderUserId: 'owner', body: 'Old question' } },
      },
    });
    await expectBookingAccess('free-booked', bookingId, false);
    await post('free-booked', provider).send({ bookingId }).expect(403);
    await post('free-booked', messages(legacy.id)).send({ body: 'Superseded room' }).expect(403);
    await post('free-booked', messages(room))
      .send({ body: 'History is not an invitation' })
      .expect(403);
    await post('owner', messages(room, true)).send({ body: 'When can you come?' }).expect(201);
    await expectBookingAccess('free-booked', bookingId, true);
    await post('free-booked', messages(room)).send({ body: 'In twenty minutes.' }).expect(201);
  });

  it('revokes initiation on expiry while preserving customer access and history on renewal', async () => {
    const bidId = await quote('renewal', 'renewal');
    const id = (await forBid(bidId).expect(200)).body.conversation.id;
    const bookingId = await accept('renewal', bidId);
    const [seekerOpen, providerOpen] = await Promise.all([
      post('owner', customer).send({ bookingId }).expect(200),
      post('renewal', provider).send({ bookingId }).expect(200),
    ]);
    expect(seekerOpen.body.conversation).toMatchObject({ id, bookingId });
    expect(providerOpen.body.conversation).toMatchObject({ id, bookingId });
    await post('renewal', messages(id)).send({ body: 'First message' }).expect(201);
    await expire('renewal');
    await expectBookingAccess('renewal', bookingId, false);
    await forBid(bidId).expect(200);
    await post('owner', customer).send({ bookingId }).expect(200);
    await post('renewal', provider).send({ bookingId }).expect(403);
    await post('renewal', messages(id)).send({ body: 'Blocked' }).expect(403);
    const history = (await get('renewal', messages(id)).expect(200)).body;
    expect(history.inquiry).toMatchObject({ canReply: false, reason: 'CUSTOMER_MESSAGE_REQUIRED' });
    expect(history.items).toMatchObject([{ body: 'First message' }]);
    expect((await get('owner', messages(id, true)).expect(200)).body.inquiry.canReply).toBe(true);
    await grantChatPlan(db, 'renewal', 'admin', 3);
    await expectBookingAccess('renewal', bookingId, true);
    expect((await forBid(bidId).expect(200)).body.conversation.id).toBe(id);
    await post('renewal', messages(id)).send({ body: 'Back online' }).expect(201);
    expect(await db.prisma.message.count({ where: { conversationId: id } })).toBe(2);
  });
});
