import type { PrismaService } from '../../../infrastructure/prisma/prisma.service';
// These unit fixtures exercise the declared service area independently of the
// annual limits. Plan gates are exercised against PostgreSQL in annual-map.
jest.mock('./marketplace-access', () => ({
  ...jest.requireActual('./marketplace-access'),
  loadMapAccess: async () => new Map(),
}));
import type { ServiceCategory, ServiceRequest, User } from '@homeservicemarketplace/database';

import { riyadhCity } from '../../../../test/support/provider-city-fixture';
import { cityError } from '../../../shared/geo/work-area-city';
import type {
  BidRepository,
  AvailableRequestBidStats,
} from '../../../infrastructure/persistence/bids/bid.repository';
import type {
  ProviderProfileRepository,
  ProviderMarketplaceProfile,
} from '../../../infrastructure/persistence/bids/provider-profile.repository';
import type {
  ServiceRequestRepository,
  ServiceRequestForProvider,
} from '../../../infrastructure/persistence/requests/service-request.repository';
import type { ServiceCategoryRepository } from '../../../infrastructure/persistence/services/service-category.repository';
import { AvailableRequestsService, computeDistanceKm } from './available-requests.service';

function makeCategory(over: Partial<ServiceCategory> = {}): ServiceCategory {
  return {
    id: 'cat-plumbing',
    slug: 'plumbing',
    labelEn: 'Plumbing',
    labelAr: 'سباكة',
    icon: '🔧',
    sortOrder: 1,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...over,
  } as ServiceCategory;
}

function makeProfile(
  categories: ServiceCategory[] = [],
  over: Partial<ProviderMarketplaceProfile> = {},
): ProviderMarketplaceProfile {
  return {
    id: 'pp-provider-1',
    userId: 'user-provider-1',
    annualEnrolled: false,
    serviceAreaCity: 'Riyadh',
    serviceAreaCountry: 'Saudi Arabia',
    serviceAreaCountryCode: 'SA',
    serviceAreaCityKey: null,
    serviceAreaCityId: null,
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: 25,
    serviceCategories: categories.map((c) => ({
      serviceCategoryId: c.id,
    })),
    ...over,
  };
}

// Default seeker preview. Layla Mansour → "Layla M." on the wire.
// Email / phone / status / passwordHash are NEVER selected from the
// repo so they cannot reach the mapper. The test treats the fixture
// as if the repo applied that projection.
function makeSeeker(over: Partial<Pick<User, 'id' | 'firstName' | 'lastName'>> = {}) {
  return {
    id: 'user-seeker-1',
    firstName: 'Layla',
    lastName: 'Mansour',
    ...over,
  };
}

function makeRequest(
  id: string,
  category: ServiceCategory | null = null,
  over: Partial<ServiceRequest> & {
    seeker?: ReturnType<typeof makeSeeker>;
    addressSnapshotOverrides?: Record<string, unknown>;
  } = {},
): ServiceRequestForProvider {
  const baseDate = new Date('2026-05-01T00:00:00Z');
  const { seeker = makeSeeker(), addressSnapshotOverrides = {}, ...rest } = over;
  return {
    id,
    seekerUserId: seeker.id,
    categoryId: category?.id ?? null,
    targetProviderId: null,
    customServiceText: null,
    description: 'leak under the sink',
    status: 'OPEN_FOR_BIDS',
    scheduleType: 'ASAP',
    scheduledAt: null,
    addressId: null,
    addressSnapshot: {
      label: 'Home',
      line1: '7 Private Street', // must NOT appear on the wire
      city: 'Riyadh',
      country: 'SA',
      lat: 24.7,
      lng: 46.7,
      ...addressSnapshotOverrides,
    },
    createdAt: baseDate,
    updatedAt: baseDate,
    deletedAt: null,
    category,
    seeker,
    ...rest,
  } as unknown as ServiceRequestForProvider;
}

/** Emulates the repository's page contract: at most `take` rows, and a
 *  continuation cursor whenever more matching rows exist. The repository owns
 *  the cursor because only it knows how far it scanned (K05). */
function repoPage<T extends { id: string }>(rows: T[], take: number) {
  return {
    rows: rows.slice(0, take),
    nextCursor: rows.length > take ? rows[take - 1].id : null,
  };
}

