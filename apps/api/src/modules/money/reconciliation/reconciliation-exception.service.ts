import { entityReference } from '../../../shared/identity/entity-reference';
import { Injectable } from '@nestjs/common';
import {
  FINANCIAL_RECONCILIATION_ACTIONS,
  MONEY_CONTRACT_VERSION,
  type FinancialReconciliationActionRequestV2,
  type FinancialReconciliationActionResultV2,
  type FinancialReconciliationApprovalResultV2,
  type FinancialReconciliationCaseV2,
  type FinancialReconciliationProposalV2,
  type FinancialReconciliationProposalsV2,
} from '@homeservicemarketplace/contracts';
import {
  Prisma,
  type MoneyReconciliationKind,
  type MoneyCommand,
  type PrismaTx,
} from '@homeservicemarketplace/database';
import { z } from 'zod';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { OutboxRepository } from '../../../infrastructure/outbox/outbox.repository';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import { AuditService } from '../../iam/audit/audit.service';
import { AppConfigService } from '../../../config/app-config.service';
import { AppError } from '../../../shared/errors/app-error';
import {
  reconciliationDigest,
  reconciliationError,
  RECONCILIATION_VERSION,
} from './statement-import.service';

export const RECONCILIATION_RECHECK_REQUESTED = 'money.reconciliation.recheck-requested.v1';
export const reconciliationId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/u);
export const reconciliationKey = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const reconciliationActionSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    exceptionId: reconciliationId,
    action: z.enum(FINANCIAL_RECONCILIATION_ACTIONS),
    expectedRevision: z.number().int().min(0).max(2_147_483_646),
    reasonCode: z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/u),
    correctionTransactionId: reconciliationId.nullable(),
    dryRun: z.boolean(),
    idempotencyKey: reconciliationKey,
    payloadHash: digest.nullable(),
    approvalDecisionId: reconciliationId.nullable(),
  })
  .strict();
const approvalSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    proposalId: reconciliationId,
    makerUserId: reconciliationId,
    proposal: reconciliationActionSchema,
    idempotencyKey: reconciliationKey,
  })
  .strict();
const resultSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    status: z.literal('ACCEPTED'),
    exceptionId: reconciliationId,
    revision: z.number().int().positive(),
    payloadHash: digest,
    decisionId: reconciliationId,
    reason: z.null(),
  })
  .strict();
const approvalReceiptSchema = z
  .object({
    proposalId: reconciliationId,
    exceptionId: reconciliationId,
    makerUserId: reconciliationId,
    checkerUserId: reconciliationId,
    expectedRevision: z.number().int().nonnegative(),
    payloadHash: digest,
    expiresAt: z.string().datetime(),
  })
  .strict();
const submitProposalSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    proposal: reconciliationActionSchema,
    idempotencyKey: reconciliationKey,
  })
  .strict();
const submittedApprovalSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    idempotencyKey: reconciliationKey,
  })
  .strict();
const proposalReceiptSchema = z
  .object({
    contractVersion: z.literal(RECONCILIATION_VERSION),
    makerUserId: reconciliationId,
    proposal: reconciliationActionSchema,
    expiresAt: z.string().datetime(),
    clientIdempotencyKey: reconciliationKey,
  })
  .strict();
