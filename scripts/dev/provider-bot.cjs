'use strict';
// Explicit local fixture only. No package install, seed, migration or app startup calls it.
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { readApiEnvironment, validatedApiPort } = require('./api-endpoint.cjs');
const { ROOT } = require('../runtime/toolchain.cjs');
const { join } = require('node:path');

const EMAIL = 'bot@bot.com';
const USER_ID = 'clocalproviderfixture0001';
const MARKER = 'Local Bot fixture. Simulated review and verification only.';
const HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

class FixtureError extends Error {}

function assertLocal(env) {
  const local =
    ['development', 'test'].includes(env.NODE_ENV) &&
    ['dev', 'test'].includes(env.APP_ENV ?? 'dev') &&
    !env.RAILWAY_ENVIRONMENT &&
    !env.VERCEL &&
    !env.RENDER;
  const url = URL.canParse(env.DATABASE_URL) && new URL(env.DATABASE_URL);
  // Reject alternate hosts, socket overrides, multi-host and ambiguous DSNs.
  if (
    !local ||
    !url ||
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !HOSTS.has(url.hostname) ||
    url.hash ||
    !/^\/[a-zA-Z0-9_-]+$/u.test(url.pathname) ||
    /prod|staging/iu.test(url.pathname) ||
    /[\s\\]/u.test(env.DATABASE_URL) ||
    [...url.searchParams].some(([key, value]) => key !== 'schema' || value !== 'public')
  ) {
    throw new FixtureError(
      'Bot requires a local development/test PostgreSQL database on loopback.',
    );
  }
  if (
    (!HOSTS.has(env.SMTP_HOST) && env.SMTP_HOST !== '::1') ||
    Number(env.SMTP_PORT ?? 1025) !== 1025
  ) {
    throw new FixtureError(
      'Use local Mailpit (SMTP_HOST=localhost, SMTP_PORT=1025) for this test email.',
    );
  }
  if (!env.JWT_ACCESS_SECRET) throw new FixtureError('Set the local API JWT_ACCESS_SECRET first.');
}

async function passwordFromTerminal() {
  const provided = process.env.BOT_TEST_PASSWORD;
  delete process.env.BOT_TEST_PASSWORD;
  if (provided !== undefined) return provided;
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new FixtureError(
      'Use an interactive terminal or supply BOT_TEST_PASSWORD in the process environment.',
    );
  const prompt = createInterface({
    input: process.stdin,
    output: new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
    terminal: true,
    historySize: 0,
  });
  const abort = new AbortController();
  prompt.once('SIGINT', () => abort.abort());
  try {
    process.stdout.write('Choose the local Bot password (hidden): ');
    return await prompt.question('', { signal: abort.signal });
  } finally {
    prompt.close();
    process.stdout.write('\n');
  }
}

function schedule() {
  return [0, 1, 2, 3, 4].map((dayOfWeek) => ({
    dayOfWeek,
    startMinute: 8 * 60,
    endMinute: 20 * 60,
    timezone: 'Asia/Damascus',
  }));
}

function assertOwnFixture(user) {
  if (
    user &&
    (user.id !== USER_ID ||
      user.email !== EMAIL ||
      user.providerProfile?.reviewNotes !== MARKER ||
      user.deletedAt)
  ) {
    throw new FixtureError(
      'Bot conflicts with an existing user. No credentials or records were changed.',
    );
  }
}

