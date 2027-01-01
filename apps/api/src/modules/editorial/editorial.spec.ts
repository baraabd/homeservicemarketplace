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
import { activeSponsor, sponsorSchema } from './editorial.sponsorship';
import {
  articleReadMinutes,
  articleSponsorAfter,
  type ArticleSponsor,
} from '@homeservicemarketplace/contracts';

const now = new Date('2026-12-30T12:40:00Z');
const content = { title: 'مقارنة عرضين', summary: 'الأجرة والمواد', body: 'المواد\n\nالأجرة' };
const draft: EditorialArticle = {
  slug: 'offers',
  ...content,
  version: 1,
  category: 'planning',
  liveCategory: 'planning',
  sponsor: null,
  liveSponsor: null,
  submittedAt: null,
  updatedAt: now,
  publishedAt: null,
  liveVersion: null,
  modifiedAt: null,
  liveTitle: null,
  liveSummary: null,
  liveBody: null,
};
const published = {
  ...content,
  slug: draft.slug,
  publishedAt: now,
  modifiedAt: now,
  category: 'planning' as const,
  sponsor: null,
  related: [],
};
const sponsor: ArticleSponsor = {
  name: 'دهانات الشام',
  text: 'تعرّف إلى باقات الألوان الجديدة',
  cta: 'عرض الألوان',
  position: 'mid',
  url: 'https://example.com/offers?theme=winter&city=aleppo',
  startDate: '2027-01-03',
  endDate: '2027-01-04',
};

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
    expect(html).not.toContain('<img src=x>');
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

describe('Editorial service links', () => {
  const slug = 'moving-split-ac-aleppo';

  it('links the Aleppo AC moving guide directly to the local request page', () => {
    const html = guideDocument({ ...published, slug, category: 'maintenance' });
    expect(html).toContain('href="/cities/aleppo/ac-repair">اطلب فني تكييف في حلب</a>');
  });

  it('keeps the usual destinations for other guides and categories', () => {
    const services = 'href="/#services">اختر خدمة منزلية</a>';
    expect(guideDocument({ ...published, category: 'maintenance' })).toContain(services);
    expect(guideDocument({ ...published, slug })).toContain(services);
    expect(guideDocument({ ...published, slug, category: 'professional' })).toContain(
      'href="/apps/professional">افتح دليل المهني</a>',
    );
  });
});

