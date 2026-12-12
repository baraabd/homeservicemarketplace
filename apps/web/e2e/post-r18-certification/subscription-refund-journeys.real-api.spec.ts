import { randomUUID } from 'node:crypto';
import type { ManualPaymentDetailV1, MoneyMyPlanWireV1 } from '@homeservicemarketplace/contracts';
import { SUBSCRIPTION_COPY } from '../../src/app/features/subscriptions/subscriptions.copy';
import { test, expect, request, command, isCall, VERSION, type Effect } from './fixtures';

// The current product does not expose a manual-refund button. Its public,
// guarded HTTP commands are exercised through the independently UI-authenticated
// sessions, then the actual subscription UI must render the server consequence.
// This does not substitute an invented button or a Stripe response.
for (const effect of ['SUSPEND_SUBSCRIPTION', 'CANCEL_SUBSCRIPTION'] as Effect[]) {
  test(`R35 refund: ${effect} changes persisted subscription access after terminal confirmation`, async ({
    world,
  }, info) => {
    const owner = await world.session('payer');
    const reviewer = await world.session('admin');
    const recorder = await world.session('recorder');
    const item = world.project.purchases[effect];
    const boundPayment = await request<ManualPaymentDetailV1>(
      owner,
      '/v1/money/manual/intents/' + item.intent.id,
    );
    expect(boundPayment.status).toBe(200);
    expect(boundPayment.body).toMatchObject({
      paymentIntentId: item.intent.id,
      mode: 'SANDBOX',
      method: 'CASH_OFFICE',
      amount: { currency: 'XTS', amountMinor: '1000' },
    });
    const path = '/v1/money/my-plan?subscriptionId=' + item.subscriptionId;
    const loaded = owner.page.waitForResponse(isCall('GET', '/v1/money/my-plan'));
    await owner.page.goto('/provider/my-plan?subscriptionId=' + item.subscriptionId);
    expect((await loaded).status()).toBe(200);
    await expect(owner.page.getByTestId('my-plan-status')).toHaveText(
      SUBSCRIPTION_COPY.en.states.ACTIVE,
    );
    const initial = await request<MoneyMyPlanWireV1>(owner, path);
    expect(initial.status).toBe(200);
    expect(initial.body.status).toBe('ACTIVE');
    const requestId = (
      await command<{ id: string }>(
        owner,
        '/v1/money/refund-requests',
        {
          ...VERSION,
          paymentConfirmationId: item.confirmationId,
          amount: item.intent.total,
          reasonCode: 'R35_SYNTHETIC_REFUND',
        },
        202,
      )
    ).id;
    const reserved = await command<{ id: string }>(
      recorder,
      '/v1/money/review/refund-requests/' + requestId + '/reserve',
      VERSION,
      201,
    );
    // Observe the actual outbox-created operation by its read projection. A
    // bounded observation is not a second mutation or a transport retry.
    await expect
      .poll(
        async () => {
          const state = await request<{ dispatchStatus: string | null }>(
            recorder,
            '/v1/money/review/refunds/' +
              reserved.id +
              '/recovery?paymentConfirmationId=' +
              item.confirmationId,
          );
          return state.status === 200 && state.body.dispatchStatus === 'PENDING';
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    const evidence = {
      amount: item.intent.total,
      externalOperationId: 'r35-synthetic-' + randomUUID(),
      evidenceSource: 'SANDBOX_OPERATOR_SIMULATION',
    };
    const endpoint = '/v1/money/manual/review/refunds/' + reserved.id + '/evidence';
    await command(recorder, endpoint, { ...evidence, type: 'DISPATCH' }, 201);
    await command(
      reviewer,
      endpoint,
      {
        ...evidence,
        type: 'CONFIRM_SUCCEEDED',
        reference: 'R35-SYNTHETIC-RECEIVED-' + randomUUID(),
      },
      201,
    );
    expect((await request<MoneyMyPlanWireV1>(owner, path)).body.status).toBe('ACTIVE');
    const key = 'r35-query-' + randomUUID();
    for (let delivery = 0; delivery < 2; delivery += 1)
      await command(
        recorder,
        '/v1/money/review/refunds/' + reserved.id + '/query',
        VERSION,
        202,
        key,
      );
    const expected = effect === 'SUSPEND_SUBSCRIPTION' ? 'SUSPENDED' : 'CANCELLED';
    const final = await request<MoneyMyPlanWireV1>(owner, path);
    expect(final.status).toBe(200);
    expect(final.body.status).toBe(expected);
    expect(final.body.entitlements.every((entitlement) => entitlement.allowed === false)).toBe(
      true,
    );
    const refreshed = owner.page.waitForResponse(isCall('GET', '/v1/money/my-plan'));
    await owner.page.reload();
    expect((await refreshed).status()).toBe(200);
    await expect(owner.page.getByTestId('my-plan-status')).toHaveText(
      SUBSCRIPTION_COPY.en.states[expected],
    );
    const adminRecord = await request(
      reviewer,
      '/v1/money/operations/records/REFUND/' + reserved.id,
    );
    expect(adminRecord.status).toBe(200);
    expect(adminRecord.headers['cache-control']).toContain('no-store');
    const outsider = await world.session('outsider');
    expect(
      (await request(outsider, '/v1/money/my-plan?subscriptionId=' + item.subscriptionId)).status,
    ).toBe(404);
    await info.attach('r35-refund-consequence', {
      contentType: 'application/json',
      body: JSON.stringify({
        engine: info.project.name,
        effect,
        subscriptionId: item.subscriptionId,
        refundId: reserved.id,
        observedStatus: final.body.status,
        actorSeparation: true,
        rail: 'SYNTHETIC_MANUAL_XTS',
        stripeEvidence: 'NOT_TESTED',
      }),
    });
  });
}
