import { WORK_AREA_CITIES } from './work-area-city-fixtures';
import type { BookingDetail, ProviderOnboardingDraftView } from '@homeservicemarketplace/contracts';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, type BrowserContext } from '@playwright/test';
import { LEGAL_ACCEPTANCE } from './legal-acceptance';

import {
  api,
  newJar,
  otpFor,
  REAL_API,
  registerProvider,
  type Account,
  type Jar,
} from './real-api';

// Real bookings for real-service specs (R12).
//
// A seeker registers through the public endpoints and posts a request, a
// provider bids, the seeker accepts, each through its own guarded endpoint.
// The fixtures set the provider approval and elapsed map waiting time.
// Every lifecycle transition still goes through its own guarded endpoint.

export async function withDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Real-service acceptance requires DATABASE_URL');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Advance only this newly published synthetic request past the seeded
 * Basic delay. Keep eligibility, visibility, bidding and lifecycle writes real. */
export async function elapseMapDelay(requestId: string, seeker: Account): Promise<void> {
  if (
    !seeker.email.endsWith('@itest.local') ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(REAL_API).hostname)
  ) {
    throw new Error('Only isolated loopback fixtures may advance the map clock.');
  }
  await withDb(async (db) => {
    const result = await db.query(
      `UPDATE "ServiceRequest" request
        SET "createdAt" = "createdAt" - INTERVAL '15 minutes 1 second'
        WHERE request.id = $1 AND status = 'OPEN_FOR_BIDS'
          AND "targetProviderId" IS NULL
          AND "seekerUserId" = (SELECT id FROM "User" WHERE email = $2)`,
      [requestId, seeker.email],
    );
    expect(result.rowCount).toBe(1);
  });
}

export interface Seeker extends Account {
  userId: string;
  addressId: string;
}

export async function registerSeeker(
  tag: string,
  location = { city: 'Aleppo', country: 'Syria' },
): Promise<Seeker> {
  const jar = newJar();
  const email = `${tag}-seeker-${Date.now()}-${Math.floor(Math.random() * 1e6)}@itest.local`;
  const password = `${tag.toUpperCase()}-${randomUUID()}-Aa1!`;
  const registered = await api<{ challengeId: string }>(jar, '/v1/auth/register', {
    method: 'POST',
    body: {
      email,
      password,
      firstName: 'Rami',
      lastName: 'Seeker',
      legalAcceptance: LEGAL_ACCEPTANCE,
    },
  });
  expect(registered.status, 'seeker registration should succeed').toBeLessThan(400);
  const verified = await api(jar, '/v1/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: registered.body.challengeId, code: await otpFor(email) },
  });
  expect(verified.status, 'seeker OTP should verify').toBe(200);
  const address = await api<{ id: string }>(jar, '/v1/me/addresses', {
    method: 'POST',
    body: {
      label: 'Home',
      type: 'HOME',
      line1: '12 Message Street',
      ...location,
      isDefault: true,
    },
  });
  expect(address.status, JSON.stringify(address.body)).toBeLessThan(300);
  const me = await api<{ id: string }>(jar, '/v1/auth/me');
  expect(me.status, 'the verified seeker session should identify its owner').toBe(200);
  expect(me.body.id).toBeTruthy();
  return { email, password, jar, profileId: '', userId: me.body.id, addressId: address.body.id };
}