function proposalKey(exceptionId: string, revision: number): string {
  return `r34-proposal-${reconciliationDigest({ exceptionId, revision })}`;
}
function approvalKey(proposalId: string): string {
  return `r34-approval-${reconciliationDigest({ proposalId })}`;
}
// Select one closed, server-owned policy. The same policy supplies the
// authorization requirement, stored action and state effect; request fields
// cannot independently turn a resolution into an unchecked mutation.
const decisionPolicies = Object.freeze({
  ACKNOWLEDGE: Object.freeze({
    action: 'ACKNOWLEDGE' as const,
    requiresIndependentChecker: false,
    resolutionEffect: 'PRESERVE' as const,
    acceptsOpen: true,
    acceptsResolved: false,
    enqueueRecheck: false,
  }),
  REQUEST_RECHECK: Object.freeze({
    action: 'REQUEST_RECHECK' as const,
    requiresIndependentChecker: false,
    resolutionEffect: 'PRESERVE' as const,
    acceptsOpen: true,
    acceptsResolved: true,
    enqueueRecheck: true,
  }),
  RESOLVE: Object.freeze({
    action: 'RESOLVE' as const,
    requiresIndependentChecker: true,
    resolutionEffect: 'RESOLVE' as const,
    acceptsOpen: true,
    acceptsResolved: false,
    enqueueRecheck: false,
  }),
  REOPEN: Object.freeze({
    action: 'REOPEN' as const,
    requiresIndependentChecker: false,
    resolutionEffect: 'REOPEN' as const,
    acceptsOpen: false,
    acceptsResolved: true,
    enqueueRecheck: false,
  }),
});
export function actionPayloadHash(
  makerUserId: string,
  input: FinancialReconciliationActionRequestV2,
): string {
  return reconciliationDigest({
    contractVersion: input.contractVersion,
    makerUserId,
    exceptionId: input.exceptionId,
    action: input.action,
    expectedRevision: input.expectedRevision,
    reasonCode: input.reasonCode,
    correctionTransactionId: input.correctionTransactionId,
    idempotencyKey: input.idempotencyKey,
  });
}

/** All authorization reads are current database reads, including on idempotent
 * replay. This service records dispositions; it cannot move or repair money. */