describe('Editorial illustrations and sources', () => {
  const slug = 'aleppo-water-pressure';
  const cover = '/bamrak/journal/aleppo-water-pressure-cover.webp';
  const inside = '/bamrak/journal/aleppo-water-pressure-inside.webp';
  const source = 'https://sana.sy/governorates/aleppo/2671402/';

  it('uses the illustrated cover in the document, sharing metadata and article schema', () => {
    const body = ['مقدمة', '## العنوان', 'الضغط', 'التمديدات', 'الخاتمة', source].join('\n\n');
    const html = guideDocument({ ...published, slug, body, sponsor });
    expect(html).toContain(`src="${cover}" fetchpriority="high"`);
    expect(html).toMatch(/<img class="cover illustrated" [^>]*alt="[^"]+"/u);
    expect(html).toContain(`property="og:image" content="https://bamrak.com${cover}"`);
    expect(html).toMatch(/property="og:image:alt" content="[^"]+"/u);
    const json = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/u)![1];
    expect(JSON.parse(json)).toMatchObject({ image: 'https://bamrak.com' + cover });
    expect(html.match(/<figure>/gu)).toHaveLength(1);
    expect(html).toContain(`src="${inside}"`);
    expect(html).toMatch(/<figure><img [^>]*alt="[^"]+" loading="lazy"/u);
    expect(html).toMatch(/<figcaption>[^<]+<\/figcaption>/u);
    expect(html.indexOf('<figure>')).toBeGreaterThan(html.indexOf('<p>مقدمة</p>'));
    expect(html.indexOf('</figure>')).toBeLessThan(html.indexOf('<p>الخاتمة</p>'));
    expect(html.match(/<aside/gu)).toHaveLength(1);
    expect(html.indexOf('<aside')).toBeGreaterThan(html.indexOf('<p>الضغط</p>'));
    expect(html.indexOf('</aside>')).toBeLessThan(html.indexOf('<p>التمديدات</p>'));
  });

  it('retains the category cover without a matching illustration', () => {
    const html = guideDocument(published);
    expect(html).toContain('alt="" src="/bamrak/journal/planning.webp"');
    expect(html).toContain(
      'property="og:image" content="https://bamrak.com/bamrak/journal/planning.webp"',
    );
    expect(html).not.toContain('<figure>');
  });

  it('links only a standalone trusted source and keeps all other copy as text', () => {
    const body = [
      source,
      '## ' + source,
      'تفاصيل ' + source,
      'https://sana.sy.example.com/',
      'javascript:alert(1)',
      '<a href="https://sana.sy/">رابط</a>',
    ].join('\n\n');
    const html = guideDocument({ ...published, body });
    const story = html.split('<div class="story">')[1].split('</article>')[0];
    expect(story.match(/<a /gu)).toHaveLength(1);
    expect(story).toContain(`href="${source}" target="_blank" rel="noopener noreferrer"`);
    expect(story).toContain('<bdi dir="ltr">sana.sy</bdi>');
    expect(story).toContain(`<h2>${source}</h2>`);
    expect(story).toContain(`<p>تفاصيل ${source}</p>`);
    expect(story).toContain('<p>https://sana.sy.example.com/</p>');
    expect(story).toContain('<p>javascript:alert(1)</p>');
    expect(story).toContain('&lt;a href=');
  });
});

