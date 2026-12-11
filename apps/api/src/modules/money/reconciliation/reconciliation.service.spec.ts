import { ReconciliationService } from './reconciliation.service';
import type { StatementObservation } from './statement-import.service';
import { createHash } from 'node:crypto';
import { canonicalJson } from '@homeservicemarketplace/contracts';

const now = new Date('2026-12-11T12:00:00Z');
const window = {
  id: 'window-1',
  adapterId: 'hsm.stripe.v1',
  mode: 'SANDBOX',
  accountReference: 'acct_fixture',
  currency: 'USD',
  startsAt: new Date(now.getTime() - 3_600_000),
  endsAt: now,
  leaseOwner: 'worker-1',
  leaseUntil: new Date(now.getTime() + 60_000),
  fence: 1,
  revision: 1,
  cursor: null,
};
function fixture(enabled = true) {
  const db = {
    moneyReconciliationRun: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      findUniqueOrThrow: jest.fn(),
    },
    moneyReconciliationWindow: { findUniqueOrThrow: jest.fn() },
    moneyDispatch: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({ id: 'collection-1' }),
    },
    $queryRaw: jest
      .fn()
      .mockResolvedValue([{ debit: '1000', credit: '1000', invalid: '0', groups: '2' }]),
  };
  const transactions = { run: jest.fn(async <T>(fn: (tx: typeof db) => Promise<T>) => fn(db)) };
  const statements = {
    available: jest.fn().mockReturnValue(true),
    assertScope: jest.fn(),
    page: jest.fn(),
    scope: jest.fn(),
    authority: jest.fn().mockReturnValue({
      id: 'a'.repeat(64),
      accountReference: 'acct_fixture',
      currencies: ['USD'],
    }),
  };
  const exceptions = {
    enabled: jest.fn().mockReturnValue(enabled),
    clock: jest.fn().mockResolvedValue(now),
    requireEnabled: jest.fn(),
    authorize: jest
      .fn()
      .mockResolvedValue(new Set(['money:review:read', 'money:reconciliation:run'])),
  };
  const service = new ReconciliationService(
    transactions as never,
    statements as never,
    exceptions as never,
    { record: jest.fn() } as never,
  );
  return { service, db, transactions, statements, exceptions };
}
function observation(patch: Partial<StatementObservation> = {}): StatementObservation {
  return {
    sourceEventId: 'txn_collection1',
    sourceId: 'ch_collection1',
    kind: 'COLLECTION',
    externalOperationId: 'pi_collection1',
    paymentIntentReference: 'pi_collection1',
    amountMinor: '1000',
    sourceAmountMinor: '1000',
    currency: 'USD',
    sourceCurrency: 'USD',
    feeMinor: '30',
    netMinor: '970',
    observedAt: new Date(now.getTime() - 1000).toISOString(),
    available: true,
    outcome: 'SUCCEEDED',
    factDigest: 'a'.repeat(64),
    ...patch,
  };
}
function dispatch(accountReference = window.accountReference) {
  return {
    externalOperationId: 'pi_collection1',
    refund: null,
    binding: {
      debitAccountId: 'clearing-1',
      creditAccountId: 'revenue-1',
      paymentIntent: {
        id: 'intent-1',
        totalMinor: 1000n,
        currency: 'USD',
        confirmation: {
          id: 'confirmation-1',
          amountMinor: 1000n,
          currency: 'USD',
          source: 'PROVIDER_WEBHOOK',
          externalConfirmationId: `r24c_${createHash('sha256')
            .update(
              canonicalJson([window.adapterId, window.mode, accountReference, 'pi_collection1']),
            )
            .digest('hex')}`,
          ledgerTransaction: { id: 'ledger-1', status: 'POSTED', currency: 'USD' },
          period: { id: 'period-1' },
        },
      },
    },
  };
}
describe('R34 bounded reconciliation worker', () => {
  it('is off by default and cannot infer success from an empty local table', async () => {
    const f = fixture(false);
    f.service.onModuleInit();
    await f.service.tick();
    await f.service.onModuleDestroy();
    await expect(f.service.status()).resolves.toMatchObject({
      state: 'UNAVAILABLE',
      lastSuccessAt: null,
      runId: null,
    });
    expect(f.transactions.run).not.toHaveBeenCalled();
    expect(f.statements.page).not.toHaveBeenCalled();
    const on = fixture();
    await expect(on.service.status()).resolves.toMatchObject({
      state: 'NOT_RUN',
      lastSuccessAt: null,
      runId: null,
    });
  });
  it.each([
    ['RUNNING', false, null, 0, 'UNAVAILABLE'],
    ['BLOCKED', false, null, 0, 'UNAVAILABLE'],
    ['COMPLETED', false, 'a'.repeat(64), 0, 'FAILED'],
    ['COMPLETED', true, null, 0, 'FAILED'],
    ['COMPLETED', true, 'a'.repeat(64), 1, 'FAILED'],
    ['COMPLETED', true, 'a'.repeat(64), 0, 'AVAILABLE'],
  ])(
    'status %s sourceComplete=%s digest=%s differences=%s is %s',
    async (state, sourceComplete, evidenceDigest, unmatchedCount, expected) => {
      const f = fixture();
      f.db.moneyReconciliationRun.findFirst.mockResolvedValue({
        id: 'run-1',
        state,
        sourceComplete,
        evidenceDigest,
        unmatchedCount,
        completedAt: now,
        window,
      });
      const result = await f.service.status();
      expect(result.state).toBe(expected);
      expect(result.scope).toEqual({
        mode: 'SANDBOX',
        currency: 'USD',
        startsAt: window.startsAt.toISOString(),
        endsAt: now.toISOString(),
      });
      expect(result.lastSuccessAt).toBe(expected === 'AVAILABLE' ? now.toISOString() : null);
    },
  );
  it('never counts a successful provider collection as matched without a posted balanced exact-account ledger and period', async () => {
    const f = fixture();
    const stored = dispatch();
    f.db.moneyDispatch.findMany.mockResolvedValue([stored]);
    const claim = { window } as Parameters<ReconciliationService['compare']>[1];
    await expect(
      f.service['compare'](f.db as never, claim, observation(), 'observation-1'),
    ).resolves.toEqual([]);
    f.db.$queryRaw.mockResolvedValue([{ debit: null, credit: '1000', invalid: '1', groups: '2' }]);
    expect(
      await f.service['compare'](f.db as never, claim, observation(), 'observation-1'),
    ).toContainEqual(expect.objectContaining({ kind: 'CONFIRMATION_WITHOUT_POSTING' }));
    f.db.moneyDispatch.findMany.mockResolvedValue([
      {
        ...stored,
        binding: {
          ...stored.binding,
          paymentIntent: {
            ...stored.binding.paymentIntent,
            confirmation: { ...stored.binding.paymentIntent.confirmation, period: null },
          },
        },
      },
    ]);
    expect(
      await f.service['compare'](f.db as never, claim, observation(), 'observation-1'),
    ).toContainEqual(expect.objectContaining({ kind: 'MISSING_ACTIVATION' }));
  });
  it('detects amount/currency mismatch and separates pending settlement from payment success', async () => {
    const f = fixture();
    f.db.moneyDispatch.findMany.mockResolvedValue([dispatch()]);
    const claim = { window } as Parameters<ReconciliationService['compare']>[1];
    const result = await f.service['compare'](
      f.db as never,
      claim,
      observation({ amountMinor: '999', sourceCurrency: 'EUR', available: false }),
      'observation-1',
    );
    expect(result.map((r) => r.kind)).toEqual(
      expect.arrayContaining(['AMOUNT_MISMATCH', 'CURRENCY_MISMATCH', 'TIMING_DIFFERENCE']),
    );
  });
  it.each(['RAW_PROVIDER_ID', 'OTHER_ACCOUNT'])(
    'rejects %s as confirmation authority even when the provider operation matches',
    async (scenario) => {
      const f = fixture();
      const stored = dispatch(
        scenario === 'OTHER_ACCOUNT' ? 'acct_other' : window.accountReference,
      );
      if (scenario === 'RAW_PROVIDER_ID')
        stored.binding.paymentIntent.confirmation.externalConfirmationId = 'pi_collection1';
      f.db.moneyDispatch.findMany.mockResolvedValue([stored]);
      const claim = { window } as Parameters<ReconciliationService['compare']>[1];
      expect(
        await f.service['compare'](f.db as never, claim, observation(), 'observation-1'),
      ).toContainEqual(expect.objectContaining({ kind: 'UNMATCHED_EXTERNAL_REFERENCE' }));
    },
  );
  it('detects duplicate provider operation matches and missing local authority', async () => {
    const f = fixture();
    const claim = { window } as Parameters<ReconciliationService['compare']>[1];
    expect(
      await f.service['compare'](f.db as never, claim, observation(), 'observation-1'),
    ).toContainEqual(
      expect.objectContaining({
        kind: 'UNMATCHED_EXTERNAL_REFERENCE',
        subjectType: 'ExternalObservation',
      }),
    );
    f.db.moneyDispatch.findMany.mockResolvedValue([dispatch(), dispatch()]);
    expect(
      await f.service['compare'](f.db as never, claim, observation(), 'observation-1'),
    ).toContainEqual(expect.objectContaining({ kind: 'DUPLICATE_EXTERNAL_CONFIRMATION' }));
  });
  it('preserves ambiguous refund outcomes even when money is available', async () => {
    const f = fixture();
    const stored = dispatch();
    f.db.moneyDispatch.findMany.mockResolvedValue([
      {
        ...stored,
        externalOperationId: 're_refund1',
        refund: { id: 'refund-1', amountMinor: 1000n, status: 'DISPATCHED' },
      },
    ]);
    const result = await f.service['compare'](
      f.db as never,
      { window } as Parameters<ReconciliationService['compare']>[1],
      observation({
        kind: 'REFUND',
        externalOperationId: 're_refund1',
        amountMinor: '-1000',
        outcome: 'PENDING',
      }),
      'observation-1',
    );
    expect(result).toContainEqual(
      expect.objectContaining({ kind: 'AMBIGUOUS_REFUND_OUTCOME', subjectId: 'refund-1' }),
    );
  });
  it('rejects a stale fencing token before persistence', async () => {
    const f = fixture();
    const cursor = {
      version: 1,
      runId: 'run-1',
      phase: 'PROVIDER',
      providerCursor: null,
      localCursor: null,
      pages: 0,
    } as const;
    f.db.moneyReconciliationWindow.findUniqueOrThrow.mockResolvedValue({
      ...window,
      cursor: JSON.stringify(cursor),
      fence: 2,
    });
    f.db.moneyReconciliationRun.findUniqueOrThrow.mockResolvedValue({
      id: 'run-1',
      fence: 2,
      state: 'RUNNING',
    });
    await expect(
      f.service['verifyLease'](
        f.db as never,
        { window, runId: 'run-1', fence: 1, cursor } as never,
      ),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_LEASE_LOST' } });
    expect(f.db.moneyDispatch.findMany).not.toHaveBeenCalled();
  });
});

describe('R34 server source and window choices', () => {
  it('only publishes configured currencies and opaque source identity with a DB-clock closed-window bound', async () => {
    const f = fixture();
    const result = await f.service.runs('admin-1');
    expect(result).toMatchObject({
      allowedCurrencies: ['USD'],
      source: { id: 'a'.repeat(64), kind: 'STRIPE_SANDBOX', mode: 'SANDBOX' },
      windowPolicy: { maxWindowSeconds: 86400, latestEndAt: now.toISOString() },
      canRun: true,
    });
    expect(JSON.stringify(result)).not.toContain('acct_fixture');
    f.statements.available.mockReturnValue(false);
    expect(await f.service.runs('admin-1')).toMatchObject({
      allowedCurrencies: [],
      source: null,
      canRun: false,
      status: { state: 'UNAVAILABLE' },
    });
  });
  it('rejects source rotation between UI inspection and a submitted run', async () => {
    const f = fixture();
    await expect(
      f.service.request('admin-1', {
        contractVersion: 'hsm.reconciliation.v2',
        currency: 'USD',
        startsAt: window.startsAt.toISOString(),
        endsAt: now.toISOString(),
        idempotencyKey: 'request-stable-key-1',
        expectedSourceId: 'b'.repeat(64),
      }),
    ).rejects.toMatchObject({ details: { reason: 'RECONCILIATION_SOURCE_CHANGED' } });
    expect(f.statements.page).not.toHaveBeenCalled();
    expect(f.transactions.run).not.toHaveBeenCalled();
  });
});
