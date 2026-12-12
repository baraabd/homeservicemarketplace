/* eslint-disable @typescript-eslint/no-require-imports --
 * Lazy Prisma require: with RUN_DB_INTEGRATION unset this spec is skipped, and
 * a top-level import would still open the client's pool on every hermetic run.
 */

export {};

import { Test } from '@nestjs/testing';
import { AppError } from '../../src/shared/errors/app-error';
import type { DeferredOnboardingTask } from '@homeservicemarketplace/contracts';
import { APP_FILTER, Reflector } from '@nestjs/core';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import request from 'supertest';

import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

// Sprint 9B.23 — V2 Task 6, against real Postgres.
//
// docs/sprint-09b23/REVIEW_AND_SUBMIT.md
//
// Every acceptance criterion of this sprint is a statement about what the
// SERVER does under adversarial timing, so they are asserted here rather than
// in a unit test:
//
//   a blocked submission always names the exact next action;
//   consent is versioned, and a change between view and submit is caught;
//   submitting grants no marketplace capability;
//   duplicate requests cannot create duplicate cases or audit rows.
//
// Gated by RUN_DB_INTEGRATION=1.

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

jest.setTimeout(180_000);

let currentUser: { id: string } | null = null;

class StubJwtGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!currentUser) return false;
    ctx.switchToHttp().getRequest().user = currentUser;
    return true;
  }
}
class PassGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

