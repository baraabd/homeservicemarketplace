import { cityDelegate } from '../../../../test/support/provider-city-fixture';
import {
  resolveWorkAreaCity,
  type WorkAreaCitySelection,
} from '../../../shared/geo/work-area-city';
import type { AuthenticationContacts } from '../../../shared/identity/verified-contact';
import { ValidationPipe } from '@nestjs/common';
import type {
  PatchOnboardingStepRequest,
  ProviderOnboardingFeedback,
} from '@homeservicemarketplace/contracts';

import { PatchOnboardingStepDto } from './dto/patch-onboarding-step.dto';
import type {
  ProviderProfileRepository,
  ProviderProfileWithCategories,
} from '../../../infrastructure/persistence/bids/provider-profile.repository';
import type { ProviderCategoryApplicationRepository } from '../../../infrastructure/persistence/services/provider-category-application.repository';
import type { ServiceCategoryRepository } from '../../../infrastructure/persistence/services/service-category.repository';
import type { PlatformSettingRepository } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import type { UserRepository } from '../../../infrastructure/persistence/iam/user.repository';
import type { ProviderOnboardingDraftRepository } from '../../../infrastructure/persistence/provider/provider-onboarding-draft.repository';
import type { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import type { ProviderServiceAreaExpansionService } from './service-area/expansion/provider-service-area-expansion.service';
import type { AuditService } from '../../iam/audit/audit.service';
import { resolveAnnualPlan } from '../../annual-plans/annual-plan-resolver';
import { AppError } from '../../../shared/errors/app-error';
import { MarketRegistryService } from './market/market-registry.service';
import { ProviderOnboardingDefaultsService } from './market/onboarding-defaults.service';
import { ProviderOnboardingWizardService } from './provider-onboarding-wizard.service';
import { MIN_BIO_LENGTH, MIN_HEADLINE_LENGTH } from './provider-onboarding.policy';

// Sprint 8 — the onboarding wizard.
//
// THE INVARIANT THIS FILE EXISTS FOR
//
// A valid submission moves the application to DOCUMENTS_REQUIRED and grants
// NOTHING. Five separate things must stay false, and they are asserted
// separately on purpose: one "submission does not activate the provider" test
// would keep passing while any single one of them broke.
//
// Everything else here is the machinery that makes the wizard honest —
// server-computed progress, optimistic concurrency, per-step field isolation,
// and the category-approval boundary the hierarchy could have eroded.

jest.mock('../../annual-plans/annual-plan-resolver', () => ({
  ...jest.requireActual('../../annual-plans/annual-plan-resolver'),
  resolveAnnualPlan: jest.fn(async () => ({
    code: 'basic',
    version: 1,
    nameAr: 'المجانية',
    nameEn: 'Free',
    maxSpecialties: 1,
    maxRadiusKm: 3,
    specialtyApprovalMode: 'admin_low_priority',
  })),
}));

const LIVE_CONSENT_VERSION = 'v3';

/** A profile that satisfies every completeness rule, so a test can break
 *  exactly one thing and know that is what failed. */
function makeCompleteProfile(
  over: Partial<ProviderProfileWithCategories> = {},
): ProviderProfileWithCategories {
  return {
    id: 'pp-1',
    userId: 'u-1',
    displayName: 'Ada Lovelace Services',
    initials: 'AL',
    avatarUrl: null,
    ratingAvg: 0,
    reviewCount: 0,
    completedJobs: 0,
    verified: false,
    topPro: false,
    bio: 'I handle residential and light commercial electrical work, including fault finding.',
    headline: 'Certified electrician, 10 years experience',
    phoneNumber: '+46701234567',
    serviceAreaCountryCode: 'SE',
    serviceAreaCity: over.serviceAreaCountryCode === 'SY' ? 'Aleppo' : 'Gothenburg',
    serviceAreaCountry: over.serviceAreaCountryCode === 'SY' ? 'Syria' : 'Sweden',
    serviceAreaCityKey: 'gothenburg',
    serviceAreaLat: null,
    serviceAreaLng: null,
    serviceAreaRadiusKm: 25,
    availability: 'OFFLINE',
    status: 'DRAFT',
    reviewNotes: null,
    submittedForReviewAt: null,
    reviewedAt: null,
    reviewedByUserId: null,
    rejectionReason: null,
    createdAt: new Date('2026-08-01T00:00:00Z'),
    updatedAt: new Date('2026-08-01T00:00:00Z'),
    deletedAt: null,

    onboardingState: 'DRAFT',
    verificationState: null,
    standingState: null,
    subscriptionTier: null,
    lifecycleSource: null,
    lifecycleSyncedAt: null,

    providerType: 'INDIVIDUAL',
    legalBusinessName: null,
    phoneVerifiedAt: new Date('2026-08-02T00:00:00Z'),
    profileImageUrl: 'https://cdn.example.test/ada.jpg',
    yearsOfExperience: 10,
    professionSince: null,
    transportMode: 'VAN',
    workshopAddressLine: null,
    workshopLat: null,
    workshopLng: null,
    additionalInformation: null,
    acceptedConsentVersion: LIVE_CONSENT_VERSION,
    consentAcceptedAt: new Date('2026-08-03T00:00:00Z'),

    serviceCategories: [
      {
        serviceCategoryId: 'cat-leaf-1',
        serviceCategory: {
          id: 'cat-leaf-1',
          slug: 'electrical-faults',
          labelEn: 'Fault finding',
          labelAr: 'كشف الأعطال',
          icon: 'zap',
          parentId: 'cat-root-1',
          deletedAt: null,
          isLeaf: true,
          isActive: true,
        },
      },
    ],
    categoryApplications: [],
    ...over,
  } as unknown as ProviderProfileWithCategories;
}

interface Harness {
  service: ProviderOnboardingWizardService;
  providers: jest.Mocked<
    Pick<ProviderProfileRepository, 'findByUserIdWithCategories' | 'resolveOperatingCity'>
  >;
  drafts: Record<string, jest.Mock>;
  categories: Record<string, jest.Mock>;
  audit: { record: jest.Mock };
  /** Sprint 9B.20 — stubbed to the default-off answer. Exposed so a test can
   *  assert the wizard does not consult it on steps that cannot change it. */
  expansion: { describe: jest.Mock; record: jest.Mock };
  /** Sprint 09B.29 Phase 5 (C2) — the enabled-market registry. Exposed so a
   *  test can assert WHEN it is consulted, not merely what it answers: the
   *  check has to happen at write time rather than being cached onto `ctx`. */
  markets: { findEnabled: jest.Mock; enabled: jest.Mock; all: jest.Mock };
  /** Sprint 09B.29 Phase 5 (C1) — the onboarding defaults, a no-op double. */
  defaults: { apply: jest.Mock; recordExplicitRadius: jest.Mock };
  trx: {
    providerProfileCorrection: { findFirst: jest.Mock };
    providerProfile: { update: jest.Mock; updateMany: jest.Mock; findFirst: jest.Mock };
    providerOnboardingSubmission: { create: jest.Mock };
    providerCategoryApplication: { create: jest.Mock; updateMany: jest.Mock };
    providerWorkAccessGrant: { create: jest.Mock };
  };
}

function build(
  over: {
    profile?: ProviderProfileWithCategories | null;
    emailVerified?: boolean;
    accountContact?: AuthenticationContacts;
    draft?: {
      id: string;
      version: number;
      policyVersion: string;
      lastSavedAt: Date;
      data: unknown;
    } | null;
    intervals?: {
      id: string;
      dayOfWeek: number;
      startMinute: number;
      endMinute: number;
      timezone: string;
    }[];
    advanceCount?: number;
    categories?: { id: string; isLeaf: boolean; isActive: boolean }[];
    /// Sprint 9B.18 — decided applications the wizard reads separately.
    rejectedApplications?: unknown[];
    onboardingSubmissions?: Array<{ decision: string | null; reviewFeedback: unknown }>;
    portfolioItems?: Array<{ moderationState: string }>;
  } = {},
): Harness {
  const profile = over.profile === undefined ? makeCompleteProfile() : over.profile;
  const intervals = over.intervals ?? [
    { id: 'iv-1', dayOfWeek: 1, startMinute: 540, endMinute: 1020, timezone: 'Europe/Stockholm' },
  ];
  const draft =
    over.draft === undefined
      ? {
          // Sprint 09B.29 Phase 4 — the identity `version` is a version OF.
          id: 'draft-1',
          version: 3,
          policyVersion: 'sprint-08',
          lastSavedAt: new Date('2026-08-20T12:00:00Z'),
          data: {},
        }
      : over.draft;

  const trx = {
    city: cityDelegate(),
    providerProfileCorrection: { findFirst: jest.fn().mockResolvedValue(null) },
    providerProfile: {
      update: jest.fn().mockResolvedValue(profile),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(
        profile
          ? {
              ...profile,
              transportModes: profile.transportModes ?? ['VAN'],
              primaryServiceCategoryId: profile.primaryServiceCategoryId ?? 'cat-leaf-1',
              serviceAreaCountryCode: profile.serviceAreaCountryCode ?? null,
              user: {
                email: 'ada@example.test',
                emailVerifiedAt: new Date('2026-08-01T00:00:00Z'),
                phoneNumber: null,
                phoneVerifiedAt: null,
                ...over.accountContact,
              },
              onboardingDraft: draft,
              equipment: [],
              serviceAreas: [],
              availabilityIntervals: intervals,
              portfolioItems: [],
              categoryApplications: profile.categoryApplications.map((application, index) => ({
                id: `app-${index}`,
                status: 'PENDING',
                createdAt: new Date('2026-08-01T00:00:00Z'),
                updatedAt: new Date('2026-08-01T00:00:00Z'),
                ...application,
              })),
            }
          : null,
      ),
    },
    providerOnboardingSubmission: { create: jest.fn().mockResolvedValue({ id: 'sub-1' }) },
    providerCategoryApplication: {
      create: jest.fn().mockResolvedValue({ id: 'app-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    // Present but never expected to be called. Sprint 9 issues grants; a
    // Sprint 8 submission that wrote one would be the exact bug this file
    // exists to prevent, so the mock is here so the test can PROVE it stayed
    // untouched rather than merely not crashing.
    providerWorkAccessGrant: { create: jest.fn() },
  };

  const providers = {
    findByUserIdWithCategories: jest.fn().mockResolvedValue(profile),
    resolveOperatingCity: jest.fn((selection: WorkAreaCitySelection) =>
      resolveWorkAreaCity(trx as never, selection),
    ),
  } as unknown as jest.Mocked<
    Pick<ProviderProfileRepository, 'findByUserIdWithCategories' | 'resolveOperatingCity'>
  >;

  const drafts = {
    lockProfileForMutation: jest.fn().mockResolvedValue(undefined),
    ensure: jest.fn().mockResolvedValue(draft),
    findByProfileId: jest.fn().mockResolvedValue(draft),
    advanceIfVersion: jest.fn().mockResolvedValue(over.advanceCount ?? 1),
    loadRelations: jest.fn().mockResolvedValue({
      availabilityIntervals: intervals,
      equipment: [],
      serviceAreas: [],
      onboardingDraft: draft,
      onboardingSubmissions: over.onboardingSubmissions ?? [],
      portfolioItems: over.portfolioItems ?? [],
    }),
    replaceAvailability: jest.fn().mockResolvedValue(undefined),
    replaceEquipment: jest.fn().mockResolvedValue(undefined),
    replaceServiceAreas: jest.fn().mockResolvedValue(undefined),
    findEquipmentByCodes: jest.fn().mockResolvedValue([]),
    findPlaces: jest.fn().mockResolvedValue({ cityIds: [], districtIds: [], neighborhoodIds: [] }),
  };

  const categories = {
    findManyActiveByIds: jest
      .fn()
      .mockImplementation((ids: string[]) =>
        Promise.resolve(
          (over.categories ?? [{ id: 'cat-leaf-2', isLeaf: true, isActive: true }]).filter((c) =>
            ids.includes(c.id),
          ),
        ),
      ),
    listRoots: jest.fn().mockResolvedValue([]),
    listLeavesByParents: jest.fn().mockResolvedValue([]),
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };

  const expansion = {
    describe: jest.fn().mockImplementation((_subject: unknown, baseMaxKm: number) =>
      Promise.resolve({
        enabled: false,
        policyVersion: null,
        currentRadiusKm: null,
        baseMaxKm,
        allowedMaxKm: baseMaxKm,
        currentTier: null,
        nextTier: null,
        progress: [],
        reasonCodes: ['FEATURE_DISABLED'],
        showRewardCard: false,
      }),
    ),
    record: jest.fn().mockResolvedValue(undefined),
  };

  /** Sprint 09B.29 Phase 5 (C2) — the enabled markets these specs operate in. */
  const ENABLED = new Map([
    [
      'SY',
      {
        countryCode: 'SY',
        enabled: true,
        displayNameKey: 'market.SY',
        defaultTimezone: 'Asia/Damascus',
      },
    ],
    [
      'SE',
      {
        countryCode: 'SE',
        enabled: true,
        displayNameKey: 'market.SE',
        defaultTimezone: 'Europe/Stockholm',
      },
    ],
    [
      'SA',
      {
        countryCode: 'SA',
        enabled: true,
        displayNameKey: 'market.SA',
        defaultTimezone: 'Asia/Riyadh',
      },
    ],
    // Jordan is enabled here because the 9B.20 earned-ceiling test writes it.
    // That test is about which radius ceiling applies when the country
    // changes, not about market enablement, and disabling JO would make it
    // fail for a reason it was never written to check.
    [
      'JO',
      {
        countryCode: 'JO',
        enabled: true,
        displayNameKey: 'market.JO',
        defaultTimezone: 'Asia/Amman',
      },
    ],
  ]);
  const markets = {
    findEnabled: jest.fn(async (code: unknown) =>
      typeof code === 'string' ? (ENABLED.get(code.trim().toUpperCase()) ?? null) : null,
    ),
    enabled: jest.fn(async () => [...ENABLED.values()]),
    all: jest.fn(async () => [...ENABLED.values()]),
  };

  /** Sprint 09B.29 Phase 5 (C1) — see the constructor argument below. */
  const defaults = {
    // Resolves to {} rather than undefined: since Sprint 09B.29 Phase 5 the
    // service REPORTS what it wrote, and the caller overlays that report onto
    // the context it already holds instead of re-reading the profile. A double
    // returning undefined makes the caller throw on a path the real service
    // cannot produce.
    apply: jest.fn().mockResolvedValue({}),
    releaseGeneratedHeadline: jest.fn(),
    recordExplicitHeadline: jest.fn(),
    // Sprint 09B.29 Phase 5 (C2). The wizard calls this whenever the request
    // carries an explicit radius, so the double has to answer it — but what it
    // DOES is proved against real Postgres in
    // phase5-c2-market-and-radius.integration.spec.ts, because clearing a
    // provenance stamp is a claim about a JSON merge inside a transaction.
    recordExplicitRadius: jest.fn().mockResolvedValue(undefined),
  };

  const service = new ProviderOnboardingWizardService(
    providers as unknown as ProviderProfileRepository,
    drafts as unknown as ProviderOnboardingDraftRepository,
    categories as unknown as ServiceCategoryRepository,
    {
      // Sprint 9B.18 — the wizard now asks for REJECTED applications so it can
      // say "an admin declined this" rather than leaving the row unexplained.
      // Empty by default; the specs that care about rejections override it.
      listForProvider: jest.fn().mockResolvedValue(over.rejectedApplications ?? []),
    } as unknown as ProviderCategoryApplicationRepository,
    {
      findById: jest.fn().mockResolvedValue({
        email: 'ada@example.test',
        emailVerifiedAt: over.emailVerified === false ? null : new Date(),
        ...over.accountContact,
      }),
    } as unknown as UserRepository,
    {
      findByKey: jest.fn().mockImplementation((key: string) => {
        if (key === 'provider_consent_policy_version') {
          return Promise.resolve({ key, value: LIVE_CONSENT_VERSION });
        }
        return Promise.resolve(null);
      }),
    } as unknown as PlatformSettingRepository,
    audit as unknown as AuditService,
    { run: <T>(fn: (t: unknown) => Promise<T>) => fn(trx) } as unknown as TransactionRunner,
    // Sprint 9B.20 — the expansion service, stubbed to the DEFAULT-OFF answer.
    // Every assertion in this file predates the feature and must keep passing
    // with it switched off, which is exactly what this stub asserts by being
    // the only behaviour these tests ever see. The feature's own behaviour is
    // covered in expansion-resolver.spec.ts and the integration spec.
    expansion as unknown as ProviderServiceAreaExpansionService,
    // Sprint 09B.29 Phase 5 (C1) — the V2 defaults. A no-op double: every
    // assertion in this file is about the wizard's own behaviour, and the
    // defaults' conditional writes are proved against real Postgres in
    // phase5-c1-onboarding-defaults.integration.spec.ts, where a race can
    // actually happen. A double here that pretended to apply them would be
    // asserting the double.
    defaults as unknown as ProviderOnboardingDefaultsService,
    // Sprint 09B.29 Phase 5 (C2) — the enabled-market registry. SY, SE and SA
    // are enabled and AQ is not, which is what lets these specs exercise both
    // the accepted and the refused path without a database.
    markets as unknown as MarketRegistryService,
  );

  return { service, providers, drafts, categories, audit, expansion, trx, markets, defaults };
}

describe('public-profile readiness', () => {
  it('serves the same minimum lengths that determine task readiness', async () => {
    const h = build({ profile: makeCompleteProfile({ headline: 'Plumber' }) });
    const view = await h.service.get('u-1');
    expect(view.data.minHeadlineLength).toBe(MIN_HEADLINE_LENGTH);
    expect(view.data.minBioLength).toBe(MIN_BIO_LENGTH);
    expect(view.missing.some((issue) => issue.field === 'headline')).toBe(false);
    const hub = await h.service.hub('u-1');
    expect(hub.tasks.find((task) => task.id === 'PORTFOLIO')?.status).toBe('COMPLETE');
    const review = await h.service.review('u-1', 'ar');
    expect(review.canSubmit).toBe(true);
  });

  it('still reports a missing title beside a long saved bio without requiring photos', async () => {
    const h = build({
      profile: makeCompleteProfile({ headline: null, bio: 'x'.repeat(80) }),
      portfolioItems: [],
    });
    const view = await h.service.get('u-1');
    expect(view.missing).toContainEqual({ field: 'headline', code: 'REQUIRED' });
    expect(view.missing.some((issue) => issue.field === 'bio')).toBe(false);
    expect((await h.service.hub('u-1')).tasks.find((task) => task.id === 'PORTFOLIO')?.status).toBe(
      'AVAILABLE',
    );
  });
});

describe('review corrections and portfolio projection', () => {
  const feedback: ProviderOnboardingFeedback = {
    requestedAt: '2026-09-15T09:00:00.000Z',
    items: [
      {
        id: 'feedback-1',
        taskId: 'PORTFOLIO',
        field: 'bio',
        reasonCode: 'INCOMPLETE',
        providerMessage: 'Describe the services you offer.',
      },
    ],
  };

  it('projects only public correction instructions from the latest returned submission', async () => {
    const h = build({
      profile: makeCompleteProfile({ onboardingState: 'RETURNED', status: 'REJECTED' }),
      onboardingSubmissions: [
        {
          decision: 'RETURNED',
          reviewFeedback: {
            ...feedback,
            internalNote: 'Private reviewer context',
            items: feedback.items.map((item) => ({ ...item, storageKey: 'restricted/internal' })),
          },
        },
      ],
    });
    const [draft, hub, review] = await Promise.all([
      h.service.get('u-1'),
      h.service.hub('u-1'),
      h.service.review('u-1', 'en'),
    ]);
    for (const view of [draft, hub, review]) expect(view.reviewFeedback).toEqual(feedback);
    expect(hub.tasks.find((task) => task.id === 'PORTFOLIO')?.status).toBe('AVAILABLE');
    expect(hub.nextAction).toEqual({ kind: 'COMPLETE_TASK', taskId: 'PORTFOLIO' });
    expect(review.canSubmit).toBe(true);
  });

  it('does not resurrect old returned feedback after a newer submission supersedes it', async () => {
    const h = build({
      profile: makeCompleteProfile({ onboardingState: 'RETURNED' }),
      onboardingSubmissions: [
        { decision: null, reviewFeedback: null },
        { decision: 'RETURNED', reviewFeedback: feedback },
      ],
    });
    expect((await h.service.hub('u-1')).reviewFeedback).toBeNull();
  });

  it('reports actual pending portfolio items without withholding submission', async () => {
    const h = build({
      portfolioItems: [
        { moderationState: 'PENDING' },
        { moderationState: 'PENDING' },
        { moderationState: 'APPROVED' },
        { moderationState: 'REJECTED' },
      ],
    });
    const review = await h.service.review('u-1', 'en');
    expect(review.canSubmit).toBe(true);
    expect(review.groups.find((group) => group.kind === 'WAITING')?.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PORTFOLIO_REVIEW', count: 2 })]),
    );
    expect(review.groups.find((group) => group.kind === 'OPTIONAL')?.items).toEqual([]);
  });

  it('recommends an empty portfolio without making it a submission requirement', async () => {
    const h = build({ portfolioItems: [] });
    const review = await h.service.review('u-1', 'en');
    expect(review.canSubmit).toBe(true);
    expect(review.groups.find((group) => group.kind === 'OPTIONAL')?.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PORTFOLIO_EMPTY' })]),
    );
    await expect(h.service.submit('u-1', { version: 3 })).resolves.toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SUBMISSION GRANTS NOTHING
//
// Five assertions, five tests. One combined test would keep passing while any
// single one of them broke.
// ─────────────────────────────────────────────────────────────────────────────
describe('submit — the transition, and what it must not do', () => {
  it('moves a complete application to DOCUMENTS_REQUIRED', async () => {
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    expect(h.trx.providerProfile.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ onboardingState: 'DOCUMENTS_REQUIRED' }),
      }),
    );
  });

  it('does NOT set the legacy status to ACTIVE', async () => {
    // PENDING_REVIEW so the existing admin queue still sees the application.
    // ACTIVE would activate the provider, which is the whole thing this
    // transition must not do.
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    const data = h.trx.providerProfile.updateMany.mock.calls[0][0].data;
    expect(data.status).toBe('PENDING_REVIEW');
    expect(data.status).not.toBe('ACTIVE');
  });

  it('does NOT set the verified badge', async () => {
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    expect(h.trx.providerProfile.updateMany.mock.calls[0][0].data).not.toHaveProperty('verified');
  });

  it('does NOT touch the verification axis', async () => {
    // Identity is still unchecked. Recording otherwise invents an audit trail.
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    expect(h.trx.providerProfile.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      'verificationState',
    );
  });

  it('claims the transition CONDITIONALLY, so a second submit cannot win too', async () => {
    // Sprint 9B.23. The state check at the top of submit() is a fast path: two
    // simultaneous requests both read DRAFT before either writes. The guard
    // that actually prevents a duplicate is the pre-submit state in the WHERE
    // clause, so it is asserted here rather than left to the integration suite.
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    const where = h.trx.providerProfile.updateMany.mock.calls[0][0].where;
    expect(where.id).toBeDefined();
    expect(where.OR).toBeDefined();
  });

  it('writes NO submission and NO audit when another request already claimed it', async () => {
    // The loser of the race. It must return the existing outcome, not a second
    // application — one hand-in, whatever the client did.
    const h = build();
    h.trx.providerProfile.updateMany.mockResolvedValue({ count: 0 });

    await expect(h.service.submit('u-1', { version: 3 })).resolves.toBeDefined();

    expect(h.trx.providerOnboardingSubmission.create).not.toHaveBeenCalled();
    expect(h.audit.record).not.toHaveBeenCalled();
  });

  it('does NOT write a work-access grant', async () => {
    // Sprint 9 issues grants. A grant written here would give a provider whose
    // documents have not been seen the right to work.
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    expect(h.trx.providerWorkAccessGrant.create).not.toHaveBeenCalled();
  });

  it('records in the audit trail, explicitly, that it granted nothing', async () => {
    // Written out rather than left as an absence: a reader six months from now
    // should not have to infer what the transition did not do.
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    expect(h.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PROVIDER_ONBOARDING_SUBMITTED',
        metadata: expect.objectContaining({
          newState: 'DOCUMENTS_REQUIRED',
          grantsWorkAccess: false,
          grantsVerifiedBadge: false,
        }),
      }),
      expect.anything(),
    );
  });
});

describe('experience projection — explicit numeric years precede the start-date fallback', () => {
  // Between seven and eight full years, away from anniversary boundaries.
  const started = new Date(Date.now() - 2800 * 24 * 60 * 60 * 1000);

  it.each([
    { name: 'date-only answer', professionSince: started, yearsOfExperience: null, expected: 7 },
    {
      name: 'explicit numeric answer alongside a start date',
      professionSince: started,
      yearsOfExperience: 3,
      expected: 3,
    },
    { name: 'legacy numeric answer', professionSince: null, yearsOfExperience: 12, expected: 12 },
    {
      name: 'unanswered experience',
      professionSince: null,
      yearsOfExperience: null,
      expected: null,
    },
  ])(
    'projects $name without rewriting the stored answers',
    async ({ professionSince, yearsOfExperience, expected }) => {
      const profile = makeCompleteProfile({ professionSince, yearsOfExperience });
      const h = build({ profile });

      const view = await h.service.get('u-1');

      expect(view.data.yearsOfExperience).toBe(expected);
      expect(view.data.professionSince).toBe(professionSince?.toISOString() ?? null);
      expect(profile.yearsOfExperience).toBe(yearsOfExperience);
      expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
    },
  );

  it('reads back a legacy numeric edit on a date-backed profile', async () => {
    const profile = makeCompleteProfile({ professionSince: started, yearsOfExperience: null });
    const h = build({ profile });
    h.trx.providerProfile.update.mockImplementation(
      async ({ data }: { data: Partial<ProviderProfileWithCategories> }) =>
        Object.assign(profile, data),
    );
    expect((await h.service.get('u-1')).data.yearsOfExperience).toBe(7);

    const saved = await h.service.patchStep('u-1', 'EXPERIENCE', {
      version: 3,
      yearsOfExperience: 3,
    });

    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ yearsOfExperience: 3 }) }),
    );
    expect(saved.data.yearsOfExperience).toBe(3);
    const reread = await h.service.get('u-1');
    expect(reread.data.yearsOfExperience).toBe(3);
    expect(reread.data.professionSince).toBe(started.toISOString());
  });
});

