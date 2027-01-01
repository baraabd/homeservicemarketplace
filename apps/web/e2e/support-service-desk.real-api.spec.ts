import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';
import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import type {
  AdminSupportSummaryResponse,
  AdminSupportTicketDetailView,
  CreateSupportTicketResponse,
  SupportTicketDetailView,
} from '@homeservicemarketplace/contracts';

import { applySession, withDb } from './booking-fixtures';
import { expectNoHorizontalPageOverflow, seedLanguage } from './fixtures';
import { LEGAL_ACCEPTANCE } from './legal-acceptance';
import { serveVendoredAssets } from './prototype-assets';
import { api, newJar, otpFor, REAL_API, registerProvider, type Account } from './real-api';

// Real cookies, OTP, HTTP, PostgreSQL and Socket.IO. Only support role grants
// are fixture writes. No ticket, message, resolution or API response is seeded
// or replaced. Static vendored fonts keep external CDN failures independent
// from service-desk acceptance. Frame probes retain event metadata, not cookies
// or message text. Traces and videos are deliberately disabled.
test.use({ trace: 'off', video: 'off' });
test.describe.configure({ mode: 'serial', timeout: 420_000 });
test.skip(!REAL_API, 'The support desk requires its real API and mailbox.');

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';
const OWNER = '/v1/me/support/tickets';
const ADMIN = '/v1/admin/support/tickets';
const key = () => randomUUID().replace(/-/g, '');

interface Actor extends Account {
  userId: string;
}

async function requester(firstName: string, lastName: string): Promise<Actor> {
  const jar = newJar();
  const email = `support-desk-${key()}@itest.local`;
  const password = `Support-${key()}-Aa1!`;
  const registered = await api<{ challengeId: string }>(jar, '/v1/auth/register', {
    method: 'POST',
    body: { email, password, firstName, lastName, legalAcceptance: LEGAL_ACCEPTANCE },
  });
  expect(registered.status, 'A fresh requester registers through the public endpoint').toBe(202);
  const verified = await api(jar, '/v1/auth/verify-otp', {
    method: 'POST',
    body: { challengeId: registered.body.challengeId, code: await otpFor(email) },
  });
  expect(verified.status).toBe(200);
  const me = await api<{ id: string }>(jar, '/v1/auth/me');
  expect(me.status).toBe(200);
  return { email, password, jar, profileId: '', userId: me.body.id };
}

async function operator(firstName: string): Promise<Actor> {
  const account = await requester(firstName, 'Support');
  await withDb(async (db) => {
    const granted = await db.query(
      `INSERT INTO "UserRole" ("userId","roleId")
       SELECT $1,id FROM "Role" WHERE name='admin' ON CONFLICT DO NOTHING`,
      [account.userId],
    );
    expect(granted.rowCount, 'An isolated operator receives the existing admin role').toBe(1);
  });
  expect((await api(account.jar, '/v1/auth/refresh', { method: 'POST' })).status).toBe(200);
  const summary = await api<AdminSupportSummaryResponse>(account.jar, `${ADMIN}/summary`);
  expect(summary.status).toBe(200);
  expect(summary.body.canRespond).toBe(true);
  expect(summary.body.myAvailability.available).toBe(false);
  return account;
}

interface SupportEvent {
  type: string;
  ticketId?: string;
  revision?: number;
  isTyping?: boolean;
  authorRole?: string;
}

function observeTransport(page: Page) {
  const probe = { acknowledged: 0, subscriptions: 0, events: [] as SupportEvent[] };
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/socket.io/') return;
    socket.on('framereceived', ({ payload }) => {
      const frame = typeof payload === 'string' ? payload : payload.toString();
      if (frame.startsWith('42[')) {
        const [name, event] = JSON.parse(frame.slice(2)) as [
          string,
          { type?: string; payload?: Omit<SupportEvent, 'type'> },
        ];
        if (name === 'connection.ack') probe.acknowledged += 1;
        if (name === 'realtime.event' && event.type?.startsWith('support.'))
          probe.events.push({ type: event.type, ...event.payload });
      } else if (frame.startsWith('43')) {
        const bracket = frame.indexOf('[');
        if (bracket < 0) return;
        const [ack] = JSON.parse(frame.slice(bracket)) as Array<{ ok?: boolean; room?: string }>;
        if (ack?.ok && ack.room?.startsWith('support:ticket:')) probe.subscriptions += 1;
      }
    });
  });
  return probe;
}

