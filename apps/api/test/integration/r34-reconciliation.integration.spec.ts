import { createHash, randomUUID } from 'node:crypto';
import { initAccessReferences, type PrismaClient } from '@homeservicemarketplace/database';
import {
  canonicalJson,
  type FinancialReconciliationActionRequestV2,
} from '@homeservicemarketplace/contracts';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';
import { fixture, settings, clock } from '../support/r29-stripe.fixture';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { AuditEventRepository } from '../../src/infrastructure/persistence/iam/audit-event.repository';
import { RoleRepository } from '../../src/infrastructure/persistence/iam/role.repository';
import { LedgerRepository } from '../../src/infrastructure/persistence/ledger/ledger.repository';
import { AuditService } from '../../src/modules/iam/audit/audit.service';
import { PermissionResolverService } from '../../src/modules/iam/authorization/services/permission-resolver.service';
import { LedgerService } from '../../src/modules/money/ledger/ledger.service';
import { StripeSandboxConfiguration } from '../../src/modules/money/adapters/stripe/stripe-sandbox.config';
import { StripeSdk } from '../../src/modules/money/adapters/stripe/stripe-sdk';
import { StatementImportService } from '../../src/modules/money/reconciliation/statement-import.service';
import { ReconciliationService } from '../../src/modules/money/reconciliation/reconciliation.service';
import { ReconciliationExceptionService } from '../../src/modules/money/reconciliation/reconciliation-exception.service';
import { ReconciliationOutboxHandler } from '../../src/modules/money/reconciliation/reconciliation-outbox.handler';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const id = () => `r34-${randomUUID()}`;
const digest = 'a'.repeat(64);
const START = new Date(clock - 3_600_000).toISOString();
const END = new Date(clock).toISOString();
const caps = [
  'money:review:read',
  'money:reconciliation:run',
  'money:reconciliation:review',
  'money:reconciliation:approve',
];
const system = { kind: 'SYSTEM', system: 'r34-integration-fixture' } as const;