describe('review and submit — the enabled market must agree', () => {
  it.each(['SE', null])(
    'keeps draft and unrelated edits available during a registry outage for code %s',
    async (serviceAreaCountryCode) => {
      const h = build({ profile: makeCompleteProfile({ serviceAreaCountryCode }) });
      const outage = new AppError('DEPENDENCY_UNAVAILABLE', 'Registry unavailable', 503, {
        reason: 'MARKET_REGISTRY_MISSING',
      });
      h.markets.findEnabled.mockRejectedValue(outage);

      const draft = await h.service.get('u-1');
      expect(draft.data.serviceAreaCity).toBe('Gothenburg');
      expect(draft.complete).toBe(false);
      expect(draft.missing).toContainEqual({ field: 'serviceAreaCountry', code: 'OUT_OF_RANGE' });
      expect(
        (await h.service.hub('u-1')).tasks.find((task) => task.id === 'WORK_AREA')?.status,
      ).toBe('AVAILABLE');
      expect((await h.service.review('u-1', 'ar')).canSubmit).toBe(false);
      await expect(
        h.service.patchStep('u-1', 'EXPERIENCE', { version: 3, yearsOfExperience: 5 }),
      ).resolves.toMatchObject({ complete: false });
      await expect(h.service.submit('u-1', { version: 3 })).rejects.toBe(outage);
      expect(h.trx.providerOnboardingSubmission.create).not.toHaveBeenCalled();
    },
  );

  it('uses one live registry read for each readiness projection', async () => {
    const h = build();
    await h.service.hub('u-1');
    expect(h.markets.findEnabled).toHaveBeenCalledTimes(1);
    await h.service.review('u-1', 'en');
    expect(h.markets.findEnabled).toHaveBeenCalledTimes(2);
  });

  it('completes work area and submits with a saved enabled country code and no legacy label', async () => {
    const h = build({
      profile: makeCompleteProfile({ serviceAreaCountryCode: 'SY', serviceAreaCountry: null }),
      // R10 — hours in a zone of the same market. The default fixture's
      // Europe/Stockholm week in a Syrian market is the inconsistent state
      // R10 stops counting as working hours, and is not what this test is
      // about.
      intervals: [
        { id: 'iv-1', dayOfWeek: 1, startMinute: 540, endMinute: 1020, timezone: 'Asia/Damascus' },
      ],
    });
    const draft = await h.service.get('u-1');
    expect(draft.data.serviceAreaCountryCode).toBe('SY');
    expect(draft.data.serviceAreaCountry).toBe('Syria');
    expect(draft.steps.find((step) => step.step === 'LOCATION')?.complete).toBe(true);
    expect(draft.missing.some((issue) => issue.field === 'serviceAreaCountry')).toBe(false);
    expect((await h.service.hub('u-1')).tasks.find((task) => task.id === 'WORK_AREA')?.status).toBe(
      'COMPLETE',
    );
    expect((await h.service.review('u-1', 'ar')).canSubmit).toBe(true);
    await h.service.submit('u-1', { version: 3 });
    expect(h.markets.findEnabled).toHaveBeenCalledWith('SY', h.trx);
    expect(h.trx.providerOnboardingSubmission.create).toHaveBeenCalledTimes(1);
  });

  it('keeps a missing country actionable when neither code nor legacy label was supplied', async () => {
    const h = build({
      profile: makeCompleteProfile({ serviceAreaCountryCode: null, serviceAreaCountry: null }),
    });
    expect((await h.service.get('u-1')).missing).toContainEqual({
      field: 'serviceAreaCountry',
      code: 'REQUIRED',
    });
    expect((await h.service.hub('u-1')).tasks.find((task) => task.id === 'WORK_AREA')?.status).toBe(
      'AVAILABLE',
    );
    expect((await h.service.review('u-1', 'en')).canSubmit).toBe(false);
    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({ status: 422 });
    expect(h.trx.providerOnboardingSubmission.create).not.toHaveBeenCalled();
  });

  it('does not let a legacy country label conceal an unsupported canonical code', async () => {
    const h = build({
      profile: makeCompleteProfile({ serviceAreaCountryCode: 'XX', serviceAreaCountry: 'Sweden' }),
    });
    expect((await h.service.get('u-1')).missing).toContainEqual({
      field: 'serviceAreaCountry',
      code: 'OUT_OF_RANGE',
    });
    expect((await h.service.hub('u-1')).tasks.find((task) => task.id === 'WORK_AREA')?.status).toBe(
      'AVAILABLE',
    );
    expect((await h.service.review('u-1', 'ar')).canSubmit).toBe(false);
    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({
      status: 422,
      details: { reason: 'MARKET_NOT_SUPPORTED' },
    });
    expect(h.trx.providerOnboardingSubmission.create).not.toHaveBeenCalled();
  });

  it('routes a withdrawn market back to work area before offering submission', async () => {
    const h = build({ profile: makeCompleteProfile({ serviceAreaCountryCode: 'SE' }) });
    expect((await h.service.review('u-1', 'en')).canSubmit).toBe(true);

    // The operator withdraws after the provider saved their country. Re-read
    // the registry instead of trusting that earlier successful LOCATION write.
    h.markets.findEnabled.mockResolvedValue(null);
    const review = await h.service.review('u-1', 'en');

    expect(review.canSubmit).toBe(false);
    expect(review.blockedReason).toMatchObject({
      field: 'serviceAreaCountry',
      code: 'OUT_OF_RANGE',
      step: 'LOCATION',
      taskId: 'WORK_AREA',
    });
    const hub = await h.service.hub('u-1');
    expect(hub.tasks.find((task) => task.id === 'WORK_AREA')?.status).toBe('AVAILABLE');
    const draft = await h.service.get('u-1');
    expect(draft.complete).toBe(false);
    expect(draft.steps.find((step) => step.step === 'LOCATION')?.complete).toBe(false);
    expect(draft.missing).toContainEqual({ field: 'serviceAreaCountry', code: 'OUT_OF_RANGE' });
    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({
      status: 422,
      details: {
        reason: 'MARKET_NOT_SUPPORTED',
        missing: [{ field: 'serviceAreaCountryCode', code: 'MARKET_NOT_SUPPORTED' }],
      },
    });
    expect(h.trx.providerProfile.updateMany).not.toHaveBeenCalled();
    expect(h.trx.providerOnboardingSubmission.create).not.toHaveBeenCalled();
  });

  it('still submits when the selected market remains enabled', async () => {
    const h = build({ profile: makeCompleteProfile({ serviceAreaCountryCode: 'SE' }) });
    expect((await h.service.review('u-1', 'en')).canSubmit).toBe(true);
    expect((await h.service.hub('u-1')).tasks.find((task) => task.id === 'WORK_AREA')?.status).toBe(
      'COMPLETE',
    );
    expect((await h.service.get('u-1')).complete).toBe(true);
    await h.service.submit('u-1', { version: 3 });
    expect(h.markets.findEnabled).toHaveBeenCalledWith('SE', h.trx);
    expect(h.trx.providerOnboardingSubmission.create).toHaveBeenCalledTimes(1);
  });
});

