import { PrismaClient } from '@homeservicemarketplace/database';
import { fixturePrefix } from '../support/db-isolation';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const prefix = fixturePrefix('neighborhood-schema');
const cityId = prefix + 'city';
const secondCityId = prefix + 'other-city';
const neighborhoodId = prefix + 'first';
const secondId = prefix + 'second';
const serviceCategoryId = prefix + 'category';
const labels = { labelAr: 'اختبار', labelEn: 'Test' };
const route = { cityId, neighborhoodId, neighborhoodSlug: 'original' };
const page = {
  neighborhoodId,
  titleAr: 'دليل تجريبي',
  descriptionAr: 'نص تجريبي',
  contentAr: 'تنسيق موعد زيارة الفني',
  requestMessageAr: 'أرسل تفاصيل الخدمة لتأكيد إمكانية الزيارة.',
  acceptsRequests: true,
};

run('Neighborhood routing and editorial constraints (PostgreSQL)', () => {
  let db: PrismaClient;
  async function cleanup() {
    const owned = { startsWith: prefix };
    await db.neighborhoodSeoDecision.deleteMany({ where: { pageId: owned } });
    await db.neighborhoodSeoPage.deleteMany({ where: { id: owned } });
    await db.neighborhoodSeoRoute.deleteMany({ where: { cityId: owned } });
    await db.city.deleteMany({ where: { id: owned } });
    await db.serviceCategory.deleteMany({ where: { id: serviceCategoryId } });
  }

  beforeAll(async () => {
    db = new PrismaClient();
    await cleanup();
    await db.city.createMany({
      data: [cityId, secondCityId].map((id) => ({
        ...labels,
        id,
        cityKey: id,
        countryCode: 'ZZ',
        isActive: false,
      })),
    });
    for (const id of [neighborhoodId, secondId]) {
      await db.district.create({
        data: {
          ...labels,
          cityId,
          id: id + '-district',
          districtKey: id,
          neighborhoods: { create: { id, ...labels, neighborhoodKey: 'same-local-key' } },
        },
      });
    }
    await db.serviceCategory.create({
      data: {
        id: serviceCategoryId,
        slug: serviceCategoryId,
        ...labels,
        icon: 'x',
        isActive: false,
      },
    });
  });

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await db.$disconnect();
    }
  });

  it('reserves the city namespace across districts, including all historical slugs', async () => {
    const routes = db.neighborhoodSeoRoute;
    await routes.create({ data: route });
    await expect(
      routes.create({ data: { ...route, neighborhoodId: secondId } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      routes.create({ data: { ...route, cityId: secondCityId, neighborhoodId: secondId } }),
    ).rejects.toThrow();
    for (const neighborhoodSlug of ['UpperCase', 'a--b', 'حي', 'a'.repeat(65)]) {
      await expect(
        routes.create({ data: { cityId, neighborhoodId: secondId, neighborhoodSlug } }),
      ).rejects.toThrow();
    }
    await expect(
      routes.create({ data: { ...route, neighborhoodSlug: 'second-current' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      routes.updateMany({ where: { neighborhoodId }, data: { isCurrent: false } }),
    ).rejects.toThrow();
    for (const neighborhoodSlug of ['intermediate', 'latest']) {
      await db.$transaction([
        routes.updateMany({
          where: { neighborhoodId, isCurrent: true },
          data: { isCurrent: false },
        }),
        routes.create({ data: { ...route, neighborhoodSlug } }),
      ]);
    }
    await expect(
      routes.create({ data: { ...route, neighborhoodId: secondId } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(
      await routes.findMany({
        where: { neighborhoodId },
        select: { neighborhoodSlug: true, isCurrent: true },
        orderBy: { neighborhoodSlug: 'asc' },
      }),
    ).toEqual([
      { neighborhoodSlug: 'intermediate', isCurrent: false },
      { neighborhoodSlug: 'latest', isCurrent: true },
      { neighborhoodSlug: 'original', isCurrent: false },
    ]);
  });

  it('allows one overview and one page per service, enforcing publication and evidence requirements', async () => {
    const pages = db.neighborhoodSeoPage;
    for (const invalid of [
      { isPublished: true },
      { qualityApprovedBy: 'unpaired' },
      { guidanceAr: 'بدون مصدر' },
      { allowZeroProviderIndexing: true },
    ]) {
      await expect(
        pages.create({ data: { ...page, id: prefix + 'invalid', ...invalid } }),
      ).rejects.toThrow();
    }
    for (const category of [null, serviceCategoryId]) {
      const data = { ...page, serviceCategoryId: category, id: prefix + (category ?? 'overview') };
      await pages.create({ data });
      await expect(
        pages.create({ data: { ...data, id: data.id + '-duplicate' } }),
      ).rejects.toMatchObject({ code: 'P2002' });
    }
  });

  it('retains the audit trail and revokes both reviews only on material changes', async () => {
    const id = prefix + 'review';
    const pages = db.neighborhoodSeoPage;
    const approval = {
      qualityApprovedBy: prefix + 'reviewer',
      qualityApprovedAt: new Date(),
      allowZeroProviderIndexing: true,
      zeroProviderApprovedBy: prefix + 'owner',
      zeroProviderApprovedAt: new Date(),
      zeroProviderReason: 'Reviewed test intake',
    };
    const original = await pages.create({
      data: { ...page, neighborhoodId: secondId, id, ...approval },
    });
    const curated = await pages.update({
      where: { id },
      data: { adjacentSlugs: ['latest'], manualNoIndex: true },
    });
    expect(curated).toMatchObject({ ...approval, contentUpdatedAt: original.contentUpdatedAt });
    const edited = await pages.update({
      where: { id },
      data: { ...approval, contentAr: 'محتوى معدل' },
    });
    const cleared = {
      qualityApprovedBy: null,
      qualityApprovedAt: null,
      allowZeroProviderIndexing: false,
      zeroProviderApprovedBy: null,
      zeroProviderApprovedAt: null,
      zeroProviderReason: null,
    };
    expect(edited).toMatchObject(cleared);
    expect(edited.updatedAt.getTime()).toBeGreaterThan(curated.updatedAt.getTime());
    expect(edited.contentUpdatedAt).toEqual(edited.updatedAt);
    await pages.update({ where: { id }, data: approval });
    const priced = await pages.update({
      where: { id },
      data: { guidanceAr: 'تكلفة تقديرية', guidanceAt: new Date(), guidanceSource: 'Test' },
    });
    expect(priced).toMatchObject(cleared);
    const decisions = await db.neighborhoodSeoDecision.findMany({
      where: { pageId: id },
      orderBy: { id: 'asc' },
    });
    expect(decisions.map((row) => row.allowZeroProviderIndexing)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(decisions[0]).toMatchObject({
      approvedBy: approval.zeroProviderApprovedBy,
      reason: approval.zeroProviderReason,
      requestMessageAr: page.requestMessageAr,
    });
  });
});
