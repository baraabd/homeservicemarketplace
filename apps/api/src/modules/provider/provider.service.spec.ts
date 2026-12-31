import { cityDelegate } from '../../../test/support/provider-city-fixture';
import type {
  ProviderProfile,
  Role,
  ServiceCategory,
  User,
} from '@homeservicemarketplace/database';

import type { RoleRepository } from '../../infrastructure/persistence/iam/role.repository';
import type { UserRepository } from '../../infrastructure/persistence/iam/user.repository';
import type {
  ProviderProfileRepository,
  ProviderProfileWithCategories,
} from '../../infrastructure/persistence/bids/provider-profile.repository';
import type { ServiceCategoryRepository } from '../../infrastructure/persistence/services/service-category.repository';
import type { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import type { AuditService } from '../iam/audit/audit.service';
import { ProviderService } from './provider.service';

const cityTx = {
  outboxEvent: { createMany: jest.fn() },
  $queryRaw: jest.fn().mockResolvedValue([]),
  city: cityDelegate(),
  specialtyReview: { findFirst: jest.fn().mockResolvedValue(null) },
  providerProfileCorrection: { findFirst: jest.fn().mockResolvedValue(null) },
};

function makeTx(): TransactionRunner {
  return {
    run: <T>(fn: (tx: typeof cityTx) => Promise<T>) => fn(cityTx),
  } as unknown as TransactionRunner;
}

function makeUser(over: Partial<User> = {}): User {
  return {
    id: 'user-1',
    email: 'ada@example.com',
    passwordHash: null,
    firstName: 'Ada',
    lastName: 'Lovelace',
    isActive: true,
    status: 'ACTIVE',
    emailVerifiedAt: new Date('2026-04-30T00:00:00.000Z'),
    passwordUpdatedAt: null,
    failedLoginCount: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaSecret: null,
    mfaEnrolledAt: null,
    createdAt: new Date('2026-04-30T00:00:00.000Z'),
    updatedAt: new Date('2026-04-30T00:00:00.000Z'),
    deletedAt: null,
    ...over,
  } as User;
}

function makeProvider(over: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'pp-1',
    userId: 'user-1',
    displayName: 'Ada Lovelace',
    initials: 'AL',
    avatarUrl: null,
    ratingAvg: 0,
    reviewCount: 0,
    completedJobs: 0,
    verified: false,
    topPro: false,
    bio: null,
    headline: null,
    phoneNumber: null,
    serviceAreaCity: null,
    serviceAreaCountry: null,
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: null,
    availability: 'OFFLINE',
    status: 'ACTIVE',
    createdAt: new Date('2026-04-30T00:00:00.000Z'),
    updatedAt: new Date('2026-04-30T00:00:00.000Z'),
    deletedAt: null,
    ...over,
  } as ProviderProfile;
}

function makeProviderWithCategories(
  over: Partial<ProviderProfile> = {},
  categories: ServiceCategory[] = [],
  pending: ServiceCategory[] = [],
): ProviderProfileWithCategories {
  const base = makeProvider(over);
  return {
    ...base,
    serviceCategories: categories.map((c) => ({
      providerProfileId: base.id,
      serviceCategoryId: c.id,
      createdAt: new Date('2026-04-30T00:00:00.000Z'),
      serviceCategory: c,
    })),
    // Sprint 2 — the shared profile include eager-loads live PENDING
    // applications so every provider-profile response carries
    // pendingCategories.
    categoryApplications: pending.map((c) => ({ serviceCategory: c })),
  } as ProviderProfileWithCategories;
}

function makeRole(over: Partial<Role> = {}): Role {
  return {
    id: 'role-provider',
    name: 'provider',
    description: null,
    isSystem: true,
    createdAt: new Date('2026-04-30T00:00:00.000Z'),
    updatedAt: new Date('2026-04-30T00:00:00.000Z'),
    deletedAt: null,
    ...over,
  } as Role;
}

function makeCategory(over: Partial<ServiceCategory> = {}): ServiceCategory {
  return {
    id: 'cat-plumbing',
    slug: 'plumbing',
    labelEn: 'Plumbing',
    labelAr: 'سباكة',
    icon: 'wrench',
    sortOrder: 0,
    isActive: true,
    createdAt: new Date('2026-04-30T00:00:00.000Z'),
    updatedAt: new Date('2026-04-30T00:00:00.000Z'),
    deletedAt: null,
    ...over,
  } as ServiceCategory;
}

