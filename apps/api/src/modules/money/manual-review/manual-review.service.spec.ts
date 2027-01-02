import type { PrismaTx } from '@homeservicemarketplace/database';
import type { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import type { AuditService } from '../../iam/audit/audit.service';
import type { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { ManualRailConfiguration } from '../adapters/manual/manual-rail.config';
import { moneyCommandDigest } from '../application/money-command.service';
import { ManualReviewService } from './manual-review.service';

describe('R30 fresh authorization precedes command replay', () => {
  afterEach(() => jest.restoreAllMocks());

  function fixture() {
    const request = { paymentIntentId: 'intent', expectedVersion: 3 };
    const authority = { session: 'R30', mode: 'SANDBOX' };
    const prior = {
      actorUserId: 'reviewer',
      actorSystem: null,
      action: 'R30_DECIDE',
      requestDigest: moneyCommandDigest({ userId: 'reviewer' }, 'R30_DECIDE', request, authority),
      response: { request, value: { decisionId: 'decision' }, authority },
    };
    const tx = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'reviewer' }) },
      moneyCommand: { findUnique: jest.fn().mockResolvedValue(prior), create: jest.fn() },
      $executeRaw: jest.fn(),
    };
    const permissions = {
      resolveFreshForUser: jest.fn().mockResolvedValue(new Set(['money:receipt:review'])),
    };
    const transactions = {
      run: (work: (client: PrismaTx) => Promise<unknown>) => work(tx as unknown as PrismaTx),
    };
    const service = new ManualReviewService(
      transactions as unknown as TransactionRunner,
      permissions as unknown as PermissionResolverService,
      {
        resolveBinding: jest.fn().mockResolvedValue({}),
        instruction: jest.fn().mockResolvedValue({
          market: 'SY',
          currency: 'SAR',
          minorUnitScale: 2,
          maxAmountMinor: 10000n,
          instructions: { ar: '١ ريال', en: '1 SAR' },
        }),
      } as unknown as ManualRailConfiguration,
      { record: jest.fn() } as unknown as AuditService,
      {} as NotificationsService,
    );
    const execute = jest.fn();
    const check = jest.fn().mockResolvedValue({});
    const call = (input = request) =>
      service.runMutation(
        'reviewer',
        'r30_decision_replay_key',
        'R30_DECIDE',
        input,
        'money:receipt:review',
        check,
        execute,
      );
    return { call, permissions, tx, check, execute, service };
  }

  it('keeps hosted foreign receipts reviewable for rejection only, without transfer instructions', async () => {
    jest.replaceProperty(process, 'env', { NODE_ENV: 'production', APP_ENV: 'prod' });
    const f = fixture();
    f.permissions.resolveFreshForUser.mockResolvedValue(
      new Set([
        'money:review:read',
        'money:receipt:review',
        'money:receipt:view',
        'money:receipt:settlement',
      ]),
    );
    const intent = {
      id: 'legacy',
      method: 'SHAM_CASH',
      currency: 'SAR',
      totalMinor: 100n,
      expiresAt: new Date(Date.now() + 60_000),
      status: 'AWAITING_PAYMENT',
      providerProfile: { userId: 'owner', deletedAt: null },
      binding: { adapterId: 'hsm.manual.v1', mode: 'SANDBOX' },
    };
    const receipt = {
      id: 'proof',
      createdAt: new Date(),
      submittedAt: new Date(),
      mediaAsset: {
        scanState: 'CLEAN',
        uploadCompletedAt: new Date(),
        deletedAt: null,
        erasureStartedAt: null,
      },
    };
    const tx = {
      ...f.tx,
      moneyPaymentIntent: { findUnique: jest.fn().mockResolvedValue(intent) },
      moneyManualReview: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ currentReceiptId: receipt.id, state: 'IN_REVIEW' }),
      },
      moneyManualReceiptVersion: { findMany: jest.fn().mockResolvedValue([receipt]) },
      moneyManualReviewDecision: { findMany: jest.fn().mockResolvedValue([]) },
      moneyManualSettlement: { findMany: jest.fn().mockResolvedValue([]) },
      moneyManualSettlementClaim: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaTx;
    await expect(
      f.service.detailInTransaction('reviewer', intent.id, true, tx),
    ).resolves.toMatchObject({
      instructions: null,
      uploadPolicy: null,
      availableActions: ['REJECT'],
      amount: { currency: 'SAR', amountMinor: '100' },
    });
    await expect(f.service.editable(intent.id, tx)).rejects.toMatchObject({
      details: { reason: 'OBLIGATION_NOT_EDITABLE' },
    });
    await expect(f.service.editable(intent.id, tx, undefined, true)).resolves.toMatchObject({
      intent,
    });
  });

  it('returns the same immutable value without executing again', async () => {
    const f = fixture();
    await expect(f.call()).resolves.toEqual({ decisionId: 'decision' });
    expect(f.check).toHaveBeenCalledTimes(1);
    expect(f.permissions.resolveFreshForUser).toHaveBeenCalledTimes(1);
    expect(f.execute).not.toHaveBeenCalled();
  });

  it('rejects a revoked permission before exposing a formerly valid response', async () => {
    const f = fixture();
    f.permissions.resolveFreshForUser.mockResolvedValue(new Set());
    await expect(f.call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(f.tx.moneyCommand.findUnique).not.toHaveBeenCalled();
  });

  it('rejects removal of the current admin base role even if a custom permission persists', async () => {
    const f = fixture();
    f.tx.user.findFirst.mockResolvedValue(null);
    await expect(f.call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(f.tx.moneyCommand.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a reused key with changed request data', async () => {
    const f = fixture();
    await expect(
      f.call({ paymentIntentId: 'different', expectedVersion: 3 }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'IDEMPOTENCY_CONFLICT' },
    });
    expect(f.execute).not.toHaveBeenCalled();
  });

  it('scopes both the manual queue cursor and the page to non-annual intents', async () => {
    const f = fixture();
    f.permissions.resolveFreshForUser.mockResolvedValue(new Set(['money:review:read']));
    const moneyPaymentIntent = {
      findFirst: jest.fn().mockResolvedValue({ id: 'cursor', createdAt: new Date() }),
      findMany: jest.fn().mockResolvedValue([]),
    };
    Object.assign(f.tx, { moneyPaymentIntent });
    await expect(f.service.queue('reviewer', 'cursor')).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    const manualOnly = expect.objectContaining({
      method: { in: expect.arrayContaining(['SHAM_CASH', 'SYRIATEL_CASH', 'CASH_OFFICE']) },
      shamCashSubmission: { is: null },
    });
    for (const lookup of [moneyPaymentIntent.findFirst, moneyPaymentIntent.findMany]) {
      expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ where: manualOnly }));
    }
  });

  it('excludes annual proofs in the shared gate for manual details, receipt reads and decisions', async () => {
    const f = fixture();
    const findUnique = jest.fn().mockResolvedValue(null);
    const db = { moneyPaymentIntent: { findUnique } } as unknown as PrismaTx;
    await expect(f.service.context('annual', db)).rejects.toMatchObject({ status: 404 });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'annual', shamCashSubmission: { is: null } }),
      }),
    );
    findUnique.mockResolvedValue({
      method: 'SHAM_CASH',
      providerProfile: { userId: 'owner', deletedAt: null },
      binding: { adapterId: 'hsm.manual.v1' },
    });
    await expect(f.service.context('legacy', db, 'owner')).resolves.toMatchObject({
      ownerUserId: 'owner',
    });
  });
});