describe('submit — completeness and idempotency', () => {
  it('refuses an incomplete application with 422 and machine-readable codes', async () => {
    const h = build({ profile: makeCompleteProfile({ bio: null }) });

    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      details: { missing: expect.arrayContaining([{ field: 'bio', code: 'REQUIRED' }]) },
    });
    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
  });

  it('submits with an UNVERIFIED phone, because nothing in this system can verify one', async () => {
    // Sprint 9B.13. This test previously asserted the opposite, and that is
    // exactly how the defect hid: every OTHER fixture here is built by
    // `makeCompleteProfile`, which sets `phoneVerifiedAt` — a state no real
    // provider can reach, because no code path anywhere sets that column.
    // `patchStep` only ever clears it. There is no SMS port, no challenge and
    // no route.
    //
    // So the suite was green while onboarding was IMPOSSIBLE in production:
    // every submission was refused with `phoneNumber: NOT_VERIFIED` and no way
    // to clear it. The flags-ON journey (provider-journey.integration.spec.ts)
    // walks a real registration and hit it on the first run.
    //
    // The RULE is not gone — see the policy test below, which still refuses a
    // candidate that explicitly reports an unverified phone. What changed is
    // that the wizard stops ASKING a question it cannot accept an answer to.
    // When a verification channel ships, `toCandidate` supplies the field
    // again and this test is the one that should turn red.
    const h = build({ profile: makeCompleteProfile({ phoneVerifiedAt: null }) });

    await expect(h.service.submit('u-1', { version: 3 })).resolves.toBeDefined();
    expect(h.trx.providerProfile.updateMany).toHaveBeenCalled();
  });

  it('refuses when no weekly availability has been recorded', async () => {
    const h = build({ intervals: [] });

    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({
      status: 422,
      details: { missing: expect.arrayContaining([{ field: 'availability', code: 'REQUIRED' }]) },
    });
  });

  it('ACCEPTS a submission whose only outstanding item is a PENDING specialty', async () => {
    // Sprint 09B.29 — this test asserted the opposite until now, and the
    // opposite was a deadlock.
    //
    // 9B.18 renamed the issue from REQUIRED to AWAITING_REVIEW so the copy
    // stopped telling a provider they had not chosen a specialty they HAD
    // chosen, and left the consequence in place: "AWAITING_REVIEW blocks
    // submission exactly as hard". But the provider cannot clear it — the
    // decision is an administrator's — and the administrator is prompted by the
    // application being submitted. Refusing the submission is therefore
    // refusing the only event that could unblock it.
    //
    // The old reasoning was that accepting would "let a provider submit an
    // application built on skills nobody has agreed they have". Submitting is
    // not being granted those skills: activation and work access are decided by
    // the verification case and by the work-access grant, neither of which
    // reads this policy. What the provider gets by submitting is a place in the
    // queue, which is exactly what they should get.
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [],
        categoryApplications: [{ serviceCategory: { id: 'cat-leaf-9' } }],
      } as unknown as Partial<ProviderProfileWithCategories>),
    });

    await expect(h.service.submit('u-1', { version: 3 })).resolves.toBeDefined();
  });

  it('still refuses when a PROVIDER-actionable field is missing, pending specialty or not', async () => {
    // The other half, and the one that stops the change above from being a
    // hole: a real gap the provider CAN fix still refuses, and the refusal
    // names only what they can act on — the pending specialty is not listed as
    // something for them to go and do.
    const h = build({
      profile: makeCompleteProfile({
        bio: null,
        serviceCategories: [],
        categoryApplications: [{ serviceCategory: { id: 'cat-leaf-9' } }],
      } as unknown as Partial<ProviderProfileWithCategories>),
    });

    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({
      status: 422,
      details: {
        missing: expect.arrayContaining([{ field: 'bio', code: 'REQUIRED' }]),
      },
    });

    // A moderation item must never be reported back as provider work: there is
    // nothing on any screen for them to change about it.
    const err = await h.service.submit('u-1', { version: 3 }).catch((e: unknown) => e);
    const missing = (err as { details: { missing: Array<{ code: string }> } }).details.missing;
    expect(missing.map((m) => m.code)).not.toContain('AWAITING_REVIEW');
  });

  it('is idempotent: re-submitting does not transition twice', async () => {
    // The ordinary cause of a double submit is a dropped response, not a
    // double click. A second application would put the provider in the queue
    // twice and give a reviewer two rows to reconcile.
    const h = build({
      profile: makeCompleteProfile({ onboardingState: 'DOCUMENTS_REQUIRED' }),
    });

    await h.service.submit('u-1', { version: 3 });

    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
    expect(h.trx.providerOnboardingSubmission.create).not.toHaveBeenCalled();
  });

  it('is idempotent from SUBMITTED as well', async () => {
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'SUBMITTED' }) });
    await h.service.submit('u-1', { version: 3 });
    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
  });

  it('refuses to re-submit an ACCEPTED application', async () => {
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'ACCEPTED' }) });
    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({ status: 409 });
  });

  it('keeps requested profile fields locked if a separate lifecycle action reopens onboarding', async () => {
    const h = build({
      profile: makeCompleteProfile({ status: 'REJECTED', onboardingState: 'RETURNED' }),
    });
    h.trx.providerProfileCorrection.findFirst.mockResolvedValue({ id: 'active-correction' });
    await expect(
      h.service.patchStep('u-1', 'PROFILE', { version: 3, bio: 'Bypassed correction' }),
    ).rejects.toMatchObject({
      status: 409,
      details: { reason: 'PROFILE_CORRECTION_REQUIRES_APPROVAL' },
    });
    expect(h.drafts.lockProfileForMutation).toHaveBeenCalled();
    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
    expect(h.drafts.advanceIfVersion).not.toHaveBeenCalled();
  });

  it('refuses a submission raised against a stale version', async () => {
    const h = build();
    await expect(h.service.submit('u-1', { version: 1 })).rejects.toMatchObject({ status: 409 });
    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
  });

  it('snapshots what the policy evaluated, pinned to the policy version', async () => {
    // Without it, a rule added next month makes it impossible to reconstruct
    // why this application was accepted.
    const h = build();
    await h.service.submit('u-1', { version: 3 });

    expect(h.trx.providerOnboardingSubmission.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          policyVersion: 'sprint-08',
          snapshot: expect.objectContaining({ displayName: 'Ada Lovelace Services' }),
          reviewSnapshot: expect.objectContaining({
            schemaVersion: 1,
            providerProfileId: 'pp-1',
            profile: expect.objectContaining({ displayName: 'Ada Lovelace Services' }),
            availability: expect.objectContaining({
              intervals: expect.arrayContaining([
                expect.objectContaining({ dayOfWeek: 1, startMinute: 540, endMinute: 1020 }),
              ]),
            }),
            portfolio: [],
          }),
        }),
      }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// OPTIMISTIC CONCURRENCY
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — concurrency', () => {
  it('persists related changes on the same transaction only after the version write succeeds', async () => {
    const h = build();
    const effect = jest.fn(async () => {
      expect(h.drafts.advanceIfVersion).toHaveBeenCalled();
    });
    await h.service.patchStep('u-1', 'IDENTITY', { version: 3, profileImageUrl: null }, effect);
    expect(effect).toHaveBeenCalledWith(h.trx, {
      profileImageUrl: 'https://cdn.example.test/ada.jpg',
    });
  });

  it.each(['stale', 'lost-race', 'review-locked'] as const)(
    'does not persist related changes when the step is %s',
    async (condition) => {
      const h = build({
        advanceCount: condition === 'lost-race' ? 0 : 1,
        profile: makeCompleteProfile({
          onboardingState: condition === 'review-locked' ? 'SUBMITTED' : 'DRAFT',
        }),
      });
      const effect = jest.fn();
      await expect(
        h.service.patchStep(
          'u-1',
          'IDENTITY',
          {
            version: condition === 'stale' ? 1 : 3,
            profileImageUrl: null,
          },
          effect,
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(effect).not.toHaveBeenCalled();
    },
  );

  it('propagates related persistence failures to the transaction runner', async () => {
    const h = build();
    const failure = new Error('ledger unavailable');
    await expect(
      h.service.patchStep('u-1', 'IDENTITY', { version: 3, profileImageUrl: null }, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });

  it('accepts a patch at the current version', async () => {
    const h = build();
    await h.service.patchStep('u-1', 'PROFILE', { version: 3, bio: 'A new bio, long enough.' });

    expect(h.drafts.advanceIfVersion).toHaveBeenCalledWith(
      'pp-1',
      3,
      expect.anything(),
      expect.anything(),
    );
  });

  it('rejects a stale version with 409 rather than overwriting', async () => {
    // Two tabs on one wizard is the ordinary case. Without this the failure
    // mode is a provider watching half their answers disappear with no error.
    const h = build();

    await expect(
      h.service.patchStep('u-1', 'PROFILE', { version: 1, bio: 'Overwrite attempt.' }),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(h.drafts.advanceIfVersion).not.toHaveBeenCalled();
  });

  it('attaches the server current state to the conflict', async () => {
    // A bare "conflict" leaves the client with a stale form and no way to
    // reconcile.
    const h = build();

    const error = await h.service
      .patchStep('u-1', 'PROFILE', { version: 1, bio: 'x' })
      .catch((e: AppError) => e);

    expect((error as AppError).details).toMatchObject({
      expectedVersion: 3,
      receivedVersion: 1,
      current: expect.objectContaining({ version: 3 }),
    });
  });

  it('rejects when the write loses a race it passed the pre-check for', async () => {
    // The pre-check is for a fast, informative failure. THIS is the one that
    // is actually correct: the version lives in the UPDATE's WHERE clause, so
    // two concurrent patches cannot both pass a read-then-compare.
    const h = build({ advanceCount: 0 });

    await expect(
      h.service.patchStep('u-1', 'PROFILE', { version: 3, bio: 'Racing write.' }),
    ).rejects.toMatchObject({ status: 409 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SPRINT 9B.20 — THE RADIUS CEILING IS THE ONE FOR THE MARKET BEING SAVED
//
// Since 9B.20 the country selects which expansion ladder applies, and country
// and radius travel in the SAME step. Judging the new radius against the
// pre-write context would use the old market's ceiling — accepting a radius
// the very next read refuses, or refusing one the provider is entitled to.
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — LOCATION and the earned ceiling', () => {
  it('re-resolves the ceiling for the country being written', async () => {
    const h = build();

    await h.service.patchStep('u-1', 'LOCATION', {
      version: 3,
      serviceAreaCountryCode: 'jo',
      serviceAreaRadiusKm: 20,
    });

    // Upper-cased, and it is the INCOMING country, not the stored one.
    const countries = h.expansion.describe.mock.calls.map(
      (call: unknown[]) => (call[0] as { countryCode: string | null }).countryCode,
    );
    expect(countries).toContain('JO');
  });

  it('does not re-resolve when the country is unchanged', async () => {
    // The ordinary radius save must pay for nothing extra.
    const h = build();
    h.expansion.describe.mockClear();

    await h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaRadiusKm: 20 });

    // Two context builds happen per patch (load, then post-write). Neither is
    // the extra re-resolution, which would make a third with a different
    // country.
    const countries = new Set(
      h.expansion.describe.mock.calls.map(
        (call: unknown[]) => (call[0] as { countryCode: string | null }).countryCode,
      ),
    );
    expect(countries.size).toBe(1);
  });

  it('records the decision on a LOCATION write', async () => {
    const h = build({ profile: makeCompleteProfile({ serviceAreaCountryCode: 'SY' }) });
    await h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCity: 'Damascus' });
    expect(h.expansion.record).toHaveBeenCalled();
  });

  it('does NOT record on a step that cannot change the answer', async () => {
    // A timeline full of events describing no change is a timeline nobody
    // reads.
    const h = build();
    await h.service.patchStep('u-1', 'PROFILE', { version: 3, bio: 'Hello.' });
    expect(h.expansion.record).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PER-STEP FIELD ISOLATION
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — a step may only write its own fields', () => {
  it('rejects a field belonging to another step', async () => {
    // Without this the per-step surface is decorative: the autosave of a
    // half-finished LOCATION step could clear a completed CONSENT.
    const h = build();

    await expect(
      h.service.patchStep('u-1', 'LOCATION', {
        version: 3,
        acceptedConsentVersion: LIVE_CONSENT_VERSION,
      }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('names the offending fields', async () => {
    const h = build();
    const error = await h.service
      .patchStep('u-1', 'PROFILE', { version: 3, providerType: 'BUSINESS' })
      .catch((e: AppError) => e);

    expect((error as AppError).message).toContain('providerType');
  });

  it('rejects any write to REVIEW, which collects nothing', async () => {
    const h = build();
    await expect(
      h.service.patchStep('u-1', 'REVIEW', { version: 3, bio: 'sneaking a write in' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses to open a transaction for a mis-addressed patch', async () => {
    // A wrong field on the wrong step is a client bug, and a transaction is a
    // lock. Rejecting before opening one keeps a buggy client from holding
    // row locks on every autosave.
    const h = build();
    await h.service
      .patchStep('u-1', 'PROFILE', { version: 3, providerType: 'BUSINESS' })
      .catch(() => undefined);

    expect(h.providers.findByUserIdWithCategories).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// THE CATEGORY-APPROVAL BOUNDARY
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — SPECIALTIES never grants a category', () => {
  it('turns a requested leaf into a PENDING application, not a grant', async () => {
    const h = build({
      profile: makeCompleteProfile({ serviceCategories: [] }),
      categories: [{ id: 'cat-leaf-2', isLeaf: true, isActive: true }],
    });

    await h.service.patchStep('u-1', 'SPECIALTIES', {
      version: 3,
      specialtyLeafIds: ['cat-leaf-2'],
    });

    expect(h.trx.providerCategoryApplication.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ serviceCategoryId: 'cat-leaf-2', status: 'PENDING' }),
      }),
    );
  });

  it('rejects a PARENT group selected as a specialty', async () => {
    // The bypass the hierarchy could have created. Selectability is read from
    // the stored isLeaf flag, never inferred from having no children.
    const h = build({
      profile: makeCompleteProfile({ serviceCategories: [] }),
      categories: [{ id: 'cat-root-1', isLeaf: false, isActive: true }],
    });

    await expect(
      h.service.patchStep('u-1', 'SPECIALTIES', { version: 3, specialtyLeafIds: ['cat-root-1'] }),
    ).rejects.toMatchObject({ status: 400 });
    expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
  });

  it('rejects an inactive or unknown category', async () => {
    const h = build({ profile: makeCompleteProfile({ serviceCategories: [] }), categories: [] });

    await expect(
      h.service.patchStep('u-1', 'SPECIALTIES', { version: 3, specialtyLeafIds: ['cat-gone'] }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('does not re-apply for a leaf the provider already holds', async () => {
    // A duplicate application is a second admin decision on a question already
    // answered, and it puts two identical chips on the provider's screen.
    const h = build({ categories: [{ id: 'cat-leaf-1', isLeaf: true, isActive: true }] });

    await h.service.patchStep('u-1', 'SPECIALTIES', {
      version: 3,
      specialtyLeafIds: ['cat-leaf-1'],
    });

    expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
  });

  it('does not re-apply for a leaf already awaiting a decision', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [],
        categoryApplications: [{ serviceCategory: { id: 'cat-leaf-2' } }],
      } as unknown as Partial<ProviderProfileWithCategories>),
      categories: [{ id: 'cat-leaf-2', isLeaf: true, isActive: true }],
    });

    await h.service.patchStep('u-1', 'SPECIALTIES', {
      version: 3,
      specialtyLeafIds: ['cat-leaf-2'],
    });

    expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
  });

  it('stores ticked parent GROUPS as intent, granting nothing', async () => {
    // Ticking "Plumbing" says "I work in plumbing". It has no authorization
    // consequence, which is why it has no grant table row to live in.
    const h = build({ categories: [{ id: 'cat-root-1', isLeaf: false, isActive: true }] });

    await h.service.patchStep('u-1', 'SPECIALTIES', {
      version: 3,
      primaryGroupIds: ['cat-root-1'],
    });

    expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
    expect(h.drafts.advanceIfVersion).toHaveBeenCalledWith(
      'pp-1',
      3,
      expect.objectContaining({
        data: expect.objectContaining({ primaryGroupIds: ['cat-root-1'] }),
      }),
      expect.anything(),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// IDENTITY, AVAILABILITY, CONSENT
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — IDENTITY', () => {
  // ── Sprint 9B.17 ──────────────────────────────────────────────────────

  it('REFUSES a profileImageUrl pointing into the restricted namespace', async () => {
    // The public read route already refuses to SERVE a restricted key. This is
    // the other half: never STORED either. A profile row pointing at somebody's
    // passport is a data-protection incident whether or not the bytes are ever
    // fetched — and this field is free text that the legacy wizard types into.
    const h = build();
    await expect(
      h.service.patchStep('u-1', 'IDENTITY', {
        version: 3,
        profileImageUrl: 'http://localhost:4000/v1/media/files/verification/c-1/passport.jpg',
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
  });

  it('still accepts an ordinary public image URL', async () => {
    // The refusal above must not become "no image may be set", which would
    // break every existing profile and the legacy wizard with it.
    const h = build();
    await h.service.patchStep('u-1', 'IDENTITY', {
      version: 3,
      profileImageUrl: 'https://cdn.example.com/avatars/abc/def.jpg',
    });
    expect(h.trx.providerProfile.update).toHaveBeenCalled();
  });

  it.each(['not-a-number', '12345', '+0912345678', '+1 800 FLOWERS', '+'])(
    'REFUSES the malformed phone number %j',
    async (phoneNumber) => {
      // Validated server-side, not only in the form: a rule that lives in one
      // client is a rule the next client and every integration do not have.
      const h = build();
      await expect(
        h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber }),
      ).rejects.toMatchObject({ status: 400 });
    },
  );

  it('accepts a number typed with spaces, because people type spaces', async () => {
    const h = build();
    await h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber: '+963 912 345 678' });
    expect(h.trx.providerProfile.update).toHaveBeenCalled();
  });

  it('does NOT set phoneVerifiedAt when a valid number is saved', async () => {
    // A well-formed number is not a proven one. Marking it verified here would
    // be the falsely-passed half of the phone problem; refusing to submit
    // without verification is the unsatisfiable half. Neither is acceptable.
    const h = build();
    await h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber: '+963912345678' });

    const call = h.trx.providerProfile.update.mock.calls[0][0];
    expect(call.data.phoneVerifiedAt ?? null).toBeNull();
  });

  it('invalidates phone verification when the number changes', async () => {
    // Keeping the old proof against a new number is how an unverifiable number
    // ends up marked verified. The single most valuable thing to get wrong on
    // this screen.
    const h = build();
    await h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber: '+46709999999' });

    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ phoneNumber: '+46709999999', phoneVerifiedAt: null }),
      }),
    );
  });

  it('keeps verification when the number is re-sent unchanged', async () => {
    // Autosave re-sends the whole screen. Clearing verification on every
    // keystroke elsewhere would make the phone permanently unverifiable.
    const h = build();
    await h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber: '+46701234567' });

    const data = h.trx.providerProfile.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('phoneVerifiedAt');
  });

  it('refuses to clear the display name', async () => {
    // The column is NOT NULL, so a cleared value would surface as a Prisma
    // error the client cannot act on.
    const h = build();
    await expect(
      h.service.patchStep('u-1', 'IDENTITY', { version: 3, displayName: '   ' }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('patchStep — AVAILABILITY', () => {
  it('rejects overlapping windows with indexed detail', async () => {
    const h = build();

    const error = await h.service
      .patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        timezone: 'Europe/Stockholm',
        availability: [
          { dayOfWeek: 1, startMinute: 540, endMinute: 720 },
          { dayOfWeek: 1, startMinute: 600, endMinute: 780 },
        ],
      })
      .catch((e: AppError) => e);

    expect((error as AppError).status).toBe(422);
    expect((error as AppError).details).toMatchObject({
      availability: [{ code: 'OVERLAP', index: 1, conflictsWith: 0 }],
    });
  });

  it('rejects an unresolvable timezone', async () => {
    // Shape cannot distinguish Asia/Damascus from Asia/Damascusx. Storing the
    // latter turns every future time calculation into a throw.
    const h = build();
    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        timezone: 'Europe/Nowhere',
        availability: [{ dayOfWeek: 1, startMinute: 540, endMinute: 720 }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses hours with no timezone to record them in', async () => {
    const h = build({
      intervals: [],
      profile: makeCompleteProfile({ serviceAreaCountryCode: null }),
    });
    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        availability: [{ dayOfWeek: 1, startMinute: 540, endMinute: 720 }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('re-stamps the existing week when only the timezone changes', async () => {
    // Leaving old intervals on the old zone would silently split one schedule
    // across two, which nothing downstream expects.
    const h = build({ profile: makeCompleteProfile({ serviceAreaCountryCode: null }) });
    await h.service.patchStep('u-1', 'AVAILABILITY', { version: 3, timezone: 'Asia/Damascus' });

    expect(h.drafts.replaceAvailability).toHaveBeenCalledWith(
      'pp-1',
      [{ dayOfWeek: 1, startMinute: 540, endMinute: 1020, timezone: 'Asia/Damascus' }],
      expect.anything(),
    );
  });

  it('accepts a legal week', async () => {
    const h = build();
    await h.service.patchStep('u-1', 'AVAILABILITY', {
      version: 3,
      timezone: 'Europe/Stockholm',
      availability: [
        { dayOfWeek: 1, startMinute: 540, endMinute: 720 },
        { dayOfWeek: 1, startMinute: 720, endMinute: 1020 },
      ],
    });

    expect(h.drafts.replaceAvailability).toHaveBeenCalled();
  });
});

describe('patchStep — CONSENT', () => {
  it('records the version AND the timestamp together', async () => {
    // A boolean "agreed" is unfalsifiable the moment the terms change, and the
    // database CHECK requires the pair to agree.
    const h = build({ profile: makeCompleteProfile({ acceptedConsentVersion: null }) });

    await h.service.patchStep('u-1', 'CONSENT', {
      version: 3,
      acceptedConsentVersion: LIVE_CONSENT_VERSION,
    });

    const data = h.trx.providerProfile.update.mock.calls[0][0].data;
    expect(data.acceptedConsentVersion).toBe(LIVE_CONSENT_VERSION);
    expect(data.consentAcceptedAt).toBeInstanceOf(Date);
  });

  it('refuses acceptance of a STALE document version', async () => {
    // Accepting an old document is not consent to the live one. The wizard
    // re-presents; it does not quietly upgrade what the provider agreed to.
    const h = build();

    await expect(
      h.service.patchStep('u-1', 'CONSENT', { version: 3, acceptedConsentVersion: 'v1' }),
    ).rejects.toMatchObject({
      status: 409,
      details: { currentVersion: LIVE_CONSENT_VERSION },
    });
  });

  it('clears BOTH columns when consent is withdrawn', async () => {
    const h = build();
    await h.service.patchStep('u-1', 'CONSENT', { version: 3, acceptedConsentVersion: null });

    const data = h.trx.providerProfile.update.mock.calls[0][0].data;
    expect(data.acceptedConsentVersion).toBeNull();
    expect(data.consentAcceptedAt).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// THE EDIT LOCK AND THE WAY OUT OF IT
// ─────────────────────────────────────────────────────────────────────────────
describe('the edit lock', () => {
  it.each(['ACTIVE', 'SUSPENDED'] as const)(
    'does not reopen a legacy %s profile with a stale DRAFT onboarding axis',
    async (status) => {
      const h = build({ profile: makeCompleteProfile({ status, onboardingState: 'DRAFT' }) });
      await expect(
        h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCity: 'Another city' }),
      ).rejects.toMatchObject({ status: 409 });
      expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
      expect(h.trx.providerProfile.updateMany).not.toHaveBeenCalled();
    },
  );

  it('blocks edits while the application is in the queue', async () => {
    // Silently reverting a queued application to DRAFT on any edit would make
    // it vanish from the queue without telling anyone, and let someone change
    // what a reviewer is looking at mid-review.
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'SUBMITTED' }) });

    await expect(
      h.service.patchStep('u-1', 'PROFILE', { version: 3, bio: 'Sneaky edit.' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('blocks edits at DOCUMENTS_REQUIRED too', async () => {
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'DOCUMENTS_REQUIRED' }) });
    await expect(
      h.service.patchStep('u-1', 'PROFILE', { version: 3, bio: 'Sneaky edit.' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('withdraws a submitted application back to DRAFT', async () => {
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'DOCUMENTS_REQUIRED' }) });
    await h.service.withdraw('u-1');

    expect(h.trx.providerProfile.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ onboardingState: 'DRAFT', status: 'DRAFT' }),
      }),
    );
  });

  it('scopes the withdrawal so a reviewer who acted first wins', async () => {
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'SUBMITTED' }) });
    h.trx.providerProfile.updateMany.mockResolvedValue({ count: 0 });

    await expect(h.service.withdraw('u-1')).rejects.toMatchObject({ status: 409 });
  });

  it('refuses to withdraw an application that was never submitted', async () => {
    const h = build();
    await expect(h.service.withdraw('u-1')).rejects.toMatchObject({ status: 409 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// THE READ
// ─────────────────────────────────────────────────────────────────────────────
describe('get', () => {
  it('creates the draft on first read rather than requiring a POST first', async () => {
    const h = build();
    await h.service.get('u-1');

    expect(h.drafts.ensure).toHaveBeenCalledWith(
      'pp-1',
      expect.objectContaining({ currentStep: 'PROVIDER_TYPE', policyVersion: 'sprint-08' }),
    );
  });

  it('reports a complete application as submittable', async () => {
    const view = await build().service.get('u-1');

    expect(view.complete).toBe(true);
    expect(view.missing).toEqual([]);
    expect(view.percentComplete).toBe(100);
    expect(view.nextAction).toEqual({ kind: 'SUBMIT' });
  });

  it('points an incomplete application at the first gap', async () => {
    const h = build({ profile: makeCompleteProfile({ bio: null }) });
    const view = await h.service.get('u-1');

    expect(view.complete).toBe(false);
    expect(view.currentStep).toBe('PROFILE');
    expect(view.nextAction).toEqual({ kind: 'COMPLETE_STEP', step: 'PROFILE' });
  });

  // Sprint 09B.29 Phase 4 — `version` alone is not an identity.
  //
  // The client keeps the higher-versioned draft when a stale read lands after
  // a write. That rule is only sound WITHIN one draft: the browser cache slot
  // is keyed by resource, so without an identity the comparison can be between
  // two providers (one of whom then sees and could submit the other's
  // application) or between two generations of one draft after the row is
  // recreated (which restarts at 0 and would be pinned out forever).
  //
  // The server is the only thing that can say which draft a version belongs
  // to, so it says.
  it('names the draft its version belongs to', async () => {
    const view = await build().service.get('u-1');

    expect(view.draftId).toBe('draft-1');
  });

  it('reports a null draftId when there is no draft row, rather than inventing one', async () => {
    // `version` is 0 here. A client that compared 0 against a previous
    // provider's 50 would treat a real answer as stale; a null id tells it not
    // to compare at all.
    const h = build({ draft: null });
    const view = await h.service.get('u-1');

    expect(view.draftId).toBeNull();
    expect(view.version).toBe(0);
  });

  it('echoes the collected data back from the SERVER copy', async () => {
    // The client renders from this rather than from local state a failed
    // autosave may have diverged from.
    const view = await build().service.get('u-1');

    expect(view.data.providerType).toBe('INDIVIDUAL');
    expect(view.data.phoneVerified).toBe(true);
    expect(view.data.availability).toHaveLength(1);
    expect(view.data.timezone).toBe('Europe/Stockholm');
  });

  it('marks a queued application not editable', async () => {
    const h = build({ profile: makeCompleteProfile({ onboardingState: 'DOCUMENTS_REQUIRED' }) });
    const view = await h.service.get('u-1');

    expect(view.editable).toBe(false);
    expect(view.nextAction).toEqual({ kind: 'UPLOAD_DOCUMENTS' });
  });

  it('404s when there is no provider profile', async () => {
    const h = build({ profile: null });
    await expect(h.service.get('u-1')).rejects.toMatchObject({ status: 404 });
  });

  it('reads a legacy row with a NULL onboarding axis from its old status', async () => {
    // ADR 0007 owns this compatibility window. Reading NULL as NOT_STARTED
    // would tell an approved legacy provider they have not begun.
    const h = build({
      profile: makeCompleteProfile({ onboardingState: null, status: 'ACTIVE' }),
    });
    const view = await h.service.get('u-1');

    expect(view.state).toBe('ACCEPTED');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// REGRESSION — the per-step guard against a REAL DTO instance.
//
// Every test above passes a plain object literal, which is not what the
// service receives in production. The ValidationPipe hands it a class
// INSTANCE, and TypeScript's class-field semantics define every declared
// property on every instance — as `undefined`. A guard filtering on
// `Object.keys` therefore saw all thirty declared fields on a request that
// sent one, and rejected every PATCH the wizard made.
//
// The whole unit suite passed. The first real PATCH against a booted API
// 400'd. These cases run the actual pipe so the gap cannot reopen.
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — against a real ValidationPipe instance', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });

  const asDto = (body: Record<string, unknown>) =>
    pipe.transform(body, {
      type: 'body',
      metatype: PatchOnboardingStepDto,
    }) as Promise<PatchOnboardingStepRequest>;

  it('accepts a single-field patch carried on a full DTO instance', async () => {
    const h = build();
    const body = await asDto({ version: 3, providerType: 'INDIVIDUAL' });

    // The condition that caused the bug, asserted directly: the instance
    // really does carry keys the client never sent.
    expect(Object.keys(body).length).toBeGreaterThan(20);
    expect(Object.keys(body)).toContain('bio');
    expect(body.bio).toBeUndefined();

    await h.service.patchStep('u-1', 'PROVIDER_TYPE', body);

    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ providerType: 'INDIVIDUAL' }) }),
    );
  });

  it('still rejects a field genuinely SENT for another step', async () => {
    // The filter must not blunt the guard. `null` counts as sent — it means
    // "clear this field", which is exactly the kind of cross-step write that
    // would wipe a completed step from a half-finished one.
    const h = build();
    const body = await asDto({ version: 3, providerType: 'INDIVIDUAL', bio: null });

    await expect(h.service.patchStep('u-1', 'PROVIDER_TYPE', body)).rejects.toMatchObject({
      status: 400,
    });
  });

  it.each([
    'serviceAreaIds',
    'primaryGroupIds',
    'specialtyLeafIds',
    'equipmentCodes',
    'transportModes',
    'availability',
  ])('rejects null for %s but accepts an explicit empty list', async (field) => {
    await expect(asDto({ version: 3, [field]: null })).rejects.toMatchObject({ status: 400 });
    await expect(asDto({ version: 3, [field]: [] })).resolves.toMatchObject({ [field]: [] });
  });

  it('accepts a full week on the AVAILABILITY step', async () => {
    const h = build({ profile: makeCompleteProfile({ serviceAreaCountryCode: null }) });
    const body = await asDto({
      version: 3,
      timezone: 'Asia/Damascus',
      availability: [
        { dayOfWeek: 1, startMinute: 540, endMinute: 1020 },
        { dayOfWeek: 2, startMinute: 540, endMinute: 1020 },
      ],
    });

    await h.service.patchStep('u-1', 'AVAILABILITY', body);

    expect(h.drafts.replaceAvailability).toHaveBeenCalled();
  });
});

// ─── Sprint 9B.18 ───────────────────────────────────────────────────────────

const cat = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: id,
  labelEn: 'Label ' + id,
  labelAr: 'تسمية ' + id,
  parentId: 'grp-1',
  isLeaf: true,
  isActive: true,
  deletedAt: null,
  ...over,
});

describe('specialty state — selection and review are separate facts', () => {
  it('reports an approved grant as APPROVED', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [{ serviceCategoryId: 'c-a', serviceCategory: cat('c-a') }],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialties).toEqual([
      expect.objectContaining({ categoryId: 'c-a', state: 'APPROVED' }),
    ]);
  });

  it('reports a live application as PENDING, which is NOT a failure', async () => {
    // The assertion behind the acceptance criterion: a pending admin decision
    // must never be presented as something the provider got wrong.
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [],
        categoryApplications: [{ serviceCategory: cat('c-p') }],
      } as never),
    });
    const view = await h.service.get('u-1');

    expect(view.data.specialties).toEqual([
      expect.objectContaining({ categoryId: 'c-p', state: 'PENDING' }),
    ]);
    // Sprint 09B.29 — this asserted `view.complete === false` until now, on the
    // reasoning that "submission needs APPROVED specialties". That reasoning
    // was the deadlock, and the test's own title already disagreed with it:
    // a live application is NOT a failure, so it must not read as one.
    //
    // The contract defines `complete` as "submission would succeed". It now
    // means exactly that, computed the same way `submit()` decides — which is
    // the stricter property, because the two had silently diverged: submission
    // would have succeeded while this field said it would not.
    //
    // The item is REPORTED and does not BLOCK, and it is reported on the axis
    // that says whose move it is. `missing` is the provider's own to-do list —
    // the wizard renders it as amber "still to do" entries — so a platform
    // approval belongs in `awaitingReview` instead. Both halves are asserted so
    // neither can be lost.
    const specialtyIssue = view.awaitingReview.find((m) => m.field === 'specialties');
    expect(specialtyIssue).toEqual({ field: 'specialties', code: 'AWAITING_REVIEW' });
    expect(view.missing.map((m) => m.code)).not.toContain('AWAITING_REVIEW');
    expect(view.complete).toBe(true);

    // The per-step view still carries it, so a screen can show "with us"
    // against the step that owns it without it becoming a task.
    const specialties = view.steps.find((s) => s.step === 'SPECIALTIES');
    expect(specialties?.issues).toEqual(
      expect.arrayContaining([{ field: 'specialties', code: 'AWAITING_REVIEW' }]),
    );
    expect(specialties?.complete).toBe(true);

    // The guard: a gap the provider CAN close still makes it false, so the
    // change above is about ownership and not about relaxing completeness.
    const blocked = build({
      profile: makeCompleteProfile({
        bio: null,
        serviceCategories: [],
        categoryApplications: [{ serviceCategory: { id: 'c-p' } }],
      } as unknown as Partial<ProviderProfileWithCategories>),
    });
    expect((await blocked.service.get('u-1')).complete).toBe(false);
  });

  it('reports a declined application as REJECTED, with when', async () => {
    const decidedAt = new Date('2026-08-20T10:00:00Z');
    const h = build({
      profile: makeCompleteProfile({ serviceCategories: [], categoryApplications: [] } as never),
      rejectedApplications: [
        { serviceCategoryId: 'c-r', updatedAt: decidedAt, serviceCategory: cat('c-r') },
      ],
    });
    const view = await h.service.get('u-1');

    expect(view.data.specialties).toEqual([
      expect.objectContaining({
        categoryId: 'c-r',
        state: 'REJECTED',
        decidedAt: decidedAt.toISOString(),
      }),
    ]);
  });

  it('reports a retired category as INACTIVE, not as a rejection', async () => {
    // The provider did nothing wrong. Showing an admin's catalogue
    // housekeeping as a refusal blames them for it.
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [
          { serviceCategoryId: 'c-x', serviceCategory: cat('c-x', { isActive: false }) },
        ],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialties[0]).toMatchObject({ categoryId: 'c-x', state: 'INACTIVE' });
  });

  it('treats a soft-deleted category as INACTIVE too', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [
          { serviceCategoryId: 'c-d', serviceCategory: cat('c-d', { deletedAt: new Date() }) },
        ],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialties[0].state).toBe('INACTIVE');
  });

  it('APPROVED wins over a stale REJECTED for the same category', async () => {
    // Applied, refused, applied again, approved. Showing the refusal would
    // report a decision that has since been overturned.
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [{ serviceCategoryId: 'c-a', serviceCategory: cat('c-a') }],
        categoryApplications: [],
      } as never),
      rejectedApplications: [
        { serviceCategoryId: 'c-a', updatedAt: new Date(), serviceCategory: cat('c-a') },
      ],
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialties).toHaveLength(1);
    expect(view.data.specialties[0].state).toBe('APPROVED');
  });

  it('PENDING wins over a stale REJECTED — they re-applied', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [],
        categoryApplications: [{ serviceCategory: cat('c-p') }],
      } as never),
      rejectedApplications: [
        { serviceCategoryId: 'c-p', updatedAt: new Date(), serviceCategory: cat('c-p') },
      ],
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialties[0].state).toBe('PENDING');
  });

  it('carries the labels, so a retired category does not render as a bare id', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [
          { serviceCategoryId: 'c-x', serviceCategory: cat('c-x', { isActive: false }) },
        ],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialties[0]).toMatchObject({
      labelEn: 'Label c-x',
      labelAr: 'تسمية c-x',
      parentId: 'grp-1',
    });
  });

  it('keeps the legacy id arrays working', async () => {
    // Every existing client reads these. A richer list must not remove them.
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [{ serviceCategoryId: 'c-a', serviceCategory: cat('c-a') }],
        categoryApplications: [{ serviceCategory: cat('c-p') }],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.specialtyLeafIds).toEqual(['c-a']);
    expect(view.data.pendingSpecialtyIds).toEqual(['c-p']);
  });
});

