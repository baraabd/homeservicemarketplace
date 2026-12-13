import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { BookingDetail } from '@homeservicemarketplace/contracts';
import { seedLanguage } from './fixtures';
import { api, REAL_API } from './real-api';
import {
  applySession,
  confirmCashPayment,
  leafCategoryId,
  providerMoves,
  registerSeeker,
  scheduledBooking,
  withDb,
  workingProvider,
} from './booking-fixtures';

// Real customer history beyond the server's first fifty rows. One booking
// completes through HTTP; 54 labelled history fixtures copy its persisted
// shape to cross the boundary cheaply. Reads, pagination and details use the
// real API. Only one explicit transport fault is injected, never a success.
test.use({ trace: 'off', video: 'off' });

test.describe('Customer history pagination — real API and PostgreSQL', () => {
  test.skip(!REAL_API, 'Requires the disposable real-API stack.');
  test.describe.configure({ timeout: 300_000 });

  for (const language of ['en', 'ar'] as const) {
    test(`requests, bookings and completed posts stay reachable (${language})`, async ({
      page,
      context,
    }, testInfo) => {
      const category = await leafCategoryId();
      const seeker = await registerSeeker('history');
      const provider = await workingProvider(category, 'history');
      const booking = await scheduledBooking(seeker, provider, category);
      await providerMoves(provider, booking, 'start');
      await providerMoves(provider, booking, 'complete');
      await confirmCashPayment(seeker, booking);
      const detail = await api<BookingDetail>(seeker.jar, `/v1/me/bookings/${booking}`);
      expect(detail.status).toBe(200);
      const prefix = `history-${randomUUID()}`;
      await withDb(async (db) => {
        await db.query('BEGIN');
        try {
          await db.query(
            `INSERT INTO "ServiceRequest"
            (id, "seekerUserId", "categoryId", description, "scheduleType", "scheduledAt", status,
             "addressSnapshot", "locationCityKey", "createdAt", "updatedAt")
            SELECT $2 || '-r-' || g.i, r."seekerUserId", r."categoryId", 'Synthetic history boundary',
              r."scheduleType", r."scheduledAt", r.status, r."addressSnapshot", r."locationCityKey",
              NOW() + g.i * INTERVAL '1 second', NOW()
            FROM "ServiceRequest" r CROSS JOIN generate_series(1,54) g(i) WHERE r.id=$1`,
            [detail.body.requestId, prefix],
          );
          await db.query(
            `INSERT INTO "Bid"
            (id, "requestId", "providerId", amount, currency, "amountScale", "pricingType", status, "updatedAt")
            SELECT $2 || '-d-' || g.i, $2 || '-r-' || g.i, d."providerId", d.amount, d.currency,
              d."amountScale", d."pricingType", d.status, NOW()
            FROM "Bid" d CROSS JOIN generate_series(1,54) g(i) WHERE d.id=$1`,
            [detail.body.bidId, prefix],
          );
          await db.query(
            `INSERT INTO "Booking"
            (id, "requestId", "bidId", "seekerUserId", "providerId", status, "scheduledAt",
             "priceAmount", currency, "amountScale", "createdAt", "updatedAt")
            SELECT $2 || '-b-' || g.i, $2 || '-r-' || g.i, $2 || '-d-' || g.i,
              b."seekerUserId", b."providerId", b.status, b."scheduledAt", b."priceAmount",
              b.currency, b."amountScale", NOW() + g.i * INTERVAL '1 second', NOW()
            FROM "Booking" b CROSS JOIN generate_series(1,54) g(i) WHERE b.id=$1`,
            [booking, prefix],
          );
          await db.query('COMMIT');
        } catch (error) {
          await db.query('ROLLBACK');
          throw error;
        }
      });
      const expected = await withDb(async (db) => {
        const requests = await db.query<{ id: string }>(
          'SELECT id FROM "ServiceRequest" WHERE "seekerUserId"=$1 AND "deletedAt" IS NULL',
          [seeker.userId],
        );
        const bookings = await db.query<{ id: string }>(
          'SELECT id FROM "Booking" WHERE "seekerUserId"=$1 AND "deletedAt" IS NULL',
          [seeker.userId],
        );
        return {
          requests: requests.rows.map((r) => r.id).sort(),
          bookings: bookings.rows.map((r) => r.id).sort(),
        };
      });
      expect(expected.requests).toHaveLength(55);
      expect(expected.bookings).toHaveLength(55);
      await applySession(context, seeker.jar);
      await seedLanguage(page, language);
      await page.setViewportSize({ width: language === 'ar' ? 375 : 390, height: 844 });
      await page.goto('/home');
      await page.getByTestId('view-all-requests').click();
      const requests = page.getByTestId('all-requests');
      await expect(requests.locator('[data-testid^="request-row-"]')).toHaveCount(50);
      let failed = false;
      await page.route(`${REAL_API}/v1/me/requests?*`, async (route) => {
        if (!failed && new URL(route.request().url()).searchParams.has('cursor')) {
          failed = true;
          await route.abort('failed');
        } else await route.continue();
      });
      await requests.getByTestId('load-more-requests').click();
      await expect(requests.getByRole('alert')).toBeVisible();
      await expect(requests.locator('[data-testid^="request-row-"]')).toHaveCount(50);
      await requests.getByTestId('load-more-requests').click();
      await expect(requests.locator('[data-testid^="request-row-"]')).toHaveCount(55);
      const requestIds = await requests
        .locator('[data-testid^="request-row-"]')
        .evaluateAll((rows) =>
          rows.map((row) => row.getAttribute('data-testid')!.slice('request-row-'.length)).sort(),
        );
      expect(requestIds).toEqual(expected.requests);
      await expect(requests.getByTestId('load-more-requests')).toHaveCount(0);
      await page.unroute(`${REAL_API}/v1/me/requests?*`);

      await page.goto('/home/bookings');
      await expect(page.locator('[data-testid^="booking-card-"]')).toHaveCount(50);
      await page.getByTestId('load-more-bookings').click();
      await expect(page.locator('[data-testid^="booking-card-"]')).toHaveCount(55);
      const bookingIds = await page
        .locator('[data-testid^="booking-card-"]')
        .evaluateAll((rows) =>
          rows.map((row) => row.getAttribute('data-testid')!.slice('booking-card-'.length)).sort(),
        );
      expect(bookingIds).toEqual(expected.bookings);
      await expect(page.getByTestId('load-more-bookings')).toHaveCount(0);

      await page.goto('/home/profile');
      await page
        .getByRole('button', {
          name: language === 'ar' ? 'الطلبات المكتملة' : 'Completed Posts',
          exact: true,
        })
        .click();
      await expect(page.locator('[data-testid^="completed-post-"]')).toHaveCount(50);
      await page.getByTestId('load-more-bookings').click();
      await expect(page.locator('[data-testid^="completed-post-"]')).toHaveCount(55);
      const opened = page.waitForResponse(
        (r) =>
          r.url() === `${REAL_API}/v1/me/bookings/${booking}` && r.request().method() === 'GET',
      );
      await page.getByTestId(`completed-post-${booking}`).click();
      expect((await opened).status()).toBe(200);
      expect((await api<BookingDetail>(seeker.jar, `/v1/me/bookings/${booking}`)).body.status).toBe(
        'COMPLETED',
      );
      await testInfo.attach(`customer-history-${language}.json`, {
        body: JSON.stringify({
          language,
          requests: 55,
          bookings: 55,
          completedPosts: 55,
          networkFailureRetried: failed,
          source: 'real-api-and-postgres',
        }),
        contentType: 'application/json',
      });
    });
  }
});