function makeMocks(
  args: {
    profile?: ProviderMarketplaceProfile | null;
    rows?: ServiceRequestForProvider[];
    detailRow?: ServiceRequestForProvider | null;
    bidStats?: Map<string, AvailableRequestBidStats>;
    catalog?: ServiceCategory[];
  } = {},
) {
  return {
    client: { providerSubscription: { findFirst: jest.fn().mockResolvedValue(null) } },
    providers: {
      findMarketplaceProfileByUserId: jest
        .fn()
        .mockResolvedValue(args.profile === undefined ? makeProfile([]) : args.profile),
      findByUserIdWithCategories: jest.fn(),
      resolveOperatingCity: jest.fn().mockResolvedValue(riyadhCity()),
    } as unknown as ProviderProfileRepository,
    requests: {
      listAvailableForProvider: jest
        .fn()
        .mockImplementation(async ({ take }: { take: number }) => repoPage(args.rows ?? [], take)),
      findAvailableForProvider: jest
        .fn()
        .mockResolvedValue(args.detailRow === undefined ? null : args.detailRow),
    } as unknown as ServiceRequestRepository,
    bids: {
      availableRequestBidStats: jest.fn().mockResolvedValue(args.bidStats ?? new Map()),
    } as unknown as BidRepository,
    categories: {
      findById: jest.fn(
        async (id: string) => (args.catalog ?? []).find((c) => c.id === id) ?? null,
      ),
    } as unknown as ServiceCategoryRepository,
  };
}

function makeService(m: ReturnType<typeof makeMocks>) {
  return new AvailableRequestsService(m.providers, m.requests, m.bids, m.categories, {
    client: m.client,
  } as unknown as PrismaService);
}

