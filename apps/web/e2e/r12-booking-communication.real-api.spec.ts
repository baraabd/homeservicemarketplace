import { grantPaidChat } from './paid-chat-fixture';
import { expect, test, type Page } from '@playwright/test';

import { seedLanguage } from './fixtures';
import { customerOffers } from './offer-profile';
import { api, loginViaUi, REAL_API, type Account } from './real-api';
import {
  applySession,
  confirmCashPayment,
  leafCategoryId,
  pendingOffer,
  providerMoves,
  registerSeeker,
  scheduledBooking,
  withDb,
  workingProvider,
  type Seeker,
} from './booking-fixtures';

// ─────────────────────────────────────────────────────────────────────────────
// R12 — booking communication and job actions, through the real stack.
//
// Two people in two browsers: a seeker on the job screen and a provider in the
// provider workspace. They talk through the conversation the server keeps for
// their booking. The real API and real PostgreSQL are used throughout.
//
// What is under test is reached by clicking: the Message button, the chat
// input, the provider's Message action and thread. The real admin sandbox grants the paid
// plan. The provider's work approval is arranged directly.
//
// Synthetic people and synthetic messages only. No trace and no video: both
// would record session cookies.
// ─────────────────────────────────────────────────────────────────────────────

test.use({ trace: 'off', video: 'off' });

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const CONVERSATIONS = `${REAL_API}/v1/me/conversations`;

const conversationsOf = (bookingId: string) =>
  withDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      'SELECT id FROM "Conversation" WHERE "bookingId" = $1',
      [bookingId],
    );
    return rows.map((r) => r.id);
  });

const messagesIn = (conversationId: string) =>
  withDb(async (db) => {
    const { rows } = await db.query<{ body: string; senderUserId: string; senderRole: string }>(
      `SELECT body, "senderUserId", "senderRole" FROM "Message"
        WHERE "conversationId" = $1 ORDER BY "createdAt", id`,
      [conversationId],
    );
    return rows;
  });

const providerUserId = (account: Account) =>
  withDb(async (db) => {
    const { rows } = await db.query<{ userId: string }>(
      'SELECT "userId" FROM "ProviderProfile" WHERE id = $1',
      [account.profileId],
    );
    return rows[0].userId;
  });

/** The seeker's job screen for a booking, reached from the Bookings tab. */
async function openBooking(page: Page, bookingId: string): Promise<void> {
  const detail = page.waitForResponse(
    (r) => r.url() === `${REAL_API}/v1/me/bookings/${bookingId}` && r.request().method() === 'GET',
  );
  await page.goto(`${BASE_URL}/home/bookings`);
  await page.getByTestId(`booking-card-${bookingId}`).click();
  expect((await detail).status()).toBe(200);
  await expect(page.getByTestId('booking-action-progress')).toBeVisible();
}

/** Press Message and return the conversation the server answered with. */
async function pressMessage(page: Page, bookingId: string): Promise<string> {
  const opened = page.waitForResponse(
    (r) => r.url() === CONVERSATIONS && r.request().method() === 'POST',
  );
  await page.getByTestId('booking-action-message').click();
  const response = await opened;
  expect(response.status(), await response.text()).toBe(200);
  expect(response.request().postDataJSON()).toEqual({ bookingId });
  const { conversation } = (await response.json()) as { conversation: { id: string } };
  await expect(page.getByTestId('chat-input')).toBeVisible();
  return conversation.id;
}

async function seekerSends(page: Page, conversationId: string, body: string): Promise<void> {
  const sent = page.waitForResponse(
    (r) =>
      r.url() === `${CONVERSATIONS}/${conversationId}/messages` && r.request().method() === 'POST',
  );
  await page.getByTestId('chat-input').fill(body);
  await page.getByTestId('chat-send').click();
  const response = await sent;
  expect(response.status(), await response.text()).toBe(201);
  // One logical send: the text and a key naming it (R12).
  expect(response.request().postDataJSON()).toEqual({
    body,
    idempotencyKey: expect.stringMatching(/^[A-Za-z0-9_-]{16,128}$/),
  });
}