async function surface(
  browser: Browser,
  account: Account,
  options: { admin?: boolean; ar?: boolean; mobile?: boolean } = {},
) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: options.admin ? { width: 1280, height: 900 } : { width: 393, height: 852 },
    isMobile: Boolean(options.mobile),
    hasTouch: Boolean(options.mobile),
  });
  context.setDefaultTimeout(15_000);
  await applySession(context, account.jar);
  await seedLanguage(context, options.ar ? 'ar' : 'en');
  const page = await context.newPage();
  const assets = await serveVendoredAssets(page);
  const transport = observeTransport(page);
  const errors: string[] = [];
  const failedApi: Array<{ path: string; status: number }> = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.url().startsWith(REAL_API) && response.status() >= 400)
      failedApi.push({ path: new URL(response.url()).pathname, status: response.status() });
  });
  return { context, page, transport, assets, errors, failedApi };
}

type Surface = Awaited<ReturnType<typeof surface>>;

async function ready(view: Surface, route: string) {
  await view.page.goto(route);
  await expect.poll(() => view.transport.acknowledged, { timeout: 15_000 }).toBeGreaterThan(0);
}

function posted(page: Page, path: string) {
  return page.waitForResponse(
    (response) => response.url() === `${REAL_API}${path}` && response.request().method() === 'POST',
  );
}

// Ticket numbers still order the queue. Only the server-issued public code
// should be shown to a requester or agent, including after handoff or reload.
function ticketLabel(ticket: SupportTicketDetailView) {
  expect(isValidEntityCode(ticket.publicCode, 'supportTicket')).toBe(true);
  return `#${ticket.publicCode}`;
}

async function expectTicketDetail(page: Page, ticket: SupportTicketDetailView) {
  await expect(page.getByTestId('support-ticket-number').locator('bdi')).toHaveText(
    ticketLabel(ticket),
  );
}

async function selectTicket(
  page: Page,
  ticket: SupportTicketDetailView,
  surface: 'owner' | 'admin',
) {
  const prefix = surface === 'admin' ? 'admin-support-ticket' : 'support-ticket';
  const row = page.getByTestId(`${prefix}-${ticket.id}`);
  await expect(row.locator('bdi')).toHaveText(ticketLabel(ticket));
  await row.click();
  await expectTicketDetail(page, ticket);
}

async function createInUi(page: Page, subject: string, message: string, ar = false) {
  await page.getByLabel(ar ? 'الموضوع' : 'Subject', { exact: true }).fill(subject);
  await page
    .getByLabel(ar ? 'صف المشكلة أو السؤال' : 'Describe the problem or question')
    .fill(message);
  const response = posted(page, OWNER);
  await page
    .getByRole('button', { name: ar ? 'إرسال الطلب' : 'Create ticket', exact: true })
    .click();
  const result = await response;
  expect(result.status()).toBe(201);
  const data = (await result.json()) as CreateSupportTicketResponse;
  await expectTicketDetail(page, data.ticket);
  await page
    .getByTestId('help-support-page')
    .getByRole('button', { name: ar ? 'العودة' : 'Back', exact: true })
    .click();
  await selectTicket(page, data.ticket, 'owner');
  return data.ticket;
}

async function adminAction(page: Page, ticketId: string, action: string, label: string) {
  const result = posted(page, `${ADMIN}/${ticketId}/${action}`);
  await page.getByRole('button', { name: label, exact: true }).click();
  expect((await result).status()).toBe(200);
}

async function resolve(page: Page, ticketId: string, summary: string, ar = false) {
  await page.getByRole('button', { name: ar ? 'تسجيل الحل وإغلاق' : 'Resolve and close' }).click();
  const confirm = page.getByRole('button', { name: ar ? 'تأكيد' : 'Confirm', exact: true });
  await expect(confirm).toBeDisabled();
  await page
    .getByLabel(ar ? 'الحل المقدم لصاحب الطلب' : 'Resolution for the requester')
    .fill(summary);
  const result = posted(page, `${ADMIN}/${ticketId}/close`);
  await confirm.click();
  const response = await result;
  expect(response.status()).toBe(200);
  return (await response.json()) as AdminSupportTicketDetailView;
}