describe('primary specialty', () => {
  const withChosen = () =>
    build({
      profile: makeCompleteProfile({
        serviceCategories: [{ serviceCategoryId: 'c-a', serviceCategory: cat('c-a') }],
        categoryApplications: [{ serviceCategory: cat('c-p') }],
      } as never),
      categories: [
        { id: 'c-a', isLeaf: true, isActive: true },
        { id: 'c-p', isLeaf: true, isActive: true },
      ],
    });

  it('accepts one of the approved specialties', async () => {
    const h = withChosen();
    await h.service.patchStep('u-1', 'SPECIALTIES', { version: 3, primarySpecialtyId: 'c-a' });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ primaryServiceCategoryId: 'c-a' }),
      }),
    );
  });

  it('accepts one still AWAITING review', async () => {
    // Nominating a primary is an intention, not an authorization. Refusing it
    // would make the screen unusable for providers who are mid-application.
    const h = withChosen();
    await h.service.patchStep('u-1', 'SPECIALTIES', { version: 3, primarySpecialtyId: 'c-p' });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ primaryServiceCategoryId: 'c-p' }),
      }),
    );
  });

  it('REFUSES a category the provider never chose', async () => {
    const h = withChosen();
    await expect(
      h.service.patchStep('u-1', 'SPECIALTIES', { version: 3, primarySpecialtyId: 'c-other' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('allows choosing and nominating in the SAME save', async () => {
    // What the screen does on first use: tick a specialty, then make it the
    // main one, in one autosave.
    const h = build({
      profile: makeCompleteProfile({ serviceCategories: [], categoryApplications: [] } as never),
      categories: [{ id: 'c-new', isLeaf: true, isActive: true }],
    });
    await h.service.patchStep('u-1', 'SPECIALTIES', {
      version: 3,
      specialtyLeafIds: ['c-new'],
      primarySpecialtyId: 'c-new',
    });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ primaryServiceCategoryId: 'c-new' }),
      }),
    );
  });

  it('clears cleanly', async () => {
    const h = withChosen();
    await h.service.patchStep('u-1', 'SPECIALTIES', { version: 3, primarySpecialtyId: null });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ primaryServiceCategoryId: null }),
      }),
    );
  });

  it('suggests a localized title from the primary, in BOTH languages', async () => {
    const h = build({
      profile: makeCompleteProfile({
        primaryServiceCategoryId: 'plumbing',
        serviceCategories: [{ serviceCategoryId: 'plumbing', serviceCategory: cat('plumbing') }],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.suggestedTitle).toEqual({ en: 'Plumber', ar: 'سبّاك' });
  });

  it('suggests nothing when no primary is chosen', async () => {
    const h = build({
      profile: makeCompleteProfile({
        primaryServiceCategoryId: null,
        serviceCategories: [],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.suggestedTitle).toBeNull();
  });

  it('does NOT publish the suggestion anywhere', async () => {
    // The acceptance criterion: no title is published without user review.
    // Reading the draft must write nothing at all.
    const h = build({
      profile: makeCompleteProfile({
        primaryServiceCategoryId: 'plumbing',
        serviceCategories: [{ serviceCategoryId: 'plumbing', serviceCategory: cat('plumbing') }],
        categoryApplications: [],
      } as never),
    });
    const view = await h.service.get('u-1');

    expect(view.data.suggestedTitle).not.toBeNull();
    expect(view.data.headline).toBe(makeCompleteProfile().headline);
    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
  });
});

describe('transport — a set with a primary, kept consistent server-side', () => {
  it('stores the set and keeps the existing primary when it is still in it', async () => {
    const h = build({
      profile: makeCompleteProfile({ transportMode: 'CAR', transportModes: ['CAR'] } as never),
    });
    await h.service.patchStep('u-1', 'EXPERIENCE', { version: 3, transportModes: ['CAR', 'VAN'] });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ transportModes: ['CAR', 'VAN'], transportMode: 'CAR' }),
      }),
    );
  });

  it('re-points the primary when the new set no longer contains it', async () => {
    // Otherwise the profile advertises a capability the provider just removed.
    const h = build({
      profile: makeCompleteProfile({ transportMode: 'CAR', transportModes: ['CAR'] } as never),
    });
    await h.service.patchStep('u-1', 'EXPERIENCE', { version: 3, transportModes: ['VAN'] });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ transportModes: ['VAN'], transportMode: 'VAN' }),
      }),
    );
  });

  it('clears the primary when every mode is cleared', async () => {
    const h = build({
      profile: makeCompleteProfile({ transportMode: 'CAR', transportModes: ['CAR'] } as never),
    });
    await h.service.patchStep('u-1', 'EXPERIENCE', { version: 3, transportModes: [] });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ transportModes: [], transportMode: null }),
      }),
    );
  });

  it('honours an explicit primary sent alongside the set', async () => {
    const h = build();
    await h.service.patchStep('u-1', 'EXPERIENCE', {
      version: 3,
      transportModes: ['CAR', 'VAN'],
      transportMode: 'VAN',
    });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ transportMode: 'VAN' }) }),
    );
  });

  it('collapses duplicates rather than storing a mode twice', async () => {
    const h = build();
    await h.service.patchStep('u-1', 'EXPERIENCE', {
      version: 3,
      transportModes: ['CAR', 'CAR', 'VAN'],
    });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ transportModes: ['CAR', 'VAN'] }),
      }),
    );
  });

  it('an OLD client sending only the primary joins it to the set', async () => {
    // Backward compatibility in the direction that actually happens: a client
    // built before this sprint writes transportMode alone, and the two must
    // not silently disagree afterwards.
    const h = build({
      profile: makeCompleteProfile({ transportMode: null, transportModes: [] } as never),
    });
    await h.service.patchStep('u-1', 'EXPERIENCE', { version: 3, transportMode: 'TRUCK' });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ transportMode: 'TRUCK', transportModes: ['TRUCK'] }),
      }),
    );
  });

  it('exposes both on the read model', async () => {
    const h = build({
      profile: makeCompleteProfile({
        transportMode: 'MOTORCYCLE',
        transportModes: ['MOTORCYCLE', 'ON_FOOT'],
      } as never),
    });
    const view = await h.service.get('u-1');
    expect(view.data.transportMode).toBe('MOTORCYCLE');
    expect(view.data.transportModes).toEqual(['MOTORCYCLE', 'ON_FOOT']);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SPRINT 09B.29 PHASE 5 (C2) — THE ENABLED-MARKET BOUNDARY
//
// The DTO refuses anything that is not an assigned ISO code. It cannot refuse a
// REAL country the operator does not serve, because that answer is a row. This
// is the layer that can, and these are its cases.
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — LOCATION only accepts markets the operator serves', () => {
  it('accepts each of the seeded markets', async () => {
    for (const code of ['SY', 'SE', 'SA']) {
      const h = build();
      await expect(
        h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCountryCode: code }),
      ).resolves.toBeDefined();
    }
  });

  it('REFUSES a genuine ISO country the operator has not enabled', async () => {
    // Antarctica passes the DTO — it is a real code. Only the registry knows
    // it is not a market, which is the whole reason this layer exists.
    const h = build();

    await expect(
      h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCountryCode: 'AQ' }),
    ).rejects.toMatchObject({
      status: 400,
      details: { reason: 'MARKET_NOT_SUPPORTED' },
    });
  });

  it('writes NOTHING when the market is refused', async () => {
    // The check sits above every field assignment, so a refusal must leave no
    // city, no coordinates, no radius — and above all no version increment,
    // which would desynchronise the client's optimistic token for a request
    // that changed nothing.
    const h = build();

    await h.service
      .patchStep('u-1', 'LOCATION', {
        version: 3,
        serviceAreaCountryCode: 'AQ',
        serviceAreaCity: 'McMurdo',
        serviceAreaRadiusKm: 20,
      })
      .catch(() => undefined);

    expect(h.trx.providerProfile.update).not.toHaveBeenCalled();
    expect(h.drafts.advanceIfVersion).not.toHaveBeenCalled();
  });

  it('asks the registry at WRITE time, not from the loaded context', async () => {
    // A market disabled between the read and the write must not still be
    // accepted. Asserting the call happens at all is what stops a future
    // refactor caching the answer onto `ctx`.
    const h = build();
    await h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCountryCode: 'SE' });

    expect(h.markets.findEnabled).toHaveBeenCalledWith('SE', expect.anything());
  });

  it('leaves a cleared country alone rather than treating null as a market', async () => {
    // Clearing is not selecting. Whether a draft may be submitted without a
    // country is the completeness policy's decision, not this check's.
    const h = build({
      profile: makeCompleteProfile({ serviceAreaCountryCode: null, serviceAreaCountry: null }),
    });

    await expect(
      h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCountryCode: null }),
    ).resolves.toBeDefined();
    expect(h.markets.findEnabled).not.toHaveBeenCalled();
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ serviceAreaCountryCode: null, serviceAreaCountry: null }),
      }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SPRINT 09B.29 PHASE 5 (C3) — WORKING HOURS NEVER DEAD-END ON A HIDDEN FIELD