interface Mocks {
  users: { findById: jest.Mock; assignRole: jest.Mock };
  roles: { findByName: jest.Mock };
  providers: {
    lockByUserId: jest.Mock;
    findByUserId: jest.Mock;
    findByUserIdWithCategories: jest.Mock;
    findByIdWithCategories: jest.Mock;
    createForUser: jest.Mock;
    updateById: jest.Mock;
    updateAvailabilityById: jest.Mock;
    removeServiceCategories: jest.Mock;
  };
  categories: { findById: jest.Mock };
  markets: { findEnabled: jest.Mock };
  settings: { findByKey: jest.Mock };
  audit: { record: jest.Mock };
}

type MocksOverride = { [K in keyof Mocks]?: Partial<Mocks[K]> };

function makeMocks(over: MocksOverride = {}): Mocks {
  return {
    users: {
      findById: jest.fn().mockResolvedValue(makeUser()),
      assignRole: jest.fn().mockResolvedValue(undefined),
      ...(over.users ?? {}),
    },
    roles: {
      findByName: jest.fn().mockResolvedValue(makeRole()),
      ...(over.roles ?? {}),
    },
    providers: {
      lockByUserId: jest.fn().mockResolvedValue(undefined),
      findByUserId: jest.fn().mockResolvedValue(makeProvider()),
      findByUserIdWithCategories: jest.fn().mockResolvedValue(makeProviderWithCategories()),
      findByIdWithCategories: jest.fn().mockResolvedValue(makeProviderWithCategories()),
      createForUser: jest.fn().mockResolvedValue(makeProvider()),
      updateById: jest.fn().mockImplementation((_id, input) => makeProvider(input)),
      updateAvailabilityById: jest
        .fn()
        .mockImplementation((_id, availability) => makeProvider({ availability })),
      removeServiceCategories: jest.fn().mockResolvedValue(0),
      ...(over.providers ?? {}),
    },
    categories: {
      findById: jest.fn().mockResolvedValue(makeCategory()),
      ...(over.categories ?? {}),
    },
    audit: { record: jest.fn().mockResolvedValue(undefined), ...(over.audit ?? {}) },
    // R09 — no market by default, so a point cannot be judged; the operator's
    // schema defaults bound the radius.
    markets: { findEnabled: jest.fn().mockResolvedValue(null), ...(over.markets ?? {}) },
    settings: { findByKey: jest.fn().mockResolvedValue(null), ...(over.settings ?? {}) },
  };
}

function makeDraftMocks(over: MocksOverride = {}): Mocks {
  return makeMocks({
    ...over,
    providers: {
      findByUserIdWithCategories: jest.fn().mockResolvedValue(
        makeProviderWithCategories({
          status: 'DRAFT',
          onboardingState: 'DRAFT',
          serviceAreaCountryCode: 'SY',
        }),
      ),
      ...over.providers,
    },
  });
}

function makeService(m: Mocks) {
  return new ProviderService(
    m.users as unknown as UserRepository,
    m.roles as unknown as RoleRepository,
    m.providers as unknown as ProviderProfileRepository,
    m.categories as unknown as ServiceCategoryRepository,
    makeTx(),
    m.audit as unknown as AuditService,
    m.markets as never,
    m.settings as never,
  );
}