test.describe('R12 booking communication — two browsers, real API and PostgreSQL', () => {
  test.skip(!REAL_API, 'E2E_REAL_API is required for R12 real-service acceptance.');
  test.describe.configure({ timeout: 300_000 });

  test('seeker and provider talk through their booking’s one conversation', async ({
    page,
    context,
    browser,
  }, testInfo) => {
    const categoryId = await leafCategoryId();
    const seeker = await registerSeeker('r12');
    const provider = await workingProvider(categoryId, 'r12');
    const bookingId = await scheduledBooking(seeker, provider, categoryId);
    await grantPaidChat(provider);
    const providerUser = await providerUserId(provider);
    expect(await conversationsOf(bookingId)).toEqual([]);

    // ── the seeker presses Message ─────────────────────────────────────────
    await page.setViewportSize({ width: 390, height: 844 });
    // Every request the seeker's browser makes to open a conversation.
    let seekerOpens = 0;
    page.on('request', (r) => {
      if (r.url() === CONVERSATIONS && r.method() === 'POST') seekerOpens += 1;
    });
    await applySession(context, seeker.jar);
    await seedLanguage(page, 'en');
    await openBooking(page, bookingId);

    // The in-app action explains how to connect without disclosing phone numbers.
    await expect(page.getByTestId('booking-action-call')).toHaveAccessibleName('Call');
    await expect(page.getByTestId('booking-action-call')).toHaveAccessibleDescription(
      /In-app voice calls keep your phone number private|Waiting for a live connection|microphone support/,
    );
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
    await expect(page.getByText(/coming soon/i)).toHaveCount(0);
    // Progress tells the truth about a booking that has not started.
    await page.getByTestId('booking-action-progress').click();
    await expect(page.getByTestId('booking-progress')).toBeFocused();
    await expect(page.getByTestId('progress-step-2')).toHaveAttribute('data-current', 'true');
    await expect(page.getByTestId('progress-step-3')).toHaveAttribute('data-done', 'false');

    const conversationId = await pressMessage(page, bookingId);
    expect(await conversationsOf(bookingId)).toEqual([conversationId]);
    // The room supports voice calls without claiming presence.
    await expect(page.getByText(/online/i)).toHaveCount(0);
    await expect(page.getByTestId('chat-call')).toHaveAccessibleName('Call');

    const first = 'Hello, is ten tomorrow still good for you?';
    await seekerSends(page, conversationId, first);
    await expect(page.getByText(first).filter({ visible: true }).first()).toBeVisible();
    expect(await messagesIn(conversationId)).toEqual([
      { body: first, senderUserId: seeker.userId, senderRole: 'SEEKER' },
    ]);
    await testInfo.attach('r12-seeker-chat-390.png', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // ── the provider, in their own browser ─────────────────────────────────
    const providerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await applySession(providerContext, provider.jar);
      const providerPage = await providerContext.newPage();
      await seedLanguage(providerPage, 'en');
      await providerPage.goto(`${BASE_URL}/provider/bids`);
      const opened = providerPage.waitForResponse(
        (r) =>
          r.url() === `${REAL_API}/v1/provider/conversations` && r.request().method() === 'POST',
      );
      await providerPage.getByTestId(`provider-booking-message-${bookingId}`).click();
      const openedResponse = await opened;
      expect(openedResponse.status()).toBe(200);
      expect(openedResponse.request().postDataJSON()).toEqual({ bookingId });
      // The same conversation, not a second one.
      await providerPage.waitForURL(`**/provider/messages/${conversationId}`);
      await expect(providerPage.getByText(first).filter({ visible: true }).first()).toBeVisible();

      const reply = 'Yes, ten works. I will bring the parts.';
      const replied = providerPage.waitForResponse(
        (r) =>
          r.url() === `${REAL_API}/v1/provider/conversations/${conversationId}/messages` &&
          r.request().method() === 'POST',
      );
      await providerPage.getByLabel('Type a message…').fill(reply);
      await providerPage.getByRole('button', { name: 'Send' }).click();
      expect((await replied).status()).toBe(201);
      await expect(providerPage.getByText(reply).filter({ visible: true }).first()).toBeVisible();
      expect(await messagesIn(conversationId)).toEqual([
        { body: first, senderUserId: seeker.userId, senderRole: 'SEEKER' },
        { body: reply, senderUserId: providerUser, senderRole: 'PROVIDER' },
      ]);
      await testInfo.attach('r12-provider-thread-390.png', {
        body: await providerPage.screenshot(),
        contentType: 'image/png',
      });

      // ── the reply reaches the seeker's chat while it is open ───────────
      // Nothing is reopened or reloaded on the seeker's side: the open chat
      // reads the conversation again while it is on screen.
      const opensBefore = seekerOpens;
      await expect(page.getByTestId('chat-input')).toBeVisible();
      await expect(page.getByText(reply).filter({ visible: true })).toHaveCount(1, {
        timeout: 15_000,
      });
      expect(seekerOpens).toBe(opensBefore);
      await testInfo.attach('r12-seeker-reply-live-390.png', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      // ── the seeker reads the reply after a reload ──────────────────────
      await openBooking(page, bookingId);
      expect(await pressMessage(page, bookingId)).toBe(conversationId);
      await expect(page.getByText(first).filter({ visible: true }).first()).toBeVisible();
      await expect(page.getByText(reply).filter({ visible: true }).first()).toBeVisible();

      // The provider's history survives a reload too.
      await providerPage.reload();
      await expect(providerPage.getByText(reply).filter({ visible: true }).first()).toBeVisible();
      await expect(providerPage.getByText(first).filter({ visible: true }).first()).toBeVisible();
    } finally {
      await providerContext.close();
    }

    // ── a fresh browser and a fresh sign-in ────────────────────────────────
    const fresh = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const freshPage = await fresh.newPage();
      await seedLanguage(freshPage, 'en');
      await freshPage.goto(`${BASE_URL}/login`);
      await loginViaUi(freshPage, seeker);
      await freshPage.waitForURL(/\/home/);
      await openBooking(freshPage, bookingId);
      expect(await pressMessage(freshPage, bookingId)).toBe(conversationId);
      await expect(
        freshPage
          .getByText('Yes, ten works. I will bring the parts.')
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    } finally {
      await fresh.close();
    }

    // ── pressing Message twice in the same moment ──────────────────────────
    // Two real clicks dispatched in one task, before the app can re-render
    // and disable the button: the app sends one request, and the server has
    // one conversation for the booking.
    await openBooking(page, bookingId);
    const opensBeforeDouble = seekerOpens;
    const doubleOpened = page.waitForResponse(
      (r) => r.url() === CONVERSATIONS && r.request().method() === 'POST',
    );
    await page.getByTestId('booking-action-message').evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    expect((await doubleOpened).status()).toBe(200);
    await expect(page.getByTestId('chat-input')).toBeVisible();
    expect(seekerOpens - opensBeforeDouble).toBe(1);
    expect(await conversationsOf(bookingId)).toEqual([conversationId]);

    // ── people outside the booking ─────────────────────────────────────────
    const stranger = await registerSeeker('r12x');
    for (const [path, init] of [
      ['/v1/me/conversations', { method: 'POST', body: { bookingId } }],
      [`/v1/me/conversations/${conversationId}/messages`, {}],
      [`/v1/me/conversations/${conversationId}/messages`, { method: 'POST', body: { body: 'hi' } }],
      [`/v1/me/conversations/${conversationId}/read`, { method: 'POST' }],
    ] as const) {
      const res = await api(stranger.jar, path, init);
      expect(res.status, `${init && 'method' in init ? init.method : 'GET'} ${path}`).toBe(404);
    }
    const otherProvider = await workingProvider(categoryId, 'r12y');
    expect(
      (
        await api(otherProvider.jar, '/v1/provider/conversations', {
          method: 'POST',
          body: { bookingId },
        })
      ).status,
    ).toBe(404);
    expect(
      (await api(otherProvider.jar, `/v1/provider/conversations/${conversationId}/messages`))
        .status,
    ).toBe(404);
    const anonymous = await fetch(`${CONVERSATIONS}/${conversationId}/messages`);
    expect(anonymous.status).toBe(401);
    expect(await messagesIn(conversationId)).toHaveLength(2);

    // ── a suspended provider is out of the chat on every route ─────────────
    // Arranged directly: the suspension decision itself is accepted elsewhere.
    await withDb((db) =>
      db.query(`UPDATE "ProviderProfile" SET "standingState" = 'SUSPENDED' WHERE id = $1`, [
        provider.profileId,
      ]),
    );
    try {
      const viaProviderRoutes = await api(
        provider.jar,
        `/v1/provider/conversations/${conversationId}/messages`,
        { method: 'POST', body: { body: 'still here?' } },
      );
      expect(viaProviderRoutes.status).toBe(403);
      // Before R12 the seeker routes let the same provider post as PROVIDER.
      const viaSeekerRoutes = await api(
        provider.jar,
        `/v1/me/conversations/${conversationId}/messages`,
        { method: 'POST', body: { body: 'around the gate' } },
      );
      expect(viaSeekerRoutes.status).toBe(404);
      const openViaSeekerRoutes = await api(provider.jar, '/v1/me/conversations', {
        method: 'POST',
        body: { bookingId },
      });
      expect(openViaSeekerRoutes.status).toBe(404);
      expect(await messagesIn(conversationId)).toHaveLength(2);
    } finally {
      await withDb((db) =>
        db.query(`UPDATE "ProviderProfile" SET "standingState" = 'GOOD' WHERE id = $1`, [
          provider.profileId,
        ]),
      );
    }

    // ── Progress is the recorded status ────────────────────────────────────
    await providerMoves(provider, bookingId, 'start');
    await providerMoves(provider, bookingId, 'complete');
    await confirmCashPayment(seeker, bookingId);
    await openBooking(page, bookingId);
    await page.getByTestId('booking-action-progress').click();
    await expect(page.getByTestId('booking-progress')).toBeFocused();
    await expect(page.getByTestId('progress-step-4')).toHaveAttribute('data-done', 'true');
    // No location, distance or arrival time is shown anywhere on the screen.
    await expect(
      page.getByText(/\b(ETA|km away|arriving|on the way|live location)\b/i),
    ).toHaveCount(0);

    // ── R11 on the same screen still works ─────────────────────────────────
    await page.getByTestId('booking-review-open').click();
    await page.getByTestId('booking-review-star-5').click();
    const reviewed = page.waitForResponse(
      (r) =>
        r.url() === `${REAL_API}/v1/me/bookings/${bookingId}/review` &&
        r.request().method() === 'POST',
    );
    await page.getByTestId('booking-review-submit').click();
    expect((await reviewed).status()).toBe(201);
    await expect(page.getByTestId('booking-review-saved')).toBeVisible();
    // Completion preserves the original history but closes contact in either direction.
    await expect(page.getByTestId('booking-contact-closed')).toContainText('new offer');
    await expect(page.getByTestId('booking-action-message')).toHaveCount(0);
    await expect(page.getByTestId('booking-action-call')).toHaveCount(0);
    await page.goto(`${BASE_URL}/home/messages`);
    await page.getByTestId(`chat-conversation-${conversationId}`).click();
    await expect(page.getByText('This conversation is closed.', { exact: false })).toBeVisible();
    await expect(page.getByTestId('chat-message')).toHaveCount(2);
    await expect(page.getByTestId('chat-input')).toHaveCount(0);
    await expect(page.getByTestId('chat-call')).toHaveCount(0);
    for (const [participant, role] of [
      [seeker, 'me'],
      [provider, 'provider'],
    ] as const) {
      const messages = `/v1/${role}/conversations/${conversationId}/messages`;
      const history = await api(participant.jar, messages);
      expect(history.status).toBe(200);
      expect(history.body).toMatchObject({ inquiry: { canReply: false, canCall: false } });
      const rejected = await api(participant.jar, messages, {
        method: 'POST',
        body: { body: 'After completion' },
      });
      expect(rejected.status).toBe(403);
      expect(rejected.body).toMatchObject({ error: { details: { reason: 'INQUIRY_CLOSED' } } });
    }
    expect(await messagesIn(conversationId)).toHaveLength(2);
  });

  test('a customer checks a previous review and starts an in-app conversation with a free bidder', async ({
    page,
    context,
    browser,
  }) => {
    const category = await leafCategoryId();
    const provider = await workingProvider(category, 'offer');
    const previous = await registerSeeker('previous');
    const completed = await scheduledBooking(previous, provider, category);
    await providerMoves(provider, completed, 'start');
    await providerMoves(provider, completed, 'complete');
    await confirmCashPayment(previous, completed);
    const comment = 'وصل في الموعد وأتم الإصلاح بإتقان.';
    const review = await api(previous.jar, `/v1/me/bookings/${completed}/review`, {
      method: 'POST',
      body: { rating: 5, comment },
    });
    expect(review.status).toBe(201);

    const seeker = await registerSeeker('offer');
    const { requestId, bidId } = await pendingOffer(seeker, provider, category);
    const path = `/v1/me/requests/${requestId}/bids/${bidId}/provider`;
    expect((await api(previous.jar, path)).status).toBe(404);

    await applySession(context, seeker.jar);
    await seedLanguage(page, 'ar');
    await page.setViewportSize({ width: 390, height: 844 });
    const offer = await customerOffers(page, requestId, 'ar');
    await expect(offer.messageOnCard).toBeVisible();
    const loaded = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path && response.request().method() === 'GET',
    );
    await offer.trigger.press('Enter');
    const profile = await loaded;
    expect(profile.status()).toBe(200);
    expect(await profile.json()).toMatchObject({
      lastCompletedAt: expect.any(String),
      profile: { standing: { ratingAvg: 5, reviewCount: 1, completedJobs: 1 } },
      reviews: [{ rating: 5, comment }],
    });
    await offer.reviews.click();
    await expect(offer.dialog.getByText(comment)).toBeVisible();
    await expect(offer.dialog).not.toContainText(previous.email);
    await expect(
      offer.dialog.locator('a[href^="tel:"], a[href*="wa.me"], a[href*="whatsapp"]'),
    ).toHaveCount(0);

    const opened = page.waitForResponse(
      (r) => r.url() === `${CONVERSATIONS}/bids/${bidId}` && r.request().method() === 'POST',
    );
    await offer.message.click();
    const response = await opened;
    expect(response.status()).toBe(200);
    const { conversation } = (await response.json()) as {
      conversation: { id: string; requestId: string };
    };
    expect(conversation.requestId).toBe(requestId);
    await expect(page).toHaveURL(`${BASE_URL}/home/messages/${conversation.id}`);
    await expect(page.getByTestId('chat-input')).toBeVisible();

    // Opening the thread and rejected attempts do not constitute an invitation.
    const contact = 'https://wa.me/15550100101';
    await page.getByTestId('chat-input').fill(contact);
    await page.getByTestId('chat-send').click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'التواصل داخل التطبيق فقط' }),
    ).toBeVisible();
    await expect(page.getByTestId('chat-input')).toHaveValue(contact);
    const rejected = await api(seeker.jar, `/v1/me/conversations/${conversation.id}/messages`, {
      method: 'POST',
      body: { body: contact },
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ error: { details: { reason: 'EXTERNAL_CONTACT' } } });
    const refused = await api(
      provider.jar,
      `/v1/provider/conversations/${conversation.id}/messages`,
      {
        method: 'POST',
        body: { body: 'Can I start today?' },
      },
    );
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      error: { details: { reason: 'CUSTOMER_MESSAGE_REQUIRED' } },
    });
    expect(await messagesIn(conversation.id)).toEqual([]);

    const question = 'هل يشمل العرض قطع الغيار؟';
    await seekerSends(page, conversation.id, question);
    const peer = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await applySession(peer, provider.jar);
      const pro = await peer.newPage();
      await seedLanguage(pro, 'en');
      await pro.goto(`${BASE_URL}/provider/bids`);
      await pro.getByTestId(`provider-request-message-${requestId}`).click();
      await expect(pro).toHaveURL(`${BASE_URL}/provider/messages/${conversation.id}`);
      await expect(pro.getByTestId('chat-message')).toContainText(question);
      const reply = 'Yes, the quote includes the parts.';
      await pro.getByLabel('Type a message…').fill(reply);
      await pro.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByTestId('chat-message')).toContainText([question, reply], {
        timeout: 15_000,
      });
      expect((await messagesIn(conversation.id)).map((row) => row.senderRole)).toEqual([
        'SEEKER',
        'PROVIDER',
      ]);
    } finally {
      await peer.close();
    }
  });

  test('paid inbox switches between customers and keeps two requests from one customer separate', async ({
    page,
    context,
    browser,
  }) => {
    const category = await leafCategoryId();
    const first = await registerSeeker('r12first');
    const second = await registerSeeker('r12second');
    const provider = await workingProvider(category, 'r12inbox');
    const firstBooking = await scheduledBooking(first, provider, category);

    // A booking alone does not let a free provider initiate a conversation.
    await page.setViewportSize({ width: 390, height: 844 });
    await applySession(context, provider.jar);
    await seedLanguage(page, 'en');
    await page.goto(`${BASE_URL}/provider/bids`);
    await expect(
      page.getByText(
        'On the free plan, you can reply once the customer sends you a message about this job.',
      ),
    ).toBeVisible();
    await expect(page.getByTestId(`provider-booking-message-${firstBooking}`)).toHaveCount(0);
    const openBookingRoom = (actor: Account, path: string) =>
      api(actor.jar, path, {
        method: 'POST',
        body: { bookingId: firstBooking },
      });
    const denied = await openBookingRoom(provider, '/v1/provider/conversations');
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({
      error: { details: { reason: 'CUSTOMER_MESSAGE_REQUIRED' } },
    });
    expect(await conversationsOf(firstBooking)).toEqual([]);
    expect((await openBookingRoom(first, '/v1/me/conversations')).status).toBe(200);
    expect((await openBookingRoom(provider, '/v1/provider/conversations')).status).toBe(403);
    expect(await conversationsOf(firstBooking)).toHaveLength(1);

    // Business permits three simultaneous accepted jobs in the seeded catalog.
    await grantPaidChat(provider, 'business');
    const rooms = [];
    for (const [customer, bookingId, message] of [
      [first, firstBooking, 'Please check the kitchen tap.'],
      [second, await scheduledBooking(second, provider, category), 'Use the side entrance.'],
      [first, await scheduledBooking(first, provider, category), 'This is the bathroom tap.'],
    ] as const) {
      const opened = await api<{ conversation: { id: string; requestId: string } }>(
        customer.jar,
        '/v1/me/conversations',
        {
          method: 'POST',
          body: { bookingId },
        },
      );
      expect(opened.status).toBe(200);
      const { id, requestId } = opened.body.conversation;
      expect(requestId).toBeTruthy();
      const sent = await api(customer.jar, `/v1/me/conversations/${id}/messages`, {
        method: 'POST',
        body: { body: message },
      });
      expect(sent.status).toBe(201);
      rooms.push({ id, requestId, message });
    }
    expect(new Set(rooms.map((room) => room.id)).size).toBe(3);
    expect(new Set(rooms.map((room) => room.requestId)).size).toBe(3);

    await page.goto(`${BASE_URL}/provider/messages`);
    for (const [index, room] of rooms.entries()) {
      await expect(page).toHaveURL(`${BASE_URL}/provider/messages`);
      await expect(page.getByTestId('chat-inbox')).toBeVisible();
      const row = page.getByTestId(`chat-conversation-${room.id}`);
      await expect(row).toContainText(room.message);
      await row.click();
      await expect(page).toHaveURL(`${BASE_URL}/provider/messages/${room.id}`);
      await expect(page.getByTestId('chat-message')).toHaveCount(1);
      await expect(page.getByTestId('chat-message')).toContainText(room.message);
      const input = page.getByLabel('Type a message…');
      await expect(input).toHaveValue('');
      if (!index) await input.fill('Draft for the kitchen only');
      if (index === 1) await page.getByTestId('provider-nav-messages').click();
      else await page.getByRole('button', { name: 'Back to conversations' }).click();
      await expect(page.getByTestId('chat-inbox')).toBeVisible();
    }
    await page.reload();
    await expect(page.getByTestId('chat-inbox')).toBeVisible();
    await expect(page).toHaveURL(`${BASE_URL}/provider/messages`);

    const customer = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await applySession(customer, first.jar);
      const customerPage = await customer.newPage();
      await seedLanguage(customerPage, 'en');
      await customerPage.goto(`${BASE_URL}/home/messages`);
      await expect(customerPage.getByTestId('chat-inbox')).toBeVisible();
      for (const room of [rooms[0], rooms[2]]) {
        const row = customerPage.getByTestId(`chat-conversation-${room.id}`);
        await expect(row).toContainText(room.message);
        await row.click();
        await expect(customerPage).toHaveURL(`${BASE_URL}/home/messages/${room.id}`);
        await expect(customerPage.getByTestId('chat-message')).toHaveCount(1);
        await expect(customerPage.getByTestId('chat-message')).toContainText(room.message);
        await customerPage.getByRole('button', { name: 'Back to conversations' }).click();
        await expect(customerPage.getByTestId('chat-inbox')).toBeVisible();
      }
      await expect(customerPage.getByTestId(`chat-conversation-${rooms[1].id}`)).toHaveCount(0);
    } finally {
      await customer.close();
    }
  });

  test('both participants read beyond fifty messages and keep their place when loading history', async ({
    page,
    context,
    browser,
  }) => {
    const categoryId = await leafCategoryId();
    const seeker = await registerSeeker('r12pages');
    const provider = await workingProvider(categoryId, 'r12pages');
    const bookingId = await scheduledBooking(seeker, provider, categoryId);
    await grantPaidChat(provider);
    await page.setViewportSize({ width: 390, height: 844 });
    await applySession(context, seeker.jar);
    await seedLanguage(page, 'en');
    await openBooking(page, bookingId);
    const conversationId = await pressMessage(page, bookingId);

    // Synthetic older history is arranged directly to cross the actual API's
    // default page boundary. Every history read and subsequent send uses the UI.
    await withDb((db) =>
      db.query(
        `INSERT INTO "Message" (id, "conversationId", "senderUserId", "senderRole", body, "createdAt")
       SELECT $1 || '-history-' || n::text, $1, $2, 'SEEKER'::"ConversationParticipantRole",
         'Earlier message ' || n::text,
         CURRENT_TIMESTAMP - INTERVAL '1 day' + n * INTERVAL '1 second'
       FROM generate_series(1, 55) AS n`,
        [conversationId, seeker.userId],
      ),
    );
    await openBooking(page, bookingId);
    await pressMessage(page, bookingId);

    const providerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await applySession(providerContext, provider.jar);
      const providerPage = await providerContext.newPage();
      await seedLanguage(providerPage, 'en');
      await providerPage.goto(`${BASE_URL}/provider/messages/${conversationId}`);

      for (const participantPage of [page, providerPage]) {
        await expect(participantPage.getByTestId('chat-message')).toHaveCount(50);
        await expect(participantPage.getByText('Earlier message 1', { exact: true })).toHaveCount(
          0,
        );
        const older = participantPage.getByTestId('chat-load-older');
        await older.scrollIntoViewIfNeeded();
        const anchor = participantPage.locator(`[data-message-id="${conversationId}-history-6"]`);
        const before = await anchor.boundingBox();
        expect(before).not.toBeNull();
        const loaded = participantPage.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            url.pathname.endsWith(`/${conversationId}/messages`) &&
            url.searchParams.get('cursor') === `${conversationId}-history-6` &&
            response.request().method() === 'GET'
          );
        });
        await older.click();
        expect((await loaded).status()).toBe(200);
        await expect(participantPage.getByTestId('chat-message')).toHaveCount(55);
        const after = await anchor.boundingBox();
        expect(after).not.toBeNull();
        expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(2);
        expect(
          await participantPage
            .getByTestId('chat-message')
            .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-message-id'))),
        ).toEqual(Array.from({ length: 55 }, (_, i) => `${conversationId}-history-${i + 1}`));
        await expect(participantPage.getByTestId('chat-load-older')).toHaveCount(0);
        await participantPage.getByTestId('chat-scroll').evaluate((element) => {
          element.scrollTop = 0;
        });
        await expect(participantPage.getByText('Earlier message 1', { exact: true })).toBeVisible();
      }

      const reply = 'A new reply after loading older history';
      await providerPage.getByLabel('Type a message…').fill(reply);
      await providerPage.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(providerPage.getByTestId('chat-message')).toHaveCount(56);
      await expect(page.getByTestId('chat-message')).toHaveCount(56, { timeout: 15_000 });
      await expect(page.getByText(reply, { exact: true }).filter({ visible: true })).toHaveCount(1);
      expect(await messagesIn(conversationId)).toHaveLength(56);
    } finally {
      await providerContext.close();
    }
  });

  test('an answer lost on the way back does not make a second conversation', async ({
    page,
    context,
  }) => {
    const categoryId = await leafCategoryId();
    const seeker: Seeker = await registerSeeker('r12l');
    const provider = await workingProvider(categoryId, 'r12l');
    const bookingId = await scheduledBooking(seeker, provider, categoryId);
    await grantPaidChat(provider);

    await page.setViewportSize({ width: 390, height: 844 });
    await applySession(context, seeker.jar);
    await seedLanguage(page, 'en');
    await openBooking(page, bookingId);

    // The request reaches the real server and is handled. Only the answer is
    // dropped, once.
    let reached = 0;
    await page.route(CONVERSATIONS, async (route) => {
      if (route.request().method() !== 'POST' || reached > 0) return route.fallback();
      reached += 1;
      await route.fetch();
      await route.abort('failed');
    });
    await page.getByTestId('booking-action-message').click();
    await expect(page.getByTestId('booking-action-message-error')).toHaveAttribute(
      'data-error',
      'NETWORK',
    );
    await expect(page.getByTestId('chat-input')).toHaveCount(0);
    const created = await conversationsOf(bookingId);
    expect(created).toHaveLength(1);

    // Pressing again opens the conversation the server already made.
    expect(await pressMessage(page, bookingId)).toBe(created[0]);
    expect(await conversationsOf(bookingId)).toEqual(created);
  });

  test('a message whose reply is lost, sent again, is stored and shown once', async ({
    page,
    context,
  }) => {
    const categoryId = await leafCategoryId();
    const seeker = await registerSeeker('r12m');
    const provider = await workingProvider(categoryId, 'r12m');
    const bookingId = await scheduledBooking(seeker, provider, categoryId);
    await grantPaidChat(provider);

    await page.setViewportSize({ width: 390, height: 844 });
    await applySession(context, seeker.jar);
    await seedLanguage(page, 'en');
    await openBooking(page, bookingId);
    const conversationId = await pressMessage(page, bookingId);
    const route = `${CONVERSATIONS}/${conversationId}/messages`;
    const text = 'Please ring the bell twice.';

    // The send reaches the real server and is stored. Only its reply is
    // dropped, once; nothing is answered on the server's behalf.
    const sentKeys: string[] = [];
    let dropped = 0;
    await page.route(route, async (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      sentKeys.push((r.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      if (dropped > 0) return r.fallback();
      dropped += 1;
      const stored = await r.fetch();
      expect(stored.status()).toBe(201);
      await r.abort('failed');
    });

    await page.getByTestId('chat-input').fill(text);
    await page.getByTestId('chat-send').click();
    await expect(page.getByRole('alert')).toBeVisible();
    // Stored once already, though the browser never heard so.
    expect((await messagesIn(conversationId)).map((m) => m.body)).toEqual([text]);
    // The text is back in the box. Sending it unchanged is the same message.
    await expect(page.getByTestId('chat-input')).toHaveValue(text);
    const replayed = page.waitForResponse(
      (r) => r.url() === route && r.request().method() === 'POST',
    );
    await page.getByTestId('chat-send').click();
    const answer = await replayed;
    expect(answer.status()).toBe(201);
    expect(((await answer.json()) as { replayed?: boolean }).replayed).toBe(true);

    expect(sentKeys).toHaveLength(2);
    expect(sentKeys[1]).toBe(sentKeys[0]);
    expect((await messagesIn(conversationId)).map((m) => m.body)).toEqual([text]);
    await expect(page.getByText(text).filter({ visible: true })).toHaveCount(1);

    // The next message, even with the same words, is a new message.
    await seekerSends(page, conversationId, text);
    expect((await messagesIn(conversationId)).map((m) => m.body)).toEqual([text, text]);
    await expect(page.getByText(text).filter({ visible: true })).toHaveCount(2);
  });

  test('offline holds the message for connection and sends it once on reconnect', async ({
    page,
    context,
  }) => {
    const categoryId = await leafCategoryId();
    const seeker = await registerSeeker('r12o');
    const provider = await workingProvider(categoryId, 'r12o');
    const bookingId = await scheduledBooking(seeker, provider, categoryId);
    await grantPaidChat(provider);

    await page.setViewportSize({ width: 390, height: 844 });
    await applySession(context, seeker.jar);
    await seedLanguage(page, 'en');
    await openBooking(page, bookingId);
    const conversationId = await pressMessage(page, bookingId);

    const posts: string[] = [];
    const endpoint = `${CONVERSATIONS}/${conversationId}/messages`;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === endpoint) posts.push(request.url());
    });
    await context.setOffline(true);
    await page.getByTestId('offline-continue').click();
    await page.getByTestId('chat-input').fill('Written while offline');
    await page.getByTestId('chat-send').click();
    const pending = page.getByTestId('chat-message-pending');
    await expect(pending).toHaveAttribute('role', 'status');
    await expect(pending).toHaveText('Waiting for connection…');
    expect(posts).toEqual([]);
    expect(await messagesIn(conversationId)).toEqual([]);

    // Back online, the held message goes out once and is then shown as sent.
    const resumed = page.waitForResponse(
      (r) => r.url() === endpoint && r.request().method() === 'POST',
    );
    await context.setOffline(false);
    expect((await resumed).status()).toBe(201);
    await expect(page.getByTestId('chat-message-pending')).toHaveCount(0);
    await expect(
      page.getByText('Written while offline').filter({ visible: true }).first(),
    ).toBeVisible();
    expect((await messagesIn(conversationId)).map((m) => m.body)).toEqual([
      'Written while offline',
    ]);
    expect(posts).toEqual([endpoint]);
  });

  test('Arabic, right-to-left, at 360, 390 and 430, by keyboard', async ({
    page,
    context,
  }, testInfo) => {
    const categoryId = await leafCategoryId();
    const seeker = await registerSeeker('r12a');
    const provider = await workingProvider(categoryId, 'r12a');
    const bookingId = await scheduledBooking(seeker, provider, categoryId);
    await grantPaidChat(provider);
    await applySession(context, seeker.jar);
    await seedLanguage(page, 'ar');

    for (const size of [
      { width: 430, height: 932 },
      { width: 390, height: 844 },
      { width: 360, height: 640 },
    ]) {
      await page.setViewportSize(size);
      await openBooking(page, bookingId);
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.getByTestId('booking-action-call')).toHaveAccessibleName('اتصال');
      await expect(page.getByTestId('booking-action-call')).toHaveAccessibleDescription(
        /مكالمة صوتية داخل التطبيق|المكالمات بانتظار الاتصال بالخادم|متصفحًا يدعم الميكروفون/,
      );
      const layout = await page.evaluate(() => {
        const box = (id: string) => {
          const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
          return { w: r.width, h: r.height, left: r.left, right: r.right };
        };
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          width: window.innerWidth,
          actions: ['booking-action-message', 'booking-action-call', 'booking-action-progress'].map(
            box,
          ),
        };
      });
      expect(layout.overflow).toBeLessThanOrEqual(0);
      for (const a of layout.actions) {
        expect(a.w).toBeGreaterThanOrEqual(44);
        expect(a.h).toBeGreaterThanOrEqual(44);
        expect(a.left).toBeGreaterThanOrEqual(0);
        expect(a.right).toBeLessThanOrEqual(layout.width);
      }
      // Right-to-left: Message is the rightmost action.
      expect(layout.actions[0].left).toBeGreaterThan(layout.actions[2].left);
      await testInfo.attach(`r12-actions-ar-${size.width}.png`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }

    // Keyboard: focus Message, press Enter, type, send with the keyboard.
    const opened = page.waitForResponse(
      (r) => r.url() === CONVERSATIONS && r.request().method() === 'POST',
    );
    await page.getByTestId('booking-action-message').focus();
    await page.keyboard.press('Enter');
    const { conversation } = (await (await opened).json()) as { conversation: { id: string } };
    const input = page.getByTestId('chat-input');
    await expect(input).toBeVisible();
    await input.focus();
    await page.keyboard.type('مرحباً، هل الموعد ما زال مناسباً؟');
    const sent = page.waitForResponse(
      (r) =>
        r.url() === `${CONVERSATIONS}/${conversation.id}/messages` &&
        r.request().method() === 'POST',
    );
    await page.keyboard.press('Enter');
    expect((await sent).status()).toBe(201);
    await expect(
      page.getByText('مرحباً، هل الموعد ما زال مناسباً؟').filter({ visible: true }).first(),
    ).toBeVisible();
    const fontSize = await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);
    await testInfo.attach('r12-chat-ar-360.png', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
