import { createHash } from 'node:crypto';
import { type ExecutionContext, type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { EditorialArticle } from '@homeservicemarketplace/database';
import request from 'supertest';
import { AppConfigService } from '../../config/app-config.service';
import { AllExceptionsFilter } from '../../infrastructure/http/all-exceptions.filter';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { EditorialAdminController, PublishedGuideController } from './editorial.controller';
import { guideDocument, guidePolicy, guideSitemap } from './editorial.documents';
import { changes, EditorialService, toItem } from './editorial.service';

const now = new Date('2026-12-30T12:40:00Z');
const content = { title: 'مقارنة عرضين', summary: 'الأجرة والمواد', body: 'المواد\n\nالأجرة' };
const draft: EditorialArticle = {
  slug: 'offers',
  ...content,
  version: 1,
  submittedAt: null,
  updatedAt: now,
  publishedAt: null,
  liveVersion: null,
  modifiedAt: null,
  liveTitle: null,
  liveSummary: null,
  liveBody: null,
};
const published = { ...content, slug: draft.slug, publishedAt: now, modifiedAt: now };

describe('Editorial review state', () => {
  it('only publishes a frozen submission and keeps the next revision private', () => {
    expect(() => changes(draft, { action: 'publish' }, now)).toThrow();
    const review = { ...draft, ...changes(draft, { action: 'submit' }, now), version: 2 };
    expect(toItem(review).stage).toBe('review');
    expect(() => changes(review, { action: 'save', draft: content }, now)).toThrow();
    const approved = { ...review, ...changes(review, { action: 'publish' }, now), version: 3 };
    expect(toItem(approved)).toMatchObject({ stage: 'published', live: true });
    const next = {
      ...approved,
      ...changes(approved, { action: 'save', draft: { ...content, body: 'pending' } }, now),
      version: 4,
    };
    expect(toItem(next)).toMatchObject({ stage: 'draft', live: true });
    expect(next.liveBody).toBe(content.body);
    expect(changes(next, { action: 'withdraw' }, now)).toMatchObject({
      liveBody: null,
      publishedAt: null,
      liveVersion: null,
    });
    expect(changes(review, { action: 'return' }, now)).toEqual({ submittedAt: null });
  });

  it('rejects malformed or oversized slugs and prevents mass assignment', () => {
    const service = new EditorialService({} as PrismaService, {} as AppConfigService);
    for (const slug of ['../test', 'bad%20slug', 'x--y', 'a'.repeat(97)]) {
      expect(() => service.save('actor', slug, { ...content, version: 0 })).toThrow();
    }
    for (const patch of [
      { version: -1 },
      { body: '    ' },
      { liveTitle: 'injected' },
      { summary: 'x'.repeat(201) },
    ]) {
      expect(() => service.save('actor', 'test', { ...content, version: 0, ...patch })).toThrow();
    }
    expect(() => service.review('actor', 'test', { version: 2, decision: 'submit' })).toThrow();
  });

  it('escapes hostile content in text, metadata and structured data without inline active content', () => {
    const probe = '"><script>alert(1)</script><img src=x>';
    const html = guideDocument({ ...published, title: probe, body: probe, summary: probe });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    const json = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/u)![1];
    expect(JSON.parse(json)).toMatchObject({ headline: probe, description: probe });
    expect(html).toContain('<link rel="canonical" href="https://bamrak.com/guides/offers">');
    const css = html.match(/<style>([\s\S]+?)<\/style>/u)![1];
    expect(guidePolicy).toContain(createHash('sha256').update(css).digest('base64'));
    expect(guidePolicy).not.toContain('unsafe-inline');
    expect(guideSitemap([published])).toContain('<loc>https://bamrak.com/guides/offers</loc>');
  });
});

describe('Editorial HTTP authorization and documents', () => {
  let app: INestApplication;
  let active = true;
  const service = {
    article: jest.fn().mockResolvedValue(draft),
    review: jest.fn().mockResolvedValue({}),
    save: jest.fn().mockResolvedValue({}),
    guide: jest.fn().mockResolvedValue(published),
    sitemap: jest.fn().mockResolvedValue([published]),
  };
  const path = '/v1/admin/editorial/articles/offers';
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [EditorialAdminController, PublishedGuideController],
      providers: [
        { provide: EditorialService, useValue: service },
        {
          provide: PrismaService,
          useValue: {
            client: {
              userRole: { findFirst: async () => (active ? { roleId: 'admin' } : null) },
              user: { findFirst: async () => ({ id: 'publisher' }) },
            },
          },
        },
        {
          provide: AppConfigService,
          useValue: {
            get: (name: string) => (name === 'PRIMARY_ADMIN_USER_ID' ? 'publisher' : undefined),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          const id = req.header('x-actor');
          if (!id) return false;
          req.user = { id, roles: [id === 'customer' ? 'customer' : 'admin'] };
          req.authTransport = 'cookie';
          req.cookies = { hsm_csrf: 'echo' };
          return true;
        },
      })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter(mod.get(AppConfigService)));
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
  });
  afterAll(async () => app.close());
  it('rechecks membership and CSRF, then enforces primary-only publication', async () => {
    const http = request(app.getHttpServer());
    await http.get(path).expect(403);
    await http.get(path).set('x-actor', 'customer').expect(403);
    active = false;
    await http.get(path).set('x-actor', 'admin').expect(403);
    active = true;
    await http
      .get(path)
      .set('x-actor', 'admin')
      .expect(200)
      .expect('Cache-Control', /no-store/);
    await http.put(path).set('x-actor', 'admin').send({}).expect(403);
    await http
      .post(path + '/review')
      .set('x-actor', 'admin')
      .set('x-csrf-token', 'echo')
      .send({})
      .expect(403);
    expect(service.review).not.toHaveBeenCalled();
    await http
      .post(path + '/review')
      .set('x-actor', 'publisher')
      .set('x-csrf-token', 'echo')
      .send({})
      .expect(201);
    expect(service.review).toHaveBeenCalledWith('publisher', 'offers', {});
  });
  it('returns uncached server HTML and XML without a JSON envelope', async () => {
    const http = request(app.getHttpServer());
    const html = await http
      .get('/v1/editorial/guides/offers')
      .expect(200)
      .expect('Content-Type', /text\/html/)
      .expect('Content-Security-Policy', guidePolicy)
      .expect('Cache-Control', 'no-store');
    expect(html.text).toContain('<h1>' + content.title + '</h1>');
    const xml = await http
      .get('/v1/editorial/sitemap')
      .expect(200)
      .expect('Content-Type', /application\/xml/)
      .expect('Cache-Control', 'no-store');
    expect(xml.text).toContain('https://bamrak.com/guides/offers');
  });
});