d('Onboarding review and submission (real Postgres)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any;
  let app: INestApplication;
  let http: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const P = fixturePrefix('reviewsubmit');
  const USER = `${P}user`;
  const PP = `${P}pp`;
  const CATEGORY = `${P}cat`;

  let lifecycleLock: HeldLock;
  let avatarLedger: import('../../src/modules/media/public-media-ledger.service').PublicMediaLedgerService;
  let avatarOwnerRef: string;
  let incidents: import('../../src/modules/technical-monitor/technical-incidents.service').TechnicalIncidentsService;
  let wizard: import('../../src/modules/provider/onboarding/provider-onboarding-wizard.service').ProviderOnboardingWizardService;
  const pngHead = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const avatarStorage = {
    readObjectHead: jest.fn(async () => ({ sizeBytes: pngHead.byteLength, head: pngHead })),
    publicUrlForKey: (key: string) => `https://media.example.test/${key}`,
  };

  const CONSENT_KEY = 'provider_consent_policy_version';

  const getReview = (q = '') => request(http).get(`/v1/me/provider/onboarding/review${q}`);
  const postSubmit = (body: Record<string, unknown>) =>
    request(http).post('/v1/me/provider/onboarding/submit').send(body);
  const postWithdraw = () => request(http).post('/v1/me/provider/onboarding/withdraw');
  const getHub = () => request(http).get('/v1/me/provider/onboarding/hub');
  const patchProfile = (body: Record<string, unknown>) =>
    request(http).patch('/v1/me/provider/onboarding/steps/PROFILE').send(body);

  /** Everything the completeness policy asks for, so the only remaining
   *  variable in a test is the one that test is about. */
  async function makeComplete(over: Record<string, unknown> = {}): Promise<void> {
    await prisma.providerProfile.update({
      where: { id: PP },
      data: {
        displayName: 'Layla Mansour',
        headline: 'Certified electrician',
        bio: 'A sufficiently long biography for the onboarding policy to consider this profile complete and useful.',
        phoneNumber: '+963900000444',
        serviceAreaCity: 'Aleppo',
        serviceAreaCityId: 'geonames-170063',
        serviceAreaCountryCode: 'SY',
        serviceAreaCountry: 'Syria',
        serviceAreaRadiusKm: 20,
        // The policy asks for these too; a fixture that satisfies most of it
        // makes every 'complete' assertion below pass for the wrong reason.
        providerType: 'INDIVIDUAL',
        yearsOfExperience: 5,
        status: 'DRAFT',
        onboardingState: 'DRAFT',
        submittedForReviewAt: null,
        verified: false,
        verificationState: 'UNVERIFIED',
        standingState: 'GOOD',
        ...over,
      },
    });
  }

  async function acceptCurrentTerms(): Promise<void> {
    const row = await prisma.platformSetting.findUnique({ where: { key: CONSENT_KEY } });
    await prisma.providerProfile.update({
      where: { id: PP },
      data: {
        acceptedConsentVersion: (row?.value as string) ?? 'v1',
        consentAcceptedAt: new Date(),
      },
    });
  }

  async function cleanupFixtures(): Promise<void> {
    await prisma.providerOnboardingDeferral.deleteMany({ where: { providerProfileId: PP } });
    await prisma.technicalIncidentOccurrence.deleteMany({
      where: { actorUserId: { startsWith: P } },
    });
    await prisma.providerPortfolioItem.deleteMany({ where: { providerProfileId: PP } });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { startsWith: P } } });
    await prisma.providerOnboardingSubmission.deleteMany({
      where: { providerProfileId: { startsWith: P } },
    });
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: P } } });
    await prisma.providerOnboardingDraft.deleteMany({
      where: { providerProfileId: { startsWith: P } },
    });
    await prisma.providerAvailabilityInterval.deleteMany({
      where: { providerProfileId: { startsWith: P } },
    });
    await prisma.providerProfileServiceCategory.deleteMany({
      where: { providerProfileId: { startsWith: P } },
    });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.serviceCategory.deleteMany({ where: { id: CATEGORY } });
    await prisma.platformSetting.deleteMany({ where: { key: CONSENT_KEY } });
  }

  beforeAll(async () => {
    // SHARED, matching every other suite that writes ProviderProfile: this one
    // must not overlap the lifecycle backfill, which rewrites that table
    // wholesale and asserts on whole-table totals. It creates no ServiceRequest,
    // so it does not take the serviceRequests lock.
    lifecycleLock = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle', mode: 'shared' },
      { resource: 'mediaAssets', mode: 'shared' },
    ]);

    const db =
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    prisma = db.prisma;

    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const {
      ProviderProfileRepository,
    } = require('../../src/infrastructure/persistence/bids/provider-profile.repository');
    const {
      ProviderOnboardingDraftRepository,
    } = require('../../src/infrastructure/persistence/provider/provider-onboarding-draft.repository');
    const {
      ServiceCategoryRepository,
    } = require('../../src/infrastructure/persistence/services/service-category.repository');
    const {
      ProviderCategoryApplicationRepository,
    } = require('../../src/infrastructure/persistence/services/provider-category-application.repository');
    const { UserRepository } = require('../../src/infrastructure/persistence/iam/user.repository');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const {
      ProviderOnboardingWizardController,
    } = require('../../src/modules/provider/onboarding/provider-onboarding-wizard.controller');
    const {
      ProviderOnboardingWizardService,
    } = require('../../src/modules/provider/onboarding/provider-onboarding-wizard.service');
    // Sprint 09B.29 Phase 5 (C2) — the enabled-market registry. The REAL one:
    // these suites have a database and the seed writes SY/SE/SA, so the market
    // boundary is exercised rather than stubbed away.
    const {
      MarketRegistryService,
    } = require('../../src/modules/provider/onboarding/market/market-registry.service');
    const {
      SupportedMarketsService,
    } = require('../../src/modules/provider/onboarding/market/supported-markets.service');
    // Sprint 09B.29 Phase 5 — the read model reports whether location
    // suggestion is available, so it needs the port. Bound to the same honest
    // adapter production uses: no geocoder is configured, and the deterministic
    // fake must be unreachable from here as well.
    const {
      MARKET_LOCATION_RESOLVER_PORT,
    } = require('../../src/modules/provider/onboarding/market/market-location-resolver.port');
    const {
      UnavailableMarketLocationResolver,
    } = require('../../src/modules/provider/onboarding/market/unavailable-market-location-resolver.adapter');
    // Sprint 09B.29 Phase 5 (C1) — the wizard now fills the two fields the
    // approved V2 screens no longer ask about. The REAL service: these suites
    // have a database, and the defaults are conditional writes whose whole
    // point is what Postgres does with them.
    const {
      ProviderOnboardingDefaultsService,
    } = require('../../src/modules/provider/onboarding/market/onboarding-defaults.service');
    const {
      ProviderAvatarService,
    } = require('../../src/modules/provider/onboarding/avatar/provider-avatar.service');
    // Sprint 09B.29 Phase 4 — ProviderAvatarService claims and retires
    // reservations now, so its ledger has to exist here too. The REAL one:
    // this suite has a database, and a double would leave the claim's
    // ownership conditions untested in the one place they can be.
    const {
      PublicMediaLedgerService,
    } = require('../../src/modules/media/public-media-ledger.service');
    const avatarPolicy = require('../../src/modules/provider/onboarding/avatar/avatar-policy');
    avatarOwnerRef = avatarPolicy.avatarOwnerRef(USER, 'review-submit-test-secret');
    const {
      ProviderServiceAreaExpansionService,
    } = require('../../src/modules/provider/onboarding/service-area/expansion/provider-service-area-expansion.service');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const {
      ProviderCapabilityGuard,
    } = require('../../src/modules/provider/guards/provider-capability.guard');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { RolesGuard } = require('../../src/modules/iam/authorization/guards/roles.guard');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const { STORAGE_PORT } = require('../../src/infrastructure/storage/storage.port');

    const FLAGS: Record<string, unknown> = {
      JWT_ACCESS_SECRET: 'review-submit-test-secret',
      WORK_ACCESS_ENFORCED: true,
      VERIFICATION_ENFORCED: true,
    };
    const config = { get: (k: string) => FLAGS[k], isProduction: false };

    const {
      ProviderOnboardingDeferralController,
    } = require('../../src/modules/provider/onboarding/provider-onboarding-deferral.controller');
    const {
      ProviderOnboardingDeferralService,
    } = require('../../src/modules/provider/onboarding/provider-onboarding-deferral.service');
    const {
      TechnicalIncidentsService,
    } = require('../../src/modules/technical-monitor/technical-incidents.service');
    const {
      TechnicalIncidentsController,
    } = require('../../src/modules/technical-monitor/technical-monitor.controller');
    const {
      NotificationsService,
    } = require('../../src/modules/notifications/notifications.service');
    const { RateLimitStore } = require('../../src/infrastructure/throttle/rate-limit.store');
    const moduleRef = await Test.createTestingModule({
      controllers: [
        ProviderOnboardingWizardController,
        ProviderOnboardingDeferralController,
        TechnicalIncidentsController,
      ],
      providers: [
        ProviderOnboardingWizardService,
        ProviderOnboardingDeferralService,
        TechnicalIncidentsService,
        {
          provide: NotificationsService,
          useValue: { createForUser: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: RateLimitStore,
          useValue: { consume: jest.fn().mockResolvedValue({ isBlocked: false }) },
        },
        MarketRegistryService,
        SupportedMarketsService,
        {
          provide: MARKET_LOCATION_RESOLVER_PORT,
          useClass: UnavailableMarketLocationResolver,
        },
        ProviderOnboardingDefaultsService,
        ProviderAvatarService,
        PublicMediaLedgerService,
        ProviderServiceAreaExpansionService,
        ProviderCapabilityService,
        ProviderCapabilityGuard,
        ProviderProfileRepository,
        ProviderOnboardingDraftRepository,
        ServiceCategoryRepository,
        ProviderCategoryApplicationRepository,
        UserRepository,
        PlatformSettingRepository,
        AuditService,
        AuditEventRepository,
        TransactionRunner,
        Reflector,
        { provide: PrismaService, useValue: { client: prisma, isReady: () => true } },
        { provide: AppConfigService, useValue: config },
        { provide: STORAGE_PORT, useValue: avatarStorage },
        {
          provide: AllExceptionsFilter,
          useFactory: (
            reporter: import('../../src/modules/technical-monitor/technical-incidents.service').TechnicalIncidentsService,
          ) => new AllExceptionsFilter(config, reporter),
          inject: [TechnicalIncidentsService],
        },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassGuard)
      .overrideGuard(RolesGuard)
      .useClass(PassGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    // The same pipe main.ts installs. Without it the harness would accept
    // payloads the real application rejects, and every DTO rule below would be
    // asserting against an app that does not exist.
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    http = app.getHttpServer();
    avatarLedger = app.get(PublicMediaLedgerService);
    incidents = app.get(TechnicalIncidentsService);
    wizard = app.get(ProviderOnboardingWizardService);

    await cleanupFixtures();
    await prisma.user.create({
      data: {
        id: USER,
        email: `${USER}@rs.test`,
        firstName: 'Layla',
        lastName: 'Mansour',
        emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await prisma.serviceCategory.create({
      data: { id: CATEGORY, slug: CATEGORY, labelEn: 'Plumbing', labelAr: 'سباكة', icon: 'bolt' },
    });
    await prisma.providerProfile.create({
      data: {
        id: PP,
        userId: USER,
        displayName: 'Layla Mansour',
        initials: 'LM',
        status: 'DRAFT',
        onboardingState: 'DRAFT',
        standingState: 'GOOD',
        verificationState: 'UNVERIFIED',
      },
    });
    await prisma.providerProfileServiceCategory.create({
      data: { providerProfileId: PP, serviceCategoryId: CATEGORY },
    });
    // AVAILABILITY is satisfied by a row, not a column: the policy counts
    // intervals. One Sunday 09:00-17:00 window is enough to make the step
    // complete without making this suite a test of the schedule editor.
    await prisma.providerAvailabilityInterval.create({
      data: {
        providerProfileId: PP,
        dayOfWeek: 0,
        startMinute: 540,
        endMinute: 1020,
        timezone: 'Asia/Damascus',
      },
    });
  });

  beforeEach(async () => {
    currentUser = { id: USER };
    await prisma.providerOnboardingDeferral.deleteMany({ where: { providerProfileId: PP } });
    await prisma.technicalIncidentOccurrence.deleteMany({ where: { actorUserId: USER } });
    avatarStorage.readObjectHead.mockReset().mockResolvedValue({
      sizeBytes: pngHead.byteLength,
      head: pngHead,
    });
    await prisma.providerPortfolioItem.deleteMany({ where: { providerProfileId: PP } });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: USER } });
    // DELIBERATELY NOT creating `provider_consent_policy_version`.
    //
    // It is a GLOBAL settings row, and `requiredConsentVersion()` treats an
    // absent row as "no terms requirement at all". Creating it here imposed a
    // requirement on every OTHER suite's providers — none of whom accept
    // terms — so their verification submits started failing
    // TERMS_NOT_ACCEPTED. Sprint 9B.26 caught it: three deterministic failures
    // in verification-case-workflow that appeared only when this suite ran
    // beside it, and vanished when it did not.
    //
    // The wizard defaults the version to 'v1' when the row is missing, so
    // every assertion here still has a version to read. Nothing needs the row
    // to exist; something else needs it NOT to.
    await prisma.providerOnboardingSubmission.deleteMany({ where: { providerProfileId: PP } });
    await prisma.auditEvent.deleteMany({ where: { userId: USER } });
    await prisma.providerProfile.update({
      where: { id: PP },
      data: { acceptedConsentVersion: null, consentAcceptedAt: null },
    });
    await makeComplete();
    // Re-seeded per test, not once in beforeAll: the legacy-draft cases delete
    // it on purpose, and without this every later test inherits a draft that is
    // missing its weekly schedule — which looks like a hub defect and is not.
    const intervals = await prisma.providerAvailabilityInterval.count({
      where: { providerProfileId: PP },
    });
    if (intervals === 0) {
      await prisma.providerAvailabilityInterval.create({
        data: {
          providerProfileId: PP,
          dayOfWeek: 0,
          startMinute: 540,
          endMinute: 1020,
          timezone: 'Asia/Damascus',
        },
      });
    }
  });

  afterAll(async () => {
    await cleanupFixtures();
    await app?.close();
    await prisma.$disconnect();
    await lifecycleLock.release();
  });

  // ── a blocked submission always explains the next action ─────────────────

  describe('a blocked application names the exact next action', () => {
    it('refuses to submit and points at the task that fixes it', async () => {
      await makeComplete({ bio: null });
      const res = await getReview();

      expect(res.status).toBe(200);
      expect(res.body.canSubmit).toBe(false);
      expect(res.body.blockedReason).not.toBeNull();
      expect(res.body.blockedReason.taskId).toBeTruthy();
    });

    it('never leaves the provider with a refusal and nowhere to go', async () => {
      await makeComplete({ bio: null, serviceAreaCity: null });
      const res = await getReview();
      const blocking = res.body.groups.find((g: { kind: string }) => g.kind === 'BLOCKING');
      expect(blocking.items.length).toBeGreaterThan(0);
      for (const item of blocking.items) expect(item.taskId).toBeTruthy();
    });

    it('the server refuses the submit too, not merely the button', async () => {
      // A disabled button is a courtesy. The refusal has to be real.
      await makeComplete({ bio: null });
      await acceptCurrentTerms();
      const review = await getReview();
      const res = await postSubmit({ version: review.body.draftVersion });
      expect(res.status).toBe(422);
    });
  });

  // ── versioned, auditable consent ─────────────────────────────────────────

  describe('the market is re-asked at submission', () => {
    // Sprint 09B.29 Phase 5 (C2). Every step write refuses a country the
    // operator has not enabled, but that answer is only as fresh as the last
    // keystroke. An operator can withdraw from a market after a provider has
    // finished onboarding and before they press Submit — or weeks after, for
    // an application that sat waiting.
    //
    // WITHDRAWAL IS SIMULATED ON THE PROFILE, NOT BY EDITING THE REGISTRY.
    // The registry is one global row that every other suite reads; rewriting
    // it here would change what a suite in another worker sees mid-assertion.
    // Writing a country the registry does not contain reaches the same state
    // by the same code path — the service asks "is this an enabled market?"
    // and the answer is no, whether it never was or no longer is.
    it.each([
      { serviceAreaCountryCode: 'FR' },
      { serviceAreaCountryCode: null, serviceAreaCountry: 'France' },
    ])(
      'refuses a complete application standing in a market we do not serve: %j',
      async (country) => {
        await makeComplete(country);
        await acceptCurrentTerms();

        const review = await getReview();
        expect(review.status).toBe(200);
        expect(review.body.canSubmit).toBe(false);
        expect(review.body.blockedReason).toMatchObject({
          field: 'serviceAreaCountry',
          code: 'OUT_OF_RANGE',
          step: 'LOCATION',
          taskId: 'WORK_AREA',
        });
        const hub = await getHub();
        expect(hub.status).toBe(200);
        expect(hub.body.tasks).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'WORK_AREA', status: 'AVAILABLE' }),
          ]),
        );
        const draftView = await request(http).get('/v1/me/provider/onboarding/draft');
        expect(draftView.status).toBe(200);
        expect(draftView.body.complete).toBe(false);
        expect(draftView.body.missing).toContainEqual({
          field: 'serviceAreaCountry',
          code: 'OUT_OF_RANGE',
        });

        const draft = await prisma.providerOnboardingDraft.findUnique({
          where: { providerProfileId: PP },
        });
        const res = await postSubmit({ version: draft?.version ?? 1 });

        expect(res.status).toBe(422);
        expect(res.body?.error?.details?.reason).toBe('MARKET_NOT_SUPPORTED');
        // Routed to the step that fixes it, using the same machinery the
        // completeness refusal uses.
        expect(res.body?.error?.details?.missing).toEqual([
          { field: 'serviceAreaCountryCode', code: 'MARKET_NOT_SUPPORTED' },
        ]);

        // And nothing was claimed: no submission row, and the application is
        // still editable rather than stranded in SUBMITTED.
        expect(
          await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: PP } }),
        ).toBe(0);
        const after = await prisma.providerProfile.findUnique({ where: { id: PP } });
        expect(after?.onboardingState).toBe('DRAFT');
      },
    );

    it('accepts the same application once it names an ENABLED market', async () => {
      // The control. Without it the refusal above could be caused by anything
      // else the fixture happens to be missing.
      await makeComplete({ serviceAreaCountryCode: 'SY' });
      await acceptCurrentTerms();

      expect((await getReview()).body.canSubmit).toBe(true);

      const draft = await prisma.providerOnboardingDraft.findUnique({
        where: { providerProfileId: PP },
      });
      const res = await postSubmit({ version: draft?.version ?? 1 });

      expect(res.status).toBe(200);
    });

    it.each([
      { serviceAreaCity: 'Unknown legacy city', serviceAreaCityId: null },
      { serviceAreaCity: 'Riyadh', serviceAreaCityId: 'geonames-108410' },
    ])(
      'routes a legacy invalid city to LOCATION before submission and preserves its data: %j',
      async (invalidCity) => {
        await makeComplete(invalidCity);
        await acceptCurrentTerms();
        const before = await prisma.providerProfile.findUniqueOrThrow({ where: { id: PP } });
        const review = await getReview();
        expect(review.status).toBe(200);
        expect(review.body.canSubmit).toBe(false);
        expect(review.body.blockedReason).toMatchObject({
          field: 'serviceAreaCity',
          code: 'REQUIRED',
          step: 'LOCATION',
          taskId: 'WORK_AREA',
        });
        const hub = await getHub();
        expect(hub.status).toBe(200);
        expect(hub.body.tasks).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'WORK_AREA', status: 'AVAILABLE' }),
          ]),
        );
        const refused = await postSubmit({ version: review.body.draftVersion });
        expect(refused.status).toBe(422);
        expect(refused.body.error.details).toMatchObject({
          reason: 'CITY_SELECTION_REQUIRED',
          missing: [{ field: 'serviceAreaCity', code: 'REQUIRED' }],
        });
        expect(await prisma.providerProfile.findUniqueOrThrow({ where: { id: PP } })).toEqual(
          before,
        );
        expect(
          await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: PP } }),
        ).toBe(0);
      },
    );
  });

  describe('terms consent is versioned', () => {
    it('serves the ACTIVE version and reports it unaccepted', async () => {
      const res = await getReview();
      expect(res.body.terms.version).toBe('v1');
      expect(res.body.terms.accepted).toBe(false);
      expect(res.body.canSubmit).toBe(false);
    });

    it('accepting the current version unblocks the submission', async () => {
      await acceptCurrentTerms();
      const res = await getReview();
      expect(res.body.terms.accepted).toBe(true);
      expect(res.body.canSubmit).toBe(true);
    });

    it('an OLD acceptance does not count once the document moves', async () => {
      // The version change between viewing and submitting: the provider agreed
      // to one document, a newer one is live, and the tick must not survive it.
      //
      // STALENESS IS SIMULATED ON THE PROFILE, NOT BY MOVING THE PLATFORM
      // SETTING.
      //
      // `provider_consent_policy_version` is a GLOBAL row. Publishing "v2" from
      // here made every other suite's provider — who had accepted v1 — fail
      // `assessSubmissionReadiness` with TERMS_NOT_ACCEPTED, and their
      // verification submits were refused mid-run. Sprint 9B.26 caught it:
      // three failures in verification-case-workflow that reproduced only when
      // this suite ran beside it.
      //
      // The rule under test is `accepted === (acceptedVersion === current)`,
      // and rewinding the PROFILE exercises exactly that comparison while
      // touching nothing another suite can see.
      await acceptCurrentTerms();
      expect((await getReview()).body.terms.accepted).toBe(true);

      await prisma.providerProfile.update({
        where: { id: PP },
        data: { acceptedConsentVersion: 'v0-superseded' },
      });

      const after = await getReview();
      expect(after.body.terms.version).toBe('v1');
      expect(after.body.terms.acceptedVersion).toBe('v0-superseded');
      expect(after.body.terms.accepted).toBe(false);
      expect(after.body.canSubmit).toBe(false);
      expect(after.body.blockedReason.code).toBe('STALE_VERSION');
    });

    it('records what was accepted, so the trail can be read back', async () => {
      await acceptCurrentTerms();
      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.acceptedConsentVersion).toBe('v1');
      expect(profile.consentAcceptedAt).toBeInstanceOf(Date);
    });

    it('serves Arabic wording when asked, without changing the version', async () => {
      const res = await getReview('?locale=ar');
      expect(res.body.terms.locale).toBe('ar');
      expect(res.body.terms.version).toBe('v1');
    });

    it('refuses a locale it does not publish', async () => {
      expect((await getReview('?locale=fr')).status).toBe(400);
    });
  });

  // ── submission grants nothing ────────────────────────────────────────────

  describe('submitting grants no marketplace capability', () => {
    it('leaves the badge, the verification axis and work access untouched', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      expect((await postSubmit({ version: review.body.draftVersion })).status).toBe(200);

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verified).toBe(false);
      expect(profile.verificationState).toBe('UNVERIFIED');
      // NOT ACTIVE. A submitted application is queued, not approved.
      expect(profile.status).toBe('PENDING_REVIEW');
      expect(profile.onboardingState).toBe('DOCUMENTS_REQUIRED');

      const grants = await prisma.providerWorkAccessGrant.count({
        where: { providerProfileId: PP },
      });
      expect(grants).toBe(0);
    });

    it('says so in the audit trail rather than leaving it to be inferred', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      await postSubmit({ version: review.body.draftVersion });

      const events = await prisma.auditEvent.findMany({ where: { userId: USER } });
      const submitted = events.find(
        (e: { type: string }) => e.type === 'PROVIDER_ONBOARDING_SUBMITTED',
      );
      expect(submitted).toBeDefined();
      expect(submitted.metadata.grantsWorkAccess).toBe(false);
      expect(submitted.metadata.grantsVerifiedBadge).toBe(false);
    });
  });

  // ── duplicate submission ─────────────────────────────────────────────────

  describe('duplicate requests cannot create duplicate cases or audits', () => {
    it('two SIMULTANEOUS submits leave exactly one submission row', async () => {
      // The real race: a double tap, or a retry after a dropped response. Both
      // requests read DRAFT before either writes.
      await acceptCurrentTerms();
      const review = await getReview();
      const v = review.body.draftVersion;

      const results = await Promise.allSettled([
        postSubmit({ version: v }),
        postSubmit({ version: v }),
      ]);
      const ok = results.filter(
        (r) => r.status === 'fulfilled' && (r.value as { status: number }).status === 200,
      );
      expect(ok.length).toBeGreaterThanOrEqual(1);

      const rows = await prisma.providerOnboardingSubmission.count({
        where: { providerProfileId: PP },
      });
      expect(rows).toBe(1);
    });

    it('two SIMULTANEOUS submits leave exactly one audit event', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      const v = review.body.draftVersion;

      await Promise.allSettled([postSubmit({ version: v }), postSubmit({ version: v })]);

      const submitted = await prisma.auditEvent.count({
        where: { userId: USER, type: 'PROVIDER_ONBOARDING_SUBMITTED' },
      });
      expect(submitted).toBe(1);
    });

    it('a SEQUENTIAL retry is idempotent rather than a second application', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      const v = review.body.draftVersion;

      expect((await postSubmit({ version: v })).status).toBe(200);
      // The retry a client makes after a timeout it never saw the answer to.
      expect((await postSubmit({ version: v })).status).toBe(200);

      expect(
        await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: PP } }),
      ).toBe(1);
    });

    it('keeps the policy snapshot of the ONE submission that happened', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      await postSubmit({ version: review.body.draftVersion });

      const rows = await prisma.providerOnboardingSubmission.findMany({
        where: { providerProfileId: PP },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].policyVersion).toBeTruthy();
      expect(rows[0].snapshot).toBeTruthy();
      expect(rows[0].submittedByUserId).toBe(USER);
    });
  });

  // ── stale draft recovery ─────────────────────────────────────────────────

  describe('stale draft recovery', () => {
    it('reports the version the client must echo', async () => {
      const res = await getReview();
      expect(typeof res.body.draftVersion).toBe('number');
    });

    it('reports the lifecycle state, so a submitted application stops offering a button', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      await postSubmit({ version: review.body.draftVersion });

      const after = await getReview();
      expect(after.body.lifecycleState).toBe('DOCUMENTS_REQUIRED');
    });
  });

  // ── Sprint 9B.24 — withdrawal, and the axes that must not collapse ───────

  describe('withdraw for editing', () => {
    async function submitIt(): Promise<void> {
      await acceptCurrentTerms();
      const review = await getReview();
      expect((await postSubmit({ version: review.body.draftVersion })).status).toBe(200);
    }

    it('is offered only from the states the command actually accepts', async () => {
      // The offer and the command read the same list, so a button can never
      // appear for a state the server would answer with a 409.
      expect((await getReview()).body.canWithdraw).toBe(false); // DRAFT
      await submitIt();
      expect((await getReview()).body.canWithdraw).toBe(true); // DOCUMENTS_REQUIRED
    });

    it('returns the application to an editable state', async () => {
      await submitIt();
      expect((await postWithdraw()).status).toBe(200);

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.onboardingState).toBe('DRAFT');
      expect(profile.submittedForReviewAt).toBeNull();
    });

    it('PRESERVES the draft data — withdrawing is not deleting', async () => {
      // The copy must never call this a reset, and neither may the command.
      await submitIt();
      const before = await prisma.providerProfile.findUnique({ where: { id: PP } });

      await postWithdraw();

      const after = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(after.displayName).toBe(before.displayName);
      expect(after.bio).toBe(before.bio);
      expect(after.headline).toBe(before.headline);
      expect(after.serviceAreaCity).toBe(before.serviceAreaCity);
      expect(after.yearsOfExperience).toBe(before.yearsOfExperience);
      // And the consent they already gave still stands.
      expect(after.acceptedConsentVersion).toBe(before.acceptedConsentVersion);
    });

    it('PRESERVES the immutable submission history', async () => {
      // The application was handed in. Withdrawing it is a later fact, not a
      // reason to forget the first one.
      await submitIt();
      expect(
        await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: PP } }),
      ).toBe(1);

      await postWithdraw();

      expect(
        await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: PP } }),
      ).toBe(1);
    });

    it('is auditable in both directions', async () => {
      await submitIt();
      await postWithdraw();

      const events = await prisma.auditEvent.findMany({
        where: { userId: USER },
        select: { type: true, metadata: true },
      });

      // Both facts survive as separate rows. NOTE: they share the event TYPE —
      // withdrawal is recorded as PROVIDER_ONBOARDING_SUBMITTED with
      // outcome 'withdrawn' rather than under a type of its own, because the
      // AuditEventType enum has no member for it. Distinguishable, but only by
      // reading metadata; see the sprint doc.
      const withdrawn = events.filter(
        (e: { metadata: { outcome?: string } }) => e.metadata?.outcome === 'withdrawn',
      );
      expect(withdrawn).toHaveLength(1);
      // And the state it was pulled back FROM is recorded, not dropped.
      expect((withdrawn[0].metadata as { previousState?: string }).previousState).toBeTruthy();
      expect(events.length).toBeGreaterThanOrEqual(2);
    });

    it('requires a NEW submission afterwards rather than resuming the old one', async () => {
      await submitIt();
      await postWithdraw();

      const review = await getReview();
      expect(review.body.lifecycleState).toBe('DRAFT');
      expect((await postSubmit({ version: review.body.draftVersion })).status).toBe(200);

      // A second, distinct submission row — the history now has two entries.
      expect(
        await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: PP } }),
      ).toBe(2);
    });

    it('refuses once a reviewer has already accepted — the decision wins', async () => {
      // THE RACE. The reviewer’s write lands first; the withdrawal must not
      // silently undo an acceptance. Deterministic, because the pre-withdrawal
      // states are in the command’s WHERE clause rather than in a prior read.
      await submitIt();
      await prisma.providerProfile.update({
        where: { id: PP },
        data: { onboardingState: 'ACCEPTED' },
      });

      const res = await postWithdraw();
      expect(res.status).toBe(409);

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.onboardingState).toBe('ACCEPTED');
    });

    it('two concurrent withdrawals leave ONE transition', async () => {
      await submitIt();

      const results = await Promise.allSettled([postWithdraw(), postWithdraw()]);
      const ok = results.filter(
        (r) => r.status === 'fulfilled' && (r.value as { status: number }).status === 200,
      );
      expect(ok).toHaveLength(1);

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.onboardingState).toBe('DRAFT');
    });
  });

  describe('a profile write can never grant verification or access', () => {
    it('refuses a patch that carries the verification axis', async () => {
      const review = await getReview();
      const res = await patchProfile({
        version: review.body.draftVersion,
        verified: true,
        verificationState: 'VERIFIED',
      });

      // forbidNonWhitelisted: the fields are not merely ignored, they are
      // refused. Silently dropping them would let a client believe it had
      // succeeded.
      expect(res.status).toBe(400);
    });

    it('leaves the verification axis untouched after such an attempt', async () => {
      const review = await getReview();
      await patchProfile({
        version: review.body.draftVersion,
        verified: true,
        verificationState: 'VERIFIED',
      });

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verified).toBe(false);
      expect(profile.verificationState).toBe('UNVERIFIED');
    });

    it('grants no work access, even on a legitimate profile write', async () => {
      const review = await getReview();
      const ok = await patchProfile({ version: review.body.draftVersion, bio: 'A'.repeat(120) });
      expect([200, 409]).toContain(ok.status);

      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
    });

    it('a full submission still grants nothing on either axis', async () => {
      // Restated here beside the profile-write cases so the whole
      // non-escalation story is readable in one place.
      await acceptCurrentTerms();
      const review = await getReview();
      await postSubmit({ version: review.body.draftVersion });

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.verified).toBe(false);
      expect(profile.verificationState).toBe('UNVERIFIED');
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
    });
  });

  // ── Sprint 9B.26 — a draft written before V2 existed ─────────────────────

  describe('a legacy V1 draft opens in V2 without losing anything', () => {
    /**
     * A profile as the Sprint 8 wizard left it.
     *
     * Everything V2 later added is NULL: provider type, years of experience,
     * the weekly schedule, the snapped coordinates. This is the shape sitting
     * in production right now for every provider who started onboarding before
     * the V2 screens existed, and the release gate turns on whether V2 can
     * read it.
     */
    async function makeLegacyDraft(): Promise<void> {
      await prisma.providerAvailabilityInterval.deleteMany({
        where: { providerProfileId: PP },
      });
      await prisma.providerProfile.update({
        where: { id: PP },
        data: {
          // What V1 collected.
          displayName: 'Layla Mansour',
          headline: 'Certified electrician',
          bio: 'A sufficiently long biography for the onboarding policy to consider this profile complete and useful.',
          phoneNumber: '+963900000444',
          serviceAreaCity: 'ReviewTestCity',
          serviceAreaCountry: 'SY',
          serviceAreaRadiusKm: 20,
          // What V2 added, and a legacy row cannot have.
          providerType: null,
          yearsOfExperience: null,
          serviceAreaLat: null,
          serviceAreaLng: null,
          status: 'DRAFT',
          onboardingState: 'DRAFT',
        },
      });
    }

    it('serves the review rather than failing on the missing fields', async () => {
      await makeLegacyDraft();
      const res = await getReview();

      // The whole compatibility question in one assertion: a read-model built
      // for V2 must not throw on a row that predates it.
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.groups)).toBe(true);
    });

    it('names the newly-required fields as blockers, each with somewhere to go', async () => {
      // Not "your application is broken" — a list of things to finish, and a
      // task id for each. A legacy provider is mid-application, not stuck.
      await makeLegacyDraft();
      const res = await getReview();

      const blocking = res.body.groups.find((g: { kind: string }) => g.kind === 'BLOCKING');
      const fields = blocking.items.map((i: { field: string }) => i.field);
      expect(fields).toContain('providerType');
      expect(fields).toContain('yearsOfExperience');
      expect(fields).toContain('availability');
      for (const item of blocking.items) expect(item.taskId).toBeTruthy();
    });

    it('KEEPS every field V1 already collected', async () => {
      // The data-loss question. Opening the new surface must not blank a
      // headline someone wrote a month ago.
      await makeLegacyDraft();
      await getReview();

      const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(profile.displayName).toBe('Layla Mansour');
      expect(profile.headline).toBe('Certified electrician');
      expect(profile.bio).toContain('sufficiently long biography');
      expect(profile.phoneNumber).toBe('+963900000444');
      expect(profile.serviceAreaCity).toBe('ReviewTestCity');
      expect(profile.serviceAreaRadiusKm).toBe(20);
    });

    it('refuses to submit a legacy draft until the new requirements are met', async () => {
      // A legacy draft must not slip through the newer policy simply because
      // it was created under an older one.
      await makeLegacyDraft();
      await acceptCurrentTerms();
      const review = await getReview();

      expect(review.body.canSubmit).toBe(false);
      const res = await postSubmit({ version: review.body.draftVersion });
      expect(res.status).toBe(422);
    });

    it('a V2 write completes the legacy draft rather than replacing it', async () => {
      // Filling in the V2 fields must leave the V1 ones untouched — the two
      // vocabularies describe one application, not two.
      await makeLegacyDraft();
      const before = await prisma.providerProfile.findUnique({ where: { id: PP } });

      await prisma.providerProfile.update({
        where: { id: PP },
        data: { providerType: 'INDIVIDUAL', yearsOfExperience: 5 },
      });

      const after = await prisma.providerProfile.findUnique({ where: { id: PP } });
      expect(after.displayName).toBe(before.displayName);
      expect(after.headline).toBe(before.headline);
      expect(after.bio).toBe(before.bio);
      expect(after.providerType).toBe('INDIVIDUAL');

      const res = await getReview();
      const fields = res.body.groups
        .find((g: { kind: string }) => g.kind === 'BLOCKING')
        .items.map((i: { field: string }) => i.field);
      expect(fields).not.toContain('providerType');
      expect(fields).not.toContain('yearsOfExperience');
    });

    it('reports the SAME draft version V1 would have, so a rollback can resume it', async () => {
      // Rollback to V1 is a flag flip, not a migration. Both surfaces write
      // through the same versioned draft, so a provider bounced back to the
      // wizard picks up exactly where V2 left them.
      await makeLegacyDraft();
      const review = await getReview();

      const draft = await prisma.providerOnboardingDraft.findFirst({
        where: { providerProfileId: PP },
      });
      expect(review.body.draftVersion).toBe(draft ? draft.version : 0);
    });
  });

  // ── Sprint 9B.15 (late) — the hub endpoint, over real HTTP ───────────────

  describe('the hub the V2 shell opens on', () => {
    it('is SERVED — the endpoint the client has called since 9B.16 now exists', async () => {
      const res = await getHub();
      expect(res.status).toBe(200);
    });

    it('returns the six tasks, and the hub is not one of them', async () => {
      const res = await getHub();
      expect(res.body.tasks.map((t: { id: string }) => t.id)).toEqual([
        'BASICS_IDENTITY',
        'SERVICES_EXPERIENCE',
        'WORK_AREA',
        'WORKING_HOURS',
        'PORTFOLIO',
        'REVIEW_SUBMISSION',
      ]);
      expect(res.body.progress.total).toBe(6);
    });

    it('agrees with the REVIEW endpoint about readiness', async () => {
      // The reason both read one policy. A hub that said "done" while the
      // review refused to submit would be two answers to one question.
      await makeComplete({ bio: null });
      const hub = await getHub();
      const review = await getReview();

      const hubBlocked = hub.body.tasks.find((t: { id: string }) => t.id === 'PORTFOLIO').status;
      expect(hubBlocked).toBe('AVAILABLE');
      expect(review.body.canSubmit).toBe(false);
    });

    it('counts progress from the real draft, not from a fixture', async () => {
      await makeComplete({ bio: null, serviceAreaCity: null });
      const two = await getHub();
      await makeComplete();
      const none = await getHub();

      // Completing real columns in Postgres moves the count.
      expect(none.body.progress.complete).toBeGreaterThan(two.body.progress.complete);
    });

    it('points at the first outstanding task', async () => {
      await makeComplete({ bio: null });
      const res = await getHub();
      expect(res.body.nextAction).toEqual({ kind: 'COMPLETE_TASK', taskId: 'PORTFOLIO' });
    });

    it('lets the provider INTO review when only the terms are outstanding', async () => {
      // `consent` is a completeness field owned by the CONSENT step, which maps
      // to REVIEW_SUBMISSION — and the terms are accepted ON the review screen.
      //
      // This test used to assert BLOCKED / nextAction NONE, which is the
      // deadlock the Sprint 9B.27 browser journey walked into: five green
      // tasks, a locked sixth reading "Finish the tasks above first", and no
      // task above left to finish. The application was unsubmittable and the
      // hub offered no way forward.
      //
      // Enterable, and honest about why: there is still something to do on the
      // review task, so the next action is to complete it rather than to
      // Submit. Submit stays disabled on the screen itself, with the server's
      // own blockedReason next to it.
      await makeComplete();
      const res = await getHub();

      const review = res.body.tasks.find((t: { id: string }) => t.id === 'REVIEW_SUBMISSION');
      expect(review.status).toBe('AVAILABLE');
      expect(res.body.nextAction).toEqual({
        kind: 'COMPLETE_TASK',
        taskId: 'REVIEW_SUBMISSION',
      });
      // And the server still refuses the submission itself — the gate moved to
      // where it belongs, it did not disappear.
      const blocked = await postSubmit({ version: (await getReview()).body.draftVersion });
      expect(blocked.status).toBe(422);
    });

    it('offers SUBMIT once the draft is genuinely complete, consent included', async () => {
      await makeComplete();
      await acceptCurrentTerms();

      const res = await getHub();
      expect(res.body.status).toBe('DRAFT');
      const review = res.body.tasks.find((t: { id: string }) => t.id === 'REVIEW_SUBMISSION');
      expect(review.status).toBe('AVAILABLE');
      expect(res.body.progress.complete).toBe(5);
      expect(res.body.nextAction).toEqual({ kind: 'SUBMIT' });
    });

    it('turns every task to WAITING after a real submission', async () => {
      await acceptCurrentTerms();
      const review = await getReview();
      expect((await postSubmit({ version: review.body.draftVersion })).status).toBe(200);

      const res = await getHub();
      expect(res.body.status).toBe('SUBMITTED');
      expect(res.body.nextAction).toEqual({ kind: 'AWAIT_REVIEW' });
      for (const t of res.body.tasks) expect(t.status).toBe('WAITING');
    });

    it('carries no capability, grant or verification fact', async () => {
      // The hub is the onboarding axis. Collapsing it with access is the
      // confusion ADR 0005 exists to prevent.
      const raw = JSON.stringify((await getHub()).body);
      expect(raw).not.toMatch(/capabilit/i);
      expect(raw).not.toMatch(/grant/i);
      expect(raw).not.toMatch(/workAccess/i);
    });

    it('refuses an unauthenticated caller', async () => {
      currentUser = null;
      try {
        expect((await getHub()).status).toBe(403);
      } finally {
        currentUser = { id: USER };
      }
    });

    it('refuses a user with no provider profile at the guard, not the service', async () => {
      // 403, not 404: ProviderCapabilityGuard answers first, because someone
      // with no provider profile holds no provider capability. The service is
      // never reached, so there is no hub to leak the existence of.
      currentUser = { id: `${P}ghost` };
      try {
        expect((await getHub()).status).toBe(403);
      } finally {
        currentUser = { id: USER };
      }
    });
  });

  // ── the response boundary ────────────────────────────────────────────────

  describe('structured review corrections survive editing and end at a new submission', () => {
    it('serializes an autosave behind a submission so reviewed input cannot change after capture', async () => {
      await acceptCurrentTerms();
      const draft = await request(http).get('/v1/me/provider/onboarding/draft');
      const {
        ProviderOnboardingDraftRepository,
      } = require('../../src/infrastructure/persistence/provider/provider-onboarding-draft.repository');
      const repository: import('../../src/infrastructure/persistence/provider/provider-onboarding-draft.repository').ProviderOnboardingDraftRepository =
        app.get(ProviderOnboardingDraftRepository);
      const originalLoad = repository.loadRelations.bind(repository);
      const originalLock = repository.lockProfileForMutation.bind(repository);
      let announceLoaded!: () => void;
      let releaseSubmit!: () => void;
      let announceSecondLock!: () => void;
      const loaded = new Promise<void>((resolve) => {
        announceLoaded = resolve;
      });
      const released = new Promise<void>((resolve) => {
        releaseSubmit = resolve;
      });
      const secondLock = new Promise<void>((resolve) => {
        announceSecondLock = resolve;
      });
      let paused = false;
      let lockCount = 0;
      const lock = jest
        .spyOn(repository, 'lockProfileForMutation')
        .mockImplementation(async (...args) => {
          lockCount += 1;
          if (lockCount === 2) announceSecondLock();
          return originalLock(...args);
        });
      const load = jest.spyOn(repository, 'loadRelations').mockImplementation(async (...args) => {
        const result = await originalLoad(...args);
        if (args[1] && !paused) {
          paused = true;
          announceLoaded();
          await released;
        }
        return result;
      });
      try {
        const submit = postSubmit({ version: draft.body.version }).then((response) => response);
        await loaded;
        const edit = patchProfile({
          version: draft.body.version,
          bio: 'This edit must never replace a submitted snapshot.',
        }).then((response) => response);
        await secondLock;
        releaseSubmit();
        const [submitted, edited] = await Promise.all([submit, edit]);
        expect(submitted.status).toBe(200);
        expect(edited.status).toBe(409);
        const saved = await prisma.providerOnboardingSubmission.findFirst({
          where: { providerProfileId: PP },
        });
        const profile = await prisma.providerProfile.findUnique({ where: { id: PP } });
        expect(saved.reviewSnapshot.profile.bio).toBe(profile.bio);
        expect(saved.snapshot.bio).toBe(profile.bio);
        expect(profile.bio).toBe(draft.body.data.bio);
      } finally {
        releaseSubmit();
        load.mockRestore();
        lock.mockRestore();
      }
    });

    it('reads only public feedback, keeps the original snapshot, and captures a new revision on resubmit', async () => {
      await acceptCurrentTerms();
      const initial = await getReview();
      expect((await postSubmit({ version: initial.body.draftVersion })).status).toBe(200);
      const first = await prisma.providerOnboardingSubmission.findFirst({
        where: { providerProfileId: PP },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      });
      expect(first.reviewSnapshot).toMatchObject({
        schemaVersion: 1,
        providerProfileId: PP,
        profile: { displayName: 'Layla Mansour' },
        portfolio: [],
        availability: { intervals: [{ dayOfWeek: 0, startMinute: 540, endMinute: 1020 }] },
      });

      // The Admin HTTP decision itself has its own integration suite. Seed its
      // persisted outcome here so this fixture exercises the real Provider API.
      const feedback = {
        requestedAt: new Date().toISOString(),
        items: [
          {
            id: `${P}feedback`,
            taskId: 'PORTFOLIO',
            field: 'bio',
            reasonCode: 'MORE_DETAIL',
            providerMessage: 'Describe your services and relevant experience.',
          },
        ],
      };
      await prisma.$transaction([
        prisma.providerOnboardingSubmission.update({
          where: { id: first.id },
          data: {
            decision: 'RETURNED',
            decidedAt: new Date(),
            decisionNote: 'private reviewer note',
            reviewFeedback: { ...feedback, internalNote: 'private stored extension' },
          },
        }),
        prisma.providerProfile.update({
          where: { id: PP },
          data: {
            onboardingState: 'RETURNED',
            status: 'REJECTED',
          },
        }),
      ]);

      const [draft, hub, review] = await Promise.all([
        request(http).get('/v1/me/provider/onboarding/draft'),
        getHub(),
        getReview(),
      ]);
      for (const response of [draft, hub, review]) {
        expect(response.status).toBe(200);
        expect(response.body.reviewFeedback).toEqual(feedback);
        expect(JSON.stringify(response.body)).not.toMatch(
          /private reviewer note|private stored extension/,
        );
      }
      expect(hub.body.status).toBe('ACTION_REQUIRED');
      expect(hub.body.tasks).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'PORTFOLIO', status: 'AVAILABLE' })]),
      );

      const correctedBio =
        'I provide indoor and outdoor electrical services with five years of residential repair experience.';
      const corrected = await patchProfile({ version: draft.body.version, bio: correctedBio });
      expect(corrected.status).toBe(200);
      expect(corrected.body.reviewFeedback).toEqual(feedback);
      expect(corrected.body.state).toBe('RETURNED');
      expect((await getHub()).body.reviewFeedback).toEqual(feedback);
      const unchanged = await prisma.providerOnboardingSubmission.findUnique({
        where: { id: first.id },
      });
      expect(unchanged.reviewSnapshot).toEqual(first.reviewSnapshot);

      const ready = await getReview();
      expect(ready.body.canSubmit).toBe(true); // the empty gallery remains optional
      expect((await postSubmit({ version: ready.body.draftVersion })).status).toBe(200);
      const latest = await prisma.providerOnboardingSubmission.findFirst({
        where: { providerProfileId: PP },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      });
      expect(latest.id).not.toBe(first.id);
      expect(latest.reviewSnapshot.profile.bio).toBe(correctedBio);
      expect(latest.decision).toBeNull();
      for (const response of [
        await getHub(),
        await getReview(),
        await request(http).get('/v1/me/provider/onboarding/draft'),
      ]) {
        expect(response.status).toBe(200);
        expect(response.body.reviewFeedback).toBeNull();
      }
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
    });
  });

  describe('avatar writes preserve the current photo on failure (real Postgres)', () => {
    const oldKey = () => `avatars/${avatarOwnerRef}/old.png`;
    const newKey = () => `avatars/${avatarOwnerRef}/new.png`;

    async function prepareAvatar(): Promise<number> {
      await prisma.providerProfile.update({
        where: { id: PP },
        data: { profileImageUrl: avatarStorage.publicUrlForKey(oldKey()) },
      });
      await prisma.mediaAsset.createMany({
        data: [oldKey(), newKey()].map((storageKey, index) => ({
          ownerUserId: USER,
          visibility: 'PUBLIC',
          storageKey,
          declaredMimeType: 'image/png',
          sizeBytes: pngHead.byteLength,
          uploadCompletedAt: index === 0 ? new Date() : null,
          uploadExpiresAt: new Date(Date.now() + 3_600_000),
        })),
      });
      const draft = await request(http).get('/v1/me/provider/onboarding/draft');
      expect(draft.status).toBe(200);
      return draft.body.version as number;
    }

    async function expectUnchanged(version: number): Promise<void> {
      const [profile, draft, oldAsset, newAsset] = await Promise.all([
        prisma.providerProfile.findUnique({ where: { id: PP } }),
        prisma.providerOnboardingDraft.findUnique({ where: { providerProfileId: PP } }),
        prisma.mediaAsset.findUnique({ where: { storageKey: oldKey() } }),
        prisma.mediaAsset.findUnique({ where: { storageKey: newKey() } }),
      ]);
      expect(profile.profileImageUrl).toBe(avatarStorage.publicUrlForKey(oldKey()));
      expect(draft.version).toBe(version);
      expect(oldAsset.uploadCompletedAt).not.toBeNull();
      expect(oldAsset.retainUntil).toBeNull();
      expect(oldAsset.deletedAt).toBeNull();
      expect(newAsset.uploadCompletedAt).toBeNull();
    }

    const writeAvatar = (operation: 'finalize' | 'remove', version: number) =>
      request(http)
        .post(`/v1/me/provider/onboarding/avatar${operation === 'remove' ? '/remove' : ''}`)
        .send(operation === 'finalize' ? { key: newKey(), version } : { version });

    it.each(['finalize', 'remove'] as const)(
      'rejects stale %s without changing profile or ledger',
      async (operation) => {
        const version = await prepareAvatar();
        expect((await writeAvatar(operation, version + 1)).status).toBe(409);
        await expectUnchanged(version);
      },
    );

    it.each(['finalize', 'remove'] as const)(
      'rejects review-locked %s without changing profile or ledger',
      async (operation) => {
        const version = await prepareAvatar();
        await prisma.providerProfile.update({
          where: { id: PP },
          data: { onboardingState: 'SUBMITTED' },
        });
        expect((await writeAvatar(operation, version)).status).toBe(409);
        await expectUnchanged(version);
      },
    );

    it('leaves the current avatar and reservation untouched when storage cannot be read', async () => {
      const version = await prepareAvatar();
      avatarStorage.readObjectHead.mockRejectedValueOnce(new Error('fixture storage unavailable'));
      expect((await writeAvatar('finalize', version)).status).toBe(500);
      await expectUnchanged(version);
    });

    it.each(['expired', 'fenced'] as const)(
      'rejects an %s reservation without changing the current avatar',
      async (state) => {
        const version = await prepareAvatar();
        await prisma.mediaAsset.update({
          where: { storageKey: newKey() },
          data:
            state === 'expired' ? { uploadExpiresAt: new Date(0) } : { retainUntil: new Date() },
        });
        const response = await writeAvatar('finalize', version);
        expect(response.status).toBe(400);
        await expectUnchanged(version);
      },
    );

    it.each(['finalize', 'remove'] as const)(
      'rolls back profile, version and ledger if retirement fails during %s',
      async (operation) => {
        const version = await prepareAvatar();
        const retire = avatarLedger.retire.bind(avatarLedger);
        const failure = jest
          .spyOn(avatarLedger, 'retire')
          .mockImplementationOnce(async (input, now, tx) => {
            // Fail AFTER a real UPDATE, so this test proves rollback, not merely
            // that validation rejected the operation before any data was written.
            await retire(input, now, tx);
            throw new Error('fixture retirement persistence failed');
          });
        try {
          expect((await writeAvatar(operation, version)).status).toBe(500);
          await expectUnchanged(version);
        } finally {
          failure.mockRestore();
        }
      },
    );

    it('commits replacement once and accepts a retry carrying the old version', async () => {
      const version = await prepareAvatar();
      const first = await writeAvatar('finalize', version);
      expect(first.status).toBe(200);
      expect(first.body.data.profileImageUrl).toBe(avatarStorage.publicUrlForKey(newKey()));
      const oldAsset = await prisma.mediaAsset.findUnique({ where: { storageKey: oldKey() } });
      const newAsset = await prisma.mediaAsset.findUnique({ where: { storageKey: newKey() } });
      expect(oldAsset.retainUntil).not.toBeNull();
      expect(newAsset.uploadCompletedAt).not.toBeNull();
      expect(newAsset.retainUntil).toBeNull();
      const retry = await writeAvatar('finalize', version);
      expect(retry.status).toBe(200);
      expect(retry.body.version).toBe(first.body.version);
    });
  });

  describe('durable technical step recovery', () => {
    const HOURS = {
      availability: [{ dayOfWeek: 1, startMinute: 600, endMinute: 1200 }],
      timezone: 'Asia/Damascus',
    };
    const BIO = 'An experienced electrician providing careful repairs and installation.';
    const draft = () => request(http).get('/v1/me/provider/onboarding/draft');
    const defer = (body: Record<string, unknown>) =>
      request(http).post('/v1/me/provider/onboarding/deferred-steps').send(body);
    const report = (
      route: string,
      taskId: DeferredOnboardingTask,
      extra: Record<string, unknown> = {},
    ) =>
      request(http)
        .post('/v1/technical/incidents/report')
        .send({
          source: 'FRONTEND',
          code: 'DEPENDENCY_UNAVAILABLE',
          route,
          onboardingStep: taskId,
          statusCode: 503,
          ...extra,
        });
    let evidenceNumber = 0;

    /** The fault is injected at the service boundary; routing, guards, error
     * filter, incident persistence, deferral and submission are real. */
    async function observedFailure(step: 'AVAILABILITY' | 'PROFILE') {
      const taskId = step === 'AVAILABILITY' ? 'WORKING_HOURS' : 'PUBLIC_PROFILE';
      const route = `/v1/me/provider/onboarding/steps/${step}`;
      const requestId = `${P}failure-${++evidenceNumber}`;
      const current = await draft();
      const fault = jest
        .spyOn(wizard, 'patchStep')
        .mockRejectedValueOnce(
          new AppError('DEPENDENCY_UNAVAILABLE', 'Temporary save service fault.', 503),
        );
      try {
        expect(
          (
            await request(http)
              .patch(route)
              .set('x-request-id', requestId)
              .send({ version: current.body.version })
          ).status,
        ).toBe(503);
      } finally {
        fault.mockRestore();
      }
      // A filter must not delay the original response on telemetry persistence.
      // Observe its eventual record before exercising the next command.
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const occurrence = await prisma.technicalIncidentOccurrence.findFirst({
          where: { actorUserId: USER, requestId, source: 'SERVER' },
        });
        if (occurrence) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const recorded = await report(route, taskId, { requestId });
      expect(recorded.status).toBe(202);
      expect(
        await prisma.technicalIncidentOccurrence.count({ where: { actorUserId: USER, requestId } }),
      ).toBe(1);
      return { taskId, incidentId: recorded.body.id, version: current.body.version };
    }

    it('records real HTTP503 proof, retains unapplied hours across reads and admits review without completion or work access', async () => {
      await prisma.providerAvailabilityInterval.deleteMany({ where: { providerProfileId: PP } });
      await acceptCurrentTerms();
      const proof = await observedFailure('AVAILABILITY');
      const response = await defer({ ...proof, pendingData: HOURS });
      expect(response.status).toBe(200);
      expect(response.body.version).toBe(proof.version + 1);
      expect(response.body.deferredSteps).toEqual([
        expect.objectContaining({
          taskId: 'WORKING_HOURS',
          incidentId: proof.incidentId,
          pendingData: HOURS,
        }),
      ]);
      expect(response.body.data.availability).toEqual([]);
      expect(response.body.complete).toBe(false);
      expect(response.body.missing).toContainEqual({ field: 'availability', code: 'REQUIRED' });
      expect((await draft()).body.deferredSteps).toEqual(response.body.deferredSteps);
      const hub = await getHub();
      expect(hub.body.tasks).toContainEqual(
        expect.objectContaining({ id: 'WORKING_HOURS', status: 'AVAILABLE' }),
      );
      expect(hub.body.tasks).toContainEqual(
        expect.objectContaining({ id: 'REVIEW_SUBMISSION', status: 'AVAILABLE' }),
      );
      expect(hub.body.nextAction).toEqual({ kind: 'SUBMIT' });
      expect((await getReview()).body.canSubmit).toBe(true);
      const submitted = await postSubmit({ version: response.body.version });
      expect(submitted.status).toBe(200);
      expect(submitted.body.state).toBe('DOCUMENTS_REQUIRED');
      expect(submitted.body.deferredSteps).toHaveLength(1);
      const profile = await prisma.providerProfile.findUniqueOrThrow({ where: { id: PP } });
      expect(profile).toMatchObject({
        status: 'PENDING_REVIEW',
        verified: false,
        verificationState: 'UNVERIFIED',
      });
      expect(await prisma.providerWorkAccessGrant.count({ where: { providerProfileId: PP } })).toBe(
        0,
      );
      const snapshot = await prisma.providerOnboardingSubmission.findFirst({
        where: { providerProfileId: PP },
      });
      expect(snapshot.reviewSnapshot.deferredSteps).toEqual([
        expect.objectContaining({ taskId: 'WORKING_HOURS', incidentId: proof.incidentId }),
      ]);
      expect(snapshot.reviewSnapshot.deferredSteps[0]).not.toHaveProperty('pendingData');
      expect((await incidents.detail(proof.incidentId)).priority).toBe('CRITICAL');
      expect(JSON.stringify(await incidents.detail(proof.incidentId))).not.toContain('startMinute');
    });

    it('keeps legal consent and verified contact as submission requirements during a technical deferral', async () => {
      await prisma.providerAvailabilityInterval.deleteMany({ where: { providerProfileId: PP } });
      const proof = await observedFailure('AVAILABILITY');
      const saved = await defer({ ...proof, pendingData: HOURS });
      expect(saved.status).toBe(200);
      expect((await getReview()).body.canSubmit).toBe(false);
      expect((await postSubmit({ version: saved.body.version })).status).toBe(422);
      await acceptCurrentTerms();
      await prisma.user.update({ where: { id: USER }, data: { emailVerifiedAt: null } });
      try {
        expect((await getReview()).body.canSubmit).toBe(false);
        expect((await postSubmit({ version: saved.body.version })).status).toBe(422);
      } finally {
        await prisma.user.update({ where: { id: USER }, data: { emailVerifiedAt: new Date() } });
      }
    });

    it('rejects forged required-step proof, cross-step proof and invalid pending values without advancing the version', async () => {
      const original = await draft();
      const claimed = await report(
        '/v1/me/provider/onboarding/steps/AVAILABILITY',
        'WORKING_HOURS',
      );
      expect(claimed.status).toBe(202);
      const denied = await defer({
        taskId: 'WORKING_HOURS',
        incidentId: claimed.body.id,
        version: original.body.version,
        pendingData: HOURS,
      });
      expect(denied.status).toBe(400);
      expect(denied.body.error.code).toBe('ONBOARDING_TECHNICAL_FAILURE_REQUIRED');
      const proof = await observedFailure('PROFILE');
      expect((await defer({ ...proof, taskId: 'WORKING_HOURS', pendingData: HOURS })).status).toBe(
        400,
      );
      expect((await defer({ ...proof, pendingData: { bio: 'invalid' } })).status).toBe(422);
      expect(
        (await defer({ ...proof, pendingData: { bio: BIO, acceptedConsentVersion: 'forged' } }))
          .status,
      ).toBe(422);
      expect((await draft()).body.version).toBe(original.body.version);
      expect(
        await prisma.providerOnboardingDeferral.count({ where: { providerProfileId: PP } }),
      ).toBe(0);
    });

    it('refuses another provider evidence and an expired occurrence', async () => {
      const other = `${P}other`;
      await prisma.user.upsert({
        where: { id: other },
        create: {
          id: other,
          email: `${other}@test.invalid`,
          firstName: 'Other',
          lastName: 'Provider',
        },
        update: {},
      });
      const foreign = await incidents.record({
        source: 'SERVER',
        actorUserId: other,
        route: '/v1/me/provider/onboarding/steps/AVAILABILITY',
        code: 'DEPENDENCY_UNAVAILABLE',
        statusCode: 503,
        onboardingStep: 'WORKING_HOURS',
      });
      const current = await draft();
      expect(
        (
          await defer({
            taskId: 'WORKING_HOURS',
            incidentId: foreign.id,
            version: current.body.version,
            pendingData: HOURS,
          })
        ).status,
      ).toBe(400);
      const proof = await observedFailure('AVAILABILITY');
      await prisma.technicalIncidentOccurrence.updateMany({
        where: { actorUserId: USER, incidentId: proof.incidentId },
        data: { createdAt: new Date(Date.now() - 86_400_001) },
      });
      expect((await defer({ ...proof, pendingData: HOURS })).status).toBe(400);
    });

    it('preserves optimistic concurrency and only resolves hours after a successful validated save', async () => {
      await prisma.providerAvailabilityInterval.deleteMany({ where: { providerProfileId: PP } });
      const proof = await observedFailure('AVAILABILITY');
      const retained = await defer({ ...proof, pendingData: HOURS });
      expect(retained.status).toBe(200);
      expect(
        (
          await defer({
            ...proof,
            pendingData: {
              ...HOURS,
              availability: [{ dayOfWeek: 2, startMinute: 600, endMinute: 1200 }],
            },
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(http)
            .patch('/v1/me/provider/onboarding/steps/AVAILABILITY')
            .send({
              version: retained.body.version,
              availability: [{ dayOfWeek: 0, startMinute: 600, endMinute: 500 }],
            })
        ).status,
      ).toBe(422);
      expect((await draft()).body.deferredSteps).toHaveLength(1);
      const fixed = await request(http)
        .patch('/v1/me/provider/onboarding/steps/AVAILABILITY')
        .send({ version: retained.body.version, ...HOURS });
      expect(fixed.status).toBe(200);
      expect(fixed.body.deferredSteps).toEqual([]);
      expect(fixed.body.data.availability).toEqual(
        HOURS.availability.map((interval) => expect.objectContaining(interval)),
      );
      const reminder = await prisma.providerOnboardingDeferral.findFirst({
        where: { providerProfileId: PP },
      });
      expect(reminder.resolvedAt).toBeInstanceOf(Date);
      expect(reminder.pendingData).toBeNull();
    });

    it('retains the corrected bio until it saves and never applies it silently at submission', async () => {
      await makeComplete({ bio: 'short' });
      await acceptCurrentTerms();
      const proof = await observedFailure('PROFILE');
      const retained = await defer({ ...proof, pendingData: { bio: BIO } });
      expect(retained.status).toBe(200);
      expect(retained.body.data.bio).toBe('short');
      expect((await getReview()).body.canSubmit).toBe(true);
      expect((await postSubmit({ version: retained.body.version })).status).toBe(200);
      expect(
        (await defer({ ...proof, pendingData: { bio: BIO }, version: retained.body.version }))
          .status,
      ).toBe(409);
      expect((await prisma.providerProfile.findUniqueOrThrow({ where: { id: PP } })).bio).toBe(
        'short',
      );
      await postWithdraw();
      const latest = await draft();
      expect((await patchProfile({ version: latest.body.version, bio: BIO })).status).toBe(200);
      expect((await draft()).body.deferredSteps).toEqual([]);
    });

    it('allows the optional photo outage but cannot complete a reminder without a real saved photo', async () => {
      const current = await draft();
      const recorded = await report('/v1/media/presigned-url', 'PORTFOLIO');
      const saved = await defer({
        taskId: 'PORTFOLIO',
        incidentId: recorded.body.id,
        version: current.body.version,
      });
      expect(saved.status).toBe(200);
      expect(saved.body.deferredSteps[0].pendingData).toBeNull();
      expect(
        (await request(http).post('/v1/me/provider/onboarding/deferred-steps/portfolio/complete'))
          .status,
      ).toBe(409);
      expect((await draft()).body.deferredSteps).toHaveLength(1);
      await acceptCurrentTerms();
      expect((await postSubmit({ version: saved.body.version })).status).toBe(200);
    });

    it('clears only an owned reminder after a newly completed photo, not an old or incomplete reservation', async () => {
      const current = await draft();
      const recorded = await report('/v1/media/presigned-url', 'PORTFOLIO');
      const saved = await defer({
        taskId: 'PORTFOLIO',
        incidentId: recorded.body.id,
        version: current.body.version,
      });
      expect(saved.status).toBe(200);
      const asset = await prisma.mediaAsset.create({
        data: {
          visibility: 'PUBLIC',
          storageKey: `portfolio/${P}photo.jpg`,
          declaredMimeType: 'image/jpeg',
          sizeBytes: 12,
          ownerUserId: USER,
        },
      });
      const item = await prisma.providerPortfolioItem.create({
        data: { providerProfileId: PP, mediaAssetId: asset.id, createdAt: new Date(0) },
      });
      const complete = () =>
        request(http).post('/v1/me/provider/onboarding/deferred-steps/portfolio/complete');
      expect((await complete()).status).toBe(409);
      await prisma.mediaAsset.update({
        where: { id: asset.id },
        data: { uploadCompletedAt: new Date() },
      });
      expect((await complete()).status).toBe(409);
      await prisma.providerPortfolioItem.update({
        where: { id: item.id },
        data: { createdAt: new Date() },
      });
      const done = await complete();
      expect(done.status).toBe(200);
      expect(done.body.deferredSteps).toEqual([]);
      expect(done.body.version).toBe(saved.body.version + 1);
      // A repeated finish does not advance the version again or create a photo.
      expect((await complete()).body.version).toBe(done.body.version);
      expect(await prisma.providerPortfolioItem.count({ where: { providerProfileId: PP } })).toBe(
        1,
      );
    });

    it('serializes competing deferrals with the same version into one durable reminder', async () => {
      const proof = await observedFailure('AVAILABILITY');
      const results = await Promise.all([
        defer({ ...proof, pendingData: HOURS }),
        defer({ ...proof, pendingData: HOURS }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 200]);
      expect(
        await prisma.providerOnboardingDeferral.count({ where: { providerProfileId: PP } }),
      ).toBe(1);
      expect((await draft()).body.version).toBe(proof.version + 1);
    });

    it('merges repeated public-field failures and clears only fields covered by a successful write', async () => {
      await makeComplete({ bio: null, additionalInformation: 'Previously saved note' });
      const proof = await observedFailure('PROFILE');
      const first = await defer({ ...proof, pendingData: { bio: BIO } });
      expect(first.status).toBe(200);
      const second = await defer({
        ...proof,
        version: first.body.version,
        pendingData: { additionalInformation: 'Call before arrival' },
      });
      expect(second.status).toBe(200);
      expect(second.body.deferredSteps[0].pendingData).toEqual({
        bio: BIO,
        additionalInformation: 'Call before arrival',
      });
      const bio = await patchProfile({ version: second.body.version, bio: BIO });
      expect(bio.status).toBe(200);
      expect(bio.body.deferredSteps[0].pendingData).toEqual({
        additionalInformation: 'Call before arrival',
      });
      expect(bio.body.data.additionalInformation).toBe('Previously saved note');
      const note = await patchProfile({
        version: bio.body.version,
        additionalInformation: 'Call before arrival',
      });
      expect(note.status).toBe(200);
      expect(note.body.deferredSteps).toEqual([]);
    });

    it('the admin mutation read waits for the profile writer and observes its newly committed required deferral', async () => {
      const proof = await observedFailure('AVAILABILITY');
      const {
        ProviderProfileRepository,
      } = require('../../src/infrastructure/persistence/bids/provider-profile.repository');
      const repository: import('../../src/infrastructure/persistence/bids/provider-profile.repository').ProviderProfileRepository =
        app.get(ProviderProfileRepository);
      let release!: () => void;
      let ready!: () => void;
      const locked = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const write = prisma.$transaction(
        async (tx: import('@homeservicemarketplace/database').PrismaTx) => {
          await tx.$queryRaw`SELECT "id" FROM "ProviderProfile" WHERE "id" = ${PP} FOR UPDATE`;
          await tx.providerOnboardingDeferral.create({
            data: {
              providerProfileId: PP,
              taskId: 'WORKING_HOURS',
              incidentId: proof.incidentId,
              pendingData: HOURS,
            },
          });
          ready();
          await hold;
        },
      );
      await locked;
      let completed = false;
      const read = prisma.$transaction(
        async (tx: import('@homeservicemarketplace/database').PrismaTx) => {
          const row = await repository.findByIdForAdmin(PP, tx, { lockForMutation: true });
          completed = true;
          return row;
        },
      );
      try {
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(completed).toBe(false);
      } finally {
        release();
      }
      await write;
      expect((await read)?.onboardingDeferrals).toContainEqual(
        expect.objectContaining({ taskId: 'WORKING_HOURS' }),
      );
    });

    it('does not expose new mutations to a missing session or suspended provider', async () => {
      currentUser = null;
      expect(
        (await defer({ taskId: 'PORTFOLIO', incidentId: 'anything', version: 1 })).status,
      ).toBe(403);
      currentUser = { id: USER };
      await prisma.providerProfile.update({
        where: { id: PP },
        data: { standingState: 'SUSPENDED' },
      });
      expect(
        (await defer({ taskId: 'PORTFOLIO', incidentId: 'anything', version: 1 })).status,
      ).toBe(403);
    });
  });

  describe('what reaches the wire', () => {
    it('carries codes, never prose — the client owns the sentence', async () => {
      await makeComplete({ bio: null });
      const raw = JSON.stringify((await getReview()).body);
      expect(raw).not.toMatch(/please /i);
      expect(raw).not.toMatch(/you must/i);
    });
  });
});
