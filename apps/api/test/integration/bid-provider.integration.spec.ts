import {
  type ExecutionContext,
  type INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { BidProviderResponse } from '@homeservicemarketplace/contracts';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { BookingRepository } from '../../src/infrastructure/persistence/bookings/booking.repository';
import { BookingReviewRepository } from '../../src/infrastructure/persistence/reviews/booking-review.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { BidProviderController } from '../../src/modules/bids/bid-provider.controller';
import { BidProviderService } from '../../src/modules/bids/bid-provider.service';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { ProviderCapabilityService } from '../../src/modules/provider/capability/provider-capability.service';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbDescribe('Offer provider profile (HTTP and PostgreSQL)', () => {
  let db: IsolatedDatabase;
  let app: INestApplication;
  const path = '/v1/me/requests/open/bids/offer/provider';
  const get = (url = path, actor = 'customer') =>
    request(app.getHttpServer()).get(url).set('x-actor', actor);
  const completed = new Date('2026-03-08T10:00:00Z');
  const timestamp = new Date('2026-03-09T10:00:00Z');
  const providerId = 'private-profile';
  const price = { currency: 'SYP', amountScale: 2 };
  const offer = { providerId, amount: 100, pricingType: 'FIXED' as const, ...price };
  const job = { scheduleType: 'ASAP' as const, addressSnapshot: { line1: 'private-address' } };

  beforeAll(async () => {
    db = await createIsolatedDatabase('bid_profile');
    const moduleRef = await Test.createTestingModule({
      controllers: [BidProviderController],
      providers: [
        BidProviderService,
        ProviderCapabilityService,
        TransactionRunner,
        BookingRepository,
        BookingReviewRepository,
        { provide: PrismaService, useValue: { client: db.prisma } },
        { provide: AppConfigService, useValue: { get: () => undefined } },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          const id = req.header('x-actor');
          if (!id) throw new UnauthorizedException();
          req.user = { id };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();

    const client = db.prisma;
    await client.user.createMany({
      data: ['customer', 'author', 'worker', 'other'].map((id) => ({
        id,
        email: id + '@private.invalid',
        firstName: 'Private',
        lastName: 'Customer',
        status: 'ACTIVE' as const,
      })),
    });
    await client.serviceCategory.create({
      data: {
        id: 'pipes',
        slug: 'pipes',
        labelEn: 'Plumbing',
        labelAr: 'السباكة',
        icon: 'wrench',
        isLeaf: true,
      },
    });
    await client.providerProfile.create({
      data: {
        id: providerId,
        userId: 'worker',
        displayName: 'Sam',
        initials: 'S',
        status: 'ACTIVE',
        verificationState: 'VERIFIED',
        serviceAreaCountryCode: 'SY',
        yearsOfExperience: 5,
        serviceCategories: { create: { serviceCategoryId: 'pipes' } },
        phoneNumber: '+963999999999',
        bio: 'راسلني +٩٦٣٩٩٩٩٩٩٩٩٩',
        serviceAreaLat: 36.231,
        profileImageUrl: 'https://other.invalid/private-tracker',
        reviewNotes: 'private-notes',
      },
    });
    await client.providerProfile.create({
      data: {
        id: 'unrated',
        userId: 'other',
        displayName: 'Jana',
        initials: 'J',
        status: 'ACTIVE',
      },
    });
    await client.serviceRequest.createMany({
      data: ['open', 'unrelated', 'withdrawn', 'rejected', 'deleted', 'cancelled'].map((id) => ({
        id,
        ...job,
        seekerUserId: 'customer',
        status: id === 'cancelled' ? 'CANCELLED' : 'OPEN_FOR_BIDS',
      })),
    });
    await client.bid.createMany({
      data: [
        { ...offer, id: 'offer', requestId: 'open' },
        { ...offer, id: 'other-offer', requestId: 'open', providerId: 'unrated' },
        { ...offer, id: 'withdrawn', requestId: 'withdrawn', status: 'WITHDRAWN' },
        { ...offer, id: 'rejected', requestId: 'rejected', status: 'REJECTED' },
        { ...offer, id: 'deleted', requestId: 'deleted', deletedAt: timestamp },
        { ...offer, id: 'cancelled', requestId: 'cancelled' },
      ],
    });

    for (const kind of [
      'live',
      'pending',
      'rejected',
      'wrong-key',
      'restricted',
      'retired',
      'unclaimed',
      'foreign',
    ]) {
      const storageKey =
        kind === 'wrong-key'
          ? 'verification/secret.png'
          : 'portfolio-staging/public/' + kind + '.png';
      const asset = await client.mediaAsset.create({
        data: {
          visibility: kind === 'restricted' ? 'RESTRICTED' : 'PUBLIC',
          ownerUserId: kind === 'foreign' ? 'other' : 'worker',
          storageKey,
          declaredMimeType: 'image/png',
          sizeBytes: 120,
          uploadCompletedAt: kind === 'unclaimed' ? null : timestamp,
          deletedAt: kind === 'retired' ? timestamp : null,
        },
      });
      await client.providerPortfolioItem.create({
        data: {
          providerProfileId: providerId,
          mediaAssetId: asset.id,
          title: kind,
          description: 'https://wa.me/963999999999',
          publicationRightAckAt: timestamp,
          moderationState:
            kind === 'pending' ? 'PENDING' : kind === 'rejected' ? 'REJECTED' : 'APPROVED',
        },
      });
    }

    // Tied timestamps exercise stable pagination. The newest rating is hidden.
    const seekerUserId = 'author';
    for (let index = 0; index < 11; index++) {
      const requestId = 'past-' + index;
      const hidden = index === 9;
      await client.serviceRequest.create({
        data: { ...job, id: requestId, seekerUserId, status: 'BID_ACCEPTED' },
      });
      const bid = await client.bid.create({ data: { ...offer, requestId, status: 'ACCEPTED' } });
      const booking = await client.booking.create({
        data: {
          requestId,
          bidId: bid.id,
          seekerUserId,
          providerId,
          ...price,
          priceAmount: 100,
          status: 'COMPLETED',
          updatedAt: index >= 8 ? timestamp : completed,
          deletedAt: index === 10 ? timestamp : null,
        },
      });
      if (booking.deletedAt) continue;
      // Later administrative edits do not make a past job the newest one.
      if (index === 8) {
        await client.jobExecution.create({
          data: { bookingId: booking.id, completedAt: new Date('2026-03-06T09:00:00Z') },
        });
      }
      if (index === 9) {
        await client.bookingEvent.create({
          data: {
            bookingId: booking.id,
            type: 'BOOKING_STATUS_CHANGED',
            metadata: { to: 'COMPLETED' },
            createdAt: new Date('2026-03-07T09:00:00Z'),
          },
        });
      }
      await client.bookingReview.create({
        data: {
          id: 'review-' + index,
          providerId,
          seekerUserId,
          bookingId: booking.id,
          rating: hidden ? 1 : index === 0 ? 4 : 5,
          comment: index === 8 ? 'Call +963999999999' : 'Comment ' + index,
          createdAt: timestamp,
          ...(hidden && {
            state: 'HIDDEN',
            hiddenAt: timestamp,
            moderationReason: 'private-reason',
          }),
        },
      });
    }
    await client.$transaction(async (tx) => {
      await moduleRef.get(BookingReviewRepository).recomputeRating(providerId, tx);
      await moduleRef.get(BookingRepository).recomputeCompletedJobsForProvider(providerId, tx);
    });
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await db?.dispose();
  });

  it('only serves an owned, visible offer. Neither a profile ID nor a foreign request grants access', async () => {
    await request(app.getHttpServer()).get(path).expect(401);
    await get(path, 'author').expect(404);
    await get(path.replace('/open/', '/unrelated/')).expect(404);
    await get(path.replace('/offer/', '/' + providerId + '/')).expect(404);
    for (const id of ['withdrawn', 'rejected', 'deleted', 'cancelled']) {
      await get('/v1/me/requests/' + id + '/bids/' + id + '/provider').expect(404);
    }
    await get().query({ providerId }).expect(400);
    await get().query({ locale: 'xx' }).expect(400);
    await get().query({ cursor: 'review-9' }).expect(400);
    await get()
      .query({ cursor: 'a'.repeat(129) })
      .expect(400);
  });

  it('shows only approved live photos and anonymous published reviews for a free provider', async () => {
    const { body, headers } = await get().expect(200);
    const page: BidProviderResponse = body;
    expect(headers['cache-control']).toBe('private, no-store');
    expect(page.profile).toEqual({
      displayName: 'Sam',
      initials: 'S',
      avatarUrl: null,
      about: { headline: null, bio: null },
      area: { city: null, country: null },
      standing: { ratingAvg: 4.9, reviewCount: 9, completedJobs: 10, verified: true },
      services: ['السباكة'],
      portfolio: [
        {
          title: 'live',
          description: null,
          url: '/v1/media/files/portfolio-staging/public/live.png',
        },
      ],
    });
    expect(page.lastCompletedAt).toBe(completed.toISOString());
    expect(page.yearsOfExperience).toBe(5);
    expect(page.reviews).toHaveLength(8);
    expect(page.reviews[0]).toEqual({
      rating: 5,
      comment: null,
      createdAt: timestamp.toISOString(),
    });
    expect(JSON.stringify(body)).not.toMatch(/author|private-|999999|wa\.me|36\.231|Comment 9/);
    expect(page.nextCursor).toBeTruthy();
    const next = await get().query({ cursor: page.nextCursor, locale: 'en' }).expect(200);
    expect(next.body.profile.services).toEqual(['Plumbing']);
    expect(next.body.reviews).toEqual([
      { rating: 4, comment: 'Comment 0', createdAt: timestamp.toISOString() },
    ]);
    expect(next.body.nextCursor).toBeNull();
    await get(path.replace('/offer/', '/other-offer/'))
      .query({ cursor: page.nextCursor })
      .expect(400);
  });

  it('keeps an existing customer’s accepted offer available during a new-work restriction', async () => {
    const accepted = await db.prisma.bid.findFirstOrThrow({ where: { requestId: 'past-0' } });
    const url = '/v1/me/requests/past-0/bids/' + accepted.id + '/provider';
    const where = { id: providerId };
    await db.prisma.providerProfile.update({ where, data: { standingState: 'RESTRICTED' } });
    try {
      await get().expect(404);
      await get(url, 'author').expect(200);
      await get(url).expect(404);
    } finally {
      await db.prisma.providerProfile.update({ where, data: { standingState: null } });
    }
  });

  it('keeps new providers unrated and rechecks provider access for the next page', async () => {
    const { body } = await get(path.replace('/offer/', '/other-offer/')).expect(200);
    expect(body).toMatchObject({
      lastCompletedAt: null,
      yearsOfExperience: null,
      reviews: [],
      nextCursor: null,
      profile: { standing: { reviewCount: 0, completedJobs: 0, verified: false }, portfolio: [] },
    });
    await db.prisma.providerProfile.update({
      where: { id: providerId },
      data: { status: 'SUSPENDED' },
    });
    try {
      await get().query({ cursor: 'review-1' }).expect(404);
    } finally {
      await db.prisma.providerProfile.update({
        where: { id: providerId },
        data: { status: 'ACTIVE' },
      });
    }
  });
});
