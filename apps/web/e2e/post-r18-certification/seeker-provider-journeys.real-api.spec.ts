import { grantPaidChat } from '../paid-chat-fixture';
import { instantMapFixture } from '../isolated-map-timing';
import type {
  AdminProviderReview,
  BookingDetail,
  ServiceCategoryListResponse,
} from '@homeservicemarketplace/contracts';
import { api, completeDraft, acceptTerms } from '../real-api';
import { supplyEvidence, submitVerificationCase, waitForEvidenceClean } from '../phase3-activation';
import { openReviewTask } from '../admin-review-tabs';
import {
  chooseWorkType,
  completeIntakeQuestions,
  openIntakeSection,
} from '../request-intake-helpers';
import { test, expect, request, refreshJar, isCall, command } from './fixtures';

// Genuine published onboarding endpoints establish the prerequisites. The
// independent administrator makes the actual final decision in the UI. No
// provider approval/work grant or marketplace lifecycle row is written by SQL.
test('R35 marketplace: admin approval joins request bid booking completion and review', async ({
  world,
}, info) => {
  const provider = await world.session('provider');
  const admin = await world.session('admin');
  const seeker = await world.session('seeker');
  await refreshJar(provider);
  expect((await api(provider.account.jar, '/v1/provider/bids')).status).toBe(403);
  await completeDraft(provider.account);
  await acceptTerms(provider.account);
  const ready = await api<{ canSubmit: boolean; draftVersion: number }>(
    provider.account.jar,
    '/v1/me/provider/onboarding/review',
  );
  expect(ready.status).toBe(200);
  expect(ready.body.canSubmit).toBe(true);
  await command(
    provider,
    '/v1/me/provider/onboarding/submit',
    { version: ready.body.draftVersion },
    200,
  );
  const categoryQueue = await request<{ items: { id: string; providerProfileId: string }[] }>(
    admin,
    '/v1/admin/category-applications?status=PENDING&limit=100',
  );
  expect(categoryQueue.status).toBe(200);
  const applications = categoryQueue.body.items.filter(
    (item) => item.providerProfileId === provider.account.profileId,
  );
  expect(applications).toHaveLength(1);
  for (const application of applications)
    expect(
      (
        await request(admin, '/v1/admin/category-applications/' + application.id + '/review', {
          method: 'PATCH',
          body: { action: 'APPROVE' },
        })
      ).status,
    ).toBe(200);
  const document = await supplyEvidence(provider.account, 'r35-synthetic-identity.png');
  await waitForEvidenceClean(provider.account, 90_000);
  await submitVerificationCase(provider.account);
  const reviewPath = '/v1/admin/providers/' + provider.account.profileId + '/review';
  const initial = await request<AdminProviderReview>(admin, reviewPath);
  expect(initial.status).toBe(200);
  expect(initial.body.canWork).toBe(false);
  expect(initial.body.verification?.workAccess).toBeNull();
  expect(initial.body.availableActions).toContain('approve');
  const a = admin.page;
  await a.goto('/admin/providers/' + provider.account.profileId);
  await expect(a.getByTestId('admin-provider-review-workspace')).toBeVisible();
  await openReviewTask(a, 'BASICS_IDENTITY');
  const evidencePath = '/v1/verification/documents/' + document.documentId + '/content';
  const inspected = a.waitForResponse(isCall('GET', evidencePath));
  await a.getByTestId('review-evidence-' + document.documentId).click();
  const bytes = await inspected;
  expect(bytes.status()).toBe(200);
  expect(bytes.headers()['cache-control']).toContain('no-store');
  expect(bytes.headers()['content-type']).toContain('image/png');
  await expect(a.getByTestId('identity-evidence-image')).toBeVisible();
  await expect
    .poll(() =>
      a
        .getByTestId('identity-evidence-image')
        .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
    )
    .toBe(true);
  await a.keyboard.press('Escape');
  await a.getByTestId('review-approve').click();
  await a.getByTestId('review-approval-ack').check();
  const acceptedApplication = a.waitForResponse(isCall('POST', reviewPath + '/approve'));
  await a.getByTestId('review-confirm').click();
  expect((await acceptedApplication).status()).toBe(200);
  // Response headers do not establish that the browser consumed the decision.
  // Finish the visible UI command before testing persistence through a reload.
  await expect(a.getByTestId('review-recorded-decision')).toBeVisible();
  await expect(a.getByTestId('review-recorded-decision')).toContainText('Accepted');
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await expect(a.getByTestId('admin-provider-review-workspace')).toBeVisible();
  await a.reload();
  await expect(a.getByTestId('review-approve')).toHaveCount(0);
  const approved = await request<AdminProviderReview>(admin, reviewPath);
  expect(approved.body.submission).toMatchObject({
    id: initial.body.submission!.id,
    decision: 'ACCEPTED',
  });
  expect(approved.body.provider).toMatchObject({
    onboardingState: 'ACCEPTED',
    providerStatus: 'ACTIVE',
  });
  expect(approved.body.verification).toMatchObject({
    state: 'VERIFIED',
    workAccess: { active: true, status: 'ACTIVE' },
  });
  expect(approved.body.canWork).toBe(true);
  expect(
    (await api<{ allowed: string[] }>(provider.account.jar, '/v1/me/provider/capabilities')).body
      .allowed,
  ).toContain('SUBMIT_BID');

  const s = seeker.page;
  await s.goto('/home');
  const catalog = await request<ServiceCategoryListResponse>(seeker, '/v1/services');
  expect(catalog.status).toBe(200);
  const category = catalog.body.items.find((item) => item.isLeaf && item.slug === 'plumbing');
  expect(category).toBeDefined();
  await s.getByRole('button', { name: /post\s+new job/i }).click();
  await s.getByTestId('job-service-category').selectOption(category!.id);
  await chooseWorkType(s, 'inspect');
  await openIntakeSection(s, 'intake-notes');
  await s
    .locator('#intake-description')
    .fill(`R35 ${info.project.name}: inspect a dripping kitchen tap.`);
  const intake = await completeIntakeQuestions(s);
  const posted = s.waitForResponse(isCall('POST', '/v1/me/requests'));
  await s.getByRole('button', { name: /confirm job/i }).click();
  const postedResponse = await posted;
  expect(postedResponse.status()).toBe(201);
  expect(postedResponse.request().postDataJSON()).toMatchObject({
    intakeId: intake.id,
    intakeRevision: intake.revision,
    intakeLocale: 'en',
  });
  const requestId = ((await postedResponse.json()) as { id: string }).id;
  const ownRequest = await request<{ id: string; status: string }>(
    seeker,
    '/v1/me/requests/' + requestId,
  );
  expect(ownRequest.status).toBe(200);
  expect(ownRequest.body.status).toBe('OPEN_FOR_BIDS');

  const p = provider.page;
  const asAdmin = <T>(path: string, init?: { method?: string; body?: unknown }) =>
    request<T>(admin, path, init);
  const restoreMapDelay = await instantMapFixture(asAdmin);
  const { bidId, bookingId } = await (async () => {
    await p.goto('/provider/jobs');
    const feed = await request<{ items: { id: string }[] }>(
      provider,
      '/v1/provider/available-requests',
    );
    expect(feed.status).toBe(200);
    expect(feed.body.items.map((item) => item.id)).toContain(requestId);
    await p.getByTestId('pull-up-control').click();
    await p.getByTestId('job-card-' + requestId).click();
    await p.getByTestId('job-detail-place-bid').click();
    await p.locator('#bid-price-input').fill('140');
    await p.getByRole('button', { name: '30 min', exact: true }).click();
    await p.locator('textarea').last().fill('R35 joined lifecycle offer');
    const offered = p.waitForResponse(isCall('POST', '/v1/provider/bids'));
    await p.getByRole('button', { name: 'Send Offer', exact: true }).click();
    const offeredResponse = await offered;
    expect(offeredResponse.status()).toBe(201);
    const bidId = ((await offeredResponse.json()) as { bid: { id: string } }).bid.id;
    await s.goto('/home');
    await s.locator('[data-testid="lead-card"][data-status="pending"]').click();
    // The accepted endpoint binds the selected request and bid even if list order
    // changes. A wrong card cannot satisfy this listener or the persisted checks.
    const booked = s.waitForResponse(
      isCall('POST', `/v1/me/requests/${requestId}/bids/${bidId}/accept`),
    );
    await s.getByRole('button', { name: 'Review offer', exact: true }).click();
    const review = s.getByRole('alertdialog', { name: 'Review offer' });
    await expect(review.getByText('fixed price', { exact: false })).toBeVisible();
    await review.getByRole('button', { name: 'Accept offer and confirm booking' }).click();
    const bookingResponse = await booked;
    expect(bookingResponse.status()).toBe(200);
    const booking = (await bookingResponse.json()) as {
      booking: { id: string; status: string; bidId: string };
      bid: { status: string };
    };
    expect(booking.booking).toMatchObject({ status: 'SCHEDULED', bidId });
    expect(booking.bid.status).toBe('ACCEPTED');
    return { bidId, bookingId: booking.booking.id };
  })().finally(restoreMapDelay);
  expect(
    (await request(seeker, `/v1/me/requests/${requestId}/bids/${bidId}/accept`, { method: 'POST' }))
      .status,
  ).toBe(409);
  for (const [actor, endpoint] of [
    [seeker, '/v1/me/bookings/'],
    [provider, '/v1/provider/bookings/'],
  ] as const)
    expect((await request(actor, endpoint + bookingId)).status).toBe(200);
  await grantPaidChat(provider.account, 'pro', asAdmin);
  await s.goto('/home/bookings');
  // Establish that the authenticated page has actually restored this booking
  // before the persistence reload; a document load alone does not await bootstrap.
  await expect(s.getByTestId('booking-card-' + bookingId)).toBeVisible();
  await s.reload();
  await expect(s.getByTestId('booking-card-' + bookingId)).toBeVisible();
  await s.getByTestId('booking-card-' + bookingId).click();
  const conversationOpened = s.waitForResponse(isCall('POST', '/v1/me/conversations'));
  await s.getByTestId('booking-action-message').click();
  const conversationResponse = await conversationOpened;
  expect(conversationResponse.status()).toBe(200);
  const conversationId = ((await conversationResponse.json()) as { conversation: { id: string } })
    .conversation.id;
  const hello = `R35 ${info.project.name}: please confirm arrival.`;
  const sent = s.waitForResponse(isCall('POST', `/v1/me/conversations/${conversationId}/messages`));
  await s.getByTestId('chat-input').fill(hello);
  await s.getByTestId('chat-send').click();
  expect((await sent).status()).toBe(201);
  await p.goto('/provider/bids');
  await p.getByTestId('provider-booking-message-' + bookingId).click();
  await expect(p.getByText(hello).filter({ visible: true }).first()).toBeVisible();
  const reply = `R35 ${info.project.name}: on my way.`;
  const replied = p.waitForResponse(
    isCall('POST', `/v1/provider/conversations/${conversationId}/messages`),
  );
  await p.getByLabel('Type a message…').fill(reply);
  await p.getByRole('button', { name: 'Send', exact: true }).click();
  expect((await replied).status()).toBe(201);
  const durableMessages = await request<{ items: { body: string }[] }>(
    seeker,
    `/v1/me/conversations/${conversationId}/messages`,
  );
  expect(durableMessages.status).toBe(200);
  expect(durableMessages.body.items.map((message) => message.body)).toEqual(
    expect.arrayContaining([hello, reply]),
  );
  await p.goto('/provider/bookings/' + bookingId);
  await expect(p.getByTestId('provider-booking-status')).toHaveAttribute(
    'data-status',
    'SCHEDULED',
  );
  for (const [action, status] of [
    ['start', 'IN_PROGRESS'],
    ['complete', 'COMPLETED'],
  ]) {
    const transitioned = p.waitForResponse(
      isCall('POST', `/v1/provider/bookings/${bookingId}/${action}`),
    );
    await p.getByTestId(`provider-booking-${action}-${bookingId}`).click();
    expect((await transitioned).status()).toBe(200);
    if (action === 'complete') {
      await expect(p.getByTestId('provider-booking-status')).toContainText(
        'Awaiting customer confirmation',
      );
      await s.goto('/home/bookings');
      await s.getByTestId('booking-card-' + bookingId).click();
      const confirmation = s.waitForResponse(
        isCall('POST', `/v1/me/bookings/${bookingId}/confirm-cash`),
      );
      await s.getByRole('button', { name: 'Confirm work and cash payment' }).click();
      expect((await confirmation).status()).toBe(200);
    }
    await p.reload();
    await expect(p.getByTestId('provider-booking-status')).toHaveAttribute('data-status', status);
  }
  await s.goto('/home/profile');
  await s.getByRole('button', { name: 'Completed Posts', exact: true }).click();
  await s.getByTestId('completed-post-' + bookingId).click();
  await s.getByTestId('booking-review-open').click();
  await s.getByTestId('booking-review-star-5').click();
  await s.getByTestId('booking-review-comment').fill('R35: punctual and tidy');
  const reviewed = s.waitForResponse(isCall('POST', `/v1/me/bookings/${bookingId}/review`));
  await s.getByTestId('booking-review-submit').click();
  expect((await reviewed).status()).toBe(201);
  await expect(s.getByTestId('booking-review-saved')).toBeVisible();
  await expect(s).toHaveURL('/home/bookings/' + bookingId);
  await s.reload();
  await expect(s.getByTestId('booking-review-saved-comment')).toHaveText('R35: punctual and tidy');
  await s.goto('/home/profile');
  await s.getByRole('button', { name: 'Completed Posts', exact: true }).click();
  const reopenedBooking = s.waitForResponse(isCall('GET', `/v1/me/bookings/${bookingId}`));
  await s.getByTestId('completed-post-' + bookingId).click();
  const reopenedBookingResponse = await reopenedBooking;
  info.annotations.push({
    type: 'r35-http-status',
    description: JSON.stringify({
      operation: 'REOPEN_BOOKING',
      expected: 200,
      actual: reopenedBookingResponse.status(),
    }),
  });
  expect(reopenedBookingResponse.status()).toBe(200);
  expect((await reopenedBookingResponse.json()) as BookingDetail).toMatchObject({
    id: bookingId,
    requestId,
    bidId,
    status: 'COMPLETED',
    provider: { id: provider.account.profileId, reviewCount: 1 },
  });
  await expect(s.getByTestId('booking-review-saved-comment')).toHaveText('R35: punctual and tidy');
  const providerRating = s.getByTestId('provider-rating');
  await expect(providerRating).toHaveCount(1);
  await expect(providerRating).toHaveAttribute('data-review-count', '1');
  const outsider = await world.session('outsider');
  for (const endpoint of [
    `/v1/me/requests/${requestId}`,
    `/v1/me/bookings/${bookingId}`,
    `/v1/provider/bookings/${bookingId}`,
    evidencePath,
    `/v1/me/conversations/${conversationId}/messages`,
  ])
    expect([403, 404]).toContain((await request(outsider, endpoint)).status);
  await info.attach('r35-joined-flow', {
    contentType: 'application/json',
    body: JSON.stringify({
      engine: info.project.name,
      transport: 'REAL_UI_AND_HTTP',
      submissionId: initial.body.submission!.id,
      requestId,
      bidId,
      bookingId,
      documentId: document.documentId,
      conversationId,
      providerApproval: 'INDEPENDENT_ADMIN_UI',
      completed: true,
      reviewCount: 1,
    }),
  });
});
