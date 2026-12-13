// R27 — measurement fixtures created through the real API.
//
// Accounts register and verify by OTP, seekers post requests, providers bid
// and seekers accept, each through its guarded endpoint. Direct fixture writes
// cover admin approval, work-access grants, and synthetic SYSTEM messages for
// the completing provider. No booking or payment is written directly.

import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

import { api, expectStatus, newJar, otpFor } from './http.mjs';

const tag = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

// K02 — R27 measures a baseline build (develop before K02) and the
// candidate with the SAME harness, so the API generation is detected, not
// assumed: a K02 API publishes GET /v1/legal/documents (signup must name the
// exact versions; bids are decimal amounts), a pre-K02 API answers 404 (signup
// has no consent field; bids are the integer `amount`). Any other answer
// fails loudly.
let generation;
// Currency belongs to the request. Older K02 runtimes omitted this field and
// used SAR; the candidate publishes its recorded market currency. Pre-K02
// fixtures retain their currency-free integer payload and ignore this map.
const requestCurrencies = new Map();
async function apiGeneration(jar) {
  if (generation) return generation;
  const result = await api(jar, '/v1/legal/documents');
  if (result.status === 404) {
    generation = { k02: false, legalAcceptance: null };
    return generation;
  }
  const docs = expectStatus(result, [200], 'legal documents').body;
  const v = (kind) => docs.documents.find((d) => d.kind === kind).version;
  generation = {
    k02: true,
    legalAcceptance: {
      termsVersion: v('TERMS_OF_SERVICE'),
      privacyVersion: v('PRIVACY_NOTICE'),
      locale: 'en',
    },
  };
  return generation;
}

async function verifiedAccount(role) {
  const jar = newJar();
  const email = `r27-${role}-${tag()}@perf.local`;
  const password = `R27-${randomUUID()}-Aa1!`;
  const registered = expectStatus(
    await api(jar, '/v1/auth/register', {
      method: 'POST',
      body: {
        email,
        password,
        firstName: 'Perf',
        lastName: role,
        ...((await apiGeneration(jar)).legalAcceptance
          ? { legalAcceptance: generation.legalAcceptance }
          : {}),
      },
    }),
    [200, 201, 202],
    `${role} register`,
  );
  expectStatus(
    await api(jar, '/v1/auth/verify-otp', {
      method: 'POST',
      body: { challengeId: registered.body.challengeId, code: await otpFor(email) },
    }),
    200,
    `${role} verify-otp`,
  );
  return { email, jar };
}

export async function registerSeeker() {
  const account = await verifiedAccount('seeker');
  const address = expectStatus(
    await api(account.jar, '/v1/me/addresses', {
      method: 'POST',
      body: {
        label: 'Home',
        type: 'HOME',
        line1: '12 Measurement Street',
        city: 'Aleppo',
        country: 'Syria',
        isDefault: true,
      },
    }),
    [200, 201],
    'seeker address',
  );
  return { ...account, addressId: address.body.id };
}

export async function leafCategoryId(db) {
  const { rows } = await db.query(
    `SELECT id FROM "ServiceCategory"
      WHERE "isActive" AND "isLeaf" AND "deletedAt" IS NULL
      ORDER BY "sortOrder", id LIMIT 1`,
  );
  if (!rows[0]) throw new Error('the lane database has no selectable category (seed it first)');
  return rows[0].id;
}

/** A provider able to take work: real account, fixture approval and grant. */
export async function workingProvider(db, categoryId) {
  const account = await verifiedAccount('provider');
  const upgraded = expectStatus(
    await api(account.jar, '/v1/me/provider/upgrade', { method: 'POST', body: {} }),
    200,
    'provider upgrade',
  );
  // The access token minted at verify-otp predates the role grant.
  await api(account.jar, '/v1/auth/refresh', { method: 'POST' });
  const profileId = upgraded.body.profile.id;
  const draft = expectStatus(
    await api(account.jar, '/v1/me/provider/onboarding/draft'),
    200,
    'provider onboarding draft',
  ).body;
  expectStatus(
    await api(account.jar, '/v1/me/provider/onboarding/steps/LOCATION', {
      method: 'PATCH',
      body: {
        version: draft.version,
        serviceAreaCountryCode: 'SY',
        serviceAreaCity: 'Aleppo',
      },
    }),
    200,
    'provider work area',
  );
  await db.query(
    `UPDATE "ProviderProfile"
        SET status = 'ACTIVE', "onboardingState" = 'ACCEPTED', "standingState" = 'GOOD',
            "verificationState" = 'VERIFIED', verified = TRUE
      WHERE id = $1`,
    [profileId],
  );
  await db.query('DELETE FROM "ProviderProfileServiceCategory" WHERE "providerProfileId" = $1', [
    profileId,
  ]);
  await db.query(
    `INSERT INTO "ProviderProfileServiceCategory" ("providerProfileId","serviceCategoryId","createdAt")
     VALUES ($1,$2,NOW())`,
    [profileId, categoryId],
  );
  await db.query(
    `INSERT INTO "ProviderWorkAccessGrant"
       ("id","providerProfileId","status","reason","source","grantedAt","expiresAt","createdAt","updatedAt")
     VALUES ($1,$2,'ACTIVE','R27_PERF_FIXTURE','VERIFIED_DOCUMENTS',
             NOW() - INTERVAL '1 minute', NOW() + INTERVAL '2 days', NOW(), NOW())`,
    [`r27grant-${randomUUID()}`, profileId],
  );
  return { ...account, profileId };
}

