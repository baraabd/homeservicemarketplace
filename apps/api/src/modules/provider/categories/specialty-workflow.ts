import type { NotificationsService } from '../../notifications/notifications.service';
import type { AnnualPlan, PendingCategorySummary } from '@homeservicemarketplace/contracts';
import type { PrismaTx, SpecialtyReview } from '@homeservicemarketplace/database';
import { AppError } from '../../../shared/errors/app-error';
import {
  isAnnualMarket,
  lockAnnualProvider,
  resolveAnnualPlan,
} from '../../annual-plans/annual-plan-resolver';
import {
  canFitSpecialty,
  sameTradeFamily,
  specialtyDecision,
  type SpecialtyAssessment,
  type SpecialtyEvidence,
} from './specialty-policy';

const tradeFields = { slug: true, parentId: true, labelAr: true, labelEn: true } as const;

export function reviewSummary(
  review: SpecialtyReview,
): NonNullable<PendingCategorySummary['specialty']> {
  const {
    planKey,
    planVersion,
    replacesCategoryId,
    aiConfidence,
    aiRationale,
    reviewedByAdminId,
    reviewedAt,
  } = review;
  return {
    planKey,
    planVersion,
    replacesCategoryId,
    aiConfidence,
    aiRationale,
    reviewedByAdminId,
    reviewedAt: reviewedAt?.toISOString() ?? null,
    approvalMode: review.approvalMode === 'ai_auto' ? 'ai_auto' : 'admin_low_priority',
    queuePriority:
      review.queuePriority === 'high' || review.queuePriority === 'normal'
        ? review.queuePriority
        : 'low',
  };
}

export function reviewData(plan: AnnualPlan, replacesCategoryId: string | null = null) {
  return {
    planKey: plan.code,
    planVersion: plan.version,
    approvalMode: plan.specialtyApprovalMode,
    queuePriority: 'low',
    replacesCategoryId,
  };
}

function capacityConflict() {
  return new AppError(
    'CONFLICT',
    'The specialty limit is reached or the chosen replacement is no longer available.',
    409,
    {
      reason: 'SPECIALTY_LIMIT',
    },
  );
}

/** Read the live grant set *after* obtaining the provider lock. This serializes
 * competing admin decisions and plan changes, including applications created
 * by an earlier release or through onboarding. */
async function lockedContext(tx: PrismaTx, providerId: string, categoryId: string) {
  await lockAnnualProvider(tx, providerId);
  const provider = await tx.providerProfile.findFirst({
    where: { id: providerId, deletedAt: null },
    select: {
      annualEnrolled: true,
      serviceAreaCountryCode: true,
      serviceAreaCountry: true,
      status: true,
      verificationState: true,
      standingState: true,
      userId: true,
      primaryServiceCategoryId: true,
      serviceCategories: {
        where: { serviceCategory: { isActive: true, deletedAt: null, isLeaf: true } },
        orderBy: { serviceCategoryId: 'asc' },
        select: { serviceCategoryId: true, serviceCategory: { select: tradeFields } },
      },
    },
  });
  const requested = await tx.serviceCategory.findFirst({
    where: {
      id: categoryId,
      isLeaf: true,
      isActive: true,
      deletedAt: null,
      OR: [
        { parentId: null },
        { parent: { isActive: true, isLeaf: false, deletedAt: null, parentId: null } },
      ],
    },
    select: tradeFields,
  });
  if (!provider || !isAnnualMarket(provider) || !requested) {
    throw new AppError(
      'CONFLICT',
      'Review the current work area and active specialties before retrying.',
      409,
    );
  }
  const plan = await resolveAnnualPlan(tx, providerId);
  const held = provider.serviceCategories.map((link) => link.serviceCategoryId);
  const evidence: SpecialtyEvidence = {
    approved: provider.serviceCategories.map((link) => link.serviceCategory),
    requested,
  };
  return { provider, held, evidence, plan };
}

export async function reserveSpecialty(
  tx: PrismaTx,
  providerId: string,
  categoryId: string,
  replaces: string | null,
) {
  const { provider, held, evidence, plan } = await lockedContext(tx, providerId, categoryId);
  const pending = await tx.providerCategoryApplication.findMany({
    where: { providerProfileId: providerId, status: 'PENDING', supersededAt: null },
    select: { serviceCategoryId: true, specialtyReview: { select: { replacesCategoryId: true } } },
  });
  const reserved = pending
    .filter((row) => !row.specialtyReview?.replacesCategoryId)
    .map((row) => row.serviceCategoryId);
  if (
    held.includes(categoryId) ||
    (replaces !== null &&
      (!held.includes(replaces) ||
        pending.some((item) => item.specialtyReview?.replacesCategoryId === replaces))) ||
    !canFitSpecialty([...held, ...reserved], categoryId, replaces, plan.maxSpecialties)
  ) {
    throw capacityConflict();
  }
  const evaluate =
    plan.specialtyApprovalMode === 'ai_auto' &&
    provider.status === 'ACTIVE' &&
    provider.verificationState === 'VERIFIED' &&
    sameTradeFamily(evidence);
  return { data: reviewData(plan, replaces), evidence: evaluate ? evidence : null };
}