describe('Reviewed sponsorships and bounded listings', () => {
  it('pins ad and category to a reviewed revision and clears the ad on withdrawal', () => {
    const frozen = { ...draft, submittedAt: now, version: 2, sponsor, category: 'decor' };
    expect(() => changes(frozen, { action: 'publish' }, now)).toThrow('Review the sponsor');
    const approval = changes(frozen, { action: 'publish', sponsorReviewed: true }, now);
    expect(approval).toMatchObject({
      liveVersion: 3,
      liveCategory: 'decor',
      liveSponsor: { revision: 3, placement: sponsor },
    });
    const removed = changes({ ...frozen, ...approval, version: 3 }, { action: 'withdraw' }, now);
    expect(removed.liveSponsor).toBeNull();
    const paragraphs = ['one', 'two', 'three'];
    expect(articleSponsorAfter(paragraphs, 'mid')).toBe(2);
    expect(articleSponsorAfter(['one'], 'mid')).toBe(1);
    expect(articleSponsorAfter(paragraphs, 'end')).toBe(3);
    expect(articleSponsorAfter(['one', '## heading', 'two'], 'mid')).toBe(1);
    expect(articleSponsorAfter(['## heading', 'two'], 'mid')).toBe(2);
    expect(articleReadMinutes('كلمة '.repeat(201))).toBe(2);
  });

  it('stops stale, malformed, not-yet-active and expired ads at Damascus midnight', () => {
    const snapshot = { revision: 8, placement: sponsor };
    for (const [instant, visible] of [
      ['2027-01-02T20:59:59.999Z', false],
      ['2027-01-02T21:00:00.000Z', true],
      ['2027-01-04T20:59:59.999Z', true],
      ['2027-01-04T21:00:00.000Z', false],
    ] as const) {
      expect(activeSponsor(snapshot, 8, new Date(instant))).toEqual(visible ? sponsor : null);
    }
    const start = new Date('2027-01-03T00:00:00Z');
    expect(activeSponsor(snapshot, 9, start)).toBeNull();
    expect(
      activeSponsor(
        { ...snapshot, placement: { ...sponsor, url: 'javascript:alert(1)' } },
        8,
        start,
      ),
    ).toBeNull();
  });

  it('accepts only direct HTTPS domain links and rejects ad script, unsafe copy and malformed dates', () => {
    expect(sponsorSchema.safeParse(sponsor).success).toBe(true);
    for (const url of [
      'javascript:alert(1)',
      'http://example.com',
      'https://user@ads.example.com',
      'https://ads.example.com:8443/path',
      'https://127.0.0.1/',
      'https://[::1]',
      'https://0x7f000001',
      'https://localhost',
      'https://example.com/\\path',
      'https://example.com/\u202edownload',
      'https://example.com/\nnext',
    ])
      expect(sponsorSchema.safeParse({ ...sponsor, url }).success).toBe(false);
    for (const patch of [
      { name: '<script>' },
      { cta: 'more\u202eclick' },
      { text: '   ' },
      { endDate: '2027-01-01' },
      { endDate: '2027-02-29' },
      { pixel: 'https://example.com' },
      { position: 'overlay' },
      { text: 'x'.repeat(181) },
    ])
      expect(sponsorSchema.safeParse({ ...sponsor, ...patch }).success).toBe(false);
  });

  it('discloses a single paid link in its selected slot and keeps ad copy out of structured data', () => {
    const injected = '<img src=x onerror=alert(1)>';
    for (const position of ['mid', 'end'] as const) {
      const html = guideDocument({
        ...published,
        sponsor: { ...sponsor, position, text: injected },
        related: [{ slug: 'other', title: 'أعمال منزلية', summary: 'المزيد' }],
      });
      const start = html.indexOf('<aside');
      const first = html.indexOf('<p>المواد</p>');
      const last = html.indexOf('<p>الأجرة</p>');
      expect(first).toBeGreaterThan(-1);
      expect(start).toBeGreaterThan(first);
      expect(last).toBeGreaterThan(first);
      expect(position === 'mid' ? start < last : start > last).toBe(true);
      expect(html.match(/<aside/gu)).toHaveLength(1);
      expect(html).toContain('إعلان مدفوع');
      expect(html).toContain('data-nosnippet');
      expect(html).toContain('rel="sponsored nofollow noopener noreferrer"');
      expect(html).toContain('referrerpolicy="no-referrer"');
      expect(html).toContain('theme=winter&amp;city=aleppo');
      expect(html).toContain('href="/guides/other"');
      expect(html).not.toContain(injected);
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(html.split('</head>')[0]).not.toContain(sponsor.name);
    }
    for (const ad of [null, { ...sponsor, url: 'javascript:alert(1)' }]) {
      const html = guideDocument({ ...published, sponsor: ad });
      expect(html).not.toContain('<aside');
      expect(html).not.toContain('javascript:');
    }
  });

  it('rejects invalid filters before querying storage', async () => {
    const service = new EditorialService({} as PrismaService, {} as AppConfigService);
    for (const patch of [
      { limit: '21' },
      { limit: '-1' },
      { limit: '0' },
      { category: 'hidden' },
      { q: 'a'.repeat(81) },
      { q: ['one', 'two'] },
    ])
      await expect(service.guides('1', patch)).rejects.toMatchObject({ status: 400 });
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
    archive: jest.fn().mockResolvedValue({ page: 1, skip: 0, more: false, items: [published] }),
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
    const archive = await http
      .get('/v1/editorial/archive')
      .expect(200)
      .expect('Content-Type', /text\/html/)
      .expect('Content-Security-Policy', guidePolicy)
      .expect('Cache-Control', 'no-store');
    expect(archive.text).toContain('href="/guides/offers"');
    await http.get('/v1/editorial/archive/2').expect(200);
    expect(service.archive).toHaveBeenLastCalledWith('2');
    const xml = await http
      .get('/v1/editorial/sitemap')
      .expect(200)
      .expect('Content-Type', /application\/xml/)
      .expect('Cache-Control', 'no-store');
    expect(xml.text).toContain('https://bamrak.com/guides/offers');
  });
});