async function expectLatestAboveComposer(page: Page, message: string) {
  const bubble = page.getByTestId('support-message-list').getByText(message, { exact: true });
  await expect(bubble).toBeVisible();
  await expect
    .poll(async () => {
      const [text, composer, list] = await Promise.all([
        bubble.boundingBox(),
        page.getByTestId('support-composer').boundingBox(),
        page.getByTestId('support-message-list').boundingBox(),
      ]);
      return Boolean(
        text && composer && list && text.y >= list.y - 1 && text.y + text.height <= composer.y,
      );
    })
    .toBe(true);
}

async function recordEvidence(testInfo: TestInfo, views: Record<string, Surface>) {
  for (const [name, view] of Object.entries(views)) {
    await expectNoHorizontalPageOverflow(view.page);
    expect(view.assets.missing, `${name}: retained static assets`).toEqual([]);
    expect(view.failedApi, `${name}: no unexpected API failures`).toEqual([]);
    expect(view.errors, `${name}: no browser application errors`).toEqual([]);
    await view.page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  }
  await testInfo.attach('support-transport-counts', {
    contentType: 'application/json',
    body: Buffer.from(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(views).map(([name, view]) => [
            name,
            {
              acknowledged: view.transport.acknowledged,
              subscriptions: view.transport.subscriptions,
              updates: view.transport.events.filter(
                (event) => event.type === 'support.ticket.updated',
              ).length,
              typing: view.transport.events.filter((event) => event.type === 'support.typing')
                .length,
            },
          ]),
        ),
        null,
        2,
      ),
    ),
  });
}