@Injectable()
export class ReconciliationExceptionService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly permissions: PermissionResolverService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxRepository,
    private readonly config: AppConfigService,
  ) {}

  enabled(): boolean {
    return this.config.get('MONEY_RECONCILIATION_ENABLED') === true;
  }
  requireEnabled(): void {
    if (!this.enabled()) throw reconciliationError('RECONCILIATION_DISABLED', 503);
  }
  async authorize(tx: PrismaTx, userId: string, capability: string): Promise<ReadonlySet<string>> {
    const rights = await this.permissions.resolveFreshForUser(userId, tx);
    if (!rights.has(capability)) throw reconciliationError('RECONCILIATION_FORBIDDEN', 403);
    const actor = await tx.user.findFirst({
      where: {
        id: userId,
        status: 'ACTIVE',
        isActive: true,
        deletedAt: null,
        userRoles: { some: { role: { name: 'admin', deletedAt: null } } },
      },
      select: { id: true },
    });
    if (!actor) throw reconciliationError('RECONCILIATION_FORBIDDEN', 403);
    return rights;
  }
  async clock(tx: PrismaTx): Promise<Date> {
    const [row] = await tx.$queryRaw<{ now: Date }[]>(Prisma.sql`SELECT clock_timestamp() AS now`);
    return row.now;
  }
  async lockKey(tx: PrismaTx, key: string): Promise<void> {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`r24.money.command:${key}`}, 0))`,
    );
  }
  async record(
    tx: PrismaTx,
    input: {
      windowId: string;
      kind: MoneyReconciliationKind;
      subjectType: string;
      subjectId: string;
      evidenceDigest: string;
      severity: 'INFO' | 'WARNING' | 'CRITICAL';
      checkedAt: Date;
    },
  ): Promise<void> {
    // The global exception identity survives overlapping windows and rechecks.
    const key = { kind: input.kind, subjectType: input.subjectType, subjectId: input.subjectId };
    await tx.moneyReconciliationException.createMany({ data: [key], skipDuplicates: true });
    const exception = await tx.moneyReconciliationException.findUniqueOrThrow({
      where: { kind_subjectType_subjectId: key },
      select: { id: true },
    });
    await tx.moneyReconciliationCase.createMany({
      data: [
        {
          exceptionId: exception.id,
          windowId: input.windowId,
          severity: input.severity,
          originalEvidenceDigest: input.evidenceDigest,
          lastCheckedAt: input.checkedAt,
        },
      ],
      skipDuplicates: true,
    });
    // Never auto-resolve or reopen an exception. A fresh occurrence is still
    // counted by its run, including when an older maker/checker resolved it.
    await tx.moneyReconciliationCase.updateMany({
      where: { exceptionId: exception.id, lastCheckedAt: { lte: input.checkedAt } },
      data: { lastCheckedAt: input.checkedAt },
    });
  }
  async detail(userId: string, id: string): Promise<FinancialReconciliationCaseV2> {
    const reference = entityReference(id);
    if (!reconciliationId.safeParse(reference.publicCode ?? id).success)
      throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    return this.transactions.run(async (tx) => {
      const rights = await this.authorize(tx, userId, 'money:review:read');
      const row = await tx.moneyReconciliationCase.findUnique({
        where: reference.publicCode ? { publicCode: reference.publicCode } : { exceptionId: id },
        include: {
          exception: true,
          window: true,
          decisions: { orderBy: { revision: 'desc' }, take: 51 },
        },
      });
      if (!row || row.window.mode !== 'SANDBOX')
        throw reconciliationError('RECONCILIATION_CASE_NOT_FOUND', 404);
      if (
        ![
          'PaymentConfirmation',
          'LedgerTransaction',
          'Refund',
          'SubscriptionPeriod',
          'ExternalObservation',
        ].includes(row.exception.subjectType) ||
        row.decisions.some(
          (decision) =>
            !FINANCIAL_RECONCILIATION_ACTIONS.includes(
              decision.action as FinancialReconciliationCaseV2['decisions'][number]['action'],
            ),
        )
      )
        throw reconciliationError('RECONCILIATION_STORED_VALUE_INVALID');
      const result: FinancialReconciliationCaseV2 = {
        contractVersion: RECONCILIATION_VERSION,
        exceptionId: row.exceptionId,
        publicCode: row.publicCode,
        kind: row.exception.kind,
        subjectType: row.exception.subjectType as FinancialReconciliationCaseV2['subjectType'],
        subjectId: row.exception.subjectId,
        resolvedAt: row.exception.resolvedAt?.toISOString() ?? null,
        operation: {
          revision: row.revision,
          severity: row.severity,
          sourceWindowId: row.windowId,
          lastCheckedAt: row.lastCheckedAt.toISOString(),
          originalEvidenceDigest: row.originalEvidenceDigest,
        },
        scope: {
          mode: row.window.mode,
          currency: row.window.currency,
          startsAt: row.window.startsAt.toISOString(),
          endsAt: row.window.endsAt.toISOString(),
        },
        allowedActions:
          this.enabled() && rights.has('money:reconciliation:review')
            ? row.exception.resolvedAt
              ? ['REQUEST_RECHECK', 'REOPEN']
              : ['ACKNOWLEDGE', 'REQUEST_RECHECK', 'RESOLVE']
            : [],
        canApprove: this.enabled() && rights.has('money:reconciliation:approve'),
        decisions: row.decisions.slice(0, 50).map((d) => ({
          id: d.id,
          revision: d.revision,
          action: d.action as FinancialReconciliationCaseV2['decisions'][number]['action'],
          reasonCode: d.reasonCode,
          makerUserId: d.makerUserId,
          checkerUserId: d.checkerUserId,
          payloadHash: d.payloadHash,
          correctionTransactionId: d.correctionTransactionId,
          createdAt: d.createdAt.toISOString(),
        })),
        historyTruncated: row.decisions.length > 50,
      };
      return result;
    });
  }

  async action(userId: string, raw: unknown): Promise<FinancialReconciliationActionResultV2> {
    this.requireEnabled();
    const parsed = reconciliationActionSchema.safeParse(raw);
    if (!parsed.success) throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    const input = parsed.data;
    const policy = decisionPolicies[input.action];
    const payloadHash = actionPayloadHash(userId, input);
    const requestDigest = reconciliationDigest({
      payloadHash,
      approvalDecisionId: input.approvalDecisionId,
    });
    return this.transactions.run(async (tx) => {
      await this.authorize(tx, userId, 'money:reconciliation:review');
      await this.lockKey(tx, input.idempotencyKey);
      const prior = await tx.moneyCommand.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (prior) {
        if (
          input.dryRun ||
          prior.actorUserId !== userId ||
          prior.action !== 'reconciliation.decision' ||
          prior.requestDigest !== requestDigest
        )
          throw reconciliationError('RECONCILIATION_IDEMPOTENCY_CONFLICT');
        const result = resultSchema.safeParse(prior.response);
        if (!result.success) throw reconciliationError('RECONCILIATION_RECEIPT_INVALID');
        return result.data;
      }
      const operation = await this.lockCase(tx, input.exceptionId, input.expectedRevision);
      const resolved = operation.exception.resolvedAt !== null;
      if ((resolved && !policy.acceptsResolved) || (!resolved && !policy.acceptsOpen))
        throw reconciliationError('RECONCILIATION_ACTION_INVALID');
      await this.validateCorrection(tx, operation, input.correctionTransactionId);
      if (input.dryRun)
        return {
          contractVersion: RECONCILIATION_VERSION,
          status: 'DRY_RUN',
          exceptionId: input.exceptionId,
          revision: operation.revision,
          payloadHash,
          decisionId: null,
          reason: null,
        };
      if (input.payloadHash !== payloadHash)
        throw reconciliationError('RECONCILIATION_PREVIEW_CHANGED');
      const now = await this.clock(tx);
      let checkerUserId: string | null = null;
      if (policy.requiresIndependentChecker) {
        if (!input.approvalDecisionId) throw reconciliationError('RECONCILIATION_CHECKER_REQUIRED');
        const approval = await tx.moneyCommand.findUnique({
          where: { id: input.approvalDecisionId },
        });
        const receipt = approvalReceiptSchema.safeParse(approval?.response);
        if (
          !approval ||
          approval.action !== 'reconciliation.approval' ||
          !receipt.success ||
          approval.actorUserId !== receipt.data.checkerUserId ||
          receipt.data.makerUserId !== userId ||
          receipt.data.checkerUserId === userId ||
          receipt.data.exceptionId !== input.exceptionId ||
          receipt.data.expectedRevision !== input.expectedRevision ||
          receipt.data.payloadHash !== payloadHash ||
          new Date(receipt.data.expiresAt).getTime() <= now.getTime()
        )
          throw reconciliationError('RECONCILIATION_CHECKER_INVALID');
        const submitted = this.parseProposal(
          await tx.moneyCommand.findUnique({ where: { id: receipt.data.proposalId } }),
        );
        if (
          submitted.makerUserId !== userId ||
          submitted.proposal.payloadHash !== payloadHash ||
          submitted.proposal.expectedRevision !== input.expectedRevision ||
          submitted.expiresAt !== receipt.data.expiresAt ||
          new Date(submitted.expiresAt) <= now
        )
          throw reconciliationError('RECONCILIATION_CHECKER_INVALID');
        checkerUserId = receipt.data.checkerUserId;
        await this.authorize(tx, checkerUserId, 'money:reconciliation:approve');
      } else if (input.approvalDecisionId !== null) {
        throw reconciliationError('RECONCILIATION_CHECKER_NOT_APPLICABLE', 400);
      }
      this.requireEnabled();
      await this.authorize(tx, userId, 'money:reconciliation:review');
      const revision = operation.revision + 1;
      await tx.moneyReconciliationCase.update({
        where: { exceptionId: input.exceptionId },
        data: { revision },
      });
      const decision = await tx.moneyReconciliationDecision.create({
        data: {
          exceptionId: input.exceptionId,
          revision,
          action: policy.action,
          makerUserId: userId,
          checkerUserId,
          idempotencyKey: input.idempotencyKey,
          payloadHash,
          reasonCode: input.reasonCode,
          correctionTransactionId: input.correctionTransactionId,
          createdAt: now,
        },
      });
      if (policy.resolutionEffect !== 'PRESERVE') {
        await tx.moneyReconciliationException.update({
          where: { id: input.exceptionId },
          data: {
            resolvedAt: policy.resolutionEffect === 'RESOLVE' ? now : null,
            resolutionCode: policy.resolutionEffect === 'RESOLVE' ? input.reasonCode : null,
          },
        });
      }
      const response: FinancialReconciliationActionResultV2 = {
        contractVersion: RECONCILIATION_VERSION,
        status: 'ACCEPTED',
        exceptionId: input.exceptionId,
        revision,
        payloadHash,
        decisionId: decision.id,
        reason: null,
      };
      const command = await tx.moneyCommand.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          actorUserId: userId,
          action: 'reconciliation.decision',
          contractVersion: MONEY_CONTRACT_VERSION,
          requestDigest,
          response: { ...response },
        },
      });
      if (policy.enqueueRecheck)
        await this.outbox.enqueue(
          {
            aggregateType: 'MoneyReconciliationCase',
            aggregateId: input.exceptionId,
            eventType: RECONCILIATION_RECHECK_REQUESTED,
            payload: { decisionId: decision.id },
            dedupeKey: `reconciliation-recheck:${decision.id}`,
          },
          tx,
        );
      await this.audit.record(
        {
          type: 'MONEY_COMMAND_ACCEPTED',
          userId,
          metadata: { moneyCommandId: command.id, moneyAction: 'reconciliation.decision' },
        },
        tx,
      );
      return response;
    });
  }

  async submitProposal(userId: string, raw: unknown): Promise<FinancialReconciliationProposalV2> {
    this.requireEnabled();
    const parsed = submitProposalSchema.safeParse(raw);
    if (!parsed.success) throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    const { proposal, idempotencyKey } = parsed.data;
    const payloadHash = actionPayloadHash(userId, proposal);
    if (
      proposal.action !== 'RESOLVE' ||
      proposal.dryRun ||
      proposal.approvalDecisionId !== null ||
      proposal.payloadHash !== payloadHash ||
      idempotencyKey === proposal.idempotencyKey
    )
      throw reconciliationError('RECONCILIATION_PREVIEW_CHANGED');
    const key = proposalKey(proposal.exceptionId, proposal.expectedRevision);
    const requestDigest = reconciliationDigest({
      payloadHash,
      clientIdempotencyKey: idempotencyKey,
    });
    return this.transactions.run(async (tx) => {
      const rights = await this.authorize(tx, userId, 'money:reconciliation:review');
      await this.lockKey(tx, key);
      const prior = await tx.moneyCommand.findUnique({ where: { idempotencyKey: key } });
      if (prior) {
        if (
          prior.actorUserId !== userId ||
          prior.action !== 'reconciliation.proposal' ||
          prior.requestDigest !== requestDigest
        )
          throw reconciliationError('RECONCILIATION_PROPOSAL_ALREADY_SUBMITTED');
        return this.projectProposal(tx, prior, userId, rights, await this.clock(tx));
      }
      const operation = await this.lockCase(tx, proposal.exceptionId, proposal.expectedRevision);
      if (operation.exception.resolvedAt)
        throw reconciliationError('RECONCILIATION_ACTION_INVALID');
      await this.validateCorrection(tx, operation, proposal.correctionTransactionId);
      const now = await this.clock(tx);
      const expiresAt = new Date(now.getTime() + 15 * 60_000).toISOString();
      this.requireEnabled();
      await this.authorize(tx, userId, 'money:reconciliation:review');
      const command = await tx.moneyCommand.create({
        data: {
          idempotencyKey: key,
          actorUserId: userId,
          action: 'reconciliation.proposal',
          contractVersion: MONEY_CONTRACT_VERSION,
          requestDigest,
          createdAt: now,
          response: {
            contractVersion: RECONCILIATION_VERSION,
            makerUserId: userId,
            proposal,
            expiresAt,
            clientIdempotencyKey: idempotencyKey,
          },
        },
      });
      await this.audit.record(
        {
          type: 'MONEY_COMMAND_ACCEPTED',
          userId,
          metadata: { moneyCommandId: command.id, moneyAction: 'reconciliation.proposal' },
        },
        tx,
      );
      return this.projectProposal(tx, command, userId, rights, now);
    });
  }
  async proposal(userId: string, id: string): Promise<FinancialReconciliationProposalV2> {
    if (!reconciliationId.safeParse(id).success)
      throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    return this.transactions.run(async (tx) => {
      const rights = await this.authorize(tx, userId, 'money:review:read');
      const command = await tx.moneyCommand.findUnique({ where: { id } });
      if (!command) throw reconciliationError('RECONCILIATION_PROPOSAL_NOT_FOUND', 404);
      return this.projectProposal(tx, command, userId, rights, await this.clock(tx));
    });
  }
  async proposals(
    userId: string,
    exceptionId: string,
    beforeRevision?: unknown,
  ): Promise<FinancialReconciliationProposalsV2> {
    if (
      !reconciliationId.safeParse(exceptionId).success ||
      (beforeRevision !== undefined &&
        (typeof beforeRevision !== 'string' ||
          !/^[1-9][0-9]{0,9}$/u.test(beforeRevision) ||
          Number(beforeRevision) > 2_147_483_647))
    )
      throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    return this.transactions.run(
      async (tx) => {
        const rights = await this.authorize(tx, userId, 'money:review:read');
        const operation = await tx.moneyReconciliationCase.findUnique({
          where: { exceptionId },
          include: { window: true },
        });
        if (!operation || operation.window.mode !== 'SANDBOX')
          throw reconciliationError('RECONCILIATION_CASE_NOT_FOUND', 404);
        const latest = Math.min(
          operation.revision,
          beforeRevision === undefined ? operation.revision : Number(beforeRevision) - 1,
        );
        const earliest = Math.max(0, latest - 24);
        const keys = Array.from({ length: latest - earliest + 1 }, (_, index) =>
          proposalKey(exceptionId, latest - index),
        );
        // Direct unique-key lookups keep this bounded without a JSON scan or a new index.
        const commands = await tx.moneyCommand.findMany({
          where: { idempotencyKey: { in: keys } },
          take: 25,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        const now = await this.clock(tx);
        const items: FinancialReconciliationProposalV2[] = [];
        for (const command of commands)
          items.push(await this.projectProposal(tx, command, userId, rights, now));
        return {
          contractVersion: RECONCILIATION_VERSION,
          items,
          limit: 25,
          nextBeforeRevision: earliest > 0 ? earliest : null,
        };
      },
      { timeout: 15_000 },
    );
  }
  async approveSubmitted(
    userId: string,
    proposalId: string,
    raw: unknown,
  ): Promise<FinancialReconciliationApprovalResultV2> {
    this.requireEnabled();
    const parsed = submittedApprovalSchema.safeParse(raw);
    if (!reconciliationId.safeParse(proposalId).success || !parsed.success)
      throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    return this.transactions.run((tx) =>
      this.approveProposal(tx, userId, proposalId, parsed.data.idempotencyKey),
    );
  }
  async approve(userId: string, raw: unknown): Promise<FinancialReconciliationApprovalResultV2> {
    this.requireEnabled();
    const parsed = approvalSchema.safeParse(raw);
    if (!parsed.success) throw reconciliationError('RECONCILIATION_INPUT_INVALID', 400);
    const { proposalId, idempotencyKey, makerUserId, proposal } = parsed.data;
    return this.transactions.run((tx) =>
      this.approveProposal(tx, userId, proposalId, idempotencyKey, { makerUserId, proposal }),
    );
  }
  private async approveProposal(
    tx: PrismaTx,
    userId: string,
    proposalId: string,
    clientIdempotencyKey: string,
    expected?: { makerUserId: string; proposal: FinancialReconciliationActionRequestV2 },
  ): Promise<FinancialReconciliationApprovalResultV2> {
    await this.authorize(tx, userId, 'money:reconciliation:approve');
    const submitted = await tx.moneyCommand.findUnique({ where: { id: proposalId } });
    const stored = this.parseProposal(submitted);
    const { makerUserId, proposal } = stored;
    if (
      userId === makerUserId ||
      (expected &&
        (expected.makerUserId !== makerUserId ||
          reconciliationDigest(expected.proposal) !== reconciliationDigest(proposal)))
    )
      throw reconciliationError('RECONCILIATION_CHECKER_INVALID');
    await this.authorize(tx, makerUserId, 'money:reconciliation:review');
    const key = approvalKey(proposalId);
    const requestDigest = reconciliationDigest({
      proposalId,
      payloadHash: proposal.payloadHash,
      clientIdempotencyKey,
    });
    await this.lockKey(tx, key);
    const prior = await tx.moneyCommand.findUnique({ where: { idempotencyKey: key } });
    if (prior) {
      const receipt = approvalReceiptSchema.safeParse(prior.response);
      if (
        prior.action !== 'reconciliation.approval' ||
        prior.actorUserId !== userId ||
        prior.requestDigest !== requestDigest ||
        !receipt.success
      )
        throw reconciliationError('RECONCILIATION_IDEMPOTENCY_CONFLICT');
      return {
        contractVersion: RECONCILIATION_VERSION,
        approvalDecisionId: prior.id,
        payloadHash: receipt.data.payloadHash,
        expiresAt: receipt.data.expiresAt,
      };
    }
    const operation = await this.lockCase(tx, proposal.exceptionId, proposal.expectedRevision);
    if (operation.exception.resolvedAt) throw reconciliationError('RECONCILIATION_ACTION_INVALID');
    await this.validateCorrection(tx, operation, proposal.correctionTransactionId);
    const now = await this.clock(tx);
    if (new Date(stored.expiresAt) <= now)
      throw reconciliationError('RECONCILIATION_PROPOSAL_EXPIRED');
    const expiresAt = stored.expiresAt;
    this.requireEnabled();
    await this.authorize(tx, userId, 'money:reconciliation:approve');
    await this.authorize(tx, makerUserId, 'money:reconciliation:review');
    const command = await tx.moneyCommand.create({
      data: {
        idempotencyKey: key,
        actorUserId: userId,
        action: 'reconciliation.approval',
        contractVersion: MONEY_CONTRACT_VERSION,
        requestDigest,
        createdAt: now,
        response: {
          proposalId,
          exceptionId: proposal.exceptionId,
          expectedRevision: proposal.expectedRevision,
          makerUserId,
          checkerUserId: userId,
          payloadHash: proposal.payloadHash!,
          expiresAt,
        },
      },
    });
    await this.audit.record(
      {
        type: 'MONEY_COMMAND_ACCEPTED',
        userId,
        metadata: { moneyCommandId: command.id, moneyAction: 'reconciliation.approval' },
      },
      tx,
    );
    return {
      contractVersion: RECONCILIATION_VERSION,
      approvalDecisionId: command.id,
      payloadHash: proposal.payloadHash!,
      expiresAt,
    };
  }
  private parseProposal(command: MoneyCommand | null) {
    const stored = proposalReceiptSchema.safeParse(command?.response);
    if (
      !command ||
      command.action !== 'reconciliation.proposal' ||
      !stored.success ||
      command.actorUserId !== stored.data.makerUserId ||
      stored.data.proposal.action !== 'RESOLVE' ||
      stored.data.proposal.dryRun ||
      stored.data.proposal.approvalDecisionId !== null ||
      stored.data.proposal.payloadHash !==
        actionPayloadHash(stored.data.makerUserId, stored.data.proposal) ||
      command.idempotencyKey !==
        proposalKey(stored.data.proposal.exceptionId, stored.data.proposal.expectedRevision) ||
      command.requestDigest !==
        reconciliationDigest({
          payloadHash: stored.data.proposal.payloadHash,
          clientIdempotencyKey: stored.data.clientIdempotencyKey,
        }) ||
      new Date(stored.data.expiresAt).getTime() !== command.createdAt.getTime() + 15 * 60_000
    )
      throw reconciliationError('RECONCILIATION_PROPOSAL_NOT_FOUND', 404);
    return stored.data;
  }
  private async projectProposal(
    tx: PrismaTx,
    command: MoneyCommand,
    userId: string,
    rights: ReadonlySet<string>,
    now: Date,
  ): Promise<FinancialReconciliationProposalV2> {
    const stored = this.parseProposal(command);
    const operation = await tx.moneyReconciliationCase.findUnique({
      where: { exceptionId: stored.proposal.exceptionId },
      include: { window: true },
    });
    if (!operation || operation.window.mode !== 'SANDBOX')
      throw reconciliationError('RECONCILIATION_CASE_NOT_FOUND', 404);
    const approval = await tx.moneyCommand.findUnique({
      where: { idempotencyKey: approvalKey(command.id) },
    });
    const receipt = approval ? approvalReceiptSchema.safeParse(approval.response) : null;
    if (
      approval &&
      (!receipt?.success ||
        approval.action !== 'reconciliation.approval' ||
        approval.actorUserId !== receipt.data.checkerUserId ||
        receipt.data.proposalId !== command.id ||
        receipt.data.makerUserId !== stored.makerUserId ||
        receipt.data.payloadHash !== stored.proposal.payloadHash)
    )
      throw reconciliationError('RECONCILIATION_RECEIPT_INVALID');
    let checkerCurrent = false;
    let makerCurrent = false;
    try {
      await this.authorize(tx, stored.makerUserId, 'money:reconciliation:review');
      makerCurrent = true;
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 403) throw error;
    }
    if (receipt?.success) {
      try {
        await this.authorize(tx, receipt.data.checkerUserId, 'money:reconciliation:approve');
        checkerCurrent = true;
      } catch (error) {
        if (!(error instanceof AppError) || error.status !== 403) throw error;
      }
    }
    const execution = await tx.moneyCommand.findUnique({
      where: { idempotencyKey: stored.proposal.idempotencyKey },
    });
    const accepted =
      execution &&
      execution.actorUserId === stored.makerUserId &&
      execution.action === 'reconciliation.decision' &&
      execution.requestDigest ===
        reconciliationDigest({
          payloadHash: stored.proposal.payloadHash,
          approvalDecisionId: approval?.id ?? null,
        })
        ? resultSchema.safeParse(execution.response)
        : null;
    let status: FinancialReconciliationProposalV2['status'] = 'PENDING_APPROVAL';
    if (accepted?.success) status = 'ACCEPTED';
    else if (operation.revision !== stored.proposal.expectedRevision) status = 'STALE';
    else if (new Date(stored.expiresAt) <= now) status = 'EXPIRED';
    else if (approval && receipt?.success)
      status =
        checkerCurrent && new Date(receipt.data.expiresAt) > now ? 'APPROVED' : 'APPROVAL_REVOKED';
    return {
      contractVersion: RECONCILIATION_VERSION,
      id: command.id,
      makerUserId: stored.makerUserId,
      proposal: stored.proposal,
      createdAt: command.createdAt.toISOString(),
      expiresAt: stored.expiresAt,
      status,
      approval:
        approval && receipt?.success
          ? {
              approvalDecisionId: approval.id,
              checkerUserId: receipt.data.checkerUserId,
              expiresAt: receipt.data.expiresAt,
            }
          : null,
      acceptedDecisionId: accepted?.success ? accepted.data.decisionId : null,
      canApprove:
        this.enabled() &&
        makerCurrent &&
        status === 'PENDING_APPROVAL' &&
        userId !== stored.makerUserId &&
        rights.has('money:reconciliation:approve'),
      canExecute:
        this.enabled() &&
        makerCurrent &&
        status === 'APPROVED' &&
        userId === stored.makerUserId &&
        rights.has('money:reconciliation:review'),
    };
  }
  private async lockCase(tx: PrismaTx, id: string, expectedRevision: number) {
    await tx.$queryRaw(
      Prisma.sql`SELECT "exceptionId" FROM "MoneyReconciliationCase" WHERE "exceptionId" = ${id} FOR UPDATE`,
    );
    const operation = await tx.moneyReconciliationCase.findUnique({
      where: { exceptionId: id },
      include: { exception: true, window: true },
    });
    if (!operation) throw reconciliationError('RECONCILIATION_CASE_NOT_FOUND', 404);
    if (operation.revision !== expectedRevision)
      throw reconciliationError('RECONCILIATION_REVISION_CHANGED');
    if (operation.window.mode !== 'SANDBOX')
      throw reconciliationError('RECONCILIATION_LIVE_DISABLED', 503);
    return operation;
  }
  private async validateCorrection(
    tx: PrismaTx,
    operation: {
      window: { currency: string };
      exception: { subjectType: string; subjectId: string };
    },
    id: string | null,
  ): Promise<void> {
    if (id === null) return;
    const { subjectType, subjectId } = operation.exception;
    let original: string | null = null;
    if (subjectType === 'LedgerTransaction') original = subjectId;
    if (subjectType === 'PaymentConfirmation')
      original =
        (
          await tx.moneyPaymentConfirmation.findUnique({
            where: { id: subjectId },
            select: { ledgerTransactionId: true },
          })
        )?.ledgerTransactionId ?? null;
    if (subjectType === 'Refund')
      original =
        (
          await tx.moneyRefund.findUnique({
            where: { id: subjectId },
            select: { compensatingLedgerTransactionId: true },
          })
        )?.compensatingLedgerTransactionId ?? null;
    const correction =
      original &&
      (await tx.ledgerTransaction.findFirst({
        where: {
          id,
          status: 'POSTED',
          kind: 'REVERSAL',
          currency: operation.window.currency,
          reversesTransactionId: original,
        },
        select: { id: true },
      }));
    if (!correction) throw reconciliationError('RECONCILIATION_CORRECTION_UNVERIFIED');
  }
}
