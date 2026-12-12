import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type PrismaTx,
  type MoneyReconciliationKind,
  type MoneyReconciliationWindow,
} from '@homeservicemarketplace/database';
import {
  MONEY_CONTRACT_VERSION,
  type FinancialReconciliationStatusV1,
  type FinancialReconciliationRunV2,
  type FinancialReconciliationRunsV2,
} from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { AuditService } from '../../iam/audit/audit.service';
import { moneyConfirmationIdentity } from '../application/money-command.service';
import {
  ReconciliationExceptionService,
  reconciliationId,
  reconciliationKey,
} from './reconciliation-exception.service';
import {
  StatementImportService,
  reconciliationDigest,
  reconciliationError,
  RECONCILIATION_VERSION,
  RECONCILIATION_MAX_PAGES,
  RECONCILIATION_PAGE_SIZE,
  type StatementObservation,
  type StatementPage,
} from './statement-import.service';

const runRequestSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    currency: z.string().regex(/^[A-Z]{3}$/u),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    idempotencyKey: reconciliationKey,
    expectedSourceId: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  })
  .strict();
const cursorSchema = z
  .object({
    version: z.literal(1),
    runId: reconciliationId,
    phase: z.enum(['PROVIDER', 'COLLECTION', 'REFUND']),
    providerCursor: z
      .string()
      .regex(/^txn_[A-Za-z0-9]{1,180}$/u)
      .nullable(),
    localCursor: reconciliationId.nullable(),
    pages: z.number().int().min(0).max(RECONCILIATION_MAX_PAGES),
  })
  .strict();
type Cursor = z.infer<typeof cursorSchema>;
interface Claim {
  window: MoneyReconciliationWindow;
  runId: string;
  fence: number;
  cursor: Cursor;
}
interface Difference {
  kind: MoneyReconciliationKind;
  subjectType: string;
  subjectId: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
}
const LEASE_MS = 60_000;
const ACTOR_SYSTEM = 'money.reconciliation.v1';
const SYSTEM_ACTION = 'reconciliation.observation';

/** A bounded worker over durable windows. Only authenticated sandbox statement
 * reads leave the database; no money command or automatic correction is issued. */
