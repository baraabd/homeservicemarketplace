import { randomUUID } from 'node:crypto';
import type { AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { paymentRail } from './annual-methods';
import { AppConfigService } from '../../config/app-config.service';
import { annualPaymentMode, annualSandboxEnabled } from './annual-payment-mode';
import { Injectable } from '@nestjs/common';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AuditService } from '../iam/audit/audit.service';
import { hasCurrentAdminMembership } from '../iam/authorization/current-admin';
import { SubscriptionActivationService } from '../money/domain/subscription-activation.service';
import { LedgerService } from '../money/ledger/ledger.service';
import { SubscriptionActivationParticipant } from '../money/subscriptions/subscription-activation.participant';
import { NotificationsService } from '../notifications/notifications.service';
import { ShamCashReceiptService, type ReceiptUpload } from './shamcash-receipt.service';
import {
  annualBindingScope,
  annualCode,
  changeSchedule,
  conflict,
  decisionInput,
  forbidden,
  parseInput,
  proofInput,
  queueCursor,
  returnToBasicInput,
  settlementInput,
  SHAMCASH_ADAPTER,
  COUNTRY_ADAPTER,
  selectedExpiry,
} from './shamcash.policy';
import {
  annualOwner,
  canChange,
  digest,
  paymentPeriods,
  legacyMembershipActive,
  pendingProof,
  pendingReviewProblem,
  priceSnapshot,
  proofList,
  simulationTerm,
  terms,
} from './shamcash.repository';

function otherProviders(userId: string) {
  return {
    paymentIntent: { providerProfile: { userId: { not: userId } }, binding: annualBindingScope() },
  };
}
const LIMITS = { maxWait: 10000, timeout: 20000 };
type Review = Awaited<ReturnType<typeof pendingProof>>;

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
  ) {}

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

  history(userId: string) {
    return this.transactions.run(
      async (tx) => {
        const owner = await annualOwner(tx, userId);
        const providerProfileId = owner.id;
        return {
          ...(await paymentPeriods(tx, providerProfileId, new Date())),
          proofs: await proofList(tx, { providerProfileId }),
          blockedByOtherEnvironment:
            (await pendingReviewProblem(tx, providerProfileId)) === 'PENDING_OTHER_ENVIRONMENT',
          legacyMembershipActive: await legacyMembershipActive(tx, owner),
          scannerReady: this.receipts.ready,
          paymentMode: annualPaymentMode(this.config),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  pendingCount(userId: string) {
    return this.transactions.run(async (tx) => {
      if (!(await hasCurrentAdminMembership(tx, userId))) throw forbidden();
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

  /** A validated transfer remains unconfirmed until a second administrator verifies it. */
  async submit(userId: string, input: unknown, file: ReceiptUpload | undefined) {
    const mode = this.requireMode();
    const request = parseInput(proofInput, input);
    if (request.simulationEndsAt && (mode !== 'SANDBOX' || !annualSandboxEnabled(this.config)))
      throw conflict('STALE_TERMS');
    await this.transactions.run(async (tx) => {
      const owner = await annualOwner(tx, userId);
      await canChange(tx, owner.id, request);
      await terms(tx, owner, request);
    });
    const asset = await this.receipts.store(file);
    try {
      return await this.transactions.run(async (tx) => {
        const owner = await annualOwner(tx, userId, true);
        const providerProfileId = owner.id;
        await canChange(tx, providerProfileId, request);
        const { gateway, plan, amountMinor, indicativeSypShown } = await terms(tx, owner, request);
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
            currency: 'USD',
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
            indicativeSypShown,
          },
        });
        return { id, status: row.status };
      }, LIMITS);
    } catch (error) {
      await this.receipts.discardUncommitted(asset).catch(() => undefined);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw conflict('DUPLICATE_PROOF');
      throw error;
    }
  }

  private async ledgerBinding(tx: PrismaTx, method: AnnualPaymentMethod) {
    const { id, version, recipientLabel: recipient } = method;
    const legacy = id === 'shamcash';
    const open = async (key: string) => {
      const current = await tx.ledgerAccount.findUnique({ where: { key } });
      if (!current) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const { account } = await this.ledger.openAccount(
        { kind: 'SYSTEM', system: legacy ? 'annual.shamcash' : 'annual.manual' },
        { key, ownerType: 'PLATFORM', currency: 'USD' },
        tx,
      );
      return account.id;
    };
    return {
      debitAccountId: await open('annual:' + id + ':usd'),
      creditAccountId: await open('annual:subscription:usd'),
      currency: 'USD',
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

  settlement(userId: string, id: string, input: unknown) {
    const received = parseInput(settlementInput, input);
    return this.transactions.run(async (tx) => {
      const { intent, proof, binding } = await pendingProof(tx, userId, id);
      this.requireMode(binding);
      if (
        received.transactionRef !== proof.transactionRef ||
        BigInt(Math.round(received.amountUsd * 100)) !== intent.totalMinor
      ) {
        throw conflict('PAYMENT_MISMATCH');
      }
      if (proof.settlementId) return { settlementRecorded: true };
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
            occurredAt: new Date(),
            recordedByUserId: userId,
            evidenceSource:
              proof.methodId === 'shamcash'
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
      return { settlementRecorded: true };
    }, LIMITS);
  }

  decide(userId: string, id: string, input: unknown) {
    const request = parseInput(decisionInput, input);
    return this.transactions.run(async (tx) => {
      const review = await pendingProof(tx, userId, id);
      const { proof, receipt, ownerUserId } = review;
      const approve = request.decision === 'approve';
      if (approve) this.requireMode(review.binding);
      const inspection = await tx.moneyManualReceiptInspection.findFirst({
        where: { receiptId: receipt.id, reviewerUserId: userId, sha256: proof.receiptDigest },
        orderBy: { createdAt: 'desc' },
      });
      if (!inspection) throw conflict('INSPECTION_REQUIRED');
      if (approve && (!proof.settlement || proof.settlement.recordedByUserId === userId))
        throw conflict('INDEPENDENT_SETTLEMENT_REQUIRED');
      const decision = await tx.moneyManualReviewDecision.create({
        data: {
          paymentIntentId: id,
          receiptId: receipt.id,
          inspectionId: inspection.id,
          reviewerUserId: userId,
          action: approve ? 'APPROVED' : 'REJECTED',
          settlementId: proof.settlementId,
          expectedVersion: 1,
          providerMessage: request.adminNote || 'تم اعتماد الدفعة السنوية.',
          idempotencyKey: 'annual_decision_' + id,
          requestDigest: digest([id, request, userId]),
        },
      });
      if (approve && proof.settlementId) {
        await this.activate(tx, userId, review, request.expiresAt);
        await tx.moneyManualSettlementClaim.create({
          data: { paymentIntentId: id, settlementId: proof.settlementId, decisionId: decision.id },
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
    if (trial && trial.planCode !== planCode) throw conflict('STALE_TERMS');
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
    await this.periods.activatePeriod(
      { ...result, providerProfileId, planVersionId: intent.planVersionId },
      tx,
    );
  }
}
