import type { PrismaTx } from '@homeservicemarketplace/database';
import type { OutboxRepository } from '../../../infrastructure/outbox/outbox.repository';
import type { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import type { LedgerService } from '../ledger/ledger.service';
import {
  type ConfirmAndActivateCommand,
  SubscriptionActivationService,
} from './subscription-activation.service';

const command: ConfirmAndActivateCommand = {
  idempotencyKey: 'annual_confirmation_purchase',
  paymentIntentId: 'purchase',
  source: 'MANUAL_REVIEW',
  externalConfirmationId: 'transfer',
  amountMinor: 8000n,
  currency: 'USD',
  confirmedAt: new Date('2027-01-30T12:15:00Z'),
  periodStartsAt: new Date('2028-02-29T12:15:00Z'),
  periodEndsAt: new Date('2029-03-04T00:00:00Z'),
  receiptMediaAssetId: 'receipt',
  reviewerUserId: 'reviewer',
  ledgerAccounts: { debitAccountId: 'cash', creditAccountId: 'income' },
};

function fixture() {
  const intent = {
    id: command.paymentIntentId,
    providerProfileId: 'provider',
    planVersionId: 'annual-pro-1',
    totalMinor: command.amountMinor,
    currency: command.currency,
    status: 'PROCESSING',
  };
  const confirmation = { id: 'confirmation', ledgerTransactionId: 'posting' };
  const subscription = { id: 'subscription', status: 'ACTIVE' };
  const post = jest.fn().mockResolvedValue({ transaction: { id: 'posting' }, replayed: false });
  const enqueue = jest.fn();
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([intent]),
    moneyPaymentConfirmation: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(confirmation),
    },
    moneyPaymentIntent: { update: jest.fn() },
    moneyManualReviewDecision: { findFirst: jest.fn().mockResolvedValue({ id: 'approval' }) },
    subscriptionPlanVersion: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ billingInterval: 'ANNUAL' }),
    },
    providerSubscription: {
      create: jest.fn().mockResolvedValue(subscription),
      update: jest.fn().mockResolvedValue(subscription),
    },
    subscriptionPeriod: {
      create: jest.fn(({ data }) => ({ id: 'period', ...data })),
    },
  };
  const service = new SubscriptionActivationService(
    {} as TransactionRunner,
    { post } as unknown as LedgerService,
    { enqueue } as unknown as OutboxRepository,
  );
  return {
    tx,
    post,
    enqueue,
    activate: (changes: Partial<ConfirmAndActivateCommand> = {}) =>
      service.confirmAndActivate({ ...command, ...changes }, tx as unknown as PrismaTx),
    replay: () => {
      tx.moneyPaymentConfirmation.findUnique.mockResolvedValue({
        ...confirmation,
        requestDigest: tx.moneyPaymentConfirmation.create.mock.calls[0][0].data.requestDigest,
        period: { ...tx.subscriptionPeriod.create.mock.results[0].value, subscription },
      });
    },
  };
}

describe('Reviewed annual expiry', () => {
  it('stores the exclusive expiry once and rejects changed expiry on replay', async () => {
    const { activate, replay, tx, post, enqueue } = fixture();
    const result = await activate();
    expect(result.periodEndsAt).toBe('2029-03-04T00:00:00.000Z');
    expect(tx.subscriptionPeriod.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        startsAt: command.periodStartsAt,
        endsAt: command.periodEndsAt,
      }),
    });
    replay();
    await expect(activate()).resolves.toEqual({ ...result, replayed: true });
    await expect(activate({ periodEndsAt: new Date('2029-03-05') })).rejects.toMatchObject({
      status: 409,
    });
    expect(tx.moneyManualReviewDecision.findFirst).toHaveBeenCalledTimes(1);
    expect(tx.subscriptionPeriod.create).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('preserves the default leap-year calculation when the reviewer omits expiry', async () => {
    const { activate, tx } = fixture();
    const result = await activate({ periodEndsAt: undefined });
    expect(result.periodEndsAt).toBe('2029-02-28T12:15:00.000Z');
    expect(tx.moneyManualReviewDecision.findFirst).not.toHaveBeenCalled();
  });

  it.each<Partial<ConfirmAndActivateCommand>>([
    { periodEndsAt: command.periodStartsAt },
    { periodEndsAt: new Date('2028-02-28') },
    { periodEndsAt: new Date(NaN) },
    { subscriptionId: 'existing' },
    { source: 'PROVIDER_WEBHOOK', receiptMediaAssetId: null, reviewerUserId: null },
  ])('refuses invalid dates and non-annual callers before any write (%j)', async (changes) => {
    const { activate, tx } = fixture();
    await expect(activate(changes)).rejects.toMatchObject({ status: 400 });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('requires an independent settlement and a matching annual decision before posting', async () => {
    const { activate, tx, post } = fixture();
    tx.moneyManualReviewDecision.findFirst.mockResolvedValue(null);
    await expect(activate()).rejects.toMatchObject({ status: 400 });
    expect(tx.moneyManualReviewDecision.findFirst).toHaveBeenCalledWith({
      where: {
        paymentIntentId: 'purchase',
        action: 'APPROVED',
        reviewerUserId: 'reviewer',
        receipt: { paymentIntentId: 'purchase', mediaAssetId: 'receipt' },
        paymentIntent: { planVersion: { billingInterval: 'ANNUAL' } },
        settlement: {
          recordedByUserId: { not: 'reviewer' },
          shamCashSubmissions: { some: { id: 'purchase', status: 'pending_review' } },
        },
      },
      select: { id: true },
    });
    expect(tx.moneyPaymentIntent.update).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});