async function loadProfileInputs(tx, now) {
  const { ADMIN_SETTINGS_SCHEMA } = require('../../packages/contracts/dist');
  const {
    readAnnualPlan,
  } = require('../../apps/api/dist/modules/annual-plans/annual-plan-resolver');
  const {
    resolveRequirements,
  } = require('../../apps/api/dist/modules/provider/verification/policy/requirement-resolver');
  const {
    evaluateOnboarding,
  } = require('../../apps/api/dist/modules/provider/onboarding/provider-onboarding.policy');
  const {
    CURRENT_ONBOARDING_POLICY_VERSION,
    CONSENT_VERSION_KEY,
  } = require('../../apps/api/dist/modules/provider/onboarding/provider-onboarding-wizard.service');
  const {
    RADIUS_MAX_SETTING,
  } = require('../../apps/api/dist/modules/provider/onboarding/service-area/radius-policy');
  const setting = async (key) =>
    (await tx.platformSetting.findUnique({ where: { key } }))?.value ??
    ADMIN_SETTINGS_SCHEMA.find((item) => item.key === key)?.default;

  const city = await tx.city.findFirst({
    where: { id: 'geonames-170063', countryCode: 'SY', isActive: true },
  });
  const category = await tx.serviceCategory.findFirst({
    where: { slug: 'electrical', isLeaf: true, isActive: true, deletedAt: null },
  });
  const roles = await tx.role.findMany({
    where: { name: { in: ['customer', 'provider'] }, deletedAt: null },
  });
  const policies = await tx.verificationRequirementPolicy.findMany();
  if (
    city?.latitude == null ||
    city.longitude == null ||
    !category ||
    roles.length !== 2 ||
    !policies.some((p) => p.version === '2026.08-dev-default-v1')
  )
    throw new FixtureError(
      'Use a migrated, development-seeded database with Aleppo, electrical and the dev verification policy.',
    );
  const subjectScope = {
    countryCode: city.countryCode,
    providerType: 'INDIVIDUAL',
    categoryIds: [category.id],
  };
  const resolved = resolveRequirements({
    ...subjectScope,
    country: city.countryCode,
    at: now,
    policies,
  });
  if (resolved.requirements.length !== 1 || resolved.requirements[0].kind !== 'INDIVIDUAL_IDENTITY')
    throw new FixtureError('This fixture supports the single identity test policy only.');

  const plan = await readAnnualPlan(tx, 'basic');
  const maxKm = await setting(RADIUS_MAX_SETTING);
  const fields = {
    displayName: 'Bot',
    headline: 'كهربائي',
    bio: 'كهربائي في حلب، أقدّم خدمات صيانة الإنارة وتركيب المفاتيح والمقابس وفحص الأعطال المنزلية. هذا ملف تجريبي.',
    providerType: subjectScope.providerType,
    yearsOfExperience: 6,
    // Fictional business contact only. Never assign a sign-in number or assert possession.
    phoneNumber: '+12025550139',
    serviceAreaCity: city.labelEn,
    serviceAreaCountry: 'Syria',
    serviceAreaRadiusKm: Math.min(maxKm, plan.maxRadiusKm ?? maxKm),
    acceptedConsentVersion: await setting(CONSENT_VERSION_KEY),
  };
  const intervals = schedule();
  const candidate = {
    ...fields,
    emailVerified: true,
    contactVerified: true,
    serviceCategoryCount: 1,
    leafSpecialtyCount: 1,
    availabilityIntervalCount: intervals.length,
  };
  if (evaluateOnboarding(candidate).length)
    throw new FixtureError('The fixture fails provider completeness checks.');

  return {
    roles,
    city,
    category,
    fields,
    intervals,
    plan,
    candidate,
    policyVersion: CURRENT_ONBOARDING_POLICY_VERSION,
    verification: { resolved, subjectScope },
  };
}