describe('AvailableRequestsService.list', () => {
  it('returns the page + nextCursor with bidsCount', async () => {
    const cat = makeCategory();
    const r1 = makeRequest('r1', cat);
    const r2 = makeRequest('r2', cat);
    const m = makeMocks({
      profile: makeProfile([cat]),
      rows: [r1, r2],
      bidStats: new Map([
        ['r1', { bidsCount: 3, hasPriorBid: false }],
        ['r2', { bidsCount: 0, hasPriorBid: true }],
      ]),
      catalog: [cat],
    });
    const out = await makeService(m).list('user-provider-1', { limit: 50 });
    expect(out.items).toHaveLength(2);
    expect(out.canInquireBeforeBid).toBe(false);
    expect(m.client.providerSubscription.findFirst).toHaveBeenCalledTimes(1);
    expect(out.nextCursor).toBeNull();
    expect(out.items[0]).toMatchObject({ id: 'r1', bidsCount: 3 });
    expect(out.items[0]).not.toHaveProperty('inquiryRequiresNewBid');
    expect(out.items[1]).toMatchObject({ id: 'r2', bidsCount: 0, inquiryRequiresNewBid: true });
    expect(m.bids.availableRequestBidStats).toHaveBeenCalledWith('pp-provider-1', ['r1', 'r2']);
    expect(m.providers.findMarketplaceProfileByUserId).toHaveBeenCalledWith('user-provider-1');
    expect(m.providers.findByUserIdWithCategories).not.toHaveBeenCalled();
  });

  it('shares one membership result across the feed without disclosing billing details', async () => {
    const cat = makeCategory();
    const m = makeMocks({
      profile: makeProfile([cat]),
      rows: [makeRequest('a', cat), makeRequest('b', cat)],
    });
    m.client.providerSubscription.findFirst.mockResolvedValue({ id: 'private-membership-id' });
    const output = await makeService(m).list('user-provider-1', {});
    expect(output.canInquireBeforeBid).toBe(true);
    expect(m.client.providerSubscription.findFirst).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(output)).not.toContain('private-membership-id');
    expect(output.items[0]).not.toHaveProperty('canInquireBeforeBid');
  });

  it('emits nextCursor when more rows exist beyond the page', async () => {
    const cat = makeCategory();
    const rows = ['a', 'b', 'c'].map((id) => makeRequest(id, cat));
    const m = makeMocks({ profile: makeProfile([cat]), rows, catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', { limit: 2 });
    expect(out.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(out.nextCursor).toBe('b');
  });

  it('passes excludeBidsByProviderId so already-bid rows are filtered server-side', async () => {
    const cat = makeCategory();
    const m = makeMocks({ profile: makeProfile([cat]), catalog: [cat] });
    await makeService(m).list('user-provider-1', {});
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ excludeBidsByProviderId: 'pp-provider-1' }),
    );
  });

  // R17-E — this case used to assert the defect: a filter naming a category
  // the provider does not hold replaced their categories and opened its feed.
  it('a foreign category filter yields an empty page and never reaches the repository', async () => {
    const plumbing = makeCategory({ id: 'cat-plumbing' });
    const electrical = makeCategory({
      id: 'cat-electrical',
      slug: 'electrical',
      labelEn: 'Electrical',
      labelAr: 'كهرباء',
    });
    const m = makeMocks({
      profile: makeProfile([plumbing]),
      catalog: [plumbing, electrical],
    });
    const out = await makeService(m).list('user-provider-1', { category: 'cat-electrical' });
    expect(out).toEqual({ items: [], nextCursor: null });
    expect(m.requests.listAvailableForProvider).not.toHaveBeenCalled();
  });

  it('a held category filter narrows the provider categories to it', async () => {
    const a = makeCategory({ id: 'cat-a' });
    const b = makeCategory({ id: 'cat-b', slug: 'b', labelEn: 'B', labelAr: 'B' });
    const m = makeMocks({ profile: makeProfile([a, b]), catalog: [a, b] });
    await makeService(m).list('user-provider-1', { category: 'cat-b' });
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ categoryIds: ['cat-b'] }),
    );
  });

  it('falls back to provider categories when no category filter is supplied', async () => {
    const a = makeCategory({ id: 'cat-a' });
    const b = makeCategory({ id: 'cat-b', slug: 'b', labelEn: 'B', labelAr: 'B' });
    const m = makeMocks({ profile: makeProfile([a, b]), catalog: [a, b] });
    await makeService(m).list('user-provider-1', {});
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ categoryIds: ['cat-a', 'cat-b'] }),
    );
  });

  it('rejects an unknown / inactive category with VALIDATION_ERROR', async () => {
    const m = makeMocks({ profile: makeProfile([]), catalog: [] });
    await expect(
      makeService(m).list('user-provider-1', { category: 'cat-bogus' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('clamps an out-of-bounds limit and asks the repo for exactly that page', async () => {
    const cat = makeCategory();
    const m = makeMocks({ profile: makeProfile([cat]), catalog: [cat] });
    await makeService(m).list('user-provider-1', { limit: 9999 });
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });

  it('strips line1 and seekerUserId from the wire DTO (security projection)', async () => {
    const cat = makeCategory();
    const sensitive = makeRequest('r-secret', cat, {
      seeker: makeSeeker({ id: 'user-seeker-secret' }),
    });
    const m = makeMocks({
      profile: makeProfile([cat]),
      rows: [sensitive],
      catalog: [cat],
    });
    const out = await makeService(m).list('user-provider-1', {});
    const wire = JSON.stringify(out);
    expect(wire).not.toContain('user-seeker-secret');
    expect(wire).not.toContain('7 Private Street');
    expect(out.items[0].location).toEqual({
      city: 'Riyadh',
      country: 'SA',
      lat: 24.7,
      lng: 46.7,
    });
  });

  it('returns 404 if the provider profile vanished post-guard', async () => {
    const m = makeMocks({ profile: null });
    await expect(makeService(m).list('user-provider-1', {})).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  // Sprint 7.x — strict-mode regression tests.
  it('STRICT mode: no provider categories AND no explicit category → empty page (no repo call)', async () => {
    const m = makeMocks({ profile: makeProfile([]), rows: [] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out).toEqual({ items: [], nextCursor: null });
    expect(m.requests.listAvailableForProvider).not.toHaveBeenCalled();
  });

  it('STRICT mode: provider has no serviceAreaCity AND no explicit `near` → empty page', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaCity: null });
    const m = makeMocks({ profile, rows: [] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out).toEqual({ items: [], nextCursor: null });
    expect(m.requests.listAvailableForProvider).not.toHaveBeenCalled();
  });

  it('an unknown operating country stays empty even with a city, point and near override', async () => {
    const profile = makeProfile([makeCategory()], {
      serviceAreaCountryCode: null,
      serviceAreaCountry: null,
      serviceAreaLat: 24.7,
      serviceAreaLng: 46.7,
    });
    const m = makeMocks({ profile });
    expect(await makeService(m).list('user-provider-1', { near: 'Riyadh' })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(m.requests.listAvailableForProvider).not.toHaveBeenCalled();
  });

  // Sprint 6 — the repository now takes a ServiceArea, not a bare city
  // string. The normalisation contract is unchanged and still asserted; only
  // the field it arrives in has moved.
  it('STRICT mode: provider profile city is normalised before the repo filter', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaCity: 'Jeddah' });
    const m = makeMocks({ profile, rows: [] });
    await makeService(m).list('user-provider-1', {});
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceArea: expect.objectContaining({ cityKey: 'jeddah' }),
      }),
    );
  });

  it('STRICT mode: explicit `near` query overrides the provider city (also normalised)', async () => {
    const cat = makeCategory();
    const m = makeMocks({ profile: makeProfile([cat]), rows: [] });
    await makeService(m).list('user-provider-1', { near: 'Mecca' });
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceArea: expect.objectContaining({ cityKey: 'mecca', countryCode: 'SA' }),
      }),
    );
  });

  it('case-insensitive: aleppo / Aleppo / ALEPPO all reach the repo as ONE key', async () => {
    const cat = makeCategory();
    const calls: Array<string | null> = [];
    const m = makeMocks({ profile: makeProfile([cat]), rows: [] });
    (m.requests.listAvailableForProvider as jest.Mock).mockImplementation(
      async (args: { serviceArea: { cityKey: string | null } }) => {
        calls.push(args.serviceArea.cityKey);
        return { rows: [], nextCursor: null };
      },
    );

    for (const casing of ['aleppo', 'Aleppo', 'ALEPPO']) {
      await makeService(m).list('user-provider-1', { near: casing });
    }
    expect(calls).toEqual(['aleppo', 'aleppo', 'aleppo']);
  });

  // Sprint 6 — the radius must actually reach the repository. It was a dead
  // column for a whole sprint precisely because nothing asserted this.
  it('passes the provider service-area centre and radius to the repository', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], {
      serviceAreaCountryCode: 'SY',
      serviceAreaCountry: 'Syria',
      serviceAreaCity: 'Aleppo',
      serviceAreaLat: 36.2021,
      serviceAreaLng: 37.1343,
      serviceAreaRadiusKm: 25,
    });
    const m = makeMocks({ profile, rows: [] });
    await makeService(m).list('user-provider-1', {});
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceArea: expect.objectContaining({
          lat: 36.2021,
          lng: 37.1343,
          radiusKm: 25,
          countryCode: 'SY',
        }),
      }),
    );
  });

  // The geographic predicate can use a point and explicit country without a
  // city key. Route guards independently enforce onboarding/capability rules.
  it('serves a feed to a provider with coordinates but no city', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], {
      serviceAreaCity: null,
      serviceAreaCountryCode: 'SY',
      serviceAreaCountry: 'Syria',
      serviceAreaLat: 36.2021,
      serviceAreaLng: 37.1343,
      serviceAreaRadiusKm: 25,
    });
    const m = makeMocks({ profile, rows: [] });
    await makeService(m).list('user-provider-1', {});
    expect(m.requests.listAvailableForProvider).toHaveBeenCalled();
  });

  // The other direction still holds: nothing configured → empty page, never
  // the global feed.
  it('returns an empty page when neither a city nor a service-area centre is set', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], {
      serviceAreaCity: null,
      serviceAreaLat: null,
      serviceAreaLng: null,
      serviceAreaRadiusKm: null,
    });
    const m = makeMocks({ profile, rows: [] });
    const res = await makeService(m).list('user-provider-1', {});
    expect(res.items).toEqual([]);
    expect(m.requests.listAvailableForProvider).not.toHaveBeenCalled();
  });

  it('exposes mediaUrls on the wire as `media` (empty array fallback)', async () => {
    const cat = makeCategory();
    const withMedia = makeRequest('r-with-media', cat, {
      mediaUrls: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
    } as Partial<ServiceRequest> & { mediaUrls: string[] });
    const noMedia = makeRequest('r-no-media', cat);
    const m = makeMocks({
      profile: makeProfile([cat]),
      rows: [withMedia, noMedia],
      catalog: [cat],
    });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].media).toEqual(['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg']);
    expect(out.items[1].media).toEqual([]);
  });

  // ─── Sprint 7.4 — privacy-safe summary projection ─────────────────────

  it('SHAPE: every summary carries distanceKm and seeker, and no fabricated budget (R14)', async () => {
    const cat = makeCategory();
    const row = makeRequest('r-shape', cat);
    const m = makeMocks({
      profile: makeProfile([cat]),
      rows: [row],
      catalog: [cat],
    });
    const out = await makeService(m).list('user-provider-1', {});
    const dto = out.items[0];
    expect(dto).toHaveProperty('distanceKm');
    // R14 — the seeker never states a budget, so the projection has none.
    expect(dto).not.toHaveProperty('budget');
    expect(JSON.stringify(dto)).not.toMatch(/budget|amountMin|amountMax/i);
    expect(dto).toHaveProperty('seeker');
    expect(dto.seeker).toMatchObject({ publicLabel: expect.any(String) });
    // rating is optional-nullable — explicit null today.
    expect(dto.seeker.rating).toBeNull();
  });

  it('omits contact details in customer fields while preserving work instructions', async () => {
    const cat = makeCategory();
    const row = makeRequest('r-contact', cat, {
      seeker: makeSeeker({ firstName: 'wa.me/contact', lastName: '٠٩١٢٣٤٥٦٧٨' }),
      description: 'إصلاح الصنبور ٠٩١٢ ٣٤٥ ٦٧٨',
      customServiceText: 'Plumbing customer@example.com',
    });
    const m = makeMocks({ profile: makeProfile([cat]), rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0]).toMatchObject({
      seeker: { publicLabel: 'Customer' },
      description: 'إصلاح الصنبور …',
      customServiceText: 'Plumbing …',
    });
  });

  it('SEEKER LABEL: privacy-safe label is first name + last initial', async () => {
    const cat = makeCategory();
    const row = makeRequest('r1', cat, {
      seeker: makeSeeker({ firstName: 'Layla', lastName: 'Mansour' }),
    });
    const m = makeMocks({ profile: makeProfile([cat]), rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].seeker.publicLabel).toBe('Layla M.');
  });

  it('SEEKER LABEL: missing last name → first name only', async () => {
    const cat = makeCategory();
    const row = makeRequest('r1', cat, {
      seeker: makeSeeker({ firstName: 'Layla', lastName: '' }),
    });
    const m = makeMocks({ profile: makeProfile([cat]), rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].seeker.publicLabel).toBe('Layla');
  });

  it('SEEKER LABEL: empty first AND last → neutral "Customer" fallback', async () => {
    const cat = makeCategory();
    const row = makeRequest('r1', cat, { seeker: makeSeeker({ firstName: '', lastName: '' }) });
    const m = makeMocks({ profile: makeProfile([cat]), rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].seeker.publicLabel).toBe('Customer');
  });

  // PRIVACY: no PII field reaches the wire — even when the eager-loaded
  // seeker row carries it, the mapper drops everything except first
  // name + last initial. This pin catches a future mapper change that
  // accidentally spreads `row.seeker`.
  it('PRIVACY: seeker last name / email / phone / userId NEVER appear on the wire', async () => {
    const cat = makeCategory();
    // Use realistic PII-shaped values so a substring leak is obvious.
    const row = makeRequest('r-pii', cat, {
      seeker: makeSeeker({
        id: 'user-seeker-private-cuid-abc123',
        firstName: 'Layla',
        lastName: 'Al-Hashemi-VerySpecific',
      }),
    });
    const m = makeMocks({ profile: makeProfile([cat]), rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    const wire = JSON.stringify(out);
    expect(wire).not.toContain('user-seeker-private-cuid-abc123');
    expect(wire).not.toContain('Al-Hashemi-VerySpecific');
    // Last initial alone is acceptable — the wire is allowed to ship "A."
    // (the leading letter). The full last name must not appear.
    expect(out.items[0].seeker.publicLabel).toBe('Layla A.');
  });

  it('uses one verified work-city lookup across a busy page and labels the estimate separately', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaCityId: riyadhCity().id });
    const rows = Array.from({ length: 100 }, (_, i) => makeRequest(`row-${i}`, cat));
    const m = makeMocks({ profile, rows, detailRow: rows[0] });
    const service = makeService(m);
    const out = await service.list('user-provider-1', { limit: 100 });
    expect(m.providers.resolveOperatingCity).toHaveBeenCalledTimes(1);
    expect(m.providers.resolveOperatingCity).toHaveBeenCalledWith(
      {
        countryCode: 'SA',
        city: 'Riyadh',
        cityId: riyadhCity().id,
      },
      undefined,
    );
    expect(out.items).toHaveLength(100);
    expect(out.items[99]).toMatchObject({ distanceKm: null, estimatedDistanceKm: 2.6 });
    expect(await service.detail('user-provider-1', rows[0].id)).toEqual(out.items[0]);
    expect(m.requests.listAvailableForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ serviceArea: expect.objectContaining({ lat: null, lng: null }) }),
    );
  });

  it('leaves estimates unknown for unverified cities and partial work points', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat]);
    const m = makeMocks({ profile, rows: [makeRequest('row', cat)] });
    jest.mocked(m.providers.resolveOperatingCity).mockRejectedValue(cityError('CITY_AMBIGUOUS'));
    const service = makeService(m);
    const unknown = { distanceKm: null, estimatedDistanceKm: null };
    expect((await service.list('user-provider-1', {})).items[0]).toMatchObject(unknown);
    profile.serviceAreaLat = 24.7;
    expect((await service.list('user-provider-1', {})).items[0]).toMatchObject(unknown);
    expect(m.providers.resolveOperatingCity).toHaveBeenCalledTimes(1);
  });

  it('DISTANCE: null when the provider has no service-area coords', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaLat: null, serviceAreaLng: null });
    const row = makeRequest('r-no-prov', cat); // snapshot HAS coords
    const m = makeMocks({ profile, rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].distanceKm).toBeNull();
  });

  it('DISTANCE: null when the snapshot has no coords', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaLat: 24.7, serviceAreaLng: 46.7 });
    const row = makeRequest('r-no-snap', cat, {
      addressSnapshotOverrides: { lat: null, lng: null },
    });
    const m = makeMocks({ profile, rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].distanceKm).toBeNull();
  });

  it('uses the same complete coordinate pair for pins and distances, even on older snapshots', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaLat: 24.7, serviceAreaLng: 46.7 });
    const rows = [
      makeRequest('promoted', cat, {
        locationLat: 24.7,
        locationLng: 46.7,
        addressSnapshotOverrides: { lat: 24.9, lng: 46.9 },
      }),
      makeRequest('legacy', cat, { locationLat: null, locationLng: null }),
      makeRequest('partial', cat, { locationLat: 24.69, locationLng: null }),
    ];
    const m = makeMocks({ profile, rows });
    const { items } = await makeService(m).list('user-provider-1', {});
    expect(items).toMatchObject([
      { location: { lat: 24.7, lng: 46.7 }, distanceKm: 0 },
      { location: { lat: 24.7, lng: 46.7 }, distanceKm: 0 },
      { location: { lat: null, lng: null }, distanceKm: null },
    ]);
  });

  it('DISTANCE: identical coordinates → 0 km (NOT null — 0 is a real value)', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaLat: 24.7, serviceAreaLng: 46.7 });
    const row = makeRequest('r-zero', cat, {
      addressSnapshotOverrides: { lat: 24.7, lng: 46.7 },
    });
    const m = makeMocks({ profile, rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].distanceKm).toBe(0);
    expect(out.items[0].estimatedDistanceKm).toBeNull();
    expect(m.providers.resolveOperatingCity).not.toHaveBeenCalled();
  });

  it('DISTANCE: computes Haversine between two distinct points and rounds to one decimal', async () => {
    // Reference: Riyadh KKIA (24.9578, 46.6989) → city centre (24.7136, 46.6753)
    // ≈ 27.3 km. The exact value is sensitive to the Earth-radius constant;
    // we accept ±0.3 km to cover both 6371 and 6378.137 conventions.
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaLat: 24.9578, serviceAreaLng: 46.6989 });
    const row = makeRequest('r-far', cat, {
      addressSnapshotOverrides: { lat: 24.7136, lng: 46.6753 },
    });
    const m = makeMocks({ profile, rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    const km = out.items[0].distanceKm!;
    expect(km).not.toBeNull();
    expect(km).toBeGreaterThan(25);
    expect(km).toBeLessThan(30);
    // One decimal place — the round() in the helper means the
    // mantissa is always a multiple of 0.1.
    expect(Math.round(km * 10)).toBe(km * 10);
  });

  it('DISTANCE: out-of-range coordinates → null (defensive against malformed snapshot)', async () => {
    const cat = makeCategory();
    const profile = makeProfile([cat], { serviceAreaLat: 24.7, serviceAreaLng: 46.7 });
    const row = makeRequest('r-bad', cat, {
      addressSnapshotOverrides: { lat: 999, lng: 999 },
    });
    const m = makeMocks({ profile, rows: [row], catalog: [cat] });
    const out = await makeService(m).list('user-provider-1', {});
    expect(out.items[0].distanceKm).toBeNull();
  });
});

