import { ValidationPipe, VersioningType, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import request from 'supertest';
import { AppConfigService } from '../../config/app-config.service';
import { AllExceptionsFilter } from '../../infrastructure/http/all-exceptions.filter';
import { NotificationRepository } from '../../infrastructure/persistence/notifications/notification.repository';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppThrottlerGuard } from '../../infrastructure/throttle/app-throttler.guard';
import * as annual from '../annual-plans/annual-plan-resolver';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import {
  CertifiedDirectoryController,
  PublicDirectoryController,
} from './certified-directory.controller';
import { CertifiedDirectoryService } from './certified-directory.service';

const plan = {
  code: 'pro_plus',
  nameAr: 'الذهبية',
  nameEn: 'Gold',
  maxPortfolioItems: 2,
  maxSpecialties: 1,
  maxConcurrentActiveJobs: 1,
  maxScheduledJobs: 1,
  allowScheduledQueueWhenBusy: true,
  directBookingEnabled: true,
  directoryTier: 'certified_craftsman_plus',
} as AnnualPlan;

const row = {
  id: 'private-profile',
  userId: 'private-owner',
  directoryHandle: 'de092fa9-1408-4701-9ae3-411bd2baf974',
  displayName: 'أحمد',
  initials: 'أ',
  bio: 'private@example.com',
  profileImageUrl: 'evidence/private.jpg',
  verificationState: 'VERIFIED',
  serviceAreaCity: 'Aleppo',
  serviceAreaCountryCode: 'SY',
  serviceAreaCountry: 'Syria',
  serviceAreaLat: 36.2,
  phoneNumber: '+963999999999',
  ratingAvg: 4.77,
  completedJobs: 20,
  reviewCount: 9,
  primaryServiceCategoryId: 'p',
  serviceCategories: [
    {
      serviceCategory: {
        id: 'p',
        labelEn: 'Plumbing',
        labelAr: 'سباكة',
        isActive: true,
        isLeaf: true,
      },
    },
  ],
};