async function createProvider(
  tx,
  { roles, city, category, fields, intervals, plan },
  passwordHash,
  avatarUrl,
  now,
) {
  const {
    reviewData,
  } = require('../../apps/api/dist/modules/provider/categories/specialty-workflow');
  await tx.user.create({
    data: {
      id: USER_ID,
      email: EMAIL,
      firstName: 'Bot',
      lastName: '',
      emailVerifiedAt: now,
      passwordHash,
      status: 'ACTIVE',
      userRoles: { create: roles.map(({ id }) => ({ roleId: id })) },
      userProfile: { create: { avatarUrl, bio: fields.bio, city: city.labelEn } },
    },
  });
  const profile = await tx.providerProfile.create({
    data: {
      ...fields,
      userId: USER_ID,
      initials: 'BO',
      avatarUrl,
      profileImageUrl: avatarUrl,
      serviceAreaCityId: city.id,
      serviceAreaCityKey: city.cityKey,
      serviceAreaCountryCode: city.countryCode,
      serviceAreaLat: city.latitude,
      serviceAreaLng: city.longitude,
      serviceAreas: { create: { cityId: city.id } },
      transportMode: 'MOTORCYCLE',
      transportModes: ['MOTORCYCLE'],
      consentAcceptedAt: now,
      availability: 'ONLINE',
      availabilityIntervals: { create: intervals },
      status: 'ACTIVE',
      onboardingState: 'ACCEPTED',
      verificationState: 'VERIFIED',
      verified: true,
      standingState: 'GOOD',
      subscriptionTier: 'BASIC',
      lifecycleSource: 'NATIVE',
      lifecycleSyncedAt: now,
      submittedForReviewAt: now,
      reviewedAt: now,
      reviewNotes: MARKER,
      primaryServiceCategoryId: category.id,
      serviceCategories: { create: { serviceCategoryId: category.id } },
      categoryApplications: {
        create: {
          serviceCategoryId: category.id,
          status: 'APPROVED',
          specialtyReview: {
            create: {
              ...reviewData(plan),
              reviewedAt: now,
            },
          },
        },
      },
    },
  });
  return profile.id;
}

async function recordVerification(tx, providerProfileId, requirementsSnapshot, media, now) {
  const { resolved, subjectScope } = requirementsSnapshot;
  const policyVersion = resolved.policyVersion;
  await tx.verificationCase.create({
    data: {
      id: media.caseId,
      providerProfileId,
      state: 'VERIFIED',
      policyVersion,
      country: subjectScope.countryCode,
      providerType: subjectScope.providerType,
      requirementsSnapshot: { ...resolved, subjectScope },
      submittedAt: now,
      decidedAt: now,
      reviewerNotes: MARKER,
      decisions: {
        create: {
          fromState: 'IN_REVIEW',
          toState: 'VERIFIED',
          outcome: 'APPROVED',
          reasonCode: 'DOCUMENTS_COMPLETE_AND_LEGIBLE',
          policyVersion,
          metadata: { fixture: MARKER },
        },
      },
      grants: {
        create: { providerProfileId, source: 'VERIFIED_DOCUMENTS', reason: MARKER, grantedAt: now },
      },
    },
  });
  await tx.mediaAsset.createMany({
    data: media.assets.map((asset) => ({
      ...asset,
      ownerUserId: USER_ID,
      uploadCompletedAt: now,
    })),
  });
  await tx.verificationDocument.create({
    data: {
      caseId: media.caseId,
      kind: 'INDIVIDUAL_IDENTITY',
      mediaAssetId: media.identityId,
      uploadedByUserId: USER_ID,
    },
  });
}

async function createFixture(tx, { passwordHash, media, now }) {
  const { CURRENT_PUBLICATION_ACK_VERSION } = require('../../packages/contracts/dist');
  const {
    readProviderReviewSnapshot,
  } = require('../../apps/api/dist/modules/provider/onboarding/review/provider-review-snapshot');
  const inputs = await loadProfileInputs(tx, now);
  const providerProfileId = await createProvider(tx, inputs, passwordHash, media.avatarUrl, now);
  await recordVerification(tx, providerProfileId, inputs.verification, media, now);
  // An existing gallery may exceed a later plan limit. Exercise that real state
  // without changing Basic or giving the next upload any special treatment.
  await tx.providerPortfolioItem.createMany({
    data: media.galleryIds.map((mediaAssetId, position) => ({
      providerProfileId,
      mediaAssetId,
      serviceCategoryId: inputs.category.id,
      position,
      moderationState: 'APPROVED',
      moderatedAt: now,
      publicationRightAckAt: now,
      publicationRightAckText: CURRENT_PUBLICATION_ACK_VERSION,
    })),
  });
  const reviewSnapshot = await readProviderReviewSnapshot(tx, providerProfileId);
  await tx.providerOnboardingSubmission.create({
    data: {
      providerProfileId,
      policyVersion: inputs.policyVersion,
      snapshot: inputs.candidate,
      reviewSnapshot,
      submittedByUserId: USER_ID,
      decision: 'ACCEPTED',
      decisionNote: MARKER,
      decidedAt: now,
    },
  });
  const {
    ProviderCapabilityService,
  } = require('../../apps/api/dist/modules/provider/capability/provider-capability.service');
  const capabilities = await new ProviderCapabilityService({ client: tx }, { get: () => true }).for(
    USER_ID,
  );
  if (!['VIEW_MARKETPLACE', 'SUBMIT_BID'].every((name) => capabilities.allowed.includes(name)))
    throw new FixtureError('The provider is not eligible for requests.');
  return {
    radius: inputs.fields.serviceAreaRadiusKm,
    limit: inputs.plan.maxPortfolioItems,
    delay: inputs.plan.mapDelayMinutes,
  };
}