test('customer and two support agents share queue, live conversation, handoff and durable resolution ratings', async ({
  browser,
}, testInfo) => {
  const customer = await requester('Rami', 'Customer');
  const ada = await operator('Ada');
  const sam = await operator('Sam');
  const owner = await surface(browser, customer);
  const first = await surface(browser, ada, { admin: true });
  const second = await surface(browser, sam, { admin: true });
  try {
    await ready(first, '/admin/support');
    await ready(second, '/admin/support');
    const before = await api<AdminSupportSummaryResponse>(ada.jar, `${ADMIN}/summary`);
    expect(before.status).toBe(200);
    const baseUnclosed = before.body.counts.unclosed;
    await expect(first.page.getByTestId('admin-support-unclosed-count')).toHaveText(
      String(baseUnclosed),
    );
    const availability = posted(first.page, `${ADMIN}/availability`);
    await first.page.getByRole('checkbox', { name: 'Available for tickets' }).click();
    expect((await availability).status()).toBe(200);
    await expect(first.page.getByRole('checkbox', { name: 'Available for tickets' })).toBeChecked();

    await ready(owner, '/home/support');
    const initial =
      'Please help me save my address.\n' +
      'The form keeps the old city after saving.\n'.repeat(12);
    const ticket = await createInUi(owner.page, `Address question ${key().slice(0, 8)}`, initial);
    await expect
      .poll(() =>
        first.transport.events.some(
          (event) => event.type === 'support.ticket.updated' && event.ticketId === ticket.id,
        ),
      )
      .toBe(true);
    await expect(first.page.getByTestId('admin-support-unclosed-count')).toHaveText(
      String(baseUnclosed + 1),
    );
    await expect(second.page.getByTestId(`admin-support-ticket-${ticket.id}`)).toBeVisible();
    await selectTicket(first.page, ticket, 'admin');
    await adminAction(first.page, ticket.id, 'claim', 'Claim ticket');
    await expect(owner.page.getByTestId('support-assignee')).toContainText('Ada Support');
    await expect.poll(() => owner.transport.subscriptions).toBeGreaterThan(0);
    await expect.poll(() => first.transport.subscriptions).toBeGreaterThan(0);

    const queuedResult = await api<CreateSupportTicketResponse>(customer.jar, OWNER, {
      method: 'POST',
      body: {
        subject: 'Another support question',
        message: 'Please check the notification setting.',
        idempotencyKey: key(),
        experience: 'seeker',
      },
    });
    expect(queuedResult.status).toBe(201);
    const queued = queuedResult.body.ticket;
    expect(queued.ticketNumber).toBeGreaterThan(ticket.ticketNumber);
    expect(ticketLabel(queued)).not.toBe(ticketLabel(ticket));
    expect(queued.queue.position).toBeGreaterThan(0);
    expect(queued.queue.estimatedWaitMinutes).toBeGreaterThanOrEqual(10);
    await expect(owner.page.getByTestId('support-unclosed-count')).toHaveText('2');
    await expect(first.page.getByTestId('admin-support-unclosed-count')).toHaveText(
      String(baseUnclosed + 2),
    );
    const busy = await api(ada.jar, `${ADMIN}/${queued.id}/claim`, {
      method: 'POST',
      body: { expectedRevision: queued.revision },
    });
    expect(busy.status, 'An operator cannot take two active conversations').toBe(409);
    const taken = await api(sam.jar, `${ADMIN}/${ticket.id}/claim`, {
      method: 'POST',
      body: { expectedRevision: ticket.revision },
    });
    expect(taken.status, 'A stale competing claim cannot steal the assignment').toBe(409);

    const customerInput = owner.page.getByLabel('Describe the problem or question');
    await customerInput.fill('I can reproduce the address problem.');
    await expect(first.page.getByText('The requester is typing…', { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        first.transport.events.some(
          (event) =>
            event.type === 'support.typing' &&
            event.ticketId === ticket.id &&
            event.authorRole === 'REQUESTER' &&
            event.isTyping === true,
        ),
      )
      .toBe(true);
    const ownSent = posted(owner.page, `${OWNER}/${ticket.id}/messages`);
    await customerInput.press('Enter');
    expect((await ownSent).status()).toBe(201);
    await expectLatestAboveComposer(owner.page, 'I can reproduce the address problem.');
    await expect(
      first.page
        .getByTestId('support-message-list')
        .getByText('I can reproduce the address problem.', { exact: true }),
    ).toBeVisible();
    await expect(first.page.getByText('The requester is typing…', { exact: true })).toHaveCount(0);

    const supportInput = first.page.getByLabel('Support reply');
    await supportInput.fill('Choose the new city');
    await expect(owner.page.getByText('Support is typing…', { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        owner.transport.events.some(
          (event) =>
            event.type === 'support.typing' &&
            event.ticketId === ticket.id &&
            event.authorRole === 'SUPPORT' &&
            event.isTyping === true,
        ),
      )
      .toBe(true);
    await supportInput.press('Shift+Enter');
    await supportInput.pressSequentially('then save the address.');
    const multiline = 'Choose the new city\nthen save the address.';
    await expect(supportInput).toHaveValue(multiline);
    const countBeforeIme = (
      await api<SupportTicketDetailView>(customer.jar, `${OWNER}/${ticket.id}`)
    ).body.messages.length;
    await supportInput.dispatchEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
      keyCode: 229,
    });
    await expect(supportInput).toHaveValue(multiline);
    expect(
      (await api<SupportTicketDetailView>(customer.jar, `${OWNER}/${ticket.id}`)).body.messages,
    ).toHaveLength(countBeforeIme);
    const replied = posted(first.page, `${ADMIN}/${ticket.id}/messages`);
    await supportInput.press('Enter');
    expect((await replied).status()).toBe(201);
    await expectLatestAboveComposer(owner.page, multiline);
    await expect(supportInput).toHaveValue('');

    const history = first.page.getByTestId('support-message-list');
    await history.evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(new Event('scroll'));
    });
    const incoming = 'I have checked the saved city and it is now correct.';
    const sentWhileReading = await api(customer.jar, `${OWNER}/${ticket.id}/messages`, {
      method: 'POST',
      body: { body: incoming, idempotencyKey: key() },
    });
    expect(sentWhileReading.status).toBe(201);
    await expect(
      first.page.getByRole('button', { name: 'New messages (1)', exact: true }),
    ).toBeVisible();
    expect(await history.evaluate((element) => element.scrollTop)).toBe(0);
    await first.page.getByRole('button', { name: 'New messages (1)', exact: true }).click();
    await expectLatestAboveComposer(first.page, incoming);

    await adminAction(first.page, ticket.id, 'pending', 'Mark pending');
    await expect(owner.page.getByTestId('support-ticket-status')).toHaveText('Pending');
    await selectTicket(first.page, queued, 'admin');
    await adminAction(first.page, queued.id, 'claim', 'Claim ticket');
    await selectTicket(second.page, ticket, 'admin');
    await expect(second.page.getByLabel('Support reply')).toHaveCount(0);
    await second.page.getByRole('button', { name: 'Return to queue', exact: true }).click();
    await second.page
      .getByLabel('Reason for returning the ticket to the queue')
      .fill('Ada is helping another requester; Sam will continue this conversation.');
    await adminAction(second.page, ticket.id, 'release', 'Confirm');
    await adminAction(second.page, ticket.id, 'claim', 'Claim ticket');
    await expect(owner.page.getByTestId('support-assignee')).toContainText('Sam Support');
    await adminAction(second.page, ticket.id, 'pending', 'Mark pending');
    await adminAction(second.page, ticket.id, 'resume', 'Resume work');
    const closed = await resolve(
      second.page,
      ticket.id,
      'The address now saves the selected city. The requester confirmed the correction.',
    );
    await expect(owner.page.getByTestId('support-rating-form')).toBeVisible();
    await expect(owner.page.getByTestId('support-composer')).toHaveCount(0);
    await expect(
      owner.page.getByTestId('support-message-list').getByText(incoming, { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(owner.page.getByTestId('support-unclosed-count')).toHaveText('1');
    await owner.page.getByRole('button', { name: 'Later', exact: true }).click();
    await owner.page.getByRole('button', { name: 'Rate the resolution', exact: true }).click();
    await owner.page.getByRole('radio', { name: '5 out of 5', exact: true }).check();
    await owner.page
      .getByLabel('Your feedback (optional)')
      .fill('Clear steps and a working solution.');
    const rated = posted(owner.page, `${OWNER}/${ticket.id}/rating`);
    await owner.page.getByRole('button', { name: 'Submit rating' }).click();
    expect((await rated).status()).toBe(200);
    await expect(second.page.getByTestId('support-saved-rating')).toContainText('5 out of 5');
    await owner.page.goto(`/home/support?ticket=${ticket.id}`);
    await expectTicketDetail(owner.page, ticket);
    await expect(owner.page.getByTestId('support-saved-rating')).toContainText(
      'Clear steps and a working solution.',
    );
    await expect(owner.page.getByTestId('support-rating-form')).toHaveCount(0);

    await adminAction(second.page, ticket.id, 'reopen', 'Reopen');
    await expect(owner.page.getByTestId('support-composer')).toBeVisible();
    await adminAction(second.page, ticket.id, 'claim', 'Claim ticket');
    const closedAgain = await resolve(
      second.page,
      ticket.id,
      'The follow-up check also confirms that the updated address is retained.',
    );
    expect(closed.publicCode).toBe(ticket.publicCode);
    expect(closedAgain.publicCode).toBe(ticket.publicCode);
    expect(closedAgain.currentResolution!.id).not.toBe(closed.currentResolution!.id);
    await expect(owner.page.getByTestId('support-rating-form')).toBeVisible();
    await owner.page.getByRole('radio', { name: '4 out of 5', exact: true }).check();
    const ratedAgain = posted(owner.page, `${OWNER}/${ticket.id}/rating`);
    await owner.page.getByRole('button', { name: 'Submit rating' }).click();
    expect((await ratedAgain).status()).toBe(200);
    const persisted = await api<SupportTicketDetailView>(
      customer.jar,
      `${OWNER}/${ticket.publicCode}`,
    );
    expect(persisted.status).toBe(200);
    expect(persisted.body).toMatchObject({ id: ticket.id, publicCode: ticket.publicCode });
    expect(persisted.body.resolutions.map((resolution) => resolution.rating?.score)).toEqual([
      4, 5,
    ]);
    await owner.page.getByText('Previous resolutions (1)', { exact: true }).click();
    await expect(
      owner.page.getByTestId(`support-resolution-${closed.currentResolution!.id}`),
    ).toContainText('5 out of 5');
    await resolve(
      first.page,
      queued.id,
      'Notification preferences were checked with the requester.',
    );
    await expect(first.page.getByTestId('admin-support-unclosed-count')).toHaveText(
      String(baseUnclosed),
    );
    await first.page.getByText('Workload by support agent', { exact: true }).click();
    await expect(
      first.page.getByTestId(`support-agent-row-${ada.userId}`).getByRole('cell').last(),
    ).toHaveText('1');
    await expect(
      first.page.getByTestId(`support-agent-row-${sam.userId}`).getByRole('cell').last(),
    ).toHaveText('2');
    await recordEvidence(testInfo, { customer: owner, operator_ada: first, operator_sam: second });
  } finally {
    // Stop browser heartbeats before the final preference write, including a
    // failed interaction that still had an availability request in flight.
    await Promise.all([owner.context.close(), first.context.close(), second.context.close()]);
    await api(ada.jar, `${ADMIN}/availability`, { method: 'POST', body: { available: false } });
    await api(sam.jar, `${ADMIN}/availability`, { method: 'POST', body: { available: false } });
  }
});

test('an unactivated provider uses Arabic mobile support, receives a live answer and rates the resolution', async ({
  browser,
}, testInfo) => {
  const provider = await registerProvider();
  const staff = await operator('Noor');
  expect((await api(provider.jar, '/v1/provider/available-requests')).status).toBe(403);
  const owner = await surface(browser, provider, { ar: true, mobile: true });
  const admin = await surface(browser, staff, { admin: true, ar: true });
  try {
    await ready(admin, '/admin/support');
    await ready(owner, '/provider/support');
    await expect(owner.page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(admin.page.locator('html')).toHaveAttribute('dir', 'rtl');
    const ticket = await createInUi(
      owner.page,
      'مساعدة في استكمال الملف المهني',
      'أحتاج إلى توضيح خطوة توثيق الهوية.',
      true,
    );
    await expect(owner.page.getByTestId('support-queue')).toContainText(
      'لا يوجد موظف دعم متاح حاليًا',
    );
    await selectTicket(admin.page, ticket, 'admin');
    await adminAction(admin.page, ticket.id, 'claim', 'استلام التذكرة');
    await expect.poll(() => owner.transport.subscriptions).toBeGreaterThan(0);
    await expect.poll(() => admin.transport.subscriptions).toBeGreaterThan(0);
    const input = owner.page.getByLabel('صف المشكلة أو السؤال');
    await input.fill('أريد مراجعة الوثيقة');
    await expect(admin.page.getByText('صاحب الطلب يكتب…', { exact: true })).toBeVisible();
    await input.press('Enter');
    await expect(input).toHaveValue('أريد مراجعة الوثيقة\n');
    expect(
      (await api<SupportTicketDetailView>(provider.jar, `${OWNER}/${ticket.id}`)).body.messages,
    ).toHaveLength(1);
    const sent = posted(owner.page, `${OWNER}/${ticket.id}/messages`);
    await owner.page.getByRole('button', { name: 'إرسال', exact: true }).click();
    expect((await sent).status()).toBe(201);
    await expect(
      admin.page
        .getByTestId('support-message-list')
        .getByText('أريد مراجعة الوثيقة', { exact: true }),
    ).toBeVisible();
    await admin.page
      .getByLabel('رد الدعم')
      .fill('افتح توثيق الهوية وارفع صورة واضحة ثم أرسل الملف للمراجعة.');
    await expect(owner.page.getByText('فريق الدعم يكتب…', { exact: true })).toBeVisible();
    const reply = posted(admin.page, `${ADMIN}/${ticket.id}/messages`);
    await admin.page.getByLabel('رد الدعم').press('Enter');
    expect((await reply).status()).toBe(201);
    await expectLatestAboveComposer(
      owner.page,
      'افتح توثيق الهوية وارفع صورة واضحة ثم أرسل الملف للمراجعة.',
    );
    await resolve(
      admin.page,
      ticket.id,
      'تم توضيح خطوات رفع الهوية وإرسالها للمراجعة للمهني.',
      true,
    );
    await owner.page.getByRole('radio', { name: 'تقييم 4 من 5', exact: true }).check();
    const rated = posted(owner.page, `${OWNER}/${ticket.id}/rating`);
    await owner.page.getByRole('button', { name: 'إرسال التقييم', exact: true }).click();
    expect((await rated).status()).toBe(200);
    await expect(admin.page.getByTestId('support-saved-rating')).toContainText('4 من 5');
    await owner.page.goto(`/provider/support?ticket=${ticket.id}`);
    await expectTicketDetail(owner.page, ticket);
    await expect(owner.page.getByTestId('support-saved-rating')).toContainText('4 من 5');
    await expect(
      owner.page.getByTestId(
        `support-resolution-${(await api<SupportTicketDetailView>(provider.jar, `${OWNER}/${ticket.id}`)).body.currentResolution!.id}`,
      ),
    ).toContainText('Noor Support');
    expect(
      owner.transport.events.some(
        (event) => event.type === 'support.ticket.updated' && event.ticketId === ticket.id,
      ),
    ).toBe(true);
    expect(
      admin.transport.events.some(
        (event) =>
          event.type === 'support.typing' && event.ticketId === ticket.id && event.isTyping,
      ),
    ).toBe(true);
    await recordEvidence(testInfo, { provider_mobile_ar: owner, support_desktop_ar: admin });
  } finally {
    await Promise.all([owner.context.close(), admin.context.close()]);
  }
});
