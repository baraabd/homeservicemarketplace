import { createR35Fixture, post, VERSION, type R35Fixture, type RefundEffect } from './fixture';
import type { MoneyMyPlanWireV1 } from '@homeservicemarketplace/contracts';
import { EntitlementUsageService } from '../../../src/modules/money/entitlements/entitlement-usage.service';

const real =
  process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_R35_INTEGRATION === '1'
    ? describe
    : describe.skip;
real('R35 joined money lifecycle with real infrastructure and synthetic XTS policies', () => {
  let f: R35Fixture;
  beforeAll(async () => {
    f = await createR35Fixture();
  }, 120_000);
  afterAll(async () => {
    await f?.dispose();
  }, 30_000);

  it.each<RefundEffect>(['SUSPEND_SUBSCRIPTION', 'CANCEL_SUBSCRIPTION'])(
    'R35 money: %s has one compensation and a durable server consequence',
    async (effect) => {
      const item = await f.purchase(effect);
      const initialGrants = await f.h.prisma.providerWorkAccessGrant.count({
        where: { providerProfileId: f.h.actors.owner.providerProfileId! },
      });
      const used = await f.h.app.get(EntitlementUsageService).consume(f.h.actors.owner.userId, {
        subscriptionId: item.subscriptionId,
        entitlementKey: 'r35.requests',
        usageKey: f.h.key('usage'),
      });
      expect(used).toMatchObject({ allowed: true, used: 1, remaining: 1 });
      const initialPostings = await f.h.prisma.ledgerTransaction.count();
      const result = await f.refund(item);
      const refund = await f.h.prisma.moneyRefund.findUniqueOrThrow({
        where: { id: result.refundId },
        include: { compensatingLedgerTxn: { include: { entries: true } } },
      });
      expect(refund.status).toBe('SUCCEEDED');
      expect(refund.compensatingLedgerTxn).toMatchObject({ status: 'POSTED', currency: 'XTS' });
      const entries = refund.compensatingLedgerTxn!.entries;
      expect(
        entries.filter((entry) => entry.side === 'DEBIT').map((entry) => entry.amountMinor),
      ).toEqual([1000n]);
      expect(
        entries.filter((entry) => entry.side === 'CREDIT').map((entry) => entry.amountMinor),
      ).toEqual([1000n]);
      expect(await f.h.prisma.ledgerTransaction.count()).toBe(initialPostings + 1);
      expect(
        await f.h.prisma.moneyManualRefundOperation.count({ where: { refundId: result.refundId } }),
      ).toBe(1);
      expect(
        await f.h.prisma.moneyCommand.count({
          where: {
            action: 'subscription.refund-effect',
            response: { path: ['subscriptionId'], equals: item.subscriptionId },
          },
        }),
      ).toBe(1);
      const freshOwner = await f.login('owner');
      const plan = await freshOwner.request<MoneyMyPlanWireV1>(
        '/v1/money/my-plan?subscriptionId=' + item.subscriptionId,
      );
      expect(plan.status).toBe(200);
      expect(plan.body.status).toBe(effect === 'SUSPEND_SUBSCRIPTION' ? 'SUSPENDED' : 'CANCELLED');
      expect(plan.body.entitlements).toEqual([
        expect.objectContaining({ key: 'r35.requests', allowed: false, used: 1 }),
      ]);
      await expect(
        f.h.app.get(EntitlementUsageService).consume(f.h.actors.owner.userId, {
          subscriptionId: item.subscriptionId,
          entitlementKey: 'r35.requests',
          usageKey: f.h.key('after-refund'),
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        await f.h.prisma.providerWorkAccessGrant.count({
          where: { providerProfileId: f.h.actors.owner.providerProfileId! },
        }),
      ).toBe(initialGrants);
      const adminRead = await f.reviewer.request(
        '/v1/money/operations/records/REFUND/' + result.refundId,
      );
      expect(adminRead.status).toBe(200);
      expect(adminRead.headers.get('cache-control')).toContain('no-store');
    },
    120_000,
  );

  it('R35 money: client price authority, foreign ownership and original reviewer authority are rejected', async () => {
    const item = await f.purchase('CANCEL_SUBSCRIPTION');
    const tampered = await f.owner.request('/v1/money/intents', {
      method: 'POST',
      idempotencyKey: f.h.key('tampered'),
      body: {
        ...VERSION,
        method: 'CASH_OFFICE',
        planVersionId: item.planVersionId,
        amountMinor: '1',
        currency: 'USD',
      },
    });
    expect(tampered.status).toBe(400);
    expect(
      (await f.outsider.request('/v1/money/my-plan?subscriptionId=' + item.subscriptionId)).status,
    ).toBe(404);
    expect(
      (await f.outsider.request('/v1/money/history/records/PAYMENT/' + item.intent.id)).status,
    ).toBe(404);
    const foreign = await f.outsider.request('/v1/money/refund-requests', {
      method: 'POST',
      idempotencyKey: f.h.key('foreign'),
      body: {
        ...VERSION,
        paymentConfirmationId: item.confirmationId,
        amount: item.intent.total,
        reasonCode: 'R35_SYNTHETIC_REFUND',
      },
    });
    expect(foreign.status).toBe(404);
    const request = await post<{ id: string }>(
      f.owner,
      '/v1/money/refund-requests',
      {
        ...VERSION,
        paymentConfirmationId: item.confirmationId,
        amount: item.intent.total,
        reasonCode: 'R35_SYNTHETIC_REFUND',
      },
      202,
    );
    const originalReviewer = await f.reviewer.request(
      '/v1/money/review/refund-requests/' + request.id + '/reserve',
      { method: 'POST', idempotencyKey: f.h.key('self-review'), body: VERSION },
    );
    expect(originalReviewer.status).toBe(409);
    expect(
      await f.h.prisma.moneyRefund.count({ where: { paymentConfirmationId: item.confirmationId } }),
    ).toBe(0);
  }, 120_000);
});