//
// The approved V2 screens show no IANA selector — asking a plumber to choose
// "Asia/Damascus" is a question about database conventions dressed up as a
// question about their working hours. So a provider who has never had a
// timezone must still be able to save working hours: it is derived from their
// confirmed market, and only a genuinely ambiguous market asks.
//
// These assert the DECISION (accepted vs refused, and with which reason). What
// gets written into each interval row is asserted against real Postgres in
// phase5-c1-onboarding-defaults.integration.spec.ts, where the repository and
// the rows actually exist.
// ─────────────────────────────────────────────────────────────────────────────
describe('patchStep — AVAILABILITY derives the timezone from the market', () => {
  const week = [{ dayOfWeek: 0, startMinute: 540, endMinute: 1020 }];

  const withConfirmedTimezone = () => {
    const h = build({
      profile: { ...makeCompleteProfile(), serviceAreaCountryCode: 'CA' },
      intervals: [],
      draft: {
        id: 'd-1',
        version: 3,
        policyVersion: 'sprint-08',
        lastSavedAt: new Date('2026-09-14T00:00:00Z'),
        data: { timezone: 'America/Toronto' },
      },
    });
    h.markets.findEnabled.mockResolvedValue({
      countryCode: 'CA',
      enabled: true,
      displayNameKey: 'CA',
      timezones: ['America/Toronto', 'America/Vancouver'],
    });
    return h;
  };

  it('uses a previously confirmed timezone when saving the first working hours', async () => {
    // A timezone-only PATCH has no intervals to stamp yet; its acknowledged
    // value lives in draft.data until the first hours are written.
    const h = withConfirmedTimezone();
    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', { version: 3, availability: week }),
    ).resolves.toBeDefined();
    expect(h.drafts.replaceAvailability).toHaveBeenCalledWith(
      'pp-1',
      [{ ...week[0], timezone: 'America/Toronto' }],
      h.trx,
    );
  });

  it('does not revive the stored confirmation when a request explicitly clears it', async () => {
    const h = withConfirmedTimezone();
    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        availability: week,
        timezone: null,
      }),
    ).rejects.toMatchObject({ status: 400, details: { reason: 'TIMEZONE_AMBIGUOUS' } });
    expect(h.drafts.replaceAvailability).not.toHaveBeenCalled();
  });

  /** A provider with a market and NO stored timezone — the new-provider case
   *  that used to be impossible to save. */
  const inMarket = (countryCode: string | null) =>
    build({
      profile: { ...makeCompleteProfile(), serviceAreaCountryCode: countryCode },
      intervals: [],
    });

  it.each(['SY', 'SE', 'SA'])(
    'saves working hours in %s with NO timezone supplied',
    async (country) => {
      // Before this phase this exact request was refused with "a timezone is
      // required" — a sentence about a field the provider cannot see.
      const h = inMarket(country);

      await expect(
        h.service.patchStep('u-1', 'AVAILABILITY', { version: 3, availability: week }),
      ).resolves.toBeDefined();
    },
  );

  it('asks for a work area without querying an uninitialized registry for a missing country', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceAreaCountryCode: null,
        serviceAreaCountry: null,
        serviceAreaCity: null,
      }),
      intervals: [],
    });
    h.markets.findEnabled.mockRejectedValue(new Error('Registry unavailable'));

    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        availability: week,
        timezone: null,
      }),
    ).rejects.toMatchObject({ status: 400, details: { reason: 'TIMEZONE_MARKET_REQUIRED' } });
    expect(h.markets.findEnabled).not.toHaveBeenCalled();
    expect(h.drafts.replaceAvailability).not.toHaveBeenCalled();
    expect(h.drafts.advanceIfVersion).not.toHaveBeenCalled();
  });

  it('refuses to write hours when the selected market cannot be checked', async () => {
    const h = inMarket('SY');
    const failure = new AppError('DEPENDENCY_UNAVAILABLE', 'Registry unavailable', 503);
    h.markets.findEnabled.mockRejectedValue(failure);
    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        availability: week,
        timezone: 'Asia/Damascus',
      }),
    ).rejects.toBe(failure);
    expect(h.drafts.replaceAvailability).not.toHaveBeenCalled();
    expect(h.drafts.advanceIfVersion).not.toHaveBeenCalled();
  });

  it('does not send a guessed zone back to the editor for a multi-zone market', async () => {
    const h = inMarket('ES');
    h.markets.findEnabled.mockResolvedValue({
      countryCode: 'ES',
      enabled: true,
      displayNameKey: 'market.ES',
      timezones: ['Europe/Madrid', 'Atlantic/Canary'],
    });
    const view = await h.service.get('u-1');
    expect(view.data.resolvedTimezone).toEqual({
      resolved: null,
      display: null,
      needsConfirmation: true,
    });
  });

  it('asks — with an actionable reason — when there is no market yet', async () => {
    // Distinguished from the ambiguous case so the screen can say "choose your
    // work area" rather than showing a raw zone list.
    const h = inMarket(null);

    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', { version: 3, availability: week }),
    ).rejects.toMatchObject({
      status: 400,
      details: { reason: 'TIMEZONE_MARKET_REQUIRED' },
    });
  });

  it('keeps working when a timezone IS supplied, so V1 is unaffected', async () => {
    // The field is gone from the V2 screens, not from the contract.
    const h = inMarket(null);

    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', {
        version: 3,
        availability: week,
        timezone: 'Europe/Stockholm',
      }),
    ).resolves.toBeDefined();
  });

  it('replaces a stale timezone from a previous country with the current market default', async () => {
    const h = build({
      profile: { ...makeCompleteProfile(), serviceAreaCountryCode: 'SE' },
      intervals: [
        { id: 'iv-1', dayOfWeek: 1, startMinute: 540, endMinute: 1020, timezone: 'Asia/Damascus' },
      ],
    });

    await expect(
      h.service.patchStep('u-1', 'AVAILABILITY', { version: 3, availability: week }),
    ).resolves.toBeDefined();
    expect(h.drafts.replaceAvailability).toHaveBeenCalledWith(
      'pp-1',
      [{ ...week[0], timezone: 'Europe/Stockholm' }],
      h.trx,
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SPRINT 09B.29 PHASE 5 — AUDIT ROUND: the wire shape of the C3 refusals, and
// the partial-mutation hole in the C2 market check.
// ─────────────────────────────────────────────────────────────────────────────
describe('C3 refusals serialize as an actionable 400', () => {
  const week = [{ dayOfWeek: 0, startMinute: 540, endMinute: 1020 }];

  it('TIMEZONE_MARKET_REQUIRED carries code, status, reason and a safe message', async () => {
    // `AppError(code, message, status?, details?)` takes FOUR arguments and the
    // call site passes four — the message is a ternary spanning three lines,
    // which reads like a fifth argument in a formatted diff. Asserted here so
    // the serialized shape is checked rather than inferred from the source.
    const h = build({
      profile: { ...makeCompleteProfile(), serviceAreaCountryCode: null },
      intervals: [],
    });

    const err = await h.service
      .patchStep('u-1', 'AVAILABILITY', { version: 3, availability: week })
      .then(() => null)
      .catch(
        (e: unknown) => e as { code: string; status: number; details: unknown; message: string },
      );

    expect(err).not.toBeNull();
    expect(err!.code).toBe('VALIDATION_ERROR');
    expect(err!.status).toBe(400);
    expect(err!.details).toEqual({ reason: 'TIMEZONE_MARKET_REQUIRED' });
    // No IANA identifier, no column name, no internal detail — the provider is
    // told what to DO.
    expect(err!.message).toBe('Choose your work area before saving working hours.');
    expect(err!.message).not.toMatch(/timezone|IANA|Asia\//i);
  });
});

describe('C2 — a partial LOCATION write cannot bypass the market check', () => {
  it('REFUSES a city-only edit when the persisted market has been disabled', async () => {
    // The hole: the check ran only when the request CARRIED a country. A
    // provider whose market the operator has since withdrawn from could keep
    // editing their city, coordinates and radius for ever, because none of
    // those requests mentions a country.
    //
    // The effective market is the requested one OR the persisted one, and it is
    // the effective market that must be enabled.
    const h = build({ profile: { ...makeCompleteProfile(), serviceAreaCountryCode: 'AQ' } });

    await expect(
      h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCity: 'McMurdo' }),
    ).rejects.toMatchObject({ status: 400, details: { reason: 'MARKET_NOT_SUPPORTED' } });
  });

  it('still allows a city-only edit when the persisted market is enabled', async () => {
    const h = build({ profile: { ...makeCompleteProfile(), serviceAreaCountryCode: 'SY' } });

    await expect(
      h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCity: 'Aleppo' }),
    ).resolves.toBeDefined();
  });

  it('requires a country before accepting a city selection', async () => {
    // A provider mid-onboarding has no country. That is not an unsupported
    // market — it is an unanswered question, and the completeness policy owns
    // whether it blocks submission.
    const h = build({ profile: { ...makeCompleteProfile(), serviceAreaCountryCode: null } });

    await expect(
      h.service.patchStep('u-1', 'LOCATION', { version: 3, serviceAreaCity: 'Damascus' }),
    ).rejects.toMatchObject({ status: 400, details: { reason: 'COUNTRY_REQUIRED' } });
  });
});

