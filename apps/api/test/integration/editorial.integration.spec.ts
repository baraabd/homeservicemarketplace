import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../src/config/app-config.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { EditorialService } from '../../src/modules/editorial/editorial.service';
import * as authorization from '../../src/modules/iam/authorization/current-admin';
import * as designation from '../../src/modules/iam/authorization/primary-admin';
import { fixturePrefix } from '../support/db-isolation';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const prefix = fixturePrefix('editorial');
const slug = prefix + 'pricing';
const publisher = prefix + 'publisher';
const writer = prefix + 'writer';
const draft = { title: 'فهم عرض السعر', summary: 'أجرة الكشف والمواد', body: 'كيف تقارن عرضين؟' };

run('PostgreSQL article publication', () => {
  let db: PrismaClient;
  let mod: TestingModule;
  let service: EditorialService;
  let allowed = true;
  async function clean() {
    const where = { slug: { startsWith: prefix } };
    await db.editorialChange.deleteMany({ where });
    await db.editorialArticle.deleteMany({ where });
  }

  beforeAll(async () => {
    db = new PrismaClient();
    mod = await Test.createTestingModule({
      providers: [
        EditorialService,
        { provide: PrismaService, useValue: { client: db } },
        { provide: AppConfigService, useValue: { get: () => publisher } },
      ],
    }).compile();
    service = mod.get(EditorialService);
    // Keep global role counts untouched in the shared CI database. HTTP tests
    // cover the guard chain. Here we exercise the real transaction and indexes.
    jest.spyOn(authorization, 'hasCurrentAdminMembership').mockImplementation(async () => allowed);
    jest.spyOn(designation, 'assertPrimaryAdmin').mockImplementation(async (id) => {
      if (id !== publisher) throw new Error('Primary only');
    });
  });

  beforeEach(async () => {
    allowed = true;
    await clean();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await clean();
    await db.$disconnect();
    await mod.close();
  });

  it('pins approvals to a revision, keeps new edits private, and removes withdrawn guides everywhere', async () => {
    const create = () => service.save(writer, slug, { ...draft, version: 0 });
    expect(await create()).toMatchObject({ stage: 'draft', live: false, version: 1 });
    await expect(create()).rejects.toMatchObject({ status: 409 });
    await expect(service.guide(slug)).rejects.toMatchObject({ status: 404 });
    await service.submit(writer, slug, { version: 1 });
    const approve = (actor: string) =>
      service.review(actor, slug, { version: 2, decision: 'publish' });
    await expect(approve(writer)).rejects.toThrow('Primary only');
    const results = await Promise.allSettled([approve(publisher), approve(publisher)]);
    expect(results.filter((i) => i.status === 'fulfilled')).toHaveLength(1);
    expect(await service.guide(slug)).toMatchObject(draft);
    await service.save(writer, slug, {
      ...draft,
      version: 3,
      title: 'عنوان لم يعتمد',
      body: 'سرّي',
    });
    expect(await service.guide(slug)).toMatchObject(draft);
    expect((await service.guides(undefined)).items).toContainEqual({
      slug,
      title: draft.title,
      summary: draft.summary,
      category: 'planning',
      publishedAt: expect.any(String),
    });
    expect((await service.archive()).items).toContainEqual({ slug, title: draft.title });
    expect(await service.sitemap()).toContainEqual(expect.objectContaining({ slug }));
    await expect(approve(publisher)).rejects.toMatchObject({ status: 409 });
    await service.review(publisher, slug, { version: 4, decision: 'withdraw' });
    await expect(service.guide(slug)).rejects.toMatchObject({ status: 404 });
    expect((await service.guides(undefined)).items).not.toContainEqual(
      expect.objectContaining({ slug }),
    );
    expect((await service.archive()).items).not.toContainEqual(expect.objectContaining({ slug }));
    expect(await service.sitemap()).not.toContainEqual(expect.objectContaining({ slug }));
    expect(await db.editorialChange.count({ where: { slug } })).toBe(5);
    allowed = false;
    await expect(service.save(writer, slug, { ...draft, version: 5 })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('pins the paid slot and filters search and recommendations using approved revisions only', async () => {
    const offered = {
      name: 'الألوان',
      text: 'مجموعة الدهانات المتاحة',
      cta: 'اختر اللون',
      position: 'mid',
      url: 'https://example.com/color',
      startDate: '2020-01-01',
      endDate: '2099-12-31',
    };
    const publicSlug = prefix + 'rooms';
    const otherSlug = prefix + 'paint';
    const category = 'decor';
    await service.save(writer, publicSlug, {
      ...draft,
      title: prefix + ' غرف ٥٠%',
      version: 0,
      category,
      sponsor: offered,
    });
    await service.submit(writer, publicSlug, { version: 1 });
    await expect(
      service.review(publisher, publicSlug, { version: 2, decision: 'publish' }),
    ).rejects.toMatchObject({ status: 400 });
    await service.review(publisher, publicSlug, {
      version: 2,
      decision: 'publish',
      sponsorReviewed: true,
    });
    await service.save(writer, otherSlug, {
      ...draft,
      title: prefix + ' دهان',
      version: 0,
      category,
    });
    await expect(service.guide(publicSlug)).resolves.toMatchObject({
      sponsor: offered,
      related: expect.not.arrayContaining([expect.objectContaining({ slug: otherSlug })]),
    });
    await service.submit(writer, otherSlug, { version: 1 });
    await service.review(publisher, otherSlug, { version: 2, decision: 'publish' });
    await service.save(writer, publicSlug, {
      ...draft,
      title: 'مراجعة معلّقة',
      version: 3,
      category: 'cleaning',
      sponsor: null,
    });
    expect(await service.article(publicSlug)).toMatchObject({
      sponsor: null,
      category: 'cleaning',
      sponsored: false,
    });
    const approved = await service.guide(publicSlug);
    expect(approved).toMatchObject({ sponsor: offered, category: 'decor' });
    expect(approved.related).toContainEqual(expect.objectContaining({ slug: otherSlug }));
    const first = await service.guides('1', { q: prefix, category, limit: '1' });
    const second = await service.guides('2', { q: prefix, category, limit: '1' });
    expect(first.total).toBe(2);
    expect(second.total).toBe(2);
    expect(first.more).toBe(true);
    expect(second.more).toBe(false);
    expect([first.items[0].slug, second.items[0].slug].sort()).toEqual(
      [otherSlug, publicSlug].sort(),
    );
    expect((await service.guide(first.items[0].slug)).older?.slug).toEqual(second.items[0].slug);
    expect(JSON.stringify([first, second])).not.toContain(offered.url);
    expect((await service.guides('1', { q: 'مراجعة معلّقة' })).items).toHaveLength(0);
    expect((await service.guides('1', { q: '%' })).items.map((item) => item.slug)).toEqual([
      publicSlug,
    ]);
    expect((await service.guides('1', { q: prefix, category: 'cleaning' })).items).toHaveLength(0);
    expect(
      (await service.articles('1', { q: 'مراجعة معلّقة', category: 'cleaning' })).items,
    ).toContainEqual(expect.objectContaining({ slug: publicSlug }));
    await service.submit(writer, publicSlug, { version: 4 });
    await service.review(publisher, publicSlug, { version: 5, decision: 'publish' });
    expect(await service.guide(publicSlug)).toMatchObject({
      sponsor: null,
      category: 'cleaning',
    });
    expect((await service.guide(otherSlug)).related).not.toContainEqual(
      expect.objectContaining({ slug: publicSlug }),
    );
  });
});
