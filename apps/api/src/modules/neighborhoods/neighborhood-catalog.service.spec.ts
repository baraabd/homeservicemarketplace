import { ProviderCapability } from '@homeservicemarketplace/contracts';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { resolveAnnualPlans } from '../annual-plans/annual-plan-resolver';
import type { ProviderCapabilityService } from '../provider/capability/provider-capability.service';
import { NeighborhoodCatalogService } from './neighborhood-catalog.service';

jest.mock('../annual-plans/annual-plan-resolver', () => ({ resolveAnnualPlans: jest.fn() }));

const city = { cityKey: 'aleppo', labelAr: 'حلب', labelEn: 'Aleppo', isActive: true };
const neighborhood = {
  labelAr: 'الحمدانية',
  labelEn: 'Hamdaniya',
  isActive: true,
  district: { isActive: true, city },
  seoRoutes: [
    { neighborhoodSlug: 'older', isCurrent: false },
    { neighborhoodSlug: 'hamdaniya', isCurrent: true },
    { neighborhoodSlug: 'previous', isCurrent: false },
  ],
};

function category(slug: string) {
  return {
    id: 'category-' + slug,
    slug,
    labelAr: 'الكهرباء',
    labelEn: 'Electrical',
    isActive: true,
    isLeaf: true,
    deletedAt: null,
  };
}

function page(serviceCategory: ReturnType<typeof category> | null = null) {
  return {
    id: 'page-' + (serviceCategory?.slug ?? 'overview'),
    neighborhoodId: 'n1',
    isPublished: true,
    publishedAt: new Date(0),
    contentAr: 'تعليمات تنسيق الزيارة في الحمدانية',
    neighborhood,
    serviceCategory,
    serviceCategoryId: serviceCategory?.id ?? null,
  };
}

function fixture(pages: unknown[], providers: unknown[] = []) {
  const db = {
    neighborhoodSeoPage: { findMany: jest.fn().mockResolvedValue(pages) },
    providerProfile: { findMany: jest.fn().mockResolvedValue(providers) },
  };
  const client = { $transaction: jest.fn((read) => read(db)) };
  const capabilities = {
    marketplaceCandidateWhere: jest.fn().mockReturnValue({ deletedAt: null }),
    holdersAmong: jest.fn().mockResolvedValue(new Set(['allowed'])),
  };
  const catalog = new NeighborhoodCatalogService(
    { client } as unknown as PrismaService,
    capabilities as unknown as ProviderCapabilityService,
  );
  return { catalog, db, client, capabilities };
}