describe('ProviderService', () => {
  // ─── upgrade ─────────────────────────────────────────────────────────────
  describe('upgrade', () => {
    it('creates the provider profile on first call and returns the summary', async () => {
      const m = makeMocks({
        providers: {
          // No existing profile yet — service should create one.
          findByUserIdWithCategories: jest.fn().mockResolvedValue(null),
          createForUser: jest.fn().mockResolvedValue(makeProvider({ status: 'DRAFT' })),
          findByIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({ status: 'DRAFT' })),
        },
      });
      const out = await makeService(m).upgrade('user-1');
      expect(m.users.assignRole).toHaveBeenCalledWith('user-1', 'role-provider', cityTx);
      expect(cityTx.outboxEvent.createMany).toHaveBeenCalledTimes(1);
      expect(cityTx.outboxEvent.createMany.mock.calls[0][0].data.payload).toEqual({
        event: 'registered',
        userId: 'user-1',
        registeredAs: 'provider',
      });
      expect(m.providers.createForUser).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          displayName: 'Ada Lovelace',
          initials: 'AL',
          // Phase 4: a freshly upgraded provider is NEITHER active NOR
          // queued for review. It lands in DRAFT.
          //
          // Two rules are pinned by this one value:
          //   - it must never be ACTIVE, or ProviderActiveGuard becomes a
          //     no-op for every self-upgraded provider (the original defect);
          //   - it must never be PENDING_REVIEW either, or an EMPTY profile
          //     enters the admin review queue the instant someone clicks
          //     "become a provider", and PENDING_REVIEW stops meaning "a
          //     complete application was submitted".
          // Reaching PENDING_REVIEW requires POST /submit-for-review, which
          // enforces the completeness policy first.
          status: 'DRAFT',
        }),
        cityTx,
      );
      expect(out.profile.id).toBe('pp-1');
      expect(out.profile.availability).toBe('OFFLINE');
      expect(out.profile.status).toBe('DRAFT');
      // An upgrade is not an application: nothing has been submitted yet.
      expect(out.profile.submittedForReviewAt).toBeNull();
      // Wire fields are ISO strings.
      expect(typeof out.profile.createdAt).toBe('string');
    });

    it('is idempotent — second call returns the existing profile and does NOT recreate', async () => {
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(makeProviderWithCategories()),
          createForUser: jest.fn(),
        },
      });
      const out = await makeService(m).upgrade('user-1');
      expect(m.users.assignRole).toHaveBeenCalledTimes(1);
      expect(m.providers.createForUser).not.toHaveBeenCalled();
      expect(cityTx.outboxEvent.createMany).not.toHaveBeenCalled();
      expect(out.profile.id).toBe('pp-1');
    });

    it('cannot undo role removal through self-enrolment, even for an account without a profile', async () => {
      const m = makeMocks({
        users: {
          findById: jest.fn().mockResolvedValue(makeUser({ providerRoleRevokedAt: new Date() })),
        },
        providers: { findByUserIdWithCategories: jest.fn().mockResolvedValue(null) },
      });
      await expect(makeService(m).upgrade('user-1')).rejects.toMatchObject({ status: 403 });
      expect(m.users.assignRole).not.toHaveBeenCalled();
      expect(m.providers.createForUser).not.toHaveBeenCalled();
    });

    it('copies the OTP-verified phone into a newly upgraded provider profile', async () => {
      const verifiedAt = new Date('2026-12-01T10:00:00Z');
      const m = makeMocks({
        users: {
          findById: jest
            .fn()
            .mockResolvedValue(
              makeUser({ phoneNumber: '+46701234567', phoneVerifiedAt: verifiedAt }),
            ),
        },
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(null),
          createForUser: jest.fn().mockResolvedValue(makeProvider({ status: 'DRAFT' })),
        },
      });
      await makeService(m).upgrade('user-1');
      expect(m.providers.createForUser).toHaveBeenCalledWith(
        expect.objectContaining({
          phoneNumber: '+46701234567',
          phoneVerifiedAt: verifiedAt,
        }),
        cityTx,
      );
    });

    it('fails loudly with INTERNAL_ERROR if the provider role is not seeded', async () => {
      const m = makeMocks({
        roles: { findByName: jest.fn().mockResolvedValue(null) },
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(null),
          createForUser: jest.fn(),
        },
      });
      await expect(makeService(m).upgrade('user-1')).rejects.toMatchObject({
        code: 'INTERNAL_ERROR',
        status: 500,
      });
      expect(m.users.assignRole).not.toHaveBeenCalled();
      expect(m.providers.createForUser).not.toHaveBeenCalled();
    });

    it('rejects with NOT_FOUND when the user is missing', async () => {
      const m = makeMocks({ users: { findById: jest.fn().mockResolvedValue(null) } });
      await expect(makeService(m).upgrade('ghost')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });
  });

  // ─── get ─────────────────────────────────────────────────────────────────
  describe('get', () => {
    it('sends the founder badge without exposing grant records', async () => {
      const m = makeMocks();
      const profile = makeProviderWithCategories({ status: 'ACTIVE' });
      m.providers.findByUserIdWithCategories.mockResolvedValue({
        ...profile,
        programRewards: [{ kind: 'FOUNDER' }],
      });
      const response = await makeService(m).get('user-1');
      expect(response.profile.founder).toBe(true);
      expect(response.profile).not.toHaveProperty('programRewards');
      m.providers.findByUserIdWithCategories.mockResolvedValue({ ...profile, programRewards: [] });
      expect((await makeService(m).get('user-1')).profile).not.toHaveProperty('founder');
    });

    it('sends enrollment to the skills editor independently of the operating country', async () => {
      const m = makeMocks();
      m.providers.findByUserIdWithCategories.mockResolvedValue(
        makeProviderWithCategories({ annualEnrolled: true, serviceAreaCountryCode: 'SA' }),
      );
      expect((await makeService(m).get('user-1')).profile).toMatchObject({
        annualEnrolled: true,
        serviceAreaCountryCode: 'SA',
      });
    });

    it('returns the summary for an existing provider', async () => {
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(
              makeProviderWithCategories({ availability: 'ONLINE' }, [makeCategory()]),
            ),
        },
      });
      const out = await makeService(m).get('user-1');
      expect(out.profile.availability).toBe('ONLINE');
      expect(out.profile.serviceCategories).toEqual([
        expect.objectContaining({ slug: 'plumbing', labelEn: 'Plumbing' }),
      ]);
      // Internal columns never leak.
      expect(out.profile).not.toHaveProperty('userId');
      expect(out.profile).not.toHaveProperty('deletedAt');
    });

    it.each(['/v1/media/files/avatars/current.jpg', null])(
      'shows the same photo as the public profile with onboarding photo %s',
      async (profileImageUrl) => {
        const avatarUrl = '/v1/media/files/avatars/legacy.jpg';
        const m = makeMocks({
          providers: {
            findByUserIdWithCategories: jest
              .fn()
              .mockResolvedValue(makeProviderWithCategories({ profileImageUrl, avatarUrl })),
          },
        });
        expect((await makeService(m).get('user-1')).profile.avatarUrl).toBe(
          profileImageUrl ?? avatarUrl,
        );
      },
    );

    it('returns NOT_FOUND when the provider has the role but no profile row', async () => {
      const m = makeMocks({
        providers: { findByUserIdWithCategories: jest.fn().mockResolvedValue(null) },
      });
      await expect(makeService(m).get('user-1')).rejects.toBeInstanceOf(AppError);
    });
  });

  // ─── update ──────────────────────────────────────────────────────────────
  describe('update', () => {
    it.each(['+46709999999', null])(
      'refuses a profile PATCH replacing the verified account phone with %j',
      async (phoneNumber) => {
        const m = makeMocks({
          users: {
            findById: jest
              .fn()
              .mockResolvedValue(
                makeUser({ phoneNumber: '+46701234567', phoneVerifiedAt: new Date() }),
              ),
          },
        });
        await expect(
          makeService(m).update('user-1', { phoneNumber, bio: 'A legitimate edit' }),
        ).rejects.toMatchObject({
          status: 400,
          details: { reason: 'VERIFIED_PHONE_IMMUTABLE' },
        });
        expect(m.providers.updateById).not.toHaveBeenCalled();
      },
    );

    it('saves the canonical verified account phone and its proof for an unchanged number', async () => {
      const verifiedAt = new Date('2026-12-03T08:00:00Z');
      const m = makeMocks({
        users: {
          findById: jest
            .fn()
            .mockResolvedValue(
              makeUser({ phoneNumber: '+46701234567', phoneVerifiedAt: verifiedAt }),
            ),
        },
      });
      await makeService(m).update('user-1', { phoneNumber: '+46 70 123 45 67' });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({ phoneNumber: '+46701234567', phoneVerifiedAt: verifiedAt }),
        cityTx,
      );
    });

    it('preserves contact editing for email accounts and removes proof of the previous number', async () => {
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(
            makeProviderWithCategories({
              phoneNumber: '+46701234567',
              phoneVerifiedAt: new Date(),
            }),
          ),
        },
      });
      await makeService(m).update('user-1', { phoneNumber: '+46709999999' });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({ phoneNumber: '+46709999999', phoneVerifiedAt: null }),
        cityTx,
      );
    });

    it('does not lock an unverified account phone or claim it was verified', async () => {
      const m = makeMocks({
        users: {
          findById: jest
            .fn()
            .mockResolvedValue(makeUser({ phoneNumber: '+46701234567', phoneVerifiedAt: null })),
        },
      });
      await makeService(m).update('user-1', { phoneNumber: '+46709999999' });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({ phoneNumber: '+46709999999', phoneVerifiedAt: null }),
        cityTx,
      );
    });

    it('does not invalidate proof when a legacy account keeps the same contact', async () => {
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(
            makeProviderWithCategories({
              phoneNumber: '+46701234567',
              phoneVerifiedAt: new Date(),
            }),
          ),
        },
      });
      await makeService(m).update('user-1', { phoneNumber: '+46701234567' });
      expect(m.providers.updateById.mock.calls[0][1].phoneVerifiedAt).toBeUndefined();
    });

    it('persists draft profile fields the caller actually sent', async () => {
      const m = makeDraftMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(
              makeProviderWithCategories({ status: 'DRAFT', serviceAreaCountryCode: 'SA' }),
            ),
        },
      });
      await makeService(m).update('user-1', {
        bio: 'Hello there.',
        serviceAreaCity: 'Riyadh',
        serviceAreaCountry: 'Saudi Arabia',
        serviceAreaLat: 24.7136,
        serviceAreaLng: 46.6753,
        serviceAreaRadiusKm: 25,
      });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({
          bio: 'Hello there.',
          serviceAreaCity: 'Riyadh',
          serviceAreaCountry: 'Saudi Arabia',
          serviceAreaLat: 24.7136,
          serviceAreaLng: 46.6753,
          serviceAreaRadiusKm: 25,
        }),
        cityTx,
      );
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
    });

    // ── Sprint 2: adding a skill is an ADMIN decision ─────────────────────
    //
    // These replace the previous "replaces service categories when categoryIds
    // is provided" test, which asserted the defect: it pinned the behaviour
    // that let a provider write any active category straight onto their own
    // profile. The endpoint still accepts categoryIds — that is how removal is
    // expressed — but an id the provider does not already hold is now refused.
    it('REFUSES to add a category the provider does not already hold', async () => {
      const m = makeMocks(); // profile starts with no categories
      await expect(
        makeService(m).update('user-1', { categoryIds: ['cat-plumbing'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('the refusal tells the provider where to actually apply', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).update('user-1', { categoryIds: ['cat-plumbing'] }),
      ).rejects.toMatchObject({ message: expect.stringContaining('Apply for the category') });
    });

    it('refuses the ADD even when it is bundled with a legitimate profile edit', async () => {
      // The whole PATCH is one transaction, so a rejected skill grant must not
      // let the rest of the payload through. Otherwise "change my bio AND give
      // me plumbing" half-succeeds and the client cannot tell which half.
      const m = makeMocks();
      await expect(
        makeService(m).update('user-1', { bio: 'Hello', categoryIds: ['cat-plumbing'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('refuses an ADD that is disguised as a removal of something else', async () => {
      // Holds plumbing; asks for electrical only. That is one removal AND one
      // addition, and the addition decides the outcome.
      const held = makeCategory({ id: 'cat-plumbing' });
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, [held])),
        },
      });
      await expect(
        makeService(m).update('user-1', { categoryIds: ['cat-electrical'] }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
    });

    // ── Sprint 2: removal is self-service ────────────────────────────────
    it('keeps the approved skill while an annual replacement is pending', async () => {
      const held = makeCategory({ id: 'cat-plumbing' });
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(
              makeProviderWithCategories({ serviceAreaCountryCode: 'SY' }, [held]),
            ),
        },
      });
      cityTx.specialtyReview.findFirst.mockResolvedValueOnce({ applicationId: 'pending' });
      await expect(makeService(m).update('user-1', { categoryIds: [] })).rejects.toMatchObject({
        status: 409,
        details: { reason: 'SPECIALTY_REPLACEMENT_PENDING' },
      });
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
    });

    it('removes a held category and records why the skill set changed', async () => {
      const held = makeCategory({ id: 'cat-plumbing' });
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, [held])),
        },
      });
      await makeService(m).update('user-1', { categoryIds: [] });

      expect(m.providers.removeServiceCategories).toHaveBeenCalledWith(
        'pp-1',
        ['cat-plumbing'],
        cityTx,
      );
      expect(m.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'PROVIDER_CATEGORY_REMOVED',
          userId: 'user-1',
          metadata: expect.objectContaining({ removedCategoryIds: ['cat-plumbing'] }),
        }),
        cityTx,
      );
    });

    it('keeps a held category that is still present in the payload', async () => {
      const held = makeCategory({ id: 'cat-plumbing' });
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, [held])),
        },
      });
      await makeService(m).update('user-1', { categoryIds: ['cat-plumbing'] });
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
      expect(m.audit.record).not.toHaveBeenCalled();
    });

    it('an empty array on a provider with no skills is a no-op, not an audit event', async () => {
      const m = makeMocks();
      await makeService(m).update('user-1', { categoryIds: [] });
      expect(m.categories.findById).not.toHaveBeenCalled();
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
      expect(m.audit.record).not.toHaveBeenCalled();
    });

    it('surfaces pendingCategories on the profile it returns', async () => {
      const pending = makeCategory({ id: 'cat-electrical', slug: 'electrical' });
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, [], [pending])),
          findByIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, [], [pending])),
        },
      });
      const out = await makeService(m).update('user-1', { bio: 'x' });
      expect(out.profile.pendingCategories).toEqual([
        expect.objectContaining({ id: 'cat-electrical', slug: 'electrical' }),
      ]);
      // A pending category is NOT an approved one. Conflating the two is how a
      // Skills screen ends up advertising an unearned skill as live.
      expect(out.profile.serviceCategories).toEqual([]);
    });

    it('rejects unknown / inactive categoryIds with VALIDATION_ERROR', async () => {
      const m = makeMocks({
        categories: {
          findById: jest
            .fn()
            .mockResolvedValueOnce(makeCategory())
            .mockResolvedValueOnce(makeCategory({ isActive: false })),
        },
      });
      await expect(
        makeService(m).update('user-1', { categoryIds: ['cat-plumbing', 'cat-stale'] }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('rejects with NOT_FOUND if the provider profile disappears mid-transaction', async () => {
      const m = makeMocks({
        providers: { findByUserIdWithCategories: jest.fn().mockResolvedValue(null) },
      });
      await expect(makeService(m).update('user-1', { bio: 'x' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('skips the profile UPDATE when only categoryIds are sent', async () => {
      const held = makeCategory({ id: 'cat-plumbing' });
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, [held])),
        },
      });
      await makeService(m).update('user-1', { categoryIds: [] });
      expect(m.providers.updateById).not.toHaveBeenCalled();
      expect(m.providers.removeServiceCategories).toHaveBeenCalled();
    });

    // ── R17-E — CodeQL #4 (js/user-controlled-bypass) disposition ─────────
    //
    // The flagged condition was `categoryIds !== undefined` guarding the
    // authorisation. Omitting the field must authorise to "no change" — never
    // to skipping the check while a category write still happens.
    it('omitting categoryIds changes no category, whatever the profile holds', async () => {
      const held = [makeCategory({ id: 'cat-plumbing' }), makeCategory({ id: 'cat-tiling' })];
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest
            .fn()
            .mockResolvedValue(makeProviderWithCategories({}, held)),
        },
      });
      await makeService(m).update('user-1', { headline: 'Only the headline' });
      expect(m.categories.findById).not.toHaveBeenCalled();
      expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
      expect(m.audit.record).not.toHaveBeenCalled();
      expect(m.providers.updateById).toHaveBeenCalled();
    });

    it.each(['__proto__', 'constructor', 'prototype', 'hasOwnProperty'])(
      'a prototype-like category id (%s) is an unknown category: 400, nothing written',
      async (id) => {
        const m = makeMocks({ categories: { findById: jest.fn().mockResolvedValue(null) } });
        await expect(makeService(m).update('user-1', { categoryIds: [id] })).rejects.toMatchObject({
          code: 'VALIDATION_ERROR',
          status: 400,
        });
        expect(m.providers.removeServiceCategories).not.toHaveBeenCalled();
        expect(m.providers.updateById).not.toHaveBeenCalled();
      },
    );

    // Catalog centers are display metadata. Selecting a different draft city
    // clears an obsolete working point; it never silently writes the center.
    it('resolves a catalog city without inventing a provider work pin', async () => {
      const m = makeDraftMocks();
      await makeService(m).update('user-1', { serviceAreaCity: 'Aleppo' });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({
          serviceAreaCity: 'Aleppo',
          serviceAreaCityId: 'geonames-170063',
          serviceAreaLat: null,
          serviceAreaLng: null,
        }),
        cityTx,
      );
    });

    it('resolves a catalog alias case-insensitively', async () => {
      const m = makeDraftMocks();
      await makeService(m).update('user-1', { serviceAreaCity: 'damascus' });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({
          serviceAreaCity: 'Damascus',
          serviceAreaCityId: 'geonames-170654',
        }),
        cityTx,
      );
    });

    it('respects explicit lat/lng — never overrides them with the city centroid', async () => {
      const m = makeDraftMocks();
      // Caller passed precise coords (e.g. they dragged the map pin to
      // their workshop, not the city centre). We MUST forward those
      // verbatim and never substitute the centroid.
      await makeService(m).update('user-1', {
        serviceAreaCity: 'Aleppo',
        serviceAreaLat: 36.215,
        serviceAreaLng: 37.155,
      });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({
          serviceAreaLat: 36.215,
          serviceAreaLng: 37.155,
        }),
        cityTx,
      );
    });

    it('does not overwrite existing row coords when only the city is patched', async () => {
      // The row already carries precise coords from a prior PATCH.
      // The new patch only touches the city — we must leave the
      // coords alone (passing `undefined` to the repo, which is
      // its "not touched" sentinel).
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(
            makeProviderWithCategories({
              status: 'DRAFT',
              onboardingState: 'DRAFT',
              serviceAreaCountryCode: 'SY',
              serviceAreaCity: 'Aleppo',
              serviceAreaLat: 36.215,
              serviceAreaLng: 37.155,
            }),
          ),
        },
      });
      await makeService(m).update('user-1', { serviceAreaCity: 'Aleppo' });
      const call = m.providers.updateById.mock.calls[0][1];
      expect(call.serviceAreaLat).toBeUndefined();
      expect(call.serviceAreaLng).toBeUndefined();
    });

    it('clears the previous draft pin when selecting a different catalog city', async () => {
      const m = makeDraftMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(
            makeProviderWithCategories({
              status: 'DRAFT',
              onboardingState: 'DRAFT',
              serviceAreaCountryCode: 'SY',
              serviceAreaCity: 'Aleppo',
              serviceAreaCityId: 'geonames-170063',
              serviceAreaLat: 36.215,
              serviceAreaLng: 37.155,
            }),
          ),
        },
      });
      await makeService(m).update('user-1', { serviceAreaCity: 'Damascus' });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({
          serviceAreaCity: 'Damascus',
          serviceAreaCityId: 'geonames-170654',
          serviceAreaLat: null,
          serviceAreaLng: null,
        }),
        cityTx,
      );
    });

    it('refuses an unlisted city without changing the saved area', async () => {
      const m = makeDraftMocks();
      await expect(
        makeService(m).update('user-1', { serviceAreaCity: 'NotARealCity' }),
      ).rejects.toMatchObject({ status: 400, details: { reason: 'CITY_NOT_IN_CATALOG' } });
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });
  });

  // ─── update availability ─────────────────────────────────────────────────
  describe('updateAvailability', () => {
    it('persists the new availability and returns the fresh summary', async () => {
      const m = makeMocks();
      const out = await makeService(m).updateAvailability('user-1', { availability: 'ONLINE' });
      expect(m.providers.updateAvailabilityById).toHaveBeenCalledWith('pp-1', 'ONLINE', cityTx);
      expect(out.profile.id).toBe('pp-1');
    });

    it('rejects with NOT_FOUND when the provider has no profile', async () => {
      const m = makeMocks({
        providers: { findByUserId: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        makeService(m).updateAvailability('user-1', { availability: 'ONLINE' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  // ─── error mapping ───────────────────────────────────────────────────────
  it('always raises AppError on the documented failure paths (no raw Prisma leak)', async () => {
    // Each method's own NOT_FOUND path uses a different repository call,
    // so we mock the relevant lookup as null per method to drive the
    // failure branch without leaking a raw Prisma error to the caller.
    const noUser = makeMocks({ users: { findById: jest.fn().mockResolvedValue(null) } });
    const noProfileGet = makeMocks({
      providers: { findByUserIdWithCategories: jest.fn().mockResolvedValue(null) },
    });
    const noProfileUpdate = makeMocks({
      providers: { findByUserIdWithCategories: jest.fn().mockResolvedValue(null) },
    });
    const noProfileAvailability = makeMocks({
      providers: { findByUserId: jest.fn().mockResolvedValue(null) },
    });
    await Promise.all([
      expect(makeService(noUser).upgrade('u')).rejects.toBeInstanceOf(AppError),
      expect(makeService(noProfileGet).get('u')).rejects.toBeInstanceOf(AppError),
      expect(makeService(noProfileUpdate).update('u', {})).rejects.toBeInstanceOf(AppError),
      expect(
        makeService(noProfileAvailability).updateAvailability('u', { availability: 'ONLINE' }),
      ).rejects.toBeInstanceOf(AppError),
    ]);
  });

  // ── R09: this route obeys the same work-area rules as onboarding ─────────
  //
  // It writes the columns matching reads. Before R09 it accepted half a point,
  // a point outside the provider's market and a radius past the operator's
  // ceiling, for an approved provider whose feed is computed from them.
  describe('update — work-area authority (R09)', () => {
    it.each([
      { status: 'ACTIVE', onboardingState: null },
      { status: 'ACTIVE', onboardingState: 'DRAFT' },
      { status: 'SUSPENDED', onboardingState: null },
      { status: 'DRAFT', onboardingState: 'ACCEPTED' },
    ] as const)(
      'requires review for approved area changes with lifecycle %j',
      async (lifecycle) => {
        const m = makeMocks({
          providers: {
            findByUserIdWithCategories: jest
              .fn()
              .mockResolvedValue(makeProviderWithCategories(lifecycle)),
          },
        });
        await expect(
          makeService(m).update('user-1', { serviceAreaCity: 'Oslo' }),
        ).rejects.toMatchObject({
          status: 409,
          details: { reason: 'WORK_AREA_CHANGE_REQUIRES_APPROVAL' },
        });
        expect(m.providers.updateById).not.toHaveBeenCalled();
      },
    );

    it('allows ordinary profile editing with unchanged area fields without inventing a city centroid', async () => {
      const m = makeMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(
            makeProviderWithCategories({
              serviceAreaCity: 'Riyadh',
              status: 'ACTIVE',
              serviceAreaLat: null,
              serviceAreaLng: null,
            }),
          ),
        },
      });
      await makeService(m).update('user-1', {
        bio: 'A new introduction.',
        serviceAreaCity: 'Riyadh',
      });
      const data = m.providers.updateById.mock.calls[0][1];
      expect(data.bio).toBe('A new introduction.');
      expect(data.serviceAreaCity).toBeUndefined();
      expect(data.serviceAreaLat).toBeUndefined();
      expect(data.serviceAreaLng).toBeUndefined();
    });

    const SY = {
      countryCode: 'SY',
      bounds: { south: 32.3, west: 35.6, north: 37.4, east: 42.4 },
    };
    const inSyria = (over: Partial<ProviderProfile> = {}) =>
      makeMocks({
        providers: {
          findByUserIdWithCategories: jest.fn().mockResolvedValue(
            makeProviderWithCategories({
              status: 'DRAFT',
              onboardingState: 'DRAFT',
              serviceAreaCountryCode: 'SY',
              ...over,
            } as never),
          ),
        },
        markets: { findEnabled: jest.fn().mockResolvedValue(SY) },
      });
    const refusal = (reason: string) =>
      expect.objectContaining({ status: 400, details: expect.objectContaining({ reason }) });

    it('REFUSES half a point and writes nothing', async () => {
      const m = inSyria();
      await expect(makeService(m).update('user-1', { serviceAreaLat: 36.2 })).rejects.toEqual(
        refusal('COORDINATES_INCOMPLETE'),
      );
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('REFUSES a point outside the provider market and writes nothing', async () => {
      const m = inSyria();
      await expect(
        makeService(m).update('user-1', { serviceAreaLat: 16.02, serviceAreaLng: 7.03 }),
      ).rejects.toEqual(refusal('POINT_OUTSIDE_MARKET'));
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('accepts a point inside the provider market', async () => {
      const m = inSyria();
      await makeService(m).update('user-1', { serviceAreaLat: 36.2, serviceAreaLng: 37.16 });
      expect(m.providers.updateById).toHaveBeenCalledWith(
        'pp-1',
        expect.objectContaining({ serviceAreaLat: 36.2, serviceAreaLng: 37.16 }),
        cityTx,
      );
    });

    it('refuses a city that belongs to a different country', async () => {
      const m = inSyria();
      // Riyadh is in the centroid table and is not in Syria.
      await expect(
        makeService(m).update('user-1', { serviceAreaCity: 'Riyadh' }),
      ).rejects.toMatchObject({ status: 400, details: { reason: 'CITY_COUNTRY_MISMATCH' } });
      expect(m.providers.updateById).not.toHaveBeenCalled();
    });

    it('cannot judge a point when the market is undescribed, and accepts it', async () => {
      const m = makeDraftMocks({
        markets: { findEnabled: jest.fn().mockResolvedValue({ countryCode: 'SY' }) },
      });
      await makeService(m).update('user-1', { serviceAreaLat: 16.02, serviceAreaLng: 7.03 });
      expect(m.providers.updateById).toHaveBeenCalled();
    });

    it.each([
      [1, true],
      [100, true],
      [101, false],
      [500, false],
    ])('bounds the radius by the operator policy: %s km accepted=%s', async (km, accepted) => {
      const m = inSyria();
      const attempt = makeService(m).update('user-1', { serviceAreaRadiusKm: km });
      if (accepted) {
        await attempt;
        expect(m.providers.updateById).toHaveBeenCalledWith(
          'pp-1',
          expect.objectContaining({ serviceAreaRadiusKm: km }),
          cityTx,
        );
      } else {
        await expect(attempt).rejects.toEqual(refusal('ABOVE_MAX'));
        expect(m.providers.updateById).not.toHaveBeenCalled();
      }
    });

    it('reads the radius bounds from the operator settings, not from a constant', async () => {
      const m = inSyria();
      m.settings.findByKey.mockImplementation(async (key: string) =>
        key === 'provider_service_radius_min_km'
          ? { value: 5 }
          : key === 'provider_service_radius_max_km'
            ? { value: 40 }
            : null,
      );
      await expect(makeService(m).update('user-1', { serviceAreaRadiusKm: 4 })).rejects.toEqual(
        refusal('BELOW_MIN'),
      );
      await expect(makeService(m).update('user-1', { serviceAreaRadiusKm: 41 })).rejects.toEqual(
        refusal('ABOVE_MAX'),
      );
      await makeService(m).update('user-1', { serviceAreaRadiusKm: 40 });
      expect(m.providers.updateById).toHaveBeenCalledTimes(1);
    });
  });
});