@Injectable()
export class ReconciliationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReconciliationService.name);
  private readonly workerId = `reconciliation-${randomUUID()}`;
  private timer?: ReturnType<typeof setInterval>;
  private inFlight: Promise<void> | null = null;
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly statements: StatementImportService,
    private readonly exceptions: ReconciliationExceptionService,
    private readonly audit: AuditService,
  ) {}
  enabled(): boolean {
    return this.exceptions.enabled() && this.statements.available();
  }
  onModuleInit(): void {
    if (!this.exceptions.enabled()) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 10_000);
    this.timer.unref();
  }
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    // SDK timeouts are 10 seconds; DB work is bounded by transaction timeouts.
    if (this.inFlight) await this.inFlight;
  }
  async tick(): Promise<void> {
    if (this.inFlight || !this.enabled()) return;
    this.inFlight = this.step()
      .catch(() => {
        // Do not leak provider payloads, account references or customer data.
        this.logger.warn('Reconciliation step failed; durable work remains pending.');
      })
      .finally(() => {
        this.inFlight = null;
      });
    await this.inFlight;
  }
  async request(userId: string, raw: unknown): Promise<FinancialReconciliationRunV2> {
    this.exceptions.requireEnabled();
    const parsed = runRequestSchema.safeParse(raw);
    if (!parsed.success) throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    const input = parsed.data;
    const startsAt = new Date(input.startsAt),
      endsAt = new Date(input.endsAt);
    const scope = this.statements.scope(input.currency);
    if (
      input.expectedSourceId !== undefined &&
      input.expectedSourceId !== this.statements.authority().id
    )
      throw reconciliationError('RECONCILIATION_SOURCE_CHANGED');
    const requestDigest = reconciliationDigest({
      ...scope,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    });
    return this.transactions.run(async (tx) => {
      await this.exceptions.authorize(tx, userId, 'money:reconciliation:run');
      await this.exceptions.lockKey(tx, input.idempotencyKey);
      const prior = await tx.moneyCommand.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (prior) {
        if (
          prior.actorUserId !== userId ||
          prior.action !== 'reconciliation.run' ||
          prior.requestDigest !== requestDigest
        )
          throw reconciliationError('RECONCILIATION_IDEMPOTENCY_CONFLICT');
        const receipt = z.object({ runId: reconciliationId }).strict().safeParse(prior.response);
        if (!receipt.success) throw reconciliationError('RECONCILIATION_RECEIPT_INVALID');
        return this.readRun(tx, receipt.data.runId);
      }
      const now = await this.exceptions.clock(tx);
      if (
        startsAt.getTime() % 1000 !== 0 ||
        endsAt.getTime() % 1000 !== 0 ||
        startsAt.getTime() <= 0 ||
        endsAt <= startsAt ||
        endsAt.getTime() - startsAt.getTime() > 86_400_000 ||
        endsAt > now
      )
        throw reconciliationError('RECONCILIATION_WINDOW_INVALID', 400);
      await tx.moneyReconciliationWindow.createMany({
        data: [{ ...scope, mode: 'SANDBOX', startsAt, endsAt }],
        skipDuplicates: true,
      });
      const window = await tx.moneyReconciliationWindow.findUniqueOrThrow({
        where: {
          adapterId_mode_accountReference_currency_startsAt_endsAt: {
            ...scope,
            mode: 'SANDBOX',
            startsAt,
            endsAt,
          },
        },
      });
      await this.lockWindow(tx, window.id);
      const run = await this.startRun(tx, window.id, now);
      const command = await tx.moneyCommand.create({
        data: {
          actorUserId: userId,
          action: 'reconciliation.run',
          contractVersion: MONEY_CONTRACT_VERSION,
          idempotencyKey: input.idempotencyKey,
          requestDigest,
          response: { runId: run.id },
        },
      });
      await this.audit.record(
        {
          type: 'MONEY_COMMAND_ACCEPTED',
          userId,
          metadata: { moneyCommandId: command.id, moneyAction: 'reconciliation.run' },
        },
        tx,
      );
      return this.readRun(tx, run.id);
    });
  }
  async recheck(tx: PrismaTx, decisionId: string): Promise<void> {
    this.exceptions.requireEnabled();
    const decision = await tx.moneyReconciliationDecision.findUnique({
      where: { id: decisionId },
      include: { operation: { include: { window: true } } },
    });
    if (!decision || decision.action !== 'REQUEST_RECHECK')
      throw reconciliationError('RECONCILIATION_RECHECK_INVALID');
    const window = decision.operation.window;
    this.statements.assertScope(window);
    await this.lockWindow(tx, window.id);
    const key = `r34-recheck-${decision.id}`;
    const prior = await tx.moneyCommand.findUnique({ where: { idempotencyKey: key } });
    if (prior) return;
    const run = await this.startRun(tx, window.id, await this.exceptions.clock(tx));
    await tx.moneyCommand.create({
      data: {
        idempotencyKey: key,
        actorSystem: ACTOR_SYSTEM,
        action: 'reconciliation.recheck',
        contractVersion: MONEY_CONTRACT_VERSION,
        requestDigest: reconciliationDigest({ decisionId }),
        response: { runId: run.id },
      },
    });
  }
  async runs(userId: string): Promise<FinancialReconciliationRunsV2> {
    return this.transactions.run(async (tx) => {
      const rights = await this.exceptions.authorize(tx, userId, 'money:review:read');
      const authority = this.statements.available() ? this.statements.authority() : null;
      const rows = await tx.moneyReconciliationRun.findMany({
        where: {
          sourceKind: 'PROVIDER_STATEMENT',
          window: {
            mode: 'SANDBOX',
            adapterId: 'hsm.stripe.v1',
            ...(authority
              ? {
                  accountReference: authority.accountReference,
                  currency: { in: authority.currencies },
                }
              : {}),
          },
        },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        take: 50,
        include: { window: true },
      });
      return {
        contractVersion: RECONCILIATION_VERSION,
        items: rows.map(runWire),
        status: await this.statusInTransaction(tx),
        canRun: this.enabled() && rights.has('money:reconciliation:run'),
        limit: 50,
        allowedCurrencies: authority?.currencies ?? [],
        source: authority ? { id: authority.id, kind: 'STRIPE_SANDBOX', mode: 'SANDBOX' } : null,
        windowPolicy: {
          maxWindowSeconds: 86_400,
          latestEndAt: new Date(
            Math.floor((await this.exceptions.clock(tx)).getTime() / 1000) * 1000,
          ).toISOString(),
        },
      };
    });
  }
  async run(userId: string, id: string): Promise<FinancialReconciliationRunV2> {
    if (!reconciliationId.safeParse(id).success)
      throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    return this.transactions.run(async (tx) => {
      await this.exceptions.authorize(tx, userId, 'money:review:read');
      return this.readRun(tx, id);
    });
  }
  async status(): Promise<FinancialReconciliationStatusV1> {
    if (!this.enabled())
      return {
        state: 'UNAVAILABLE',
        lastSuccessAt: null,
        runId: null,
        reason: 'RECONCILIATION_DISABLED_OR_SOURCE_UNAVAILABLE',
      };
    return this.transactions.run((tx) => this.statusInTransaction(tx));
  }
  private async statusInTransaction(tx: PrismaTx): Promise<FinancialReconciliationStatusV1> {
    if (!this.enabled())
      return {
        state: 'UNAVAILABLE',
        lastSuccessAt: null,
        runId: null,
        reason: 'RECONCILIATION_DISABLED_OR_SOURCE_UNAVAILABLE',
      };
    const authority = this.statements.authority();
    const row = await tx.moneyReconciliationRun.findFirst({
      where: {
        window: {
          mode: 'SANDBOX',
          adapterId: 'hsm.stripe.v1',
          accountReference: authority.accountReference,
          currency: { in: authority.currencies },
        },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      include: { window: true },
    });
    if (!row) return { state: 'NOT_RUN', lastSuccessAt: null, runId: null, reason: null };
    this.statements.assertScope(row.window);
    const scope = {
      mode: 'SANDBOX' as const,
      currency: row.window.currency,
      startsAt: row.window.startsAt.toISOString(),
      endsAt: row.window.endsAt.toISOString(),
    };
    const verified =
      row.state === 'COMPLETED' &&
      row.sourceComplete &&
      /^[a-f0-9]{64}$/u.test(row.evidenceDigest ?? '') &&
      row.completedAt !== null;
    if (verified && row.unmatchedCount === 0)
      return {
        state: 'AVAILABLE',
        lastSuccessAt: row.completedAt!.toISOString(),
        runId: row.id,
        reason: 'SANDBOX_WINDOW_VERIFIED',
        scope,
      };
    return {
      state: ['RUNNING', 'BLOCKED'].includes(row.state) ? 'UNAVAILABLE' : 'FAILED',
      scope,
      lastSuccessAt: null,
      runId: row.id,
      reason:
        row.failureCode ??
        (verified
          ? 'RECONCILIATION_EXCEPTIONS_PRESENT'
          : row.state === 'RUNNING'
            ? 'RECONCILIATION_IN_PROGRESS'
            : 'RECONCILIATION_INCOMPLETE'),
    };
  }
  private async readRun(tx: PrismaTx, id: string): Promise<FinancialReconciliationRunV2> {
    const row = await tx.moneyReconciliationRun.findUnique({
      where: { id },
      include: { window: true },
    });
    if (!row || row.window.mode !== 'SANDBOX' || row.sourceKind !== 'PROVIDER_STATEMENT')
      throw reconciliationError('RECONCILIATION_RUN_NOT_FOUND', 404);
    return runWire(row);
  }
  private async lockWindow(tx: PrismaTx, id: string): Promise<void> {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "MoneyReconciliationWindow" WHERE id = ${id} FOR UPDATE`,
    );
  }
  private async startRun(tx: PrismaTx, windowId: string, now: Date) {
    const active = await tx.moneyReconciliationRun.findFirst({
      where: { windowId, state: 'RUNNING' },
      orderBy: { startedAt: 'desc' },
    });
    if (active) return active;
    const window = await tx.moneyReconciliationWindow.update({
      where: { id: windowId },
      data: {
        fence: { increment: 1 },
        revision: { increment: 1 },
        leaseOwner: null,
        leaseUntil: null,
      },
    });
    const run = await tx.moneyReconciliationRun.create({
      data: {
        windowId,
        sourceKind: 'PROVIDER_STATEMENT',
        sourceReference: 'stripe.balance_transactions',
        state: 'RUNNING',
        fence: window.fence,
        startedAt: now,
        lastCheckedAt: now,
      },
    });
    const cursor: Cursor = {
      version: 1,
      runId: run.id,
      phase: 'PROVIDER',
      providerCursor: null,
      localCursor: null,
      pages: 0,
    };
    await tx.moneyReconciliationWindow.update({
      where: { id: windowId },
      data: { cursor: JSON.stringify(cursor) },
    });
    return run;
  }
  private async claim(): Promise<Claim | null> {
    const authority = this.statements.authority();
    return this.transactions.run(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT w.id FROM "MoneyReconciliationWindow" w
        WHERE w.mode = 'SANDBOX' AND w."adapterId" = 'hsm.stripe.v1'
          AND w."accountReference" = ${authority.accountReference} AND w.currency IN (${Prisma.join(authority.currencies)})
          AND (w."leaseUntil" IS NULL OR w."leaseUntil" <= clock_timestamp())
          AND EXISTS (SELECT 1 FROM "MoneyReconciliationRun" r WHERE r."windowId" = w.id AND r.state = 'RUNNING')
        ORDER BY w."updatedAt", w.id LIMIT 1 FOR UPDATE OF w SKIP LOCKED`);
      if (!rows[0]) return null;
      const current = await tx.moneyReconciliationWindow.findUniqueOrThrow({
        where: { id: rows[0].id },
      });
      const now = await this.exceptions.clock(tx);
      let cursor: Cursor;
      try {
        cursor = cursorSchema.parse(JSON.parse(current.cursor ?? ''));
      } catch {
        await tx.moneyReconciliationRun.updateMany({
          where: { windowId: current.id, state: 'RUNNING' },
          data: {
            state: 'BLOCKED',
            failureCode: 'RECONCILIATION_CURSOR_INVALID',
            completedAt: now,
            lastCheckedAt: now,
          },
        });
        return null;
      }
      const run = await tx.moneyReconciliationRun.findUnique({ where: { id: cursor.runId } });
      if (!run || run.windowId !== current.id || run.state !== 'RUNNING')
        throw reconciliationError('RECONCILIATION_CURSOR_INVALID');
      const window = await tx.moneyReconciliationWindow.update({
        where: { id: current.id },
        data: {
          leaseOwner: this.workerId,
          leaseUntil: new Date(now.getTime() + LEASE_MS),
          fence: { increment: 1 },
          revision: { increment: 1 },
        },
      });
      await tx.moneyReconciliationRun.update({
        where: { id: run.id },
        data: { fence: window.fence },
      });
      return { window, runId: run.id, fence: window.fence, cursor };
    });
  }
  private async step(): Promise<void> {
    const claim = await this.claim();
    if (!claim) return;
    try {
      this.statements.assertScope(claim.window);
      if (claim.cursor.pages >= RECONCILIATION_MAX_PAGES)
        throw reconciliationError('RECONCILIATION_PAGE_BUDGET_EXHAUSTED');
      const page =
        claim.cursor.phase === 'PROVIDER'
          ? await this.statements.page(claim.window, claim.cursor.providerCursor)
          : null;
      await this.transactions.run(
        async (tx) => {
          const now = await this.verifyLease(tx, claim);
          this.exceptions.requireEnabled();
          this.statements.assertScope(claim.window);
          if (page) await this.persistProviderPage(tx, claim, page, now);
          else await this.persistLocalPage(tx, claim, now);
        },
        { timeout: 15_000 },
      );
    } catch (error) {
      await this.failClaim(claim, error);
    }
  }
  private async verifyLease(tx: PrismaTx, claim: Claim): Promise<Date> {
    await this.lockWindow(tx, claim.window.id);
    const window = await tx.moneyReconciliationWindow.findUniqueOrThrow({
      where: { id: claim.window.id },
    });
    const run = await tx.moneyReconciliationRun.findUniqueOrThrow({ where: { id: claim.runId } });
    const now = await this.exceptions.clock(tx);
    if (
      window.leaseOwner !== this.workerId ||
      window.fence !== claim.fence ||
      run.fence !== claim.fence ||
      run.state !== 'RUNNING' ||
      window.leaseUntil === null ||
      window.leaseUntil <= now ||
      window.cursor !== JSON.stringify(claim.cursor)
    )
      throw reconciliationError('RECONCILIATION_LEASE_LOST');
    return now;
  }
  private async persistProviderPage(
    tx: PrismaTx,
    claim: Claim,
    page: StatementPage,
    now: Date,
  ): Promise<void> {
    let matched = 0,
      unmatched = 0;
    if (
      page.nextCursor &&
      (await tx.moneyCommand.findUnique({
        where: { idempotencyKey: observationKey(claim.runId, page.nextCursor) },
      }))
    )
      throw reconciliationError('RECONCILIATION_CURSOR_NOT_ADVANCED');
    for (const observation of page.observations) {
      const scopedId = {
        adapterId: claim.window.adapterId,
        mode: claim.window.mode,
        accountReference: claim.window.accountReference,
        currency: claim.window.currency,
        sourceEventId: observation.sourceEventId,
      };
      await tx.moneyReconciliationObservation.createMany({
        data: [
          {
            ...scopedId,
            windowId: claim.window.id,
            payloadDigest: observation.factDigest,
            observedAt: new Date(observation.observedAt),
          },
        ],
        skipDuplicates: true,
      });
      const saved = await tx.moneyReconciliationObservation.findUniqueOrThrow({
        where: { adapterId_mode_accountReference_currency_sourceEventId: scopedId },
      });
      if (saved.payloadDigest !== observation.factDigest)
        throw reconciliationError('RECONCILIATION_OBSERVATION_CONFLICT');
      const key = observationKey(claim.runId, observation.sourceEventId);
      const prior = await tx.moneyCommand.findUnique({ where: { idempotencyKey: key } });
      if (prior) {
        if (
          prior.actorSystem !== ACTOR_SYSTEM ||
          prior.action !== SYSTEM_ACTION ||
          prior.requestDigest !== observation.factDigest
        )
          throw reconciliationError('RECONCILIATION_OBSERVATION_CONFLICT');
        continue;
      }
      const differences = await this.compare(tx, claim, observation, saved.id);
      if (observation.externalOperationId) {
        const operationKey = externalOperationKey(
          claim.runId,
          observation.kind,
          observation.externalOperationId,
        );
        const operation = await tx.moneyCommand.findUnique({
          where: { idempotencyKey: operationKey },
        });
        if (operation)
          differences.push({
            kind: 'DUPLICATE_EXTERNAL_CONFIRMATION',
            subjectType: 'ExternalObservation',
            subjectId: saved.id,
            severity: 'CRITICAL',
          });
        else
          await tx.moneyCommand.create({
            data: {
              idempotencyKey: operationKey,
              actorSystem: ACTOR_SYSTEM,
              action: 'reconciliation.external-operation',
              contractVersion: MONEY_CONTRACT_VERSION,
              requestDigest: observation.factDigest,
              response: { sourceEventId: observation.sourceEventId, outcome: observation.outcome },
            },
          });
      }
      for (const difference of differences)
        await this.exceptions.record(tx, {
          ...difference,
          windowId: claim.window.id,
          evidenceDigest: observation.factDigest,
          checkedAt: now,
        });
      if (differences.length) unmatched += 1;
      else matched += 1;
      await tx.moneyCommand.create({
        data: {
          idempotencyKey: key,
          actorSystem: ACTOR_SYSTEM,
          action: SYSTEM_ACTION,
          contractVersion: MONEY_CONTRACT_VERSION,
          requestDigest: observation.factDigest,
          response: { ...observation, differences: differences.map((d) => d.kind) },
        },
      });
    }
    const next: Cursor = {
      ...claim.cursor,
      pages: claim.cursor.pages + 1,
      providerCursor: page.nextCursor,
      phase: page.sourceComplete ? 'COLLECTION' : 'PROVIDER',
      localCursor: null,
    };
    await this.advance(
      tx,
      claim,
      next,
      page.evidenceDigest,
      matched,
      unmatched,
      now,
      page.sourceComplete,
      false,
    );
  }
  private async compare(
    tx: PrismaTx,
    claim: Claim,
    observation: StatementObservation,
    observationId: string,
  ): Promise<Difference[]> {
    const differences: Difference[] = [];
    const external = (
      kind: MoneyReconciliationKind,
      severity: Difference['severity'] = 'CRITICAL',
    ) =>
      differences.push({
        kind,
        subjectType: 'ExternalObservation',
        subjectId: observationId,
        severity,
      });
    if (observation.kind === 'OTHER' || !observation.externalOperationId) {
      external('UNMATCHED_EXTERNAL_REFERENCE', 'WARNING');
      return differences;
    }
    const matches = await tx.moneyDispatch.findMany({
      where: {
        kind: observation.kind,
        externalOperationId: observation.externalOperationId,
        binding: {
          adapterId: claim.window.adapterId,
          mode: claim.window.mode,
          accountReference: claim.window.accountReference,
        },
      },
      take: 2,
      include: {
        binding: {
          include: {
            paymentIntent: {
              include: { confirmation: { include: { ledgerTransaction: true, period: true } } },
            },
          },
        },
        refund: { include: { compensatingLedgerTxn: true } },
      },
    });
    if (matches.length !== 1) {
      external(matches.length ? 'DUPLICATE_EXTERNAL_CONFIRMATION' : 'UNMATCHED_EXTERNAL_REFERENCE');
      return differences;
    }
    const dispatch = matches[0],
      intent = dispatch.binding.paymentIntent;
    const subject =
      observation.kind === 'REFUND' && dispatch.refund
        ? { subjectType: 'Refund', subjectId: dispatch.refund.id }
        : intent.confirmation
          ? { subjectType: 'PaymentConfirmation', subjectId: intent.confirmation.id }
          : { subjectType: 'ExternalObservation', subjectId: observationId };
    const add = (kind: MoneyReconciliationKind, severity: Difference['severity'] = 'CRITICAL') =>
      differences.push({ kind, ...subject, severity });
    const amount = dispatch.refund?.amountMinor ?? intent.totalMinor;
    if (observation.sourceCurrency !== intent.currency || observation.currency !== intent.currency)
      add('CURRENCY_MISMATCH');
    const expectedGross = observation.kind === 'REFUND' ? -amount : amount;
    if (
      observation.sourceAmountMinor === null ||
      BigInt(observation.sourceAmountMinor) !== amount ||
      BigInt(observation.amountMinor) !== expectedGross
    )
      add('AMOUNT_MISMATCH');
    if (
      observation.kind === 'COLLECTION' &&
      observation.paymentIntentReference !== dispatch.externalOperationId
    )
      external('UNMATCHED_EXTERNAL_REFERENCE');
    if (observation.kind === 'REFUND') {
      const collection = await tx.moneyDispatch.findFirst({
        where: {
          paymentIntentId: intent.id,
          kind: 'COLLECTION',
          externalOperationId: observation.paymentIntentReference,
        },
        select: { id: true },
      });
      if (!collection) external('UNMATCHED_EXTERNAL_REFERENCE');
    }
    if (observation.outcome !== 'SUCCEEDED') {
      add(
        observation.kind === 'REFUND' ? 'AMBIGUOUS_REFUND_OUTCOME' : 'MISSING_EXTERNAL_EFFECT',
        'WARNING',
      );
      return differences;
    }
    if (!observation.available) add('TIMING_DIFFERENCE', 'INFO');
    if (observation.kind === 'COLLECTION') {
      const confirmation = intent.confirmation;
      if (!confirmation) {
        add('MISSING_EXTERNAL_EFFECT');
        return differences;
      }
      if (
        confirmation.source !== 'PROVIDER_WEBHOOK' ||
        confirmation.externalConfirmationId !==
          moneyConfirmationIdentity({
            adapterId: claim.window.adapterId,
            mode: claim.window.mode,
            accountReference: claim.window.accountReference,
            externalConfirmationId: observation.externalOperationId,
          }).externalConfirmationId
      )
        add('UNMATCHED_EXTERNAL_REFERENCE');
      if (confirmation.amountMinor !== amount) add('AMOUNT_MISMATCH');
      if (confirmation.currency !== observation.sourceCurrency) add('CURRENCY_MISMATCH');
      if (
        !(await this.postingMatches(
          tx,
          confirmation.ledgerTransaction,
          amount,
          intent.currency,
          dispatch.binding.debitAccountId,
          dispatch.binding.creditAccountId,
        ))
      )
        add('CONFIRMATION_WITHOUT_POSTING');
      if (!confirmation.period) add('MISSING_ACTIVATION');
    } else {
      const refund = dispatch.refund;
      if (!refund || refund.status !== 'SUCCEEDED') {
        add('AMBIGUOUS_REFUND_OUTCOME');
        return differences;
      }
      if (
        !(await this.postingMatches(
          tx,
          refund.compensatingLedgerTxn,
          amount,
          intent.currency,
          dispatch.binding.creditAccountId,
          dispatch.binding.debitAccountId,
        ))
      )
        add('REFUND_WITHOUT_COMPENSATION');
    }
    return differences;
  }
  private async postingMatches(
    tx: PrismaTx,
    posting: { id: string; status: string; currency: string } | null,
    amount: bigint,
    currency: string,
    debitAccountId: string,
    creditAccountId: string,
  ): Promise<boolean> {
    if (!posting || posting.status !== 'POSTED' || posting.currency !== currency) return false;
    const [totals] = await tx.$queryRaw<
      { debit: string | null; credit: string | null; invalid: string; groups: string }[]
    >(Prisma.sql`
      SELECT
        SUM("amountMinor") FILTER (WHERE side = 'DEBIT' AND "accountId" = ${debitAccountId})::text AS debit,
        SUM("amountMinor") FILTER (WHERE side = 'CREDIT' AND "accountId" = ${creditAccountId})::text AS credit,
        COUNT(*) FILTER (WHERE currency <> ${currency} OR
          NOT ((side = 'DEBIT' AND "accountId" = ${debitAccountId}) OR (side = 'CREDIT' AND "accountId" = ${creditAccountId})))::text AS invalid,
        COUNT(DISTINCT (side, "accountId"))::text AS groups
      FROM "LedgerEntry" WHERE "transactionId" = ${posting.id}
    `);
    // One result row regardless of historical line count; aggregate integers
    // never pass through JavaScript floating-point arithmetic.
    return (
      !!totals &&
      totals.invalid === '0' &&
      totals.groups === '2' &&
      totals.debit === amount.toString() &&
      totals.credit === amount.toString()
    );
  }

  private async persistLocalPage(tx: PrismaTx, claim: Claim, now: Date): Promise<void> {
    const scope = {
      adapterId: claim.window.adapterId,
      mode: claim.window.mode,
      accountReference: claim.window.accountReference,
      currency: claim.window.currency,
    };
    const after = claim.cursor.localCursor ? { id: { gt: claim.cursor.localCursor } } : {};
    const range = { gte: claim.window.startsAt, lt: claim.window.endsAt };
    const rows =
      claim.cursor.phase === 'COLLECTION'
        ? (
            await tx.$queryRaw<{ id: string; operationId: string | null }[]>(Prisma.sql`
        SELECT c.id, d."externalOperationId" AS "operationId"
        FROM "MoneyPaymentConfirmation" c
        JOIN "MoneyIntentBinding" b ON b."paymentIntentId" = c."paymentIntentId"
        LEFT JOIN LATERAL (
          SELECT d."externalOperationId" FROM "MoneyDispatch" d
          JOIN "MoneyPaymentAttempt" a ON a.id = d."paymentAttemptId"
          WHERE d."paymentIntentId" = c."paymentIntentId" AND d.kind = 'COLLECTION'
          ORDER BY a."attemptNo" DESC LIMIT 1
        ) d ON true
        WHERE c."confirmedAt" >= ${claim.window.startsAt} AND c."confirmedAt" < ${claim.window.endsAt}
          AND b."adapterId" = ${scope.adapterId} AND b.mode = 'SANDBOX'
          AND b."accountReference" = ${scope.accountReference} AND b.currency = ${scope.currency}
          AND (${claim.cursor.localCursor}::text IS NULL OR c.id > ${claim.cursor.localCursor}::text)
        ORDER BY c.id LIMIT ${RECONCILIATION_PAGE_SIZE}
      `)
          ).map((row) => ({
            id: row.id,
            operationId: row.operationId,
            subjectType: 'PaymentConfirmation',
            kind: 'COLLECTION',
          }))
        : (
            await tx.moneyRefund.findMany({
              where: {
                ...after,
                status: 'SUCCEEDED',
                updatedAt: range,
                paymentConfirmation: { paymentIntent: { binding: scope } },
              },
              orderBy: { id: 'asc' },
              take: RECONCILIATION_PAGE_SIZE,
              select: { id: true, externalRefundId: true },
            })
          ).map((row) => ({
            id: row.id,
            operationId: row.externalRefundId,
            subjectType: 'Refund',
            kind: 'REFUND',
          }));
    let unmatched = 0;
    for (const row of rows) {
      const receipt =
        row.operationId &&
        (await tx.moneyCommand.findUnique({
          where: {
            idempotencyKey: externalOperationKey(claim.runId, row.kind, row.operationId),
          },
          select: { actorSystem: true, action: true },
        }));
      if (
        !receipt ||
        receipt.actorSystem !== ACTOR_SYSTEM ||
        receipt.action !== 'reconciliation.external-operation'
      ) {
        // The provider window can lag a local confirmation. Without an approved
        // settlement grace policy this is an explicit timing difference, never a repair.
        await this.exceptions.record(tx, {
          windowId: claim.window.id,
          kind: 'TIMING_DIFFERENCE',
          subjectType: row.subjectType,
          subjectId: row.id,
          severity: 'WARNING',
          checkedAt: now,
          evidenceDigest: reconciliationDigest({
            runId: claim.runId,
            kind: row.kind,
            subjectId: row.id,
            sourceComplete: true,
          }),
        });
        unmatched += 1;
      }
    }
    const end = rows.length < RECONCILIATION_PAGE_SIZE;
    const complete = end && claim.cursor.phase === 'REFUND';
    const next: Cursor = {
      ...claim.cursor,
      pages: claim.cursor.pages + 1,
      phase: end ? 'REFUND' : claim.cursor.phase,
      localCursor: end ? null : rows.at(-1)!.id,
    };
    await this.advance(
      tx,
      claim,
      next,
      reconciliationDigest(rows),
      0,
      unmatched,
      now,
      true,
      complete,
    );
  }
  private async advance(
    tx: PrismaTx,
    claim: Claim,
    next: Cursor,
    pageDigest: string,
    matched: number,
    unmatched: number,
    now: Date,
    sourceComplete: boolean,
    completed: boolean,
  ): Promise<void> {
    const previous = await tx.moneyReconciliationRun.findUniqueOrThrow({
      where: { id: claim.runId },
    });
    await tx.moneyReconciliationRun.update({
      where: { id: claim.runId },
      data: {
        sourceComplete,
        evidenceDigest: reconciliationDigest({
          previous: previous.evidenceDigest,
          phase: claim.cursor.phase,
          pageDigest,
        }),
        matchedCount: { increment: matched },
        unmatchedCount: { increment: unmatched },
        lastCheckedAt: now,
        failureCode: null,
        ...(completed ? { state: 'COMPLETED', completedAt: now } : {}),
      },
    });
    await tx.moneyReconciliationWindow.update({
      where: { id: claim.window.id },
      data: {
        cursor: JSON.stringify(next),
        revision: { increment: 1 },
        leaseOwner: null,
        leaseUntil: null,
      },
    });
  }
  private async failClaim(claim: Claim, error: unknown): Promise<void> {
    const details =
      error instanceof AppError
        ? z.object({ reason: z.string().regex(/^[A-Z0-9_]{1,80}$/u) }).safeParse(error.details)
        : null;
    const reason = details?.success ? details.data.reason : 'RECONCILIATION_INTERNAL_ERROR';
    if (reason === 'RECONCILIATION_LEASE_LOST') return;
    await this.transactions.run(async (tx) => {
      let now: Date;
      try {
        now = await this.verifyLease(tx, claim);
      } catch {
        return;
      }
      const retryable = [
        'STRIPE_STATEMENT_RATE_LIMITED',
        'STRIPE_STATEMENT_UNAVAILABLE',
        'RECONCILIATION_INTERNAL_ERROR',
      ].includes(reason);
      await tx.moneyReconciliationRun.update({
        where: { id: claim.runId },
        data: {
          lastCheckedAt: now,
          failureCode: reason.slice(0, 80),
          ...(retryable ? {} : { state: 'BLOCKED', completedAt: now }),
        },
      });
      await tx.moneyReconciliationWindow.update({
        where: { id: claim.window.id },
        data: {
          revision: { increment: 1 },
          leaseOwner: retryable ? this.workerId : null,
          leaseUntil: retryable ? new Date(now.getTime() + LEASE_MS) : null,
        },
      });
    });
  }
}
function observationKey(runId: string, eventId: string): string {
  return `r34-observation-${reconciliationDigest({ runId, eventId })}`;
}
function externalOperationKey(runId: string, kind: string, operationId: string): string {
  return `r34-operation-${reconciliationDigest({ runId, kind, operationId })}`;
}
function runWire(
  row: Prisma.MoneyReconciliationRunGetPayload<{ include: { window: true } }>,
): FinancialReconciliationRunV2 {
  if (row.window.mode !== 'SANDBOX' || row.sourceKind !== 'PROVIDER_STATEMENT')
    throw reconciliationError('RECONCILIATION_RUN_SCOPE_INVALID');
  return {
    contractVersion: RECONCILIATION_VERSION,
    id: row.id,
    windowId: row.windowId,
    state: row.state,
    sourceKind: 'PROVIDER_STATEMENT',
    mode: 'SANDBOX',
    currency: row.window.currency,
    startsAt: row.window.startsAt.toISOString(),
    endsAt: row.window.endsAt.toISOString(),
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    lastCheckedAt: row.lastCheckedAt.toISOString(),
    sourceComplete: row.sourceComplete,
    evidenceDigest: row.evidenceDigest,
    matchedCount: row.matchedCount,
    unmatchedCount: row.unmatchedCount,
    failureCode: row.failureCode,
  };
}