describe('NeighborhoodCatalogService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('only loads the approved city identity and preserves aliases and uncovered pages', async () => {
    const { catalog, db, client, capabilities } = fixture([page()]);
    await expect(catalog.load('Aleppo')).resolves.toEqual([]);
    await expect(catalog.load('damascus')).resolves.toEqual([]);
    expect(client.$transaction).not.toHaveBeenCalled();
    const [overview] = await catalog.load('aleppo');
    expect(
      db.neighborhoodSeoPage.findMany.mock.calls[0][0].where.neighborhood.district.city,
    ).toEqual({ id: 'geonames-170063', cityKey: 'aleppo', countryCode: 'SY' });
    expect(overview).toMatchObject({
      neighborhoodSlug: 'hamdaniya',
      aliases: ['older', 'previous'],
      citySlug: 'aleppo',
      serviceSlug: null,
      isActive: true,
      verifiedProviderCount: 0,
      hasUniqueLocalContent: true,
    });
    expect(overview).not.toHaveProperty('neighborhood');
    expect(capabilities.holdersAmong).not.toHaveBeenCalled();
    expect(resolveAnnualPlans).not.toHaveBeenCalled();
  });

  it('returns inactive and unpublished entries to policy, excluding unconfigured routes and unknown slugs', async () => {
    const { catalog } = fixture([
      { ...page(), neighborhood: { ...neighborhood, seoRoutes: [] } },
      page(category('non-canonical')),
      page({ ...category('electrical'), isLeaf: false }),
      { ...page(), neighborhood: { ...neighborhood, district: { city, isActive: false } } },
      { ...page(), isPublished: false },
    ]);
    expect(
      (await catalog.load()).map(({ isActive, isPublished }) => [isActive, isPublished]),
    ).toEqual([
      [false, true],
      [false, true],
      [true, false],
    ]);
  });

  it('rejects repeated templates without suppressing a real page for an archived, draft or scheduled copy', async () => {
    const different = { ...page(), contentAr: 'تنسيق دخول الفنيين إلى الطوابق العليا' };
    const { catalog } = fixture([
      page(),
      {
        ...page(),
        neighborhood: { ...neighborhood, labelAr: 'الفرقان' },
        contentAr: 'تعليمات  تنسيق الزيارة في الفُرقان!',
      },
      different,
      { ...different, isPublished: false },
      { ...different, removedAt: new Date(0) },
      { ...different, publishedAt: new Date('2100-01-01') },
      { ...page(), contentAr: 'الحمدانية حلب' },
    ]);
    expect((await catalog.load()).map((entry) => entry.hasUniqueLocalContent)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it('counts exact areas once after capability and plan checks, with no identity data in the result', async () => {
    const electrical = category('electrical');
    const cleaning = category('cleaning');
    const provider = {
      userId: 'allowed',
      id: 'private-profile',
      primaryServiceCategoryId: electrical.id,
      serviceCategories: [cleaning, electrical].map((serviceCategory) => ({ serviceCategory })),
      serviceAreas: [{ neighborhoodId: 'n1' }, { neighborhoodId: 'n1' }],
    };
    const { db, catalog, capabilities } = fixture(
      [page(), page(electrical), page(cleaning), { ...page(), neighborhoodId: 'n2' }],
      [provider, { ...provider, id: 'blocked-profile', userId: 'denied' }],
    );
    (resolveAnnualPlans as jest.Mock).mockResolvedValue(
      new Map([[provider.id, { maxSpecialties: 1 }]]),
    );
    const entries = await catalog.load();
    const { where, select } = db.providerProfile.findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      status: 'ACTIVE',
      verificationState: 'VERIFIED',
      serviceAreaCityId: 'geonames-170063',
      serviceAreaCountryCode: 'SY',
      AND: [{ deletedAt: null }],
      serviceAreas: { some: { neighborhoodId: { in: ['n1', 'n2'] } } },
    });
    expect(select.serviceAreas.where).toEqual(where.serviceAreas.some);
    expect(select).not.toHaveProperty('displayName');
    expect(capabilities.holdersAmong).toHaveBeenCalledWith(
      ['allowed', 'denied'],
      ProviderCapability.SubmitBid,
      db,
    );
    expect(resolveAnnualPlans).toHaveBeenCalledWith(db, [provider.id], expect.any(Date));
    expect(entries.map((entry) => entry.verifiedProviderCount)).toEqual([1, 1, 0, 0]);
    expect(JSON.stringify(entries)).not.toContain('private-profile');
  });

  it('does not widen the plan cap when the primary specialty becomes inactive', async () => {
    const primary = { ...category('painting'), isActive: false };
    const { catalog } = fixture(
      [page(), page(category('cleaning'))],
      [
        {
          userId: 'allowed',
          id: 'p',
          primaryServiceCategoryId: primary.id,
          serviceCategories: [primary, category('cleaning')].map((serviceCategory) => ({
            serviceCategory,
          })),
          serviceAreas: [{ neighborhoodId: 'n1' }],
        },
      ],
    );
    (resolveAnnualPlans as jest.Mock).mockResolvedValue(new Map([['p', { maxSpecialties: 1 }]]));
    expect((await catalog.load()).map((entry) => entry.verifiedProviderCount)).toEqual([0, 0]);
  });

  it('propagates outages for a 503 instead of inventing missing neighborhoods or coverage', async () => {
    const { db, catalog } = fixture([page()]);
    db.providerProfile.findMany.mockRejectedValue(new Error('database unavailable'));
    await expect(catalog.load()).rejects.toThrow('database unavailable');
  });
});