describe('wizard verified account contact', () => {
  it('hydrates a legacy provider profile from the signed-in WhatsApp number', async () => {
    const phoneVerifiedAt = new Date('2026-12-01T10:00:00Z');
    const h = build({
      profile: makeCompleteProfile({ phoneNumber: null, phoneVerifiedAt: null }),
      accountContact: {
        email: null,
        emailVerifiedAt: null,
        phoneNumber: '+46701234567',
        phoneVerifiedAt,
      },
    });
    const view = await h.service.get('u-1');
    expect(view.data.phoneNumber).toBe('+46701234567');
    expect(view.data.phoneVerified).toBe(true);
    expect(h.trx.providerProfile.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'u-1' }),
        data: { phoneNumber: '+46701234567', phoneVerifiedAt },
      }),
    );
  });

  it('rejects spoofing or clearing a phone verified by WhatsApp OTP', async () => {
    const h = build({
      accountContact: {
        phoneNumber: '+46701234567',
        phoneVerifiedAt: new Date('2026-12-01T10:00:00Z'),
      },
    });
    for (const phoneNumber of ['+46709999999', null]) {
      await expect(
        h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber }),
      ).rejects.toMatchObject({
        status: 400,
        details: expect.objectContaining({ reason: 'VERIFIED_PHONE_IMMUTABLE' }),
      });
    }
  });

  it('allows unchanged verified WhatsApp phone without invalidating verification', async () => {
    const h = build({
      accountContact: {
        phoneNumber: '+46701234567',
        phoneVerifiedAt: new Date('2026-12-01T10:00:00Z'),
      },
    });
    await expect(
      h.service.patchStep('u-1', 'IDENTITY', { version: 3, phoneNumber: '+46 70 123 45 67' }),
    ).resolves.toBeDefined();
    const update = h.trx.providerProfile.update.mock.calls[0];
    if (update) expect(update[0].data.phoneVerifiedAt).toBeUndefined();
  });

  it('allows a phone-only verified account to complete the identity and submission gates', async () => {
    const h = build({
      accountContact: {
        email: null,
        emailVerifiedAt: null,
        phoneNumber: '+966501234567',
        phoneVerifiedAt: new Date(),
      },
    });
    const view = await h.service.get('u-1');
    expect(view.missing).not.toContainEqual({ field: 'contactVerified', code: 'UNVERIFIED' });
    await expect(h.service.submit('u-1', { version: 3 })).resolves.toBeDefined();
  });

  it('does not treat a verified provider-profile phone as verified account identity', async () => {
    const h = build({
      profile: makeCompleteProfile({ phoneVerifiedAt: new Date() }),
      accountContact: {
        email: null,
        emailVerifiedAt: null,
        phoneNumber: null,
        phoneVerifiedAt: null,
      },
    });
    const view = await h.service.get('u-1');
    expect(view.missing).toContainEqual({ field: 'contactVerified', code: 'UNVERIFIED' });
    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({ status: 422 });
  });
});