describe('Guest directory', () => {
  const profileUrl = '/v1/directory/' + row.directoryHandle;
  const db = {
    providerProfile: {
      findFirst: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue([row]),
    },
    providerPortfolioItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          title: 'Kitchen',
          description: row.bio,
          mediaAsset: { storageKey: 'portfolio/image.jpg' },
        },
        { mediaAsset: { storageKey: 'evidence/private.jpg' } },
      ]),
    },
    bookingReview: {
      findMany: jest.fn().mockResolvedValue(
        Array.from({ length: 9 }, (_, i) => ({
          id: 'private-review-' + i,
          customerId: 'private-customer',
          createdAt: new Date('2026-03-01T10:00:00Z'),
          rating: 5,
          comment: i === 0 ? row.bio : 'Great service',
        })),
      ),
    },
  };
  const holdersAmong = jest.fn().mockResolvedValue(new Set([row.userId]));
  let app: INestApplication;
  beforeAll(async () => {
    jest.spyOn(annual, 'readAnnualPlans').mockResolvedValue([plan]);
    jest.spyOn(annual, 'resolveAnnualMarketplace').mockResolvedValue({
      plans: new Map([[row.id, plan]]),
      counts: new Map([[row.id, { active: 1, queued: 0 }]]),
    });
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60_000 }])],
      controllers: [CertifiedDirectoryController, PublicDirectoryController],
      providers: [
        CertifiedDirectoryService,
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
        { provide: AppConfigService, useValue: { isProduction: true } },
        { provide: PrismaService, useValue: { client: db } },
        {
          provide: ProviderCapabilityService,
          useValue: { holdersAmong, marketplaceCandidateWhere: () => ({ deletedAt: null }) },
        },
        {
          provide: TransactionRunner,
          useValue: { run: (fn: (tx: typeof db) => unknown) => fn(db) },
        },
        { provide: NotificationRepository, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => false })
      .compile();
    app = module.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('lists only public fields and omits subscription, identity and contact data', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/directory?group=craftsmen&locale=en')
      .expect(200)
      .expect('Cache-Control', 'private, no-store')
      .expect('X-Robots-Tag', 'noindex, nofollow')
      .expect('X-RateLimit-Limit', '30');
    expect(response.body).toEqual({
      items: [
        {
          handle: row.directoryHandle,
          specialties: [{ id: 'p', label: 'Plumbing' }],
          directBookingEnabled: true,
          availability: 'queue',
          profile: {
            displayName: row.displayName,
            initials: row.initials,
            avatarUrl: null,
            about: { headline: null, bio: null },
            services: ['Plumbing'],
            area: { city: 'Aleppo', country: 'Syria' },
            standing: { verified: true, completedJobs: 20, reviewCount: 9, ratingAvg: 4.8 },
            portfolio: [],
          },
        },
      ],
      nextCursor: null,
    });
    expect(db.bookingReview.findMany).not.toHaveBeenCalled();
  });

  it('projects only the founder badge from non-revoked award records', async () => {
    db.providerProfile.findMany.mockResolvedValueOnce([
      { ...row, programRewards: [{ kind: 'FOUNDER', reason: 'internal award data' }] },
    ]);
    const result = await request(app.getHttpServer())
      .get('/v1/directory?group=craftsmen&locale=en')
      .expect(200);
    expect(result.body.items[0].profile.standing.founder).toBe(true);
    expect(result.text).not.toMatch(/programRewards|internal award data|FOUNDER/);
    const query = db.providerProfile.findMany.mock.calls[0][0];
    expect(query.select.programRewards).toEqual({
      where: { kind: 'FOUNDER', status: 'GRANTED' },
      select: { kind: true },
      take: 1,
    });
    expect(query.where.AND[1].OR).toContainEqual({
      programRewards: {
        some: {
          status: 'GRANTED',
          planCode: { in: ['pro_plus'] },
          startsAt: { lte: expect.any(Date) },
          endsAt: { gt: expect.any(Date) },
        },
      },
    });
  });

  it('limits the gallery to approved work and public reviews to an anonymous sample', async () => {
    const response = await request(app.getHttpServer()).get(profileUrl).expect(200);
    expect(db.providerProfile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ verificationState: 'VERIFIED' }]),
        }),
      }),
    );
    expect(db.providerPortfolioItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: plan.maxPortfolioItems,
        where: expect.objectContaining({
          moderationState: 'APPROVED',
          publicationRightAckAt: { not: null },
          mediaAsset: expect.objectContaining({
            ownerUserId: row.userId,
            visibility: 'PUBLIC',
            verificationCaseId: null,
          }),
        }),
      }),
    );
    expect(db.bookingReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { providerId: row.id, state: 'PUBLISHED' },
        take: 9,
      }),
    );
    expect(response.body.profile.portfolio).toEqual([
      { title: 'Kitchen', description: null, url: '/v1/media/files/portfolio/image.jpg' },
    ]);
    expect(response.body.reviews).toHaveLength(8);
    expect(response.body.reviews[0]).toEqual({
      rating: 5,
      comment: null,
      createdAt: '2026-03-01T10:00:00.000Z',
    });
    expect(response.body.reviews[1].comment).toBe('Great service');
    expect(response.text).not.toMatch(/private|evidence|tier|planName|nextCursor/);
  });

  it('denies a known handle after loss of eligibility before reading content', async () => {
    holdersAmong.mockResolvedValueOnce(new Set());
    await request(app.getHttpServer()).get(profileUrl).expect(404);
    jest.mocked(annual.resolveAnnualMarketplace).mockResolvedValueOnce({
      plans: new Map([[row.id, { ...plan, directoryTier: 'none' }]]),
      counts: new Map(),
    });
    await request(app.getHttpServer()).get(profileUrl).expect(404);
    expect(db.providerPortfolioItem.findMany).not.toHaveBeenCalled();
    expect(db.bookingReview.findMany).not.toHaveBeenCalled();
  });

  it('shares directory eligibility and approved trades with the smaller search card', async () => {
    const directory = app.get(CertifiedDirectoryService);
    const read = () =>
      app.get(TransactionRunner).run((tx) => directory.searchCards(tx, [row.directoryHandle]));
    db.providerProfile.findMany.mockResolvedValueOnce([
      { ...row, operatingCity: { labelAr: 'حلب' } },
    ]);
    expect(await read()).toEqual([
      {
        ownerId: row.userId,
        card: {
          name: row.displayName,
          handle: row.directoryHandle,
          city: 'حلب',
          services: ['سباكة'],
          rating: 4.8,
          reviews: 9,
          jobs: 20,
        },
      },
    ]);
    expect(db.providerProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ verificationState: 'VERIFIED' }]),
          operatingCity: { isActive: true, countryCode: 'SY' },
        }),
      }),
    );
    expect(await read()).toEqual([]); // Raw location is not a public city.
    db.providerProfile.findMany.mockResolvedValueOnce([
      { ...row, operatingCity: { labelAr: 'حلب' } },
    ]);
    holdersAmong.mockResolvedValueOnce(new Set());
    expect(await read()).toEqual([]);
  });

  it('allows only validated reads and keeps the account card and actions protected', async () => {
    const http = request(app.getHttpServer());
    await http.get('/v1/directory?group=craftsmen&userId=x').expect(400);
    await http.get('/v1/directory/card').expect(400);
    await http.get('/v1/me/directory/card').expect(403);
    await http.post('/v1/directory/requests/id/decline').expect(404);
    await http.post('/v1/me/directory/requests/id/decline').expect(403);
    expect(db.providerProfile.findFirst).not.toHaveBeenCalled();
    expect(db.providerProfile.findMany).not.toHaveBeenCalled();
  });
});