export async function leafCategoryId(): Promise<string> {
  return withDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM "ServiceCategory"
        WHERE "isActive" AND "isLeaf" AND "deletedAt" IS NULL
        ORDER BY "sortOrder", id LIMIT 1`,
    );
    if (!rows[0]) throw new Error('the acceptance database has no selectable category');
    return rows[0].id;
  });
}

export async function workingProvider(categoryId: string, tag: string): Promise<Account> {
  const account = await registerProvider();
  await withDb(async (db) => {
    await db.query(
      `UPDATE "ProviderProfile"
          SET status = 'ACTIVE',
              "onboardingState" = 'ACCEPTED',
              "standingState" = 'GOOD',
              "verificationState" = 'VERIFIED',
              verified = TRUE,
              "serviceAreaCity" = 'Aleppo',
              "serviceAreaCityKey" = 'aleppo',
              "serviceAreaCityId" = $2,
              "serviceAreaCountry" = 'Syria',
              "serviceAreaCountryCode" = 'SY'
        WHERE id = $1`,
      [account.profileId, WORK_AREA_CITIES.Aleppo.id],
    );
    await db.query('DELETE FROM "ProviderProfileServiceCategory" WHERE "providerProfileId" = $1', [
      account.profileId,
    ]);
    await db.query(
      `INSERT INTO "ProviderProfileServiceCategory" ("providerProfileId","serviceCategoryId","createdAt")
       VALUES ($1,$2,NOW())`,
      [account.profileId, categoryId],
    );
    await db.query('DELETE FROM "ProviderWorkAccessGrant" WHERE "providerProfileId" = $1', [
      account.profileId,
    ]);
    await db.query(
      `INSERT INTO "ProviderWorkAccessGrant"
         ("id","providerProfileId","status","reason","source","grantedAt","expiresAt","createdAt","updatedAt")
       VALUES ($1,$2,'ACTIVE',$3,'VERIFIED_DOCUMENTS',
               NOW() - INTERVAL '1 minute', NOW() + INTERVAL '1 day', NOW(), NOW())`,
      [`${tag}grant-${randomUUID()}`, account.profileId, `${tag.toUpperCase()}_BROWSER_FIXTURE`],
    );
  });
  return account;
}

/** Publish a request and receive a real offer without accepting it. */
export async function pendingOffer(
  seeker: Seeker,
  provider: Account,
  categoryId: string,
  options: { waitForAnnouncementDispatch?: boolean } = {},
): Promise<{ requestId: string; bidId: string }> {
  const request = await api<{ id: string; currency: string; amountScale: number }>(
    seeker.jar,
    '/v1/me/requests',
    {
      method: 'POST',
      body: {
        categoryId,
        customServiceText: null,
        description: 'Booking communication acceptance job',
        mediaAssetIds: [],
        scheduleType: 'ASAP',
        scheduledAt: null,
        addressId: seeker.addressId,
        manualAddress: null,
      },
    },
  );
  expect(request.status, JSON.stringify(request.body)).toBe(201);
  expect(request.body.currency, 'the request must carry its own quote currency').toMatch(
    /^[A-Z]{3}$/,
  );
  expect(request.body.amountScale).toBe(2);
  if (options.waitForAnnouncementDispatch) {
    // Let the real worker schedule Basic alerts while the new request is
    // still inside its delay. Advancing its timestamp first could create a
    // third, unrelated notification just before the provider places the bid.
    await expect
      .poll(
        () =>
          withDb(async (db) => {
            const result = await db.query(
              `SELECT status FROM "OutboxEvent"
               WHERE "aggregateType" = 'ServiceRequest' AND "aggregateId" = $1
                 AND "eventType" = 'request.available'`,
              [request.body.id],
            );
            return result.rows.map((row) => row.status);
          }),
        { timeout: 30_000 },
      )
      .toEqual(['PROCESSED']);
  }
  await elapseMapDelay(request.body.id, seeker);
  const bid = await api<{ bid: { id: string } }>(provider.jar, '/v1/provider/bids', {
    method: 'POST',
    body: {
      requestId: request.body.id,
      amountDecimal: '120',
      currency: request.body.currency,
      pricingType: 'FIXED',
    },
  });
  expect(bid.status, JSON.stringify(bid.body)).toBe(201);
  return { requestId: request.body.id, bidId: bid.body.bid.id };
}

/** Request -> bid -> accept, through the real endpoints. Returns the booking id. */
export async function scheduledBooking(
  seeker: Seeker,
  provider: Account,
  categoryId: string,
  options: { waitForAnnouncementDispatch?: boolean } = {},
): Promise<string> {
  const { requestId, bidId } = await pendingOffer(seeker, provider, categoryId, options);
  const accepted = await api<{ booking: { id: string } }>(
    seeker.jar,
    `/v1/me/requests/${requestId}/bids/${bidId}/accept`,
    { method: 'POST' },
  );
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
  return accepted.body.booking.id;
}

export async function providerMoves(
  provider: Account,
  bookingId: string,
  to: 'start' | 'complete',
): Promise<void> {
  const moved = await api(provider.jar, `/v1/me/provider/bookings/${bookingId}/${to}`, {
    method: 'POST',
  });
  expect(moved.status, `${to}: ${JSON.stringify(moved.body)}`).toBeLessThan(300);
}

export async function confirmCashPayment(seeker: Account, bookingId: string): Promise<void> {
  const result = await api<BookingDetail>(seeker.jar, `/v1/me/bookings/${bookingId}/confirm-cash`, {
    method: 'POST',
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body).toMatchObject({
    id: bookingId,
    status: 'COMPLETED',
    execution: { state: 'completed', commissionAmountSyp: 0, paymentMethod: 'CASH' },
  });
}

export async function applySession(context: BrowserContext, jar: Jar): Promise<void> {
  const host = new URL(REAL_API).hostname;
  await context.addCookies(
    [...jar].map(([name, value]) => ({
      name,
      value,
      domain: host,
      path: name === 'hsm_rt' ? '/v1/auth/refresh' : '/',
    })),
  );
}

export async function completeBookingAfterApproval(account: Account): Promise<void> {
  const draft = await api<ProviderOnboardingDraftView>(
    account.jar,
    '/v1/me/provider/onboarding/draft',
  );
  expect(draft.status).toBe(200);
  const { serviceAreaCity: city, serviceAreaCountry: country, specialtyLeafIds } = draft.body.data;
  const categoryId = specialtyLeafIds[0];
  if (!city || !country || !categoryId)
    throw new Error('The approved application needs a work area and a granted specialty');

  const seeker = await registerSeeker('activation', { city, country });
  const bookingId = await scheduledBooking(seeker, account, categoryId);

  for (const [action, status] of [
    ['start', 'IN_PROGRESS'],
    ['complete', 'COMPLETED'],
  ] as const) {
    await providerMoves(account, bookingId, action);
    if (action === 'complete' && draft.body.data.serviceAreaCountryCode === 'SY')
      await confirmCashPayment(seeker, bookingId);
    const observed = await api<BookingDetail>(seeker.jar, `/v1/me/bookings/${bookingId}`);
    expect(observed.status).toBe(200);
    expect(observed.body).toMatchObject({ id: bookingId, status });
  }
}
