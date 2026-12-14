import type { AdminProviderReview } from '@homeservicemarketplace/contracts';
import { REVIEW_COPY, type ReviewLanguage } from './copy';
import { isIdentityRenewal } from './identity-review-guidance';

// Display the independently recorded application axis, not the legacy profile
// status that also represents account restrictions and returned applications.
// Both submitted states await an application decision; received identity
// evidence must not make the old DOCUMENTS_REQUIRED name sound like a new task.
const APPLICATION_STATUS = {
  NOT_STARTED: 'NOT_STARTED',
  DRAFT: 'DRAFT',
  SUBMITTED: 'PENDING_REVIEW',
  DOCUMENTS_REQUIRED: 'PENDING_REVIEW',
  ACCEPTED: 'ACCEPTED',
  RETURNED: 'RETURNED',
} as const;

export function applicationStatusValue(
  onboardingState: string | null | undefined,
  providerStatus: string,
): string | null {
  if (onboardingState != null) {
    return Object.prototype.hasOwnProperty.call(APPLICATION_STATUS, onboardingState)
      ? APPLICATION_STATUS[onboardingState as keyof typeof APPLICATION_STATUS]
      : null;
  }
  if (providerStatus === 'ACTIVE') return 'ACCEPTED';
  return ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'SUSPENDED'].includes(providerStatus)
    ? providerStatus
    : null;
}

export function isAcceptedRenewal(review: AdminProviderReview) {
  return (
    !review.availableActions.length &&
    isIdentityRenewal(review.verification) &&
    (applicationStatusValue(review.provider.onboardingState, review.provider.providerStatus) ===
      'ACCEPTED' ||
      review.submission?.decision === 'ACCEPTED')
  );
}

/** A closed application cannot be resubmitted to repair a missing historical snapshot. */
export function currentReviewBlockers(review: AdminProviderReview) {
  if (!isAcceptedRenewal(review)) return review.blockers;
  return review.blockers.filter(
    ({ code }) =>
      ![
        'SUBMISSION_ALREADY_DECIDED',
        'SNAPSHOT_UNAVAILABLE',
        'SUBMITTED_CONTENT_CHANGED',
        'NOT_SUBMITTED',
        'REVIEW_NOT_PENDING',
      ].includes(code),
  );
}

/** Explain the server's absent actions; this never authorizes a transition. */
export function noReviewActionMessage(review: AdminProviderReview, lang: ReviewLanguage): string {
  const t = REVIEW_COPY[lang];
  const blockers = new Set(review.blockers.map((blocker) => blocker.code));
  if (blockers.has('SELF_REVIEW')) return t.nextOtherReviewer;
  if (!review.permissions.canDecide) return t.noDecisionPermission;
  if (blockers.has('PERMISSION_REQUIRED')) {
    return review.permissions.canViewEvidence ? t.noReviewPermission : t.noEvidencePermission;
  }
  if (isAcceptedRenewal(review)) {
    if (blockers.has('PROVIDER_RESTRICTED') || blockers.has('ACCOUNT_INELIGIBLE')) {
      return lang === 'ar'
        ? 'طلب الانضمام مقبول. يُراجع تجديد الهوية بشكل مستقل. يظل قيد العمل قائمًا إلى أن يُعالج بقرار منفصل.'
        : 'The application is accepted. Review identity renewal separately. Work remains restricted until the restriction is resolved.';
    }
    return t.applicationAlreadyApproved;
  }
  if (blockers.has('ACCOUNT_INELIGIBLE')) return t.nextAccountRestriction;
  if (blockers.has('PROVIDER_RESTRICTED')) return t.nextProviderRestriction;
  if (review.provider.onboardingState === 'RETURNED') return t.nextResubmission;
  if (
    applicationStatusValue(review.provider.onboardingState, review.provider.providerStatus) ===
      'ACCEPTED' ||
    review.submission?.decision === 'ACCEPTED'
  )
    return t.applicationAlreadyApproved;
  if (!review.submission || blockers.has('NOT_SUBMITTED')) return t.nextFirstSubmission;
  if (review.provider.onboardingState === 'DRAFT' || blockers.has('REVIEW_NOT_PENDING'))
    return t.nextDraftSubmission;
  if (review.submission.decision === 'RETURNED') return t.nextResubmission;
  if (blockers.has('SUBMITTED_CONTENT_CHANGED') || blockers.has('SNAPSHOT_UNAVAILABLE'))
    return t.nextUpdatedSubmission;
  if (blockers.has('SUBMISSION_ALREADY_DECIDED')) return t.applicationAlreadyDecided;
  return t.noActions;
}
