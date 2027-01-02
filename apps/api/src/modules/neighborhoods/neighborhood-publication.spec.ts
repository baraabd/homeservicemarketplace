import { NeighborhoodReviewService } from './neighborhood-review.service';
import type { INestApplication, ExecutionContext } from '@nestjs/common';
import { VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { sensitiveOwnerAction } from '../owner-passkeys/decision-policy';
import { NeighborhoodCacheService } from './neighborhood-cache.service';
import {
  NeighborhoodCatalogService,
  type NeighborhoodCatalogEntry,
} from './neighborhood-catalog.service';
import { NeighborhoodIndexabilityService } from './neighborhood-indexability.service';
import { NeighborhoodPublicationService } from './neighborhood-publication.service';
import { NeighborhoodReviewController } from './neighborhood-review.controller';
import {
  NeighborhoodContextController,
  NeighborhoodDocumentsController,
} from './neighborhood.controller';

const date = new Date('2026-01-02T03:04:05.000Z');
const owner = 'test-owner';
const original: NeighborhoodCatalogEntry = {
  id: 'internal-identity',
  neighborhoodId: 'internal-location',
  serviceCategoryId: null,
  titleAr: 'خدمات المنزل في الحمدانية',
  descriptionAr: 'طريقة تنسيق الزيارة وطلب خدمات المنزل في حي الحمدانية من حلب.',
  contentAr:
    'أهم الأمور قبل طلب الخدمة مقارنة عروض العمل من حيث تكلفة الوقت والمواد مع مراعاة أجرة الوصول. '.repeat(
      3,
    ),
  titleEn: null,
  descriptionEn: null,
  contentEn: null,
  guidanceAr: null,
  guidanceSource: null,
  guidanceAt: null,
  requestMessageAr: 'يمكن طلب زيارة دون ضمان التغطية.',
  adjacentSlugs: [],
  isPublished: true,
  acceptsRequests: true,
  manualNoIndex: false,
  qualityApprovedBy: owner,
  qualityApprovedAt: date,
  allowZeroProviderIndexing: false,
  zeroProviderApprovedBy: null,
  zeroProviderReason: null,
  zeroProviderApprovedAt: null,
  contentUpdatedAt: date,
  publishedAt: date,
  removedAt: null,
  createdAt: date,
  updatedAt: date,
  citySlug: 'aleppo',
  cityAr: 'حلب',
  cityEn: 'Aleppo',
  neighborhoodSlug: 'hamdaniya',
  neighborhoodAr: 'الحمدانية',
  neighborhoodEn: 'Hamdaniya',
  aliases: ['old-name', 'oldest-name'],
  serviceSlug: null,
  serviceAr: null,
  serviceEn: null,
  isActive: true,
  verifiedProviderCount: 1,
  hasUniqueLocalContent: true,
};
const approved = {
  ...original,
  verifiedProviderCount: 0,
  allowZeroProviderIndexing: true,
  zeroProviderApprovedBy: owner,
  zeroProviderApprovedAt: date,
  zeroProviderReason: 'Reviewed request-only launch.',
};

describe('controlled indexing', () => {
  const gate = new NeighborhoodIndexabilityService();
  const evaluate = (change: Partial<NeighborhoodCatalogEntry>) =>
    gate.evaluate({ ...approved, ...change }, new Date(), owner);
  it('requires an independent current approval for request-only pages', () => {
    expect(evaluate({}).isIndexable).toBe(true);
    expect(gate.evaluate(approved, new Date()).isIndexable).toBe(false);
    for (const patch of [
      { qualityApprovedAt: null },
      { qualityApprovedBy: null },
      { manualNoIndex: true },
      { acceptsRequests: false },
      { isActive: false },
      { isPublished: false },
      { hasUniqueLocalContent: false },
      { requestMessageAr: null },
      { zeroProviderApprovedBy: 'other' },
      { zeroProviderApprovedAt: new Date(0) },
      { zeroProviderReason: ' ' },
      { allowZeroProviderIndexing: false },
      { contentAr: 'short' },
      { contentAr: 'long'.repeat(5000) },
      { titleAr: 'x'.repeat(201) },
      { guidanceAr: 'unsourced' },
      { descriptionAr: '' },
      { publishedAt: new Date('2099-01-01') },
    ])
      expect(evaluate(patch).isIndexable).toBe(false);
  });
  it('requires a passkey for a decision on top of current owner guards', () => {
    const context = {
      getType: () => 'http',
      getClass: () => NeighborhoodReviewController,
      getHandler: () => NeighborhoodReviewController.prototype.decide,
    } as unknown as ExecutionContext;
    expect(sensitiveOwnerAction(context)).toBe('POST /v1/admin/neighborhoods/:id/decision');
  });
});

describe('anonymous neighborhood HTTP contract', () => {
  let app: INestApplication;
  let rows: NeighborhoodCatalogEntry[];
  let enabled: boolean;
  const body = new Map<string, string>();
  const redis = {
    get: jest.fn(async (key: string) => body.get(key)),
    set: jest.fn(async (key: string, html: string) => body.set(key, html)),
  };
  const catalog = { load: jest.fn(async () => rows) };
  const get = (path: string) => request(app.getHttpServer()).get('/v1/' + path);
  const endpoint = 'neighborhood-pages/cities/aleppo';
  const url = endpoint + '/hamdaniya';
  const map = 'neighborhood-pages/sitemap';

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [NeighborhoodDocumentsController, NeighborhoodContextController],
      providers: [
        NeighborhoodPublicationService,
        NeighborhoodCacheService,
        NeighborhoodIndexabilityService,
        { provide: AppConfigService, useValue: { get: () => owner } },
        {
          provide: PrismaService,
          useValue: {
            client: {
              platformSetting: { findUnique: async () => ({ value: enabled }) },
              editorialArticle: {
                findMany: async () => [
                  { slug: 'aleppo-home-wiring', liveTitle: 'تمديدات الكهرباء في حلب' },
                ],
              },
            },
          },
        },
        { provide: NeighborhoodCatalogService, useValue: catalog },
        { provide: RedisService, useValue: { isReady: () => true, getClient: () => redis } },
      ],
    }).compile();
    app = mod.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
  });
  beforeEach(() => {
    enabled = true;
    body.clear();
    rows = [{ ...original }];
    jest.clearAllMocks();
  });
  afterAll(async () => {
    await app.close();
  });

  it('serves no-JS markup, public-only JSON, canonical, robots and real lastmod consistently', async () => {
    const res = await get(url)
      .expect(200)
      .expect('Content-Type', /html/)
      .expect('X-Bamrak-Robots', 'index, follow');
    expect(res.headers['content-security-policy']).toContain("script-src 'none'");
    expect(res.headers['x-robots-tag']).toContain('noindex');
    expect(res.text).toContain('/guides/aleppo-home-wiring');
    expect(res.text).not.toMatch(/internal-|test-owner|verifiedProviderCount|zeroProvider/);
    expect((await get(map).expect(200)).text).toContain(
      '<loc>https://bamrak.com/cities/aleppo/neighborhoods/hamdaniya</loc><lastmod>' +
        date.toISOString() +
        '</lastmod>',
    );
    expect((await get(endpoint).expect(200)).text).toContain('noindex, follow');
    const city = (await get('neighborhoods/aleppo').expect(200)).body;
    expect(city.neighborhoods).toEqual([
      { slug: 'hamdaniya', labelAr: 'الحمدانية', labelEn: 'Hamdaniya' },
    ]);
    const context = (await get('neighborhoods/aleppo/hamdaniya').expect(200)).body;
    expect(Object.keys(context).sort()).toEqual([
      'acceptsRequests',
      'city',
      'neighborhood',
      'service',
    ]);
  });

  it('redirects an old slug directly to the latest service, independent of Host or query', async () => {
    rows.push({
      ...original,
      id: 'service',
      serviceSlug: 'electrical',
      serviceAr: 'كهرباء',
      serviceCategoryId: 'cat',
    });
    for (const alias of original.aliases)
      await get(endpoint + '/' + alias + '/electrical?return=private')
        .set('Host', 'example.org')
        .expect(301)
        .expect('Location', 'https://bamrak.com/cities/aleppo/neighborhoods/hamdaniya/electrical');
    await get(url + '/electrical').expect(200);
    await get(url + '/unknown').expect(404);
    expect((await get(map)).text).not.toContain('old-name');
  });

  it('never serves a previously eligible cache entry after coverage, moderation or release changes', async () => {
    await get(url).expect(200);
    await get(url).expect(200);
    expect(redis.set).toHaveBeenCalledTimes(1);
    rows[0].verifiedProviderCount = 0;
    expect((await get(url).expect('X-Bamrak-Robots', 'noindex, follow')).text).toContain(
      'noindex, follow',
    );
    expect((await get(map)).text).not.toContain('<loc>');
    rows[0].isActive = false;
    await get(url).expect(200);
    rows[0].isPublished = false;
    await get(url).expect(404);
    rows[0].removedAt = date;
    await get(url).expect(410);
    enabled = false;
    await get(url).expect(404);
    expect((await get('neighborhoods/aleppo')).body).toEqual({ neighborhoods: [] });
  });

  it('rejects invalid paths before storage, survives cache failures, returns retriable status on data outage', async () => {
    for (const path of [
      endpoint + '/bad--slug',
      endpoint + '/Bad',
      endpoint + '/' + 'a'.repeat(65),
      endpoint + '/bad%2Fname',
    ])
      await get(path).expect(404);
    expect(catalog.load).not.toHaveBeenCalled();
    redis.get.mockRejectedValueOnce(new Error('cache down'));
    await get(url).expect(200);
    redis.set.mockRejectedValueOnce(new Error('readonly'));
    await get(url).expect(200);
    catalog.load.mockRejectedValueOnce(new Error('private data'));
    const outage = await get(url).expect(503).expect('Retry-After', '120');
    expect(outage.text).not.toContain('private');
  });
});
describe('owner neighborhood review decisions', () => {
  function fixture() {
    const row = {
      ...original,
      verifiedProviderCount: 0,
      qualityApprovedBy: null,
      qualityApprovedAt: null,
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const audit = jest.fn();
    const tx = {
      $queryRaw: jest.fn(),
      user: { findFirst: jest.fn().mockResolvedValue({ id: owner }) },
      neighborhoodSeoPage: { updateMany },
      auditEvent: { create: audit },
    };
    const db = {
      client: { $transaction: async (work: (t: typeof tx) => Promise<unknown>) => work(tx) },
    } as unknown as PrismaService;
    const service = new NeighborhoodReviewService(
      db,
      { get: () => owner } as unknown as AppConfigService,
      { load: async () => [row] } as unknown as NeighborhoodCatalogService,
      new NeighborhoodIndexabilityService(),
      { enabled: async () => true } as unknown as NeighborhoodPublicationService,
    );
    return { service, row: row as NeighborhoodCatalogEntry, updateMany, audit, tx };
  }
  const input = {
    updatedAt: date.toISOString(),
    action: 'allow-without-provider',
    reason: 'Local owner manual exception.',
  };

  it('requires an independently approved revision, a reason and a current primary administrator', async () => {
    const { service, row, updateMany, audit, tx } = fixture();
    const grant = (actor = owner, request: unknown = input) =>
      service.decide(actor, row.id, request);
    await expect(grant()).rejects.toMatchObject({ status: 409 });
    row.qualityApprovedAt = date;
    row.qualityApprovedBy = owner;
    await expect(grant(owner, { ...input, reason: ' ' })).rejects.toMatchObject({ status: 400 });
    await expect(grant('other')).rejects.toMatchObject({ status: 403 });
    tx.user.findFirst.mockResolvedValueOnce(null);
    await expect(grant()).rejects.toMatchObject({ status: 403 });
    await expect(
      grant(owner, { ...input, updatedAt: new Date(1).toISOString() }),
    ).rejects.toMatchObject({ status: 409 });
    expect(updateMany).not.toHaveBeenCalled();
    await expect(grant()).resolves.toEqual({ saved: true });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: row.id, updatedAt: date, removedAt: null },
      data: expect.objectContaining({
        zeroProviderApprovedBy: owner,
        allowZeroProviderIndexing: true,
        zeroProviderReason: input.reason,
      }),
    });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('does not grant an exception through content approval and refuses races', async () => {
    const { service, row, updateMany, audit } = fixture();
    const approve = () =>
      service.decide(owner, row.id, { action: 'approve-content', updatedAt: date.toISOString() });
    const review = await service.review();
    expect(review.pages[0]).toMatchObject({
      validContent: true,
      reviewed: false,
      isIndexable: false,
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(approve()).rejects.toMatchObject({ status: 409 });
    expect(audit).not.toHaveBeenCalled();
    await approve();
    const saved = updateMany.mock.calls[1][0].data;
    expect(saved).toMatchObject({ qualityApprovedBy: owner });
    expect(saved).not.toHaveProperty('allowZeroProviderIndexing');
  });
});