export async function postRequest(seeker, categoryId) {
  const created = expectStatus(
    await api(seeker.jar, '/v1/me/requests', {
      method: 'POST',
      body: {
        categoryId,
        customServiceText: null,
        description: 'R27 measurement request',
        mediaAssetIds: [],
        scheduleType: 'ASAP',
        scheduledAt: null,
        addressId: seeker.addressId,
        manualAddress: null,
      },
    }),
    201,
    'post request',
  );
  const currency = created.body.currency === undefined ? 'SAR' : created.body.currency;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))
    throw new Error('post request: invalid recorded currency');
  requestCurrencies.set(created.body.id, currency);
  return created.body.id;
}

// K02 — `amount` is a whole number in the request's currency; the API takes
// the decimal string and stores minor units (105 → "105" → 10500 at scale 2).
export async function submitBid(provider, requestId, amount) {
  const currency = requestCurrencies.get(requestId);
  if (!currency) throw new Error('submit bid: request fixture currency was not recorded');
  const bid = expectStatus(
    await api(provider.jar, '/v1/provider/bids', {
      method: 'POST',
      body: (await apiGeneration(provider.jar)).k02
        ? { requestId, amountDecimal: String(amount), currency, pricingType: 'FIXED' }
        : { requestId, amount, pricingType: 'FIXED' },
    }),
    201,
    'submit bid',
  );
  return bid.body.bid.id;
}

export async function acceptBid(seeker, requestId, bidId) {
  const accepted = expectStatus(
    await api(seeker.jar, `/v1/me/requests/${requestId}/bids/${bidId}/accept`, { method: 'POST' }),
    200,
    'accept bid',
  );
  return accepted.body.booking.id;
}

/** The seeded development admin, signed in by password + OTP. */
export async function adminSession() {
  const jar = newJar();
  const email = 'test1@admin.com';
  const login = expectStatus(
    await api(jar, '/v1/auth/login', {
      method: 'POST',
      // Development seed credential printed by `database seed`; lane-only DB.
      body: { email, password: 'DevAdmin123!' },
    }),
    200,
    'admin login',
  );
  if (login.body?.otpRequired) {
    expectStatus(
      await api(jar, '/v1/auth/verify-otp', {
        method: 'POST',
        body: { challengeId: login.body.challengeId, code: await otpFor(email) },
      }),
      200,
      'admin verify-otp',
    );
  }
  return { email, jar };
}

/**
 * The same Syrian workload runs on all three versions. Older databases have
 * no annual catalog. On a version with plans, use the actual audited admin
 * endpoint for the disposable lane, then restore the rule after measurement.
 * Each booked provider reserves one job per seeker and must still be able to
 * bid on the remaining open requests. No capability or booking guard is bypassed.
 */
export async function prepareMarketplace(db, admin, seekerCount) {
  const { rows } = await db.query(
    `SELECT to_regclass('public."AnnualPlan"') IS NOT NULL AS enabled`,
  );
  if (!rows[0].enabled) return null;
  const path = '/v1/admin/annual-plans';
  const catalog = expectStatus(await api(admin.jar, path), 200, 'annual catalog');
  const basic = catalog.body.plans.find((plan) => plan.code === 'basic');
  assert.ok(basic, 'annual fixture requires the seeded Basic plan');
  const options = { mapDelayMinutes: 0, maxConcurrentActiveJobs: seekerCount + 1 };
  const change = async (plan, reason) => {
    const updated = expectStatus(
      await api(admin.jar, path + '/basic', { method: 'PUT', body: { plan, reason } }),
      200,
      'annual marketplace fixture',
    );
    assert.deepEqual(updated.body, { ...plan, version: plan.version + 1 });
  };
  await change({ ...basic, ...options }, 'R27 disposable lane: immediate Syrian test workload');
  return {
    options,
    restore: () => change({ ...basic, version: basic.version + 1 }, 'R27 restore Syrian catalog'),
  };
}

/**
 * R27 compares the full dataset, including Notification row counts. The
 * provider who completes one booking per seeker used to get two events per
 * job. Customer cash confirmation now delivers a third. Assert those real
 * events first, then give this unmeasured provider inbox a fixed volume on
 * every runtime using explicitly synthetic SYSTEM messages. No seeker inbox,
 * real notification, financial row or lifecycle transition is modified.
 */
export async function seedProviderInbox(db, provider, completedBookings, cashConfirmation) {
  assert.match(provider.email, /^r27-provider-\d+-\d+@perf\.local$/);
  const { rows } = await db.query(
    `SELECT n.type, count(*)::int AS total
       FROM "Notification" n JOIN "ProviderProfile" p ON p."userId" = n."userId"
       JOIN "User" u ON u.id = p."userId"
      WHERE p.id = $1 AND u.email = $2 GROUP BY n.type`,
    [provider.profileId, provider.email],
  );
  const actual = Object.fromEntries(rows.map(({ type, total }) => [type, total]));
  assert.deepEqual(actual, {
    BID_ACCEPTED: completedBookings,
    BOOKING_CREATED: completedBookings,
    ...(cashConfirmation ? { BOOKING_COMPLETED: completedBookings } : {}),
  });
  const native = rows.reduce((sum, row) => sum + row.total, 0);
  const synthetic = 4 * completedBookings - native;
  const inserted = await db.query(
    `INSERT INTO "Notification" (id, "userId", type, title, body)
     SELECT 'r27-system-' || p.id || '-' || g.n, u.id, 'SYSTEM',
            'R27 synthetic notification', 'Isolated performance fixture'
       FROM "ProviderProfile" p JOIN "User" u ON u.id = p."userId"
       CROSS JOIN generate_series(1, $3::int) g(n)
      WHERE p.id = $1 AND u.email = $2`,
    [provider.profileId, provider.email, synthetic],
  );
  assert.equal(inserted.rowCount, synthetic);
  return { native, synthetic };
}