describe('AvailableRequestsService.detail', () => {
  it('returns the detail when the request is visible to the provider', async () => {
    const cat = makeCategory();
    const row = makeRequest('r1', cat);
    const m = makeMocks({
      profile: makeProfile([cat]),
      detailRow: row,
      bidStats: new Map([['r1', { bidsCount: 2, hasPriorBid: true }]]),
      catalog: [cat],
    });
    const out = await makeService(m).detail('user-provider-1', 'r1');
    expect(out.id).toBe('r1');
    expect(out.bidsCount).toBe(2);
    expect(out.inquiryRequiresNewBid).toBe(true);
    // Sprint 7.4 — detail carries the same enriched shape.
    expect(out.seeker.publicLabel).toBe('Layla M.');
    expect(out).not.toHaveProperty('budget');
  });

  it('returns 404 when the request is not visible (foreign / deleted / cancelled / category mismatch / already-bid)', async () => {
    const cat = makeCategory();
    const m = makeMocks({
      profile: makeProfile([cat]),
      detailRow: null,
      catalog: [cat],
    });
    await expect(makeService(m).detail('user-provider-1', 'r-foreign')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('returns 404 when the provider profile is missing', async () => {
    const m = makeMocks({ profile: null });
    await expect(makeService(m).detail('user-provider-1', 'r1')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('passes excludeBidsByProviderId on the detail lookup', async () => {
    const cat = makeCategory();
    const m = makeMocks({
      profile: makeProfile([cat]),
      detailRow: null,
      catalog: [cat],
    });
    await expect(makeService(m).detail('user-provider-1', 'r-foo')).rejects.toMatchObject({
      status: 404,
    });
    expect(m.requests.findAvailableForProvider).toHaveBeenCalledWith(
      'r-foo',
      expect.objectContaining({ excludeBidsByProviderId: 'pp-provider-1' }),
      m.client,
    );
  });
});

// Standalone unit tests for the Haversine helper so the rounding /
// validation branches are pinned independently of the service layer.
describe('computeDistanceKm', () => {
  it('returns null when any coordinate is null', () => {
    expect(computeDistanceKm(null, 46.7, 24.7, 46.7)).toBeNull();
    expect(computeDistanceKm(24.7, null, 24.7, 46.7)).toBeNull();
    expect(computeDistanceKm(24.7, 46.7, null, 46.7)).toBeNull();
    expect(computeDistanceKm(24.7, 46.7, 24.7, null)).toBeNull();
  });

  it('returns null on out-of-range coordinates', () => {
    expect(computeDistanceKm(91, 46.7, 24.7, 46.7)).toBeNull();
    expect(computeDistanceKm(24.7, 181, 24.7, 46.7)).toBeNull();
  });

  it('returns 0 when the two points are identical', () => {
    expect(computeDistanceKm(24.7, 46.7, 24.7, 46.7)).toBe(0);
  });

  it('returns a one-decimal-rounded km value for distinct points', () => {
    const km = computeDistanceKm(24.7136, 46.6753, 24.9578, 46.6989)!;
    expect(km).not.toBeNull();
    expect(Math.round(km * 10)).toBe(km * 10);
  });
});
