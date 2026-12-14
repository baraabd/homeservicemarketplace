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
import { ProviderProfileRepository } from '../../src/infrastructure/persistence/bids/provider-profile.repository';
import { BookingRepository } from '../../src/infrastructure/persistence/bookings/booking.repository';
import { ConversationParticipantRepository } from '../../src/infrastructure/persistence/conversations/conversation-participant.repository';
import { ConversationRepository } from '../../src/infrastructure/persistence/conversations/conversation.repository';
import { MessageRepository } from '../../src/infrastructure/persistence/conversations/message.repository';
import { ServiceRequestRepository } from '../../src/infrastructure/persistence/requests/service-request.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { ConversationsController } from '../../src/modules/conversations/conversations.controller';
import { ConversationsService } from '../../src/modules/conversations/conversations.service';
import { ProviderConversationsController } from '../../src/modules/conversations/provider-conversations.controller';
import { RequestInquiryPolicy } from '../../src/modules/conversations/request-inquiry.policy';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { ProviderCapabilityService } from '../../src/modules/provider/capability/provider-capability.service';
import { RealtimeEventsPublisher } from '../../src/modules/realtime/realtime-events.publisher';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

// Use the real HTTP guards after session resolution, real visibility queries and
// the local annual-plan simulator. Its immutable rows live only in this test DB.
const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbDescribe('Pre-bid inquiries (HTTP and PostgreSQL)', () => {
  let db: IsolatedDatabase;
  let app: INestApplication;
  let env: { restore(): void };
  const provider = '/v1/provider/conversations';
  const customer = '/v1/me/conversations';
  const inbox = jest.fn();

  beforeAll(async () => {
    db = await createIsolatedDatabase('inquiry');
    env = jest.replaceProperty(process, 'env', {
      ...process.env,
      APP_ENV: 'test',
      NODE_ENV: 'test',
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [ProviderConversationsController, ConversationsController],
      providers: [
        ConversationsService,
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
          req.user = { id, roles: id === 'owner' ? ['customer'] : ['provider'] };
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
    await app.init();

    await db.prisma.user.createMany({
      data: ['owner', 'admin', 'free', 'first', 'second', 'expired'].map((id) => ({
        id,
        email: id + '@example.invalid',
        firstName: 'Test',
        lastName: 'Fixture',
        status: 'ACTIVE' as const,
      })),
    });
    await db.prisma.serviceCategory.create({
      data: { id: 'pipes', slug: 'pipes', labelEn: 'Plumbing', labelAr: 'السباكة', icon: 'wrench' },
    });
    const startsAt = new Date(Date.now() - 3_600_000);
    for (const id of ['free', 'first', 'second', 'expired']) {
      await db.prisma.providerProfile.create({
        data: {
          id,
          userId: id,
          displayName: id,
          initials: 'P',
          status: 'ACTIVE',
          serviceAreaCountryCode: 'SY',
          serviceAreaCity: 'Aleppo',
          serviceAreaCityKey: 'aleppo',
          serviceAreaLat: 36.2,
          serviceAreaLng: 37.16,
          serviceAreaRadiusKm: 30,
          primaryServiceCategoryId: 'pipes',
          serviceCategories: { create: { serviceCategoryId: 'pipes' } },
        },
      });
      if (id !== 'free')
        await db.prisma.annualPlanSimulation.create({
          data: {
            providerProfileId: id,
            changedByAdminId: 'admin',
            version: 1,
            action: 'GRANT',
            reason: 'Test pre-bid access',
            planCode: 'pro',
            startsAt,
            endsAt: new Date(startsAt.getTime() + 86_400_000),
          },
        });
    }
    await db.prisma.serviceRequest.createMany({
      data: ['visible', 'private', 'closed', 'expiry', 'quoted'].map((id) => ({
        id,
        seekerUserId: 'owner',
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
    env?.restore();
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
    expect(other.id).not.toBe(one.id);
    expect((await get('owner', customer).expect(200)).body.items).toEqual([]);
    await post('owner', messages(one.id, true)).send({ body: 'Not invited yet' }).expect(404);
    expect(inbox).not.toHaveBeenCalled();
    await post('first', messages(one.id)).send({ body: 'Where is the leak?' }).expect(201);
    expect(inbox).toHaveBeenCalledWith('owner', 'message.created', { conversationId: one.id });
    const rows = (await get('owner', customer).expect(200)).body.items;
    expect(rows).toMatchObject([{ id: one.id, unreadCount: 1 }]);
    await get('second', messages(one.id)).expect(404);
    await post('first', messages(one.id, true)).send({ body: 'Wrong side' }).expect(404);
    await post('owner', messages(one.id, true)).send({ body: 'Under the sink' }).expect(201);
    const history = (await get('first', messages(one.id)).expect(200)).body;
    expect(history.inquiry).toEqual({
      canReply: true,
      serviceName: 'Plumbing',
      serviceNameAr: 'السباكة',
    });
    expect(history.items).toMatchObject([
      { senderRole: 'PROVIDER' },
      { senderRole: 'SEEKER', body: 'Under the sink' },
    ]);
    expect(await db.prisma.bid.count({ where: { requestId: 'visible' } })).toBe(0);
  });

  it.each(['expiry', 'quoted', 'closed'])(
    'rechecks both senders and preserves history after %s',
    async (job) => {
      const actor = job === 'expiry' ? 'expired' : 'first';
      const id = (await open(actor, job).expect(200)).body.conversation.id;
      const question = { body: 'What size?', idempotencyKey: randomUUID() };
      await post(actor, messages(id)).send(question).expect(201);
      if (job === 'expiry') {
        await db.prisma.annualPlanSimulation.create({
          data: {
            providerProfileId: actor,
            version: 2,
            action: 'EXPIRE',
            changedByAdminId: 'admin',
            reason: 'Test expiry',
          },
        });
      } else if (job === 'quoted') {
        await db.prisma.bid.create({
          data: {
            requestId: job,
            providerId: actor,
            amount: 5000,
            amountScale: 2,
            currency: 'SYP',
            pricingType: 'FIXED',
          },
        });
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
});
