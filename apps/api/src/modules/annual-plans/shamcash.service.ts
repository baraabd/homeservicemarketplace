import { salesAllowedIn } from '../../config/commercial-market';
import { annualAmountSyp } from './annual-plan-policy';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { randomUUID } from 'node:crypto';
import { deferOverlappingRewards } from '../programs/paid-overlap';
import type { AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { MANUAL_RECEIPT_PREFIX } from './annual-image';
import {
  annualReceiptSchemaReady,
  receiptAvailability,
  shamCashSchemaReady,
} from './shamcash-readiness';
import { paymentRail } from './annual-methods';
import { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode, annualSandboxEnabled } from './annual-payment-mode';
import { Injectable, Optional } from '@nestjs/common';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AuditService } from '../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { SubscriptionActivationService } from '../money/domain/subscription-activation.service';
import { LedgerService } from '../money/ledger/ledger.service';
import { SubscriptionActivationParticipant } from '../money/subscriptions/subscription-activation.participant';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import { ADMIN_ROOM } from '../realtime/realtime.gateway';
import { ShamCashReceiptService, type ReceiptUpload } from './shamcash-receipt.service';
import {
  annualBindingScope,
  reviewUnavailable,
  annualCode,
  changeSchedule,
  conflict,
  isUpgrade,
  decisionInput,
  forbidden,
  parseInput,
  proofInput,
  queueCursor,
  returnToBasicInput,
  adminSettlementInput,
  statementInput,
  SHAMCASH_ADAPTER,
  COUNTRY_ADAPTER,
  selectedExpiry,
} from './shamcash.policy';
import {
  annualOwner,
  isAnnualProofMismatch,
  canChange,
  digest,
  paymentPeriods,
  legacyMembershipActive,
  pendingProof,
  pendingReviewProblem,
  priceSnapshot,
  proofList,
  receiptInspection,
  simulationTerm,
  STATEMENT_SOURCE,
  terms,
} from './shamcash.repository';

function otherProviders(userId: string) {
  return {
    paymentIntent: {
      providerProfile: { userId: { not: userId } },
      binding: annualBindingScope(),
    },
  };
}
const LIMITS = { maxWait: 10000, timeout: 20000 };
type Review = Awaited<ReturnType<typeof pendingProof>>;

// A pending transfer predating SYP pricing can still be inspected and rejected.
// Never settle or approve it against a different currency or catalog amount.
function reviewAmount({ intent, binding, proof }: Review) {
  const amount = annualAmountSyp(intent);
  if (
    !salesAllowedIn(proof.countryCode) ||
    amount === null ||
    binding.currency !== intent.currency ||
    intent.planVersion.currency !== intent.currency ||
    intent.planVersion.priceMinor !== intent.totalMinor
  )
    throw conflict('PAYMENT_MISMATCH');
  return amount;
}