describe('Live plan limits in onboarding', () => {
  it.each([null, 'SA', 'SY'])(
    'applies Basic even before choosing a market (%s)',
    async (country) => {
      const h = build({
        profile: makeCompleteProfile({
          serviceAreaCountryCode: country,
          serviceAreaCountry: null,
          serviceCategories: [],
          transportMode: 'MOTORCYCLE',
        }),
      });
      const draft = await h.service.get('u-1');
      expect(draft.data).toMatchObject({
        planCode: 'basic',
        planCoverage: { nameAr: 'المجانية', nameEn: 'Free', maxRadiusKm: 3 },
        maxSpecialties: 1,
        matchingRadiusKm: 3,
        radiusPolicy: { suggestedKm: 3 },
      });
      await expect(
        h.service.patchStep('u-1', 'SPECIALTIES', {
          version: 3,
          specialtyLeafIds: ['cat-leaf-1', 'cat-leaf-2'],
        }),
      ).rejects.toMatchObject({ status: 400, details: { reason: 'SPECIALTY_LIMIT' } });
      expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
    },
  );

  it('does not advertise a transport reward outside the active plan', async () => {
    const h = build({ profile: makeCompleteProfile() });
    h.expansion.describe.mockResolvedValue({
      showRewardCard: true,
      baseMaxKm: 3,
      allowedMaxKm: 3,
      nextTier: { key: 'next', maxKm: 15 },
      progress: [],
    });
    const draft = await h.service.get('u-1');
    expect(draft.data.serviceAreaExpansion).toMatchObject({
      show: false,
      nextTier: { key: 'next', maxKm: 15 },
    });
  });

  it('respects customized paid allowances and preserves a shorter travel preference', async () => {
    const plan = { code: 'pro', version: 2, maxSpecialties: 4, maxRadiusKm: 13 } as const;
    for (const [preference, expected] of [
      [25, 13],
      [2, 2],
    ]) {
      const mock = jest.mocked(resolveAnnualPlan);
      // GET loads the context once before, then once after drafting defaults.
      mock.mockResolvedValueOnce(plan as never).mockResolvedValueOnce(plan as never);
      const h = build({ profile: makeCompleteProfile({ serviceAreaRadiusKm: preference }) });
      const draft = await h.service.get('u-1');
      expect(draft.data).toMatchObject({
        planCode: 'pro',
        maxSpecialties: 4,
        matchingRadiusKm: expected,
        serviceAreaRadiusKm: preference,
      });
    }
  });

  it('counts an existing approval even if omitted from a patch', async () => {
    const h = build({
      profile: makeCompleteProfile({
        serviceCategories: [{ serviceCategoryId: 'approved', serviceCategory: cat('approved') }],
      } as never),
    });
    await expect(
      h.service.patchStep('u-1', 'SPECIALTIES', {
        version: 3,
        specialtyLeafIds: ['cat-leaf-2'],
      }),
    ).rejects.toMatchObject({ status: 400, details: { reason: 'SPECIALTY_LIMIT' } });
    expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
  });

  it('requires an over-limit legacy draft to release excess pending reservations', async () => {
    const h = build({
      profile: makeCompleteProfile({
        primaryServiceCategoryId: 'old',
        serviceCategories: [],
        categoryApplications: ['old', 'cat-leaf-2'].map((id) => ({ serviceCategory: cat(id) })),
      } as never),
    });
    const issue = { field: 'specialties', code: 'OUT_OF_RANGE' };
    expect((await h.service.get('u-1')).missing).toContainEqual(issue);
    await expect(h.service.submit('u-1', { version: 3 })).rejects.toMatchObject({
      status: 422,
      details: { missing: expect.arrayContaining([issue]) },
    });
    await h.service.patchStep('u-1', 'SPECIALTIES', {
      version: 3,
      specialtyLeafIds: ['cat-leaf-2'],
    });
    expect(h.trx.providerCategoryApplication.updateMany).toHaveBeenCalledWith({
      where: {
        providerProfileId: 'pp-1',
        serviceCategoryId: { in: ['old'] },
        status: 'PENDING',
        supersededAt: null,
      },
      data: { supersededAt: expect.any(Date) },
    });
    expect(h.trx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ primaryServiceCategoryId: null }),
      }),
    );
    expect(h.trx.providerCategoryApplication.create).not.toHaveBeenCalled();
  });
});