// Real services + PostgreSQL migrations/triggers. Only the authenticated Stripe
// SDK transport is a controlled contract double. This is not Stripe acceptance.
suite('R34 reconciliation runtime — isolated real PostgreSQL', () => {
  let isolated: IsolatedDatabase;
  let prisma: PrismaClient;
  let transactions: TransactionRunner;
  let permissions: PermissionResolverService;
  let audit: AuditService;
  let outbox: OutboxRepository;
  let ledger: LedgerService;
  let maker: { userId: string; roleId: string };
  let checker: { userId: string; roleId: string };
  beforeAll(async () => {
    isolated = await createIsolatedDatabase('r34_reconciliation');
    prisma = isolated.prisma;
    await initAccessReferences(prisma, { apply: true });
    const database = { client: prisma } as PrismaService;
    transactions = new TransactionRunner(database);
    permissions = new PermissionResolverService(
      new RoleRepository(database),
      {} as never,
      {} as never,
    );
    audit = new AuditService(new AuditEventRepository(database));
    outbox = new OutboxRepository(database);
    ledger = new LedgerService(new LedgerRepository(database), transactions, audit, permissions);
    maker = await actor(caps);
    checker = await actor(caps);
  }, 60_000);
  afterAll(async () => {
    await isolated?.dispose();
  });

  async function actor(grants: string[], role = 'admin') {
    const base = await prisma.role.findUniqueOrThrow({ where: { name: role } });
    const extra = await prisma.role.create({ data: { name: id() } });
    for (const key of grants) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({
        data: { roleId: extra.id, permissionId: permission.id },
      });
    }
    const user = await prisma.user.create({
      data: {
        email: `${id()}@example.invalid`,
        firstName: 'Synthetic',
        lastName: 'R34',
        status: 'ACTIVE',
        userRoles: { create: [{ roleId: base.id }, { roleId: extra.id }] },
      },
    });
    return { userId: user.id, roleId: extra.id };
  }
  function runtime() {
    const f = fixture();
    const input = settings();
    input.accountReference = `acct_${randomUUID().replaceAll('-', '')}`;
    input.bindings[0].accountReference = input.accountReference;
    f.client.accounts.retrieve.mockResolvedValue({ id: input.accountReference, object: 'account' });
    const list = jest.fn().mockResolvedValue({ object: 'list', has_more: false, data: [] });
    Object.assign(f.client, { balanceTransactions: { list } });
    const configuration = new StripeSandboxConfiguration(input, () => clock);
    const statements = new StatementImportService(
      new StripeSdk(configuration, f.SdkDouble, () => clock),
      configuration,
    );
    const config = { get: jest.fn().mockReturnValue(true) };
    const exceptions = new ReconciliationExceptionService(
      transactions,
      permissions,
      audit,
      outbox,
      config as never,
    );
    const service = new ReconciliationService(transactions, statements, exceptions, audit);
    const fresh = () => new ReconciliationService(transactions, statements, exceptions, audit);
    const request = (patch: Record<string, unknown> = {}) => ({
      contractVersion: 'hsm.reconciliation.v2',
      currency: 'USD',
      startsAt: START,
      endsAt: END,
      idempotencyKey: id(),
      ...patch,
    });
    return {
      service,
      fresh,
      statements,
      exceptions,
      config,
      list,
      account: input.accountReference,
      request,
    };
  }
  function charge(suffix = randomUUID().replaceAll('-', '')) {
    return {
      id: `txn_${suffix}`,
      object: 'balance_transaction',
      amount: 1000,
      fee: 30,
      net: 970,
      currency: 'usd',
      created: clock / 1000 - 10,
      status: 'available',
      type: 'charge',
      source: {
        id: `ch_${suffix}`,
        object: 'charge',
        payment_intent: `pi_${suffix}`,
        livemode: false,
        amount: 1000,
        amount_captured: 1000,
        currency: 'usd',
        paid: true,
        captured: true,
        status: 'succeeded',
      },
    };
  }
  async function finish(f: ReturnType<typeof runtime>, runId: string) {
    for (let i = 0; i < 10; i += 1) {
      const row = await prisma.moneyReconciliationRun.findUniqueOrThrow({ where: { id: runId } });
      if (row.state !== 'RUNNING') return row;
      await f.service.tick();
    }
    return prisma.moneyReconciliationRun.findUniqueOrThrow({ where: { id: runId } });
  }
  async function seedCollection(
    f: ReturnType<typeof runtime>,
    row: ReturnType<typeof charge>,
    withPeriod = true,
  ) {
    const provider = await actor([], 'provider');
    const profile = await prisma.providerProfile.create({
      data: { userId: provider.userId, displayName: 'Synthetic R34', initials: 'R3' },
    });
    const plan = await prisma.subscriptionPlanVersion.create({
      data: {
        planKey: id(),
        version: 1,
        billingInterval: 'MONTHLY',
        currency: 'USD',
        priceMinor: 1000n,
        entitlements: [],
        publishedAt: new Date(clock - 7200_000),
      },
    });
    const intent = await prisma.moneyPaymentIntent.create({
      data: {
        providerProfileId: profile.id,
        planVersionId: plan.id,
        method: 'STRIPE',
        currency: 'USD',
        subtotalMinor: 1000n,
        discountMinor: 0n,
        totalMinor: 1000n,
        idempotencyKey: id(),
        requestDigest: digest,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const debit = await ledger.openAccount(system, {
      key: id(),
      ownerType: 'PLATFORM',
      currency: 'USD',
    });
    const credit = await ledger.openAccount(system, {
      key: id(),
      ownerType: 'PLATFORM',
      currency: 'USD',
    });
    await prisma.moneyIntentBinding.create({
      data: {
        paymentIntentId: intent.id,
        adapterId: 'hsm.stripe.v1',
        mode: 'SANDBOX',
        accountReference: f.account,
        currency: 'USD',
        configVersion: 'r34-synthetic',
        debitAccountId: debit.account.id,
        creditAccountId: credit.account.id,
      },
    });
    const posting = await ledger.post(system, {
      idempotencyKey: id(),
      currency: 'USD',
      description: 'Synthetic R34 collection',
      lines: [
        { accountId: debit.account.id, side: 'DEBIT', amountMinor: 1000n },
        { accountId: credit.account.id, side: 'CREDIT', amountMinor: 1000n },
      ],
    });
    // Match the economic identity persisted by processExternalEvent. The raw
    // Stripe payment-intent ID belongs to the event/dispatch, not confirmation.
    const confirmationIdentity = ['hsm.stripe.v1', 'SANDBOX', f.account, row.source.payment_intent];
    const externalConfirmationId = `r24c_${createHash('sha256')
      .update(canonicalJson(confirmationIdentity))
      .digest('hex')}`;
    const saved = await prisma.$transaction(async (tx) => {
      await tx.moneyPaymentIntent.update({
        where: { id: intent.id },
        data: { status: 'PROCESSING' },
      });
      const attempt = await tx.moneyPaymentAttempt.create({
        data: { paymentIntentId: intent.id, attemptNo: 1 },
      });
      await tx.moneyPaymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'SUCCEEDED', externalAttemptId: row.source.payment_intent },
      });
      await tx.moneyPaymentIntent.update({
        where: { id: intent.id },
        data: { status: 'SUCCEEDED' },
      });
      const confirmation = await tx.moneyPaymentConfirmation.create({
        data: {
          paymentIntentId: intent.id,
          source: 'PROVIDER_WEBHOOK',
          externalConfirmationId,
          amountMinor: 1000n,
          currency: 'USD',
          confirmedAt: new Date(row.created * 1000),
          ledgerTransactionId: posting.transaction.id,
          idempotencyKey: id(),
          requestDigest: digest,
        },
      });
      if (withPeriod) {
        const subscription = await tx.providerSubscription.create({
          data: { providerProfileId: profile.id, planVersionId: plan.id },
        });
        await tx.subscriptionPeriod.create({
          data: {
            subscriptionId: subscription.id,
            paymentConfirmationId: confirmation.id,
            startsAt: new Date(clock),
            endsAt: new Date(clock + 86_400_000),
          },
        });
        await tx.providerSubscription.update({
          where: { id: subscription.id },
          data: { status: 'ACTIVE' },
        });
      }
      const command = await tx.moneyCommand.create({
        data: {
          idempotencyKey: id(),
          actorSystem: 'r34-integration-fixture',
          action: 'r34.fixture',
          contractVersion: 'hsm.money.v1',
          requestDigest: digest,
          response: {},
        },
      });
      const dispatch = await tx.moneyDispatch.create({
        data: {
          kind: 'COLLECTION',
          commandId: command.id,
          paymentIntentId: intent.id,
          paymentAttemptId: attempt.id,
          providerIdempotencyKey: id(),
        },
      });
      await tx.moneyDispatch.update({
        where: { id: dispatch.id },
        data: { status: 'SUCCEEDED', externalOperationId: row.source.payment_intent },
      });
      return { confirmationId: confirmation.id };
    });
    return {
      ...saved,
      intent,
      debitId: debit.account.id,
      creditId: credit.account.id,
      postingId: posting.transaction.id,
    };
  }

  it('creates permission definitions without granting any financial capability to admin', async () => {
    const admin = await prisma.role.findUniqueOrThrow({ where: { name: 'admin' } });
    expect(
      await prisma.rolePermission.count({
        where: { roleId: admin.id, permission: { key: { startsWith: 'money:reconciliation:' } } },
      }),
    ).toBe(0);
  });
  it('requires a durable immutable observation for external subjects and preserves the closed subject taxonomy', async () => {
    const window = await prisma.moneyReconciliationWindow.create({
      data: {
        adapterId: 'hsm.stripe.v1',
        mode: 'SANDBOX',
        accountReference: id(),
        currency: 'USD',
        startsAt: new Date(START),
        endsAt: new Date(END),
      },
    });
    const observation = await prisma.moneyReconciliationObservation.create({
      data: {
        windowId: window.id,
        adapterId: window.adapterId,
        mode: window.mode,
        accountReference: window.accountReference,
        currency: window.currency,
        sourceEventId: id(),
        payloadDigest: digest,
        observedAt: new Date(clock - 10_000),
      },
    });
    await expect(
      prisma.moneyReconciliationException.create({
        data: {
          kind: 'UNMATCHED_EXTERNAL_REFERENCE',
          subjectType: 'UnrecognizedSubject',
          subjectId: observation.id,
        },
      }),
    ).rejects.toThrow('MoneyReconciliationException_subject_type');
    await expect(
      prisma.moneyReconciliationException.create({
        data: {
          kind: 'UNMATCHED_EXTERNAL_REFERENCE',
          subjectType: 'ExternalObservation',
          subjectId: id(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    const exception = await prisma.moneyReconciliationException.create({
      data: {
        kind: 'UNMATCHED_EXTERNAL_REFERENCE',
        subjectType: 'ExternalObservation',
        subjectId: observation.id,
      },
    });
    await expect(
      prisma.moneyReconciliationException.update({
        where: { id: exception.id },
        data: { subjectType: 'LedgerTransaction', subjectId: id() },
      }),
    ).rejects.toThrow('A reconciliation exception keeps its original identity');
    await expect(
      prisma.moneyReconciliationObservation.delete({ where: { id: observation.id } }),
    ).rejects.toThrow('Approved policy and reconciliation evidence are append-only');
    expect(
      await prisma.moneyReconciliationException.findUnique({ where: { id: exception.id } }),
    ).toMatchObject({ subjectType: 'ExternalObservation', subjectId: observation.id });
  });
  it('binds external case provenance to source scope, digest and time while allowing overlapping window identities', async () => {
    const scope = {
      adapterId: 'hsm.stripe.v1',
      mode: 'SANDBOX' as const,
      accountReference: id(),
      currency: 'USD',
      startsAt: new Date(START),
      endsAt: new Date(END),
    };
    const original = await prisma.moneyReconciliationWindow.create({ data: scope });
    const observation = await prisma.moneyReconciliationObservation.create({
      data: {
        windowId: original.id,
        adapterId: scope.adapterId,
        mode: scope.mode,
        accountReference: scope.accountReference,
        currency: scope.currency,
        sourceEventId: id(),
        payloadDigest: digest,
        observedAt: new Date(clock - 10_000),
      },
    });
    const exception = await prisma.moneyReconciliationException.create({
      data: {
        kind: 'TIMING_DIFFERENCE',
        subjectType: 'ExternalObservation',
        subjectId: observation.id,
      },
    });
    const caseData = {
      exceptionId: exception.id,
      severity: 'WARNING' as const,
      originalEvidenceDigest: digest,
      lastCheckedAt: new Date(clock),
    };
    await expect(
      prisma.moneyReconciliationCase.create({
        data: { ...caseData, windowId: original.id, originalEvidenceDigest: 'b'.repeat(64) },
      }),
    ).rejects.toThrow(
      'External observation cases must retain source scope, digest and time bounds',
    );
    for (const patch of [
      { adapterId: 'hsm.other.v1' },
      { mode: 'LIVE' as const },
      { accountReference: id() },
      { currency: 'SEK' },
      { startsAt: new Date(clock - 9_000) },
      { endsAt: observation.observedAt },
    ]) {
      const mismatched = await prisma.moneyReconciliationWindow.create({
        data: { ...scope, ...patch },
      });
      await expect(
        prisma.moneyReconciliationCase.create({
          data: { ...caseData, windowId: mismatched.id },
        }),
      ).rejects.toThrow(
        'External observation cases must retain source scope, digest and time bounds',
      );
    }
    const overlap = await prisma.moneyReconciliationWindow.create({
      data: { ...scope, startsAt: observation.observedAt },
    });
    expect(overlap.id).not.toBe(observation.windowId);
    const saved = await prisma.moneyReconciliationCase.create({
      data: { ...caseData, windowId: overlap.id },
    });
    expect(saved).toMatchObject({
      exceptionId: exception.id,
      windowId: overlap.id,
      originalEvidenceDigest: observation.payloadDigest,
    });
    await expect(
      prisma.moneyReconciliationCase.update({
        where: { exceptionId: exception.id },
        data: { windowId: original.id },
      }),
    ).rejects.toThrow('Reopening preserves original exception evidence');
  });
  it('requires an active administrator with the separate run capability and closed bounded sandbox window', async () => {
    const f = runtime();
    const reader = await actor(['money:review:read']);
    const provider = await actor(caps, 'provider');
    await expect(f.service.request(reader.userId, f.request())).rejects.toMatchObject({
      status: 403,
    });
    await expect(f.service.request(provider.userId, f.request())).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      f.service.request(
        maker.userId,
        f.request({ endsAt: new Date(Date.now() + 3600_000).toISOString() }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      f.service.request(maker.userId, f.request({ accountReference: 'acct_forged' })),
    ).rejects.toMatchObject({ status: 400 });
    expect(f.list).not.toHaveBeenCalled();
  });
  it('deduplicates concurrent requests, reads independent source once and preserves ledger/confirmation/subscription history', async () => {
    const f = runtime();
    const row = charge();
    const payment = await seedCollection(f, row);
    f.list.mockResolvedValue({ object: 'list', has_more: false, data: [row] });
    const before = await Promise.all([
      prisma.ledgerTransaction.count(),
      prisma.moneyPaymentConfirmation.count(),
      prisma.subscriptionPeriod.count(),
      prisma.moneyRefund.count(),
    ]);
    const input = f.request();
    const [one, two] = await Promise.all([
      f.service.request(maker.userId, input),
      f.service.request(maker.userId, input),
    ]);
    expect(one.id).toBe(two.id);
    const result = await finish(f, one.id);
    expect(result).toMatchObject({
      state: 'COMPLETED',
      sourceComplete: true,
      matchedCount: 1,
      unmatchedCount: 0,
    });
    expect(result.evidenceDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(f.list).toHaveBeenCalledTimes(1);
    expect(
      await Promise.all([
        prisma.ledgerTransaction.count(),
        prisma.moneyPaymentConfirmation.count(),
        prisma.subscriptionPeriod.count(),
        prisma.moneyRefund.count(),
      ]),
    ).toEqual(before);
    expect(
      await prisma.ledgerTransaction.findUnique({ where: { id: payment.postingId } }),
    ).toMatchObject({ status: 'POSTED' });
    await expect(f.service.status()).resolves.toMatchObject({
      state: 'AVAILABLE',
      scope: { mode: 'SANDBOX', currency: 'USD' },
    });
  });
  it('matches an independently observed refund only against its original account binding and posted compensation', async () => {
    const f = runtime();
    const row = charge();
    const payment = await seedCollection(f, row);
    const externalRefundId = `re_${randomUUID().replaceAll('-', '')}`;
    const refund = await prisma.moneyRefund.create({
      data: {
        paymentConfirmationId: payment.confirmationId,
        amountMinor: 500n,
        currency: 'USD',
        reasonCode: 'SYNTHETIC_REFUND',
        idempotencyKey: id(),
        requestDigest: digest,
      },
    });
    const compensation = await ledger.post(system, {
      idempotencyKey: id(),
      currency: 'USD',
      description: 'Synthetic R34 refund',
      externalReference: `money.refund:${refund.id}`,
      lines: [
        { accountId: payment.creditId, side: 'DEBIT', amountMinor: 500n },
        { accountId: payment.debitId, side: 'CREDIT', amountMinor: 500n },
      ],
    });
    await prisma.$transaction(async (tx) => {
      await tx.moneyRefund.update({ where: { id: refund.id }, data: { status: 'DISPATCHED' } });
      await tx.moneyRefund.update({
        where: { id: refund.id },
        data: {
          status: 'SUCCEEDED',
          externalRefundId,
          compensatingLedgerTransactionId: compensation.transaction.id,
        },
      });
      const command = await tx.moneyCommand.create({
        data: {
          idempotencyKey: id(),
          actorSystem: 'r34-integration-fixture',
          action: 'r34.fixture',
          contractVersion: 'hsm.money.v1',
          requestDigest: digest,
          response: {},
        },
      });
      const dispatch = await tx.moneyDispatch.create({
        data: {
          kind: 'REFUND',
          commandId: command.id,
          paymentIntentId: payment.intent.id,
          refundId: refund.id,
          providerIdempotencyKey: id(),
        },
      });
      await tx.moneyDispatch.update({
        where: { id: dispatch.id },
        data: { status: 'SUCCEEDED', externalOperationId: externalRefundId },
      });
    });
    const before = await Promise.all([
      prisma.ledgerTransaction.count(),
      prisma.moneyRefund.count(),
      prisma.subscriptionPeriod.count(),
    ]);
    f.list.mockResolvedValue({
      object: 'list',
      has_more: false,
      data: [
        row,
        {
          ...row,
          id: `txn_${randomUUID().replaceAll('-', '')}`,
          amount: -500,
          fee: 0,
          net: -500,
          type: 'refund',
          source: {
            id: externalRefundId,
            object: 'refund',
            payment_intent: row.source.payment_intent,
            amount: 500,
            currency: 'usd',
            status: 'succeeded',
          },
        },
      ],
    });
    const run = await f.service.request(maker.userId, f.request());
    expect(await finish(f, run.id)).toMatchObject({
      state: 'COMPLETED',
      sourceComplete: true,
      matchedCount: 2,
      unmatchedCount: 0,
    });
    expect(
      await Promise.all([
        prisma.ledgerTransaction.count(),
        prisma.moneyRefund.count(),
        prisma.subscriptionPeriod.count(),
      ]),
    ).toEqual(before);
  });
  it('resumes paging with a new worker, de-duplicates overlap, and preserves globally immutable evidence', async () => {
    const f = runtime();
    const first = charge(),
      second = charge();
    f.list
      .mockResolvedValueOnce({ object: 'list', has_more: true, data: [first] })
      .mockResolvedValue({ object: 'list', has_more: false, data: [first, second] });
    const run = await f.service.request(maker.userId, f.request());
    await f.service.tick();
    f.service = f.fresh();
    const result = await finish(f, run.id);
    expect(result).toMatchObject({ state: 'COMPLETED', unmatchedCount: 2, matchedCount: 0 });
    expect(f.list).toHaveBeenLastCalledWith(expect.objectContaining({ starting_after: first.id }));
    expect(
      await prisma.moneyReconciliationObservation.count({ where: { accountReference: f.account } }),
    ).toBe(2);
    const observation = await prisma.moneyReconciliationObservation.findFirstOrThrow({
      where: { accountReference: f.account },
    });
    await expect(
      prisma.moneyReconciliationObservation.update({
        where: { id: observation.id },
        data: { payloadDigest: 'b'.repeat(64) },
      }),
    ).rejects.toThrow();
    await expect(f.service.status()).resolves.toMatchObject({
      state: 'FAILED',
      reason: 'RECONCILIATION_EXCEPTIONS_PRESENT',
    });
  });
  it('discards a late provider page after another worker replaces its lease fence', async () => {
    const f = runtime();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: (value: unknown) => void;
    const provider = new Promise((resolve) => {
      release = resolve;
    });
    f.list.mockImplementation(async () => {
      entered();
      return provider;
    });
    const run = await f.service.request(maker.userId, f.request());
    const late = f.service.tick();
    await started;
    await prisma.moneyReconciliationWindow.update({
      where: { id: run.windowId },
      data: {
        fence: { increment: 1 },
        revision: { increment: 1 },
        leaseOwner: null,
        leaseUntil: null,
      },
    });
    release({ object: 'list', has_more: false, data: [charge()] });
    await late;
    expect(
      await prisma.moneyReconciliationObservation.count({ where: { accountReference: f.account } }),
    ).toBe(0);
    f.list.mockResolvedValue({ object: 'list', has_more: false, data: [] });
    expect(await finish(f, run.id)).toMatchObject({
      state: 'COMPLETED',
      matchedCount: 0,
      unmatchedCount: 0,
    });
  });
  it('retains the cursor on rate limit and blocks conflicting immutable source facts on retry', async () => {
    const f = runtime();
    const row = charge();
    f.list.mockRejectedValueOnce({ statusCode: 429, message: 'synthetic private data' });
    const run = await f.service.request(maker.userId, f.request());
    await f.service.tick();
    expect(await prisma.moneyReconciliationRun.findUnique({ where: { id: run.id } })).toMatchObject(
      { state: 'RUNNING', sourceComplete: false, failureCode: 'STRIPE_STATEMENT_RATE_LIMITED' },
    );
    await prisma.moneyReconciliationWindow.update({
      where: { id: run.windowId },
      data: { leaseOwner: null, leaseUntil: null },
    });
    f.list.mockResolvedValue({ object: 'list', has_more: false, data: [row] });
    await finish(f, run.id);
    const second = await f.service.request(maker.userId, f.request());
    f.list.mockResolvedValue({
      object: 'list',
      has_more: false,
      data: [{ ...row, amount: 999, net: 969 }],
    });
    expect(await finish(f, second.id)).toMatchObject({
      state: 'BLOCKED',
      sourceComplete: false,
      failureCode: 'RECONCILIATION_OBSERVATION_CONFLICT',
    });
    expect(
      await prisma.moneyReconciliationObservation.count({ where: { accountReference: f.account } }),
    ).toBe(1);
  });
  it('detects missing activation without granting entitlements or changing money', async () => {
    const f = runtime();
    const row = charge();
    await seedCollection(f, row, false);
    f.list.mockResolvedValue({ object: 'list', has_more: false, data: [row] });
    const count = await prisma.subscriptionPeriod.count();
    const run = await f.service.request(maker.userId, f.request());
    expect(await finish(f, run.id)).toMatchObject({ unmatchedCount: 1, state: 'COMPLETED' });
    expect(
      await prisma.moneyReconciliationException.count({
        where: { kind: 'MISSING_ACTIVATION', operation: { windowId: run.windowId } },
      }),
    ).toBe(1);
    expect(await prisma.subscriptionPeriod.count()).toBe(count);
  });
  it('requires a separate current checker, preserves immutable decisions, handles stale concurrent proposals, and schedules durable rechecks', async () => {
    const f = runtime();
    f.list.mockResolvedValue({ object: 'list', has_more: false, data: [charge()] });
    const run = await f.service.request(maker.userId, f.request());
    await finish(f, run.id);
    const operation = await prisma.moneyReconciliationCase.findFirstOrThrow({
      where: { windowId: run.windowId },
    });
    let proposal: FinancialReconciliationActionRequestV2 = {
      contractVersion: 'hsm.reconciliation.v2',
      exceptionId: operation.exceptionId,
      action: 'RESOLVE',
      expectedRevision: 0,
      reasonCode: 'SOURCE_REVIEWED',
      correctionTransactionId: null,
      dryRun: true,
      idempotencyKey: id(),
      payloadHash: null,
      approvalDecisionId: null,
    };
    const preview = await f.exceptions.action(maker.userId, proposal);
    proposal = { ...proposal, dryRun: false, payloadHash: preview.payloadHash };
    await expect(f.exceptions.action(maker.userId, proposal)).rejects.toMatchObject({
      details: { reason: 'RECONCILIATION_CHECKER_REQUIRED' },
    });
    await expect(
      f.exceptions.approve(maker.userId, {
        contractVersion: proposal.contractVersion,
        makerUserId: maker.userId,
        proposal,
        idempotencyKey: id(),
      }),
    ).rejects.toThrow();
    const submitted = await f.exceptions.submitProposal(maker.userId, {
      contractVersion: proposal.contractVersion,
      proposal,
      idempotencyKey: id(),
    });
    const retrieved = await f.exceptions.proposal(checker.userId, submitted.id);
    expect(retrieved).toMatchObject({ status: 'PENDING_APPROVAL', canApprove: true, proposal });
    expect(
      (await f.exceptions.proposals(checker.userId, proposal.exceptionId)).items.map(
        (item) => item.id,
      ),
    ).toContain(submitted.id);
    const approval = await f.exceptions.approveSubmitted(checker.userId, submitted.id, {
      contractVersion: proposal.contractVersion,
      idempotencyKey: id(),
    });
    proposal = { ...proposal, approvalDecisionId: approval.approvalDecisionId };
    const accepted = await f.exceptions.action(maker.userId, proposal);
    await expect(f.exceptions.action(maker.userId, proposal)).resolves.toEqual(accepted);
    await expect(
      prisma.moneyReconciliationDecision.update({
        where: { id: accepted.decisionId! },
        data: { reasonCode: 'REWRITE_HISTORY' },
      }),
    ).rejects.toThrow();
    expect(
      (
        await prisma.moneyReconciliationCase.findUniqueOrThrow({
          where: { exceptionId: operation.exceptionId },
        })
      ).originalEvidenceDigest,
    ).toBe(operation.originalEvidenceDigest);
    async function checked(action: 'REOPEN' | 'REQUEST_RECHECK', revision: number) {
      const input = {
        ...proposal,
        action,
        expectedRevision: revision,
        idempotencyKey: id(),
        dryRun: true,
        payloadHash: null,
        approvalDecisionId: null,
      };
      const dry = await f.exceptions.action(maker.userId, input);
      return { ...input, dryRun: false, payloadHash: dry.payloadHash };
    }
    const [a, b] = await Promise.all([checked('REOPEN', 1), checked('REOPEN', 1)]);
    const concurrent = await Promise.allSettled([
      f.exceptions.action(maker.userId, a),
      f.exceptions.action(maker.userId, b),
    ]);
    expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const recheck = await checked('REQUEST_RECHECK', 2);
    await f.exceptions.action(maker.userId, recheck);
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        aggregateId: operation.exceptionId,
        eventType: 'money.reconciliation.recheck-requested.v1',
      },
    });
    const handler = new ReconciliationOutboxHandler(f.service);
    await prisma.$transaction((tx) => handler.handle(event, tx));
    await prisma.$transaction((tx) => handler.handle(event, tx));
    expect(
      await prisma.moneyReconciliationRun.count({
        where: { windowId: run.windowId, state: 'RUNNING' },
      }),
    ).toBe(1);
  });
  it('rejects a revoked checker approval at execution even after a valid preview and approval', async () => {
    const f = runtime();
    const temporary = await actor(['money:reconciliation:approve']);
    f.list.mockResolvedValue({ object: 'list', has_more: false, data: [charge()] });
    const run = await f.service.request(maker.userId, f.request());
    await finish(f, run.id);
    const operation = await prisma.moneyReconciliationCase.findFirstOrThrow({
      where: { windowId: run.windowId },
    });
    const input: FinancialReconciliationActionRequestV2 = {
      contractVersion: 'hsm.reconciliation.v2',
      exceptionId: operation.exceptionId,
      action: 'RESOLVE',
      expectedRevision: 0,
      reasonCode: 'SOURCE_REVIEWED',
      correctionTransactionId: null,
      dryRun: true,
      idempotencyKey: id(),
      payloadHash: null,
      approvalDecisionId: null,
    };
    const preview = await f.exceptions.action(maker.userId, input);
    const proposal = { ...input, dryRun: false, payloadHash: preview.payloadHash };
    const submitted = await f.exceptions.submitProposal(maker.userId, {
      contractVersion: proposal.contractVersion,
      proposal,
      idempotencyKey: id(),
    });
    const approval = await f.exceptions.approveSubmitted(temporary.userId, submitted.id, {
      contractVersion: input.contractVersion,
      idempotencyKey: id(),
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: temporary.roleId } });
    await expect(
      f.exceptions.action(maker.userId, {
        ...proposal,
        approvalDecisionId: approval.approvalDecisionId,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await prisma.moneyReconciliationDecision.count({ where: { exceptionId: input.exceptionId } }),
    ).toBe(0);
  });
});