async function fixtureExists(db) {
  const existing = await db.user.findFirst({
    where: { OR: [{ email: { equals: EMAIL, mode: 'insensitive' } }, { id: USER_ID }] },
    select: {
      id: true,
      email: true,
      deletedAt: true,
      providerProfile: { select: { reviewNotes: true } },
    },
  });
  assertOwnFixture(existing);
  return Boolean(existing);
}

async function run(db, values) {
  if (await fixtureExists(db)) {
    console.log('Bot already exists. Existing profile, media and password left unchanged.');
    return;
  }
  const password = await passwordFromTerminal();
  if (password.length < 12 || password.length > 128 || !password.trim())
    throw new FixtureError('Choose a password with 12–128 characters.');
  const {
    PasswordService,
  } = require('../../apps/api/dist/modules/iam/authentication/services/password.service');
  const passwordHash = await new PasswordService().hash(password);
  const { prepareMedia } = require('./provider-bot-media.cjs');
  const media = await prepareMedia(USER_ID, values);
  let result;
  try {
    result = await db.$transaction(
      (tx) => createFixture(tx, { passwordHash, media, now: new Date() }),
      { timeout: 15000 },
    );
  } catch (error) {
    // A lost commit acknowledgement must never remove committed files.
    const committed = await db.mediaAsset.count({
      where: { id: { in: media.assets.map((a) => a.id) } },
    });
    if (!committed) await media.cleanup();
    throw error;
  }
  console.log(
    `Created local Bot • Aleppo • electrical • free • ${result.radius} km • ${result.delay} min feed delay.`,
  );
  console.log(
    `6 pre-existing photos. New uploads follow your configured limits. Plan maximum (${result.limit}). Verification is simulated.`,
  );
}

async function main() {
  if (process.argv.length > 2)
    throw new FixtureError('Run node scripts/dev/provider-bot.cjs without arguments.');
  const values = await readApiEnvironment(ROOT);
  assertLocal(values);
  process.chdir(join(ROOT, 'apps', 'api'));
  const { PrismaClient } = require('../../packages/database/generated/prisma');
  const db = new PrismaClient({ datasourceUrl: values.DATABASE_URL });
  try {
    await run(db, {
      ...values,
      PUBLIC_API_URL: `http://localhost:${validatedApiPort(values.PORT)}`,
    });
    const row = await db.platformSetting.findUnique({ where: { key: 'auth.otpChannel' } });
    if (row?.value !== 'email')
      console.log(
        'Email login is off. An eligible local admin can select email in /admin/settings for all users. No login policy was changed.',
      );
    console.log(
      'With email sign-in enabled, use bot@bot.com, your chosen password and the OTP in http://localhost:8025.',
    );
  } finally {
    await db.$disconnect();
  }
}

module.exports = { assertLocal, fixtureExists, schedule, USER_ID, EMAIL, MARKER };
if (require.main === module) {
  main().catch((error) => {
    // Driver errors may contain the DSN or credential-bearing query values.
    const code = /^P\d{4}$/u.test(error.code) ? ` (${error.code})` : '';
    console.error(
      error instanceof FixtureError
        ? error.message
        : `Bot setup failed${code}. Check the local API build, database migrations, development seed and media storage.`,
    );
    process.exitCode = 1;
  });
}
