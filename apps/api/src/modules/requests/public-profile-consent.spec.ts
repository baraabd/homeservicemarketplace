import {
  ValidationPipe,
  VersioningType,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_FILTER } from '@nestjs/core';
import request from 'supertest';
import { AppConfigService } from '../../config/app-config.service';
import { AllExceptionsFilter } from '../../infrastructure/http/all-exceptions.filter';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import { CertifiedDirectoryService } from './certified-directory.service';
import {
  PublicProfileConsentController,
  PublicProfilePageController,
} from './public-profile-consent.controller';
import {
  PublicProfileConsentService,
  SEARCH_CONSENT_VERSION,
} from './public-profile-consent.service';

const card = {
  name: 'أحمد',
  city: 'حلب',
  services: ['نجارة'],
  handle: 'de092fa9-1408-4701-9ae3-411bd2baf974',
  jobs: 3,
  reviews: 0,
  rating: 0,
};
const ownerId = 'private-owner';
const decision = {
  providerProfileId: 'private-id',
  ownerId,
  providerProfile: { directoryHandle: card.handle },
};
const grant = { version: SEARCH_CONSENT_VERSION, accepted: true, revision: 0 };
const preference = '/v1/me/provider/public-profile/consent';
const page = '/v1/public-profile/' + card.handle;
const sitemap = '/v1/public-profile/sitemap';
const url = 'https://bamrak.com/professionals/' + card.handle;
const authenticated = { 'x-test-role': 'provider', 'x-csrf-token': 'token' };