async function replaceHeld(
  tx: PrismaTx,
  providerId: string,
  categoryId: string,
  replaces: string | null,
) {
  if (!replaces) return;
  const removed = await tx.providerProfileServiceCategory.deleteMany({
    where: { providerProfileId: providerId, serviceCategoryId: replaces },
  });
  if (removed.count !== 1) throw capacityConflict();
  await tx.providerProfile.updateMany({
    where: { id: providerId, primaryServiceCategoryId: replaces },
    data: { primaryServiceCategoryId: categoryId },
  });
}

export async function prepareAdminGrant(
  tx: PrismaTx,
  providerId: string,
  categoryId: string,
  replaces: string | null,
) {
  const { held, plan } = await lockedContext(tx, providerId, categoryId);
  if (!canFitSpecialty(held, categoryId, replaces, plan.maxSpecialties)) throw capacityConflict();
  await replaceHeld(tx, providerId, categoryId, replaces);
}

/** Run only after the external call has returned. No database connection
 * or row lock is held while waiting for the model. A failed call, stale
 * subscription or stale trade set leaves a real, actionable manual request. */
export async function settleSpecialty(
  tx: PrismaTx,
  application: { id: string; providerProfileId: string; serviceCategoryId: string },
  userId: string,
  evidence: SpecialtyEvidence,
  assessment: SpecialtyAssessment | null,
) {
  const { id, providerProfileId, serviceCategoryId } = application;
  const current = await lockedContext(tx, providerProfileId, serviceCategoryId);
  const find = () =>
    tx.providerCategoryApplication.findUniqueOrThrow({
      where: { id, providerProfileId },
      include: { specialtyReview: true, serviceCategory: true },
    });
  const row = await find();
  const review = row.specialtyReview;
  if (!review || row.status !== 'PENDING' || row.supersededAt || review.reviewedAt) return row;

  const { provider, plan, held } = current;
  const now = new Date();
  const licence = await tx.verificationRequirementPolicy.findFirst({
    where: {
      categoryId: serviceCategoryId,
      publishedAt: { lte: now },
      OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
    },
    select: { id: true },
  });
  const safe =
    !licence &&
    provider.userId === userId &&
    provider.status === 'ACTIVE' &&
    provider.verificationState === 'VERIFIED' &&
    (provider.standingState === null || provider.standingState === 'GOOD') &&
    plan.code === review.planKey &&
    plan.version === review.planVersion &&
    plan.specialtyApprovalMode === 'ai_auto' &&
    JSON.stringify(current.evidence) === JSON.stringify(evidence) &&
    canFitSpecialty(held, serviceCategoryId, review.replacesCategoryId, plan.maxSpecialties);
  const result = specialtyDecision(current.evidence, assessment, plan.aiConfidenceThreshold, safe);
  const approved = result === 'approved_auto_ai';
  if (approved) {
    const changed = await tx.providerCategoryApplication.updateMany({
      where: { id, status: 'PENDING', supersededAt: null },
      data: { status: 'APPROVED' },
    });
    if (!changed.count) return find();
    await replaceHeld(tx, providerProfileId, serviceCategoryId, review.replacesCategoryId);
    await tx.providerProfileServiceCategory.createMany({
      data: [{ providerProfileId, serviceCategoryId }],
      skipDuplicates: true,
    });
  }
  await tx.specialtyReview.updateMany({
    where: { applicationId: id, reviewedAt: null },
    data: {
      aiConfidence: assessment?.confidence ?? null,
      aiRationale: assessment
        ? safe
          ? assessment.rationale
          : 'Manual verification required. ' + assessment.rationale
        : 'Manual review required. AI unavailable or response invalid.',
      reviewedAt: approved ? now : null,
    },
  });
  return find();
}

export async function notifySpecialty(
  tx: PrismaTx,
  notifications: NotificationsService,
  userId: string,
  applicationId: string,
  status: 'APPROVED' | 'REJECTED' | 'PENDING',
  actorUserId?: string,
) {
  const messages = {
    APPROVED: 'اعتُمد تخصصك الجديد. يمكنك مراجعته في ملفك المهني.',
    REJECTED: 'لم توافق الإدارة على طلب التخصص. راجع التخصصات في ملفك المهني.',
    PENDING: 'أُحيل طلب التخصص إلى الإدارة للمراجعة.',
  };
  await notifications.createForUser(
    {
      userId,
      actorUserId,
      dedupeKey: 'annual.specialty:' + applicationId + ':' + status,
      type: 'SYSTEM',
      title: 'مراجعة التخصصات',
      body: messages[status],
      deepLink: '/provider/profile',
    },
    tx,
  );
}