@Injectable()
export class ShamCashService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly receipts: ShamCashReceiptService,
    private readonly ledger: LedgerService,
    private readonly activation: SubscriptionActivationService,
    private readonly periods: SubscriptionActivationParticipant,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
    @Optional() private readonly realtime?: RealtimeEventsPublisher,
  ) {}

  // Only after commit. The count excludes a reviewer's own submissions and
  // must be read through the authorized endpoint, never broadcast as a total.
  private queueChanged(countChanged: boolean) {
    this.realtime?.publishToRoom(ADMIN_ROOM, 'annual.payments.changed', { countChanged });
  }

  private requireMode(binding?: { mode: string }) {
    const mode = annualPaymentMode(this.config);
    if (
      mode === 'DISABLED' ||
      mode !== annualBindingScope().mode ||
      (binding && binding.mode !== mode)
    )
      throw forbidden('PAYMENT_MODE_UNAVAILABLE');
    return mode;
  }

  async history(userId: string, cursor?: unknown) {
    const after = parseInput(queueCursor, cursor);
    const scannerReady = await this.receipts.checkScanner();
    return this.transactions.run(
      async (tx) => {
        const owner = await annualOwner(tx, userId);
        const providerProfileId = owner.id;
        // Never allow a cursor from another owner or ledger to affect the page.
        if (
          after &&
          !(await tx.shamCashPaymentSubmission.findFirst({
            where: {
              id: after,
              providerProfileId,
              paymentIntent: { binding: annualBindingScope() },
            },
            select: { id: true },
          }))
        )
          throw conflict('STALE_TERMS');
        return {
          ...(await paymentPeriods(tx, providerProfileId, new Date())),
          proofs: await proofList(tx, { providerProfileId }, undefined, false, after),
          blockedByOtherEnvironment:
            (await pendingReviewProblem(tx, providerProfileId)) === 'PENDING_OTHER_ENVIRONMENT',
          legacyMembershipActive: await legacyMembershipActive(tx, owner),
          ...(await receiptAvailability(
            tx,
            this.receipts.manualReviewEnabled,
            scannerReady,
            owner.countryCode,
          )),
          paymentMode: annualPaymentMode(this.config),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  pendingCount(userId: string) {
    return this.transactions.run(async (tx) => {
      if (!(await hasCurrentAdminMembership(tx, userId))) throw forbidden();
      // shamcash_pending_profile enforces one pending purchase per professional.
      const count = await tx.shamCashPaymentSubmission.count({
        where: { ...otherProviders(userId), status: 'pending_review' },
      });
      return { count };
    });
  }

  queue(userId: string, cursor?: unknown) {
    const after = parseInput(queueCursor, cursor);
    return this.transactions.run(
      async (tx) => {
        if (!(await hasCurrentAdminMembership(tx, userId))) throw forbidden();
        const others = otherProviders(userId);
        const pending = await proofList(
          tx,
          { ...others, status: 'pending_review' },
          userId,
          true,
          after,
        );
        const recent = after
          ? []
          : await proofList(tx, { ...others, status: { not: 'pending_review' } }, userId);
        return { proofs: pending.concat(recent) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** An upload is only a request for review. It can never activate a subscription. */
  async submit(userId: string, input: unknown, file: ReceiptUpload | undefined) {
    const mode = this.requireMode();
    const request = parseInput(proofInput, input);
    const shamCash = request.methodId === 'shamcash';
    const schemaReady = shamCash ? shamCashSchemaReady : annualReceiptSchemaReady;
    if (request.simulationEndsAt && (mode !== 'SANDBOX' || !annualSandboxEnabled(this.config)))
      throw conflict('STALE_TERMS');
    const allowFallback = await this.transactions.run(async (tx) => {
      const owner = await annualOwner(tx, userId);
      if (!salesAllowedIn(owner.countryCode, this.config)) throw conflict('STALE_TERMS');
      const eligible = this.receipts.manualReviewEnabled && (await schemaReady(tx));
      if (
        shamCash &&
        !this.receipts.scannerConfigured &&
        this.receipts.manualReviewEnabled &&
        !eligible
      )
        throw reviewUnavailable();
      await canChange(tx, owner.id, request, shamCash && eligible);
      await terms(tx, owner, request);
      return eligible;
    });
    const asset = await this.receipts.store(file, allowFallback);
    const manualReview = asset.storageKey.startsWith(MANUAL_RECEIPT_PREFIX);
    let submitted;
    try {
      submitted = await this.transactions.run(async (tx) => {
        const owner = await annualOwner(tx, userId, true);
        if (!salesAllowedIn(owner.countryCode, this.config)) throw conflict('STALE_TERMS');
        const providerProfileId = owner.id;
        if (manualReview && !(await schemaReady(tx))) throw reviewUnavailable(shamCash);
        await canChange(tx, providerProfileId, request, shamCash && allowFallback);
        const { gateway, plan, amountMinor } = await terms(tx, owner, request);
        const duplicate = await tx.shamCashPaymentSubmission.findFirst({
          where: {
            status: { not: 'rejected' },
            OR: [
              { methodId: gateway.id, transactionRef: request.transactionRef },
              { receiptDigest: asset.sha256 },
            ],
          },
          select: { id: true },
        });
        if (duplicate) throw conflict('DUPLICATE_PROOF');
        const binding = await this.ledgerBinding(tx, gateway);
        const planVersionId = await priceSnapshot(tx, plan, amountMinor);
        const id = randomUUID();
        await tx.moneyPaymentIntent.create({
          data: {
            id,
            providerProfileId,
            planVersionId,
            method: paymentRail(gateway),
            status: 'PROCESSING',
            currency: 'SYP',
            subtotalMinor: amountMinor,
            discountMinor: 0n,
            totalMinor: amountMinor,
            idempotencyKey: 'annual_payment_' + id,
            requestDigest: digest([providerProfileId, request, asset.sha256]),
            // The quote has been consumed by this submission. Processing has no automatic approval.
            expiresAt: new Date(),
          },
        });
        await tx.moneyIntentBinding.create({ data: { ...binding, paymentIntentId: id } });
        await this.receipts.bind(tx, userId, id, asset);
        const row = await tx.shamCashPaymentSubmission.create({
          data: {
            id,
            providerProfileId,
            transactionRef: request.transactionRef,
            receiptDigest: asset.sha256,
            gatewayVersion: gateway.version,
            methodId: gateway.id,
            methodNameAr: gateway.nameAr,
            methodNameEn: gateway.nameEn,
            countryCode: gateway.countryCode,
            recipient: gateway.recipientLabel,
          },
        });
        return { id, status: row.status, manualReview };
      }, LIMITS);
    } catch (error) {
      await this.receipts.discardUncommitted(asset).catch(() => undefined);
      if (isAnnualProofMismatch(error)) throw conflict('ANNUAL_PROOF_MISMATCH');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw conflict('DUPLICATE_PROOF');
      throw error;
    }
    this.queueChanged(true);
    return submitted;
  }

  private async ledgerBinding(tx: PrismaTx, method: AnnualPaymentMethod) {
    const { id, version, recipientLabel: recipient } = method;
    const legacy = id === 'shamcash';
    const open = async (key: string) => {
      const current = await tx.ledgerAccount.findUnique({ where: { key } });
      if (!current) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const { account } = await this.ledger.openAccount(
        { kind: 'SYSTEM', system: legacy ? 'annual.shamcash' : 'annual.manual' },
        { key, ownerType: 'PLATFORM', currency: 'SYP' },
        tx,
      );
      return account.id;
    };
    return {
      debitAccountId: await open('annual:' + id + ':syp'),
      creditAccountId: await open('annual:subscription:syp'),
      currency: 'SYP',
      mode: this.requireMode(),
      adapterId: legacy ? SHAMCASH_ADAPTER : COUNTRY_ADAPTER,
      accountReference: digest(legacy ? recipient : [id, recipient]),
      configVersion: 'annual-' + version,
    };
  }

  returnToBasic(userId: string, input: unknown) {
    const { subscriptionId } = parseInput(returnToBasicInput, input);
    return this.transactions.run(async (tx) => {
      const owner = await annualOwner(tx, userId, true);
      const current = await canChange(tx, owner.id);
      if (!current || current.subscriptionId !== subscriptionId) throw conflict('STALE_TERMS');
      await this.cancel(tx, subscriptionId, userId, 'ANNUAL_RETURN_TO_BASIC');
      return { planCode: 'basic' };
    });
  }

  private async cancel(tx: PrismaTx, subscriptionId: string, userId: string, moneyAction: string) {
    const result = await tx.providerSubscription.updateMany({
      where: { id: subscriptionId, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    if (result.count !== 1) throw conflict('STALE_TERMS');
    await this.audit.record(
      { type: 'MONEY_COMMAND_ACCEPTED', userId, metadata: { moneyAction, subscriptionId } },
      tx,
    );
  }

  async staffSettlement(worker: AuthenticatedUser, id: string, input: unknown, reason: string) {
    const received = parseInput(statementInput, input);
    await this.transactions.run(async (tx) => {
      const review = await pendingProof(tx, worker.id, id, { worker, action: 'settle', reason });
      this.requireMode(review.binding);
      if (review.proof.settlementId) throw conflict('ALREADY_REVIEWED');
      await this.recordSettlement(
        tx,
        worker.id,
        review,
        { transactionRef: received.transactionRef, amountSyp: received.amountSyp },
        new Date(received.paidAt),
      );
    }, LIMITS);
    this.queueChanged(false);
  }

  async settlement(userId: string, id: string, input: unknown) {
    const received = parseInput(adminSettlementInput, input);
    const changed = await this.transactions.run(async (tx) => {
      const review = await pendingProof(tx, userId, id);
      this.requireMode(review.binding);
      // A manual ShamCash match only attaches a verified statement. Approval
      // requires a separate actor and a second receipt inspection.
      const paidAt = 'paidAt' in received ? new Date(received.paidAt) : undefined;
      if (review.manual !== Boolean(paidAt)) throw conflict('PAYMENT_MISMATCH');
      if (review.manual) {
        if (!(await shamCashSchemaReady(tx))) throw reviewUnavailable();
        if (review.proof.settlementId) throw conflict('ALREADY_REVIEWED');
        await receiptInspection(tx, userId, review);
      }
      await this.recordSettlement(tx, userId, review, received, paidAt);
      return !review.proof.settlementId;
    }, LIMITS);
    if (changed) this.queueChanged(false);
    return { settlementRecorded: true };
  }

  private async recordSettlement(
    tx: PrismaTx,
    userId: string,
    review: Review,
    received: { transactionRef: string; amountSyp: number },
    paidAt?: Date,
  ) {
    const { intent, proof, binding, manual } = review;
    const id = proof.id;
    if (
      received.transactionRef !== proof.transactionRef ||
      received.amountSyp !== reviewAmount(review)
    ) {
      throw conflict('PAYMENT_MISMATCH');
    }
    if (proof.settlementId) return proof.settlementId;
    if (paidAt && (paidAt > proof.createdAt || paidAt.getTime() > Date.now()))
      throw conflict('PAYMENT_MISMATCH');
    const identity = {
      adapterId: binding.adapterId,
      mode: binding.mode,
      accountReference: binding.accountReference,
      referenceCanonical: received.transactionRef,
    };
    // A replacement for rejected evidence may still refer to the same unclaimed settlement.
    let settlement = await tx.moneyManualSettlement.findFirst({ where: identity });
    if (settlement) {
      const previous = await tx.shamCashPaymentSubmission.findFirst({
        where: {
          settlementId: settlement.id,
          providerProfileId: intent.providerProfileId,
          status: 'rejected',
        },
        select: { id: true },
      });
      if (
        !previous ||
        // A replacement cannot be linked by a future approver under the
        // original recorder's identity.
        (manual &&
          (settlement.recordedByUserId !== userId ||
            settlement.policyVersion !== binding.configVersion)) ||
        (paidAt &&
          (settlement.evidenceSource !== STATEMENT_SOURCE ||
            settlement.occurredAt.getTime() !== paidAt.getTime())) ||
        settlement.amountMinor !== intent.totalMinor ||
        settlement.currency !== intent.currency ||
        (await tx.moneyManualSettlementClaim.findUnique({
          where: { settlementId: settlement.id },
        }))
      )
        throw conflict('PAYMENT_MISMATCH');
    } else {
      settlement = await tx.moneyManualSettlement.create({
        data: {
          ...identity,
          amountMinor: intent.totalMinor,
          currency: intent.currency,
          occurredAt: paidAt ?? new Date(),
          recordedByUserId: userId,
          evidenceSource: paidAt
            ? STATEMENT_SOURCE
            : proof.methodId === 'shamcash'
              ? 'SHAMCASH_ACCOUNT_VERIFICATION'
              : 'ANNUAL_MANUAL_VERIFICATION',
          policyVersion: binding.configVersion,
          idempotencyKey: 'annual_settlement_' + id,
          requestDigest: digest([id, received, userId]),
        },
      });
    }
    await tx.shamCashPaymentSubmission.update({
      where: { id },
      data: { settlementId: settlement.id },
    });
    await this.audit.record(
      {
        type: 'MONEY_MANUAL_SETTLEMENT_RECORDED',
        userId,
        metadata: { paymentIntentId: id, manualSettlementId: settlement.id },
      },
      tx,
    );
    return settlement.id;
  }

  async decide(
    userId: string,
    id: string,
    input: unknown,
    staff?: { worker: AuthenticatedUser; reason: string },
  ) {
    const request = parseInput(decisionInput, input);
    const result = await this.transactions.run(async (tx) => {
      const review = await pendingProof(
        tx,
        userId,
        id,
        staff ? { ...staff, action: 'approve' } : undefined,
      );
      if (staff && (request.decision !== 'approve' || request.expiresAt || request.adminNote))
        throw conflict('PAYMENT_MISMATCH');
      const { proof, receipt, ownerUserId } = review;
      if (review.manual && !(await shamCashSchemaReady(tx))) throw reviewUnavailable();
      const approve = request.decision === 'approve';
      if (approve) {
        this.requireMode(review.binding);
        reviewAmount(review);
      }
      const inspection = await receiptInspection(tx, userId, review);
      const settlementId = proof.settlementId;
      if (
        approve &&
        (!settlementId ||
          !proof.settlement ||
          proof.settlement.currency !== review.intent.currency ||
          proof.settlement.amountMinor !== review.intent.totalMinor ||
          proof.settlement.recordedByUserId === userId ||
          (review.manual &&
            (proof.settlement.evidenceSource !== STATEMENT_SOURCE ||
              proof.settlement.policyVersion !== review.binding.configVersion ||
              proof.settlement.referenceCanonical !== proof.transactionRef ||
              proof.settlement.occurredAt > proof.createdAt)))
      ) {
        throw conflict('INDEPENDENT_SETTLEMENT_REQUIRED');
      }
      const decision = await tx.moneyManualReviewDecision.create({
        data: {
          paymentIntentId: id,
          receiptId: receipt.id,
          inspectionId: inspection.id,
          reviewerUserId: userId,
          action: approve ? 'APPROVED' : 'REJECTED',
          settlementId,
          expectedVersion: 1,
          providerMessage: request.adminNote || 'تم اعتماد الدفعة السنوية.',
          idempotencyKey: 'annual_decision_' + id,
          requestDigest: digest([id, request, userId]),
        },
      });
      if (approve && settlementId) {
        await this.activate(
          tx,
          userId,
          review,
          'expiresAt' in request ? request.expiresAt : undefined,
        );
        await tx.moneyManualSettlementClaim.create({
          data: { paymentIntentId: id, settlementId, decisionId: decision.id },
        });
      } else {
        await tx.moneyPaymentIntent.update({ where: { id }, data: { status: 'FAILED' } });
      }
      const status = approve ? 'approved' : 'rejected';
      await tx.shamCashPaymentSubmission.update({ where: { id }, data: { status } });
      await this.audit.record(
        {
          type: 'MONEY_MANUAL_REVIEW_DECIDED',
          userId,
          metadata: { paymentIntentId: id, manualDecisionId: decision.id, newStatus: status },
        },
        tx,
      );
      await this.notifications.createForUser(
        {
          dedupeKey: 'annual.payment:' + id,
          userId: ownerUserId,
          type: 'SYSTEM',
          title: 'مراجعة دفعة الاشتراك السنوي',
          body: approve
            ? 'تم اعتماد دفعتك. راجع تاريخ بدء الباقة.'
            : 'يرجى تصحيح الإيصال وإعادة إرساله. ' + request.adminNote,
          deepLink: '/provider/annual-plans',
          actorUserId: userId,
        },
        tx,
      );
      return { id, status };
    }, LIMITS);
    this.queueChanged(true);
    return result;
  }

  private async activate(tx: PrismaTx, reviewerUserId: string, review: Review, expiresAt?: string) {
    const { intent, proof, binding, ownerUserId, receipt } = review;
    const owner = await annualOwner(tx, ownerUserId, true);
    const providerProfileId = owner.id;
    // Checkout validated and froze the country under the provider lock. An
    // approved move changes future options, never the transfer already received.
    if (await legacyMembershipActive(tx, owner)) throw conflict('LEGACY_MEMBERSHIP_ACTIVE');
    if (providerProfileId !== proof.providerProfileId) throw forbidden();
    const confirmedAt = new Date();
    const { current, next } = await paymentPeriods(tx, providerProfileId, confirmedAt);
    if (next) throw conflict('ALREADY_SCHEDULED');
    // A pending receipt freezes admin simulation changes. If the grant expires
    // during review the next term starts at confirmation, without backdating.
    const trial = current ? null : await simulationTerm(tx, providerProfileId, confirmedAt);
    const planCode = annualCode(intent.planVersion.planKey);
    if (trial && trial.planCode !== planCode) {
      if (proof.methodId !== 'shamcash' || !isUpgrade(trial.planCode, planCode))
        throw conflict('STALE_TERMS');
      // Don't let a replaced grant return if the provider later chooses Free.
      const grant = await tx.annualPlanSimulation.findFirstOrThrow({
        where: { providerProfileId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      await tx.annualPlanSimulation.create({
        data: {
          providerProfileId,
          version: grant.version + 1,
          action: 'EXPIRE',
          startsAt: confirmedAt,
          changedByAdminId: reviewerUserId,
          reason: 'Replaced by approved annual ShamCash upgrade',
        },
      });
    }
    const change = changeSchedule(current ?? trial, planCode, confirmedAt);
    if (change.replaceCurrent && current)
      await this.cancel(tx, current.subscriptionId, reviewerUserId, 'ANNUAL_UPGRADE');
    const result = await this.activation.confirmAndActivate(
      {
        paymentIntentId: intent.id,
        idempotencyKey: 'annual_confirmation_' + intent.id,
        source: 'MANUAL_REVIEW',
        externalConfirmationId:
          'annual_' +
          digest(
            proof.methodId === 'shamcash'
              ? proof.transactionRef
              : [proof.methodId, proof.transactionRef],
          ),
        currency: intent.currency,
        amountMinor: intent.totalMinor,
        reviewerUserId,
        receiptMediaAssetId: receipt.mediaAssetId,
        confirmedAt,
        periodStartsAt: change.startsAt,
        periodEndsAt: selectedExpiry(change.startsAt, expiresAt),
        ledgerAccounts: {
          debitAccountId: binding.debitAccountId,
          creditAccountId: binding.creditAccountId,
        },
      },
      tx,
    );
    await tx.providerProfile.updateMany({
      where: { id: providerProfileId, annualEnrolled: false },
      data: { annualEnrolled: true },
    });
    await deferOverlappingRewards(
      tx,
      providerProfileId,
      new Date(result.periodStartsAt),
      new Date(result.periodEndsAt),
    );
    await this.periods.activatePeriod(
      { ...result, providerProfileId, planVersionId: intent.planVersionId },
      tx,
    );
  }
}