describe('Voluntary public directory publication', () => {
  let app: INestApplication;
  const consent = { findMany: jest.fn(), createMany: jest.fn(), updateMany: jest.fn() };
  const profile = {
    findFirst: jest.fn().mockResolvedValue({
      id: decision.providerProfileId,
      directoryHandle: card.handle,
      publicProfileConsent: null,
    }),
  };
  const db = { providerProfile: profile, publicProfileConsent: consent };
  const searchCards = jest.fn().mockResolvedValue([{ card, ownerId }]);
  const can = jest.fn().mockResolvedValue(true);
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PublicProfileConsentController, PublicProfilePageController],
      providers: [
        PublicProfileConsentService,
        { provide: CertifiedDirectoryService, useValue: { searchCards } },
        { provide: ProviderCapabilityService, useValue: { can } },
        {
          provide: TransactionRunner,
          useValue: { run: (fn: (tx: typeof db) => unknown) => fn(db) },
        },
        { provide: PrismaService, useValue: { client: db } },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        {
          provide: AppConfigService,
          useValue: {
            isProduction: true,
            get: (key: string) => (key === 'FRONTEND_URL' ? 'https://bamrak.com/' : undefined),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(ctx: ExecutionContext) {
          const req = ctx.switchToHttp().getRequest<{
            headers: Record<string, string>;
            authTransport: string;
            cookies: Record<string, string>;
            user: { id: string; roles: string[] };
          }>();
          const role = req.headers['x-test-role'];
          if (!role) return false;
          req.user = { id: ownerId, roles: [role] };
          req.authTransport = 'cookie';
          req.cookies = { hsm_csrf: 'token' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });
  beforeEach(() => {
    consent.findMany.mockResolvedValue([decision]);
  });
  afterAll(async () => {
    await app.close();
  });
  const http = () => request(app.getHttpServer());

  it('omits a private, withdrawn, transferred or ineligible profile from both surfaces', async () => {
    consent.findMany.mockResolvedValue([]);
    await http().get(page).expect(404);
    await http().get('/v1/public-profile/not-an-id').expect(404);
    expect((await http().get(sitemap).expect(200)).text).not.toContain(card.handle);
    expect(searchCards).not.toHaveBeenCalled();
    expect(consent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          version: grant.version,
          revokedAt: null,
          providerProfile: { directoryHandle: card.handle },
        },
      }),
    );
    consent.findMany.mockResolvedValue([{ ...decision, ownerId: 'another-owner' }]);
    await http().get(page).expect(404);
    expect((await http().get(sitemap)).text).not.toContain(card.handle);
    consent.findMany.mockResolvedValue([decision]);
    searchCards.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await http().get(page).expect(404);
    expect((await http().get(sitemap)).text).not.toContain(card.handle);
  });

  it('serves canonical HTML and XML without trusting Host, leaking IDs or parsing markup', async () => {
    searchCards.mockResolvedValueOnce([
      { ownerId, card: { ...card, name: 'أحمد </script><script>alert(1)</script>' } },
    ]);
    const html = await http()
      .get(page)
      .set('Host', 'example.test')
      .expect(200)
      .expect('Content-Type', /text\/html/)
      .expect('Cache-Control', 'private, no-store');
    expect(html.headers['content-security-policy']).toContain("default-src 'none'");
    expect(html.text).toContain('rel="canonical" href="' + url + '"');
    expect(html.text).toContain('حلب');
    expect(html.text).toContain('نجارة');
    expect(html.text).toContain('&lt;script&gt;');
    // The structured-data block is the only permitted script element.
    expect(html.text.match(/<script\b[^>]*>/giu)).toEqual(['<script type="application/ld+json">']);
    expect(html.text).not.toMatch(/private-owner|private-id|متوسط التقييم|example\.test/iu);
    const xml = await http()
      .get(sitemap)
      .expect(200)
      .expect('Content-Type', /application\/xml/)
      .expect('Cache-Control', 'private, no-store');
    expect(xml.text).toContain('<loc>' + url + '</loc>');
    expect(xml.text).not.toContain(ownerId);
  });

  it('requires a provider session, capability, explicit current terms, and CSRF on cookie writes', async () => {
    await http().get(preference).expect(403);
    await http().get(preference).set('x-test-role', 'client').expect(403);
    await http().put(preference).set('x-test-role', 'provider').send(grant).expect(403);
    await http().delete(preference).set('x-test-role', 'provider').expect(403);
    can.mockResolvedValueOnce(false);
    await http().put(preference).set(authenticated).send(grant).expect(403);
    for (const input of [
      { accepted: false },
      { version: 'old' },
      { ownerId: 'other' },
      { revision: -1 },
    ]) {
      await http()
        .put(preference)
        .set(authenticated)
        .send({ ...grant, ...input })
        .expect(400);
    }
    searchCards.mockResolvedValueOnce([]);
    await http().put(preference).set(authenticated).send(grant).expect(403);
    expect(consent.createMany).not.toHaveBeenCalled();
  });

  it('binds decisions to the current session, not a handle, and rejects stale grants', async () => {
    const initial = await http().get(preference).set(authenticated).expect(200);
    expect(initial.body).toMatchObject({
      granted: false,
      revision: 0,
      url: null,
      preview: { name: card.name },
    });
    expect(profile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: ownerId, deletedAt: null } }),
    );
    consent.createMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await http().put(preference).set(authenticated).send(grant).expect(204);
    expect(consent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            ownerId,
            providerProfileId: decision.providerProfileId,
            version: grant.version,
          }),
        ],
      }),
    );
    await http().put(preference).set(authenticated).send(grant).expect(409);
    profile.findFirst.mockResolvedValueOnce({
      id: decision.providerProfileId,
      directoryHandle: card.handle,
      publicProfileConsent: { ownerId, version: grant.version, revision: 2, revokedAt: new Date() },
    });
    await http().put(preference).set(authenticated).send(grant).expect(409);
  });

  it('withdraws consent even when no directory listing is available', async () => {
    await http().delete(preference).set(authenticated).expect(204);
    expect(searchCards).not.toHaveBeenCalled();
    expect(consent.updateMany).toHaveBeenCalledWith({
      where: { ownerId, revokedAt: null, providerProfile: { userId: ownerId } },
      data: { revokedAt: expect.any(Date), revision: { increment: 1 } },
    });
  });
});
