import type {
  ProviderCapabilitiesResponse,
  ProviderVerificationCase,
  ProviderVerificationCaseActionCode,
  ProviderVerificationDocument,
  ProviderVerificationRequirement,
} from '@homeservicemarketplace/contracts';

import { canManageVerificationCase } from './verification-access';

export { canManageIdentityRenewal, canManageVerificationCase } from './verification-access';

// Sprint 9B.11 — which screen the provider sees, decided once, in one place.
//
// docs/sprint-09b11/PROVIDER_VERIFICATION_EXPERIENCE.md
//
// Pure, so every state can be asserted without React, a network or a browser.
// The component below it renders; it decides nothing.
//
// WHY A DERIVATION AND NOT A CHAIN OF TERNARIES IN THE COMPONENT
//
// The presentation states are not mutually exclusive in the raw data:
// a suspended provider can also have a case in review and a quarantined file.
// Centralizing their presentation prevents different branches from describing
// the same response differently. Authorization remains exclusively owned by
// the server's capabilities and available case actions.
//
// Account and standing restrictions take precedence (ADR 0006). Workflow
// actions then use their own server capability: an onboarding or work-access
// blocker must not hide evidence management when the server permits it.

/** The five axes the UI must keep visibly separate (ADR 0005). Conflating any
 *  two of these is the confusion this whole surface exists to remove. */
export interface VerificationAxes {
  /** Did they finish the onboarding form? */
  onboardingComplete: boolean;
  /** Did a reviewer accept their identity documents? */
  identityVerified: boolean;
  /** Do the server's current capabilities allow them to take work? */
  workAccessActive: boolean;
  /** Paid tier. NEVER grants anything (ADR 0005 axis 5). */
  vip: boolean;
  /** Editorial recognition. NEVER grants anything. */
  featured: boolean;
}

export type VerificationViewState =
  | 'UNAVAILABLE'
  | 'ACCOUNT_LOCKED'
  | 'SUSPENDED'
  | 'ONBOARDING_INCOMPLETE'
  | 'NOT_REQUIRED'
  | 'NOT_STARTED'
  | 'EVIDENCE_REQUIRED'
  | 'SCANNING'
  | 'SCAN_RETRY_PENDING'
  | 'EVIDENCE_UNUSABLE'
  | 'READY_TO_SUBMIT'
  | 'PENDING_REVIEW'
  | 'CHANGES_REQUESTED'
  | 'REJECTED'
  | 'VERIFIED_ACTIVE'
  | 'VERIFIED_NO_ACCESS'
  // Sprint 9B.24 — the case EXPIRED or a reviewer asked for fresh evidence.
  //
  // Previously folded into VERIFIED_NO_ACCESS, which reads as "wait": both
  // states mean the provider cannot work, but only this one means they have
  // something to DO about it. Collapsing "send us new documents" into "your
  // access lapsed" is the difference between a task and a dead end.
  | 'REVERIFICATION_REQUIRED';

export interface VerificationView {
  state: VerificationViewState;
  axes: VerificationAxes;
  /** The server's permission for this workflow, independent of permission to work. */
  canManageVerification: boolean;
  /** Requirements with no usable document yet. */
  outstanding: ProviderVerificationRequirement[];
  /** The next document the provider can add or replace, excluding an active scan. */
  uploadTarget: ProviderVerificationRequirement | null;
  /** Documents whose scan verdict blocks them, with the verdict kept so the
   *  UI can say WHICH problem rather than "something went wrong". */
  unusable: ProviderVerificationDocument[];
  /** Documents still being scanned. */
  scanning: ProviderVerificationDocument[];
  /** Technical scanner/storage failures are retried on the existing file. */
  scanFailures: ProviderVerificationDocument[];
  /** The reviewer's reason code, when there is one to act on. */
  reasonCode: string | null;
  /**
   * Sprint 9B.24 — what the SERVER says the provider may do, passed straight
   * through.
   *
   * The screen gates its buttons on this rather than on `state`. A state is a
   * description; an action is a permission, and deriving the second from the
   * first is how a surface ends up offering a control the API refuses.
   */
  availableActions: ProviderVerificationCaseActionCode[];
  /** When the provider handed it in. Null before they did. */
  submittedAt: string | null;
  /** When the case last changed — "has anything happened since?". */
  updatedAt: string | null;
}

export interface VerificationInput {
  capabilities: ProviderCapabilitiesResponse | null;
  verificationCase: ProviderVerificationCase | null;
  profile: { verified: boolean; topPro: boolean } | null;
  /** No server source exists for a paid tier on this surface — see the doc.
   *  Threaded as an input so the badge is real the day one does. */
  vip?: boolean;
}

/** A document that is finished and usable. */
function isUsable(d: ProviderVerificationDocument): boolean {
  return d.scanState === 'CLEAN' && !d.superseded;
}

/** A verdict about the file itself requires replacement. A technical scan
 * failure is separate: the worker retries that file without another upload. */
function isUnusable(d: ProviderVerificationDocument): boolean {
  return !d.superseded && (d.scanState === 'QUARANTINED' || d.scanState === 'REJECTED');
}

function satisfies(
  requirement: ProviderVerificationRequirement,
  documents: ProviderVerificationDocument[],
): boolean {
  return documents.some(
    (d) =>
      isUsable(d) &&
      d.kind === requirement.kind &&
      // A trade licence is per-category: one licence does not satisfy another
      // category's requirement, and treating them as interchangeable would let
      // a plumber's licence stand in for an electrician's.
      d.serviceCategoryId === requirement.serviceCategoryId,
  );
}

export function deriveVerificationView(input: VerificationInput): VerificationView {
  const { capabilities, verificationCase: kase, profile } = input;
  const allowed = new Set(capabilities?.allowed ?? []);
  const reason = capabilities?.primaryReason ?? null;

  // Both guards are `Array.isArray`, not `?? []`.
  //
  // Sprint 9B.13: the API published `requirements` as an ARRAY and sent a
  // nested snapshot OBJECT for three sprints. An object is truthy, so `?? []`
  // let it straight through and `.filter` threw — the provider verification
  // screen crashed for every provider who had a case, while every test here
  // passed against contract-shaped fixtures.
  //
  // The API is fixed and the compiler now guards it (ProviderCaseView is an
  // alias of the contract). This stays because a client cannot verify what a
  // server sent it: a stale deployment, a proxy, or a rolled-back API can all
  // still put the wrong shape on the wire, and a provider looking at a blank
  // checklist is recoverable where a white screen is not.
  const documents = Array.isArray(kase?.documents) ? kase.documents : [];
  const requirements = Array.isArray(kase?.requirements) ? kase.requirements : [];
  const outstanding = requirements.filter((r) => !satisfies(r, documents));
  const unusable = documents.filter(isUnusable);
  const scanning = documents.filter((d) => !d.superseded && d.scanState === 'PENDING');
  const scanFailures = documents.filter((d) => !d.superseded && d.scanState === 'SCAN_FAILED');
  // Readiness is about required slots, as on the server. Keep optional file
  // verdicts visible below, without turning them into an extra requirement.
  const blocksRequiredSlot = (document: ProviderVerificationDocument) =>
    outstanding.some(
      (requirement) =>
        document.kind === requirement.kind &&
        document.serviceCategoryId === requirement.serviceCategoryId,
    );
  const requiredUnusable = unusable.filter(blocksRequiredSlot);
  const requiredScanning = scanning.filter(blocksRequiredSlot);
  const requiredScanFailures = scanFailures.filter(blocksRequiredSlot);
  const awaitingScan = [...scanning, ...scanFailures];
  const missing = outstanding.filter(
    (requirement) =>
      !awaitingScan.some(
        (document) =>
          document.kind === requirement.kind &&
          document.serviceCategoryId === requirement.serviceCategoryId,
      ),
  );
  const canManageVerification = canManageVerificationCase(capabilities);

  const axes: VerificationAxes = {
    onboardingComplete: reason !== 'ONBOARDING_INCOMPLETE' && reason !== 'NO_PROVIDER_PROFILE',
    // The current case owns this decision. The profile query can still be
    // cached when a reviewer accepts, expires or reopens that case.
    identityVerified: kase ? kase.state === 'VERIFIED' : (profile?.verified ?? false),
    // Effective work eligibility, not the presence of a grant alone. A live
    // grant still cannot unlock a returned application or a restricted account.
    workAccessActive: reason !== 'PROVIDER_SUSPENDED' && allowed.has('SUBMIT_BID'),
    vip: input.vip ?? false,
    featured: profile?.topPro ?? false,
  };

  const reasonCode = kase?.latestDecision?.reasonCode ?? null;
  const requestedLicence =
    kase?.state === 'ACTION_REQUIRED' &&
    kase.isRenewal &&
    (reasonCode === 'LICENSE_EXPIRED' || reasonCode === 'LICENSE_MISSING_FOR_CATEGORY')
      ? requirements.find((r) => r.kind === 'CATEGORY_LICENSE')
      : null;
  // Array.isArray for the same reason the two above are — a server that sent
  // the wrong shape must degrade to "no actions offered", never to a crash,
  // and "no actions" is the safe direction to fail in.
  const availableActions = Array.isArray(kase?.availableActions) ? kase.availableActions : [];
  const base = {
    axes,
    canManageVerification,
    outstanding,
    uploadTarget: requiredUnusable[0] ?? missing[0] ?? requestedLicence ?? requirements[0] ?? null,
    unusable,
    scanning,
    scanFailures,
    reasonCode,
    availableActions,
    submittedAt: kase?.submittedAt ?? null,
    updatedAt: kase?.updatedAt ?? null,
  };

  // ── the precedence, mirroring the server's ranks ────────────────────────

  // Rank 0/2 — the account itself. Nothing below matters.
  if (reason === 'ACCOUNT_INELIGIBLE' || reason === 'PROVIDER_TERMINATED') {
    return { ...base, state: 'ACCOUNT_LOCKED' };
  }
  // A restricted provider can only respond to an explicit identity request.
  if (reason === 'PROVIDER_SUSPENDED' && !canManageVerification) {
    return { ...base, state: 'SUSPENDED' };
  }
  // A stale case must not expose upload or submit controls after the server
  // has switched to the review-only next step. Refresh both snapshots.
  if (
    reason === 'PROVIDER_SUSPENDED' &&
    !capabilities?.nextActions.includes('VERIFY_IDENTITY') &&
    kase?.state !== 'SUBMITTED' &&
    kase?.state !== 'IN_REVIEW' &&
    kase?.state !== 'VERIFIED'
  ) {
    return { ...base, state: 'UNAVAILABLE' };
  }
  // The primary reason explains work access, not every individual operation.
  // Returned applications retain MANAGE_VERIFICATION on the server so that
  // providers can supply the identity evidence requested by their reviewer.
  if (
    reason === 'NO_PROVIDER_PROFILE' ||
    (reason === 'ONBOARDING_INCOMPLETE' && !canManageVerification)
  ) {
    return { ...base, state: 'ONBOARDING_INCOMPLETE' };
  }

  if (!kase) {
    // A renewal must have a predecessor. Never start a first-time verification
    // when the server has only authorized a suspended provider to renew.
    if (reason === 'PROVIDER_SUSPENDED') return { ...base, state: 'UNAVAILABLE' };
    // A policy that requires nothing is not a pending task. Telling a provider
    // to "start verification" that does not apply to them is a dead end with
    // no exit.
    return { ...base, state: 'NOT_STARTED' };
  }
  if (!kase.verificationRequired) {
    return { ...base, state: 'NOT_REQUIRED' };
  }

  switch (kase.state) {
    case 'VERIFIED':
      // The distinction the whole sprint turns on: verified is about the
      // DOCUMENTS, work access is about the GRANT, and a provider whose grant
      // lapsed is not un-verified — they are verified and cannot work.
      return {
        ...base,
        state: axes.workAccessActive ? 'VERIFIED_ACTIVE' : 'VERIFIED_NO_ACCESS',
      };
    case 'REJECTED':
      return { ...base, state: 'REJECTED' };
    case 'SUBMITTED':
    case 'IN_REVIEW':
      return { ...base, state: 'PENDING_REVIEW' };
    case 'EXPIRED':
      // Sprint 9B.24 — its own state, not VERIFIED_NO_ACCESS. An expired case
      // (or one a reviewer sent back for re-verification) is something the
      // provider can act on by opening a new case; a verified provider whose
      // grant lapsed is not.
      return { ...base, state: 'REVERIFICATION_REQUIRED' };
    case 'DRAFT':
    case 'ACTION_REQUIRED':
      break;
    default:
      // A newer or malformed state is not a draft. Do not invent a submission
      // step while the client cannot interpret the server's current decision.
      return { ...base, state: 'UNAVAILABLE' };
  }

  // A required renewal with a missing checklist cannot become ready by
  // vacuously satisfying zero requirements. Re-fetch the server snapshot.
  if ((kase.isRenewal || reason === 'PROVIDER_SUSPENDED') && requirements.length === 0) {
    return { ...base, state: 'UNAVAILABLE' };
  }

  // DRAFT or ACTION_REQUIRED — the provider is the one who has to move.
  //
  // Required unusable files come FIRST: a quarantined required document must
  // be replaced. Optional files retain their own restrictions, but cannot
  // block sending clean evidence that satisfies every required slot.
  if (requiredUnusable.length > 0) return { ...base, state: 'EVIDENCE_UNUSABLE' };
  if (missing.length > 0) {
    return {
      ...base,
      state: kase.state === 'ACTION_REQUIRED' ? 'CHANGES_REQUESTED' : 'EVIDENCE_REQUIRED',
    };
  }
  // A technical failure does not ask the provider to replace a potentially
  // healthy file. Keep submission blocked while the worker retries it.
  if (requiredScanFailures.length > 0) return { ...base, state: 'SCAN_RETRY_PENDING' };
  // Everything supplied, but something is still being checked. "Wait" is a
  // different instruction from "act", and the difference matters to someone
  // refreshing the page.
  if (requiredScanning.length > 0) return { ...base, state: 'SCANNING' };
  // Keep the reviewer's instruction and replacement controls visible. Clean
  // scanning alone does not mean a legibility correction has been made; the
  // screen also offers the server-authorized resubmission action here.
  if (kase.state === 'ACTION_REQUIRED') return { ...base, state: 'CHANGES_REQUESTED' };
  return { ...base, state: 'READY_TO_SUBMIT' };
}

/** A valid local file list is necessary but only the server can authorize
 * submission, especially when a reviewer requires a new replacement file. */
export function canSubmitVerificationCase(view: VerificationView): boolean {
  return (
    view.canManageVerification &&
    (view.state === 'READY_TO_SUBMIT' || view.state === 'CHANGES_REQUESTED') &&
    view.outstanding.length === 0 &&
    view.availableActions.includes('submit')
  );
}

export const RENEWAL_STEPS = ['upload', 'scan', 'send', 'review'] as const;
export type RenewalStep = (typeof RENEWAL_STEPS)[number];

/** Resume the server's actual step on reload, including after a reviewer
 * requests another file. No local flag may turn a scan into an approval. */
export function identityRenewalStep(
  view: VerificationView,
  isRenewal: boolean,
): RenewalStep | null {
  if (view.state === 'REVERIFICATION_REQUIRED') return 'upload';
  if (!isRenewal) return null;
  switch (view.state) {
    case 'EVIDENCE_REQUIRED':
    case 'EVIDENCE_UNUSABLE':
      return 'upload';
    case 'CHANGES_REQUESTED':
      return canSubmitVerificationCase(view) ? 'send' : 'upload';
    case 'SCANNING':
    case 'SCAN_RETRY_PENDING':
      return 'scan';
    case 'READY_TO_SUBMIT':
      return 'send';
    case 'PENDING_REVIEW':
      return 'review';
    default:
      return null;
  }
}

/** The application still needs its own decision after documents are accepted. */
export function verificationApplicationStep(
  view: VerificationView,
  capabilities: ProviderCapabilitiesResponse | null | undefined,
): 'resume' | 'pending' | null {
  if (
    (view.state !== 'VERIFIED_NO_ACCESS' && view.state !== 'NOT_REQUIRED') ||
    !capabilities?.allowed.includes('COMPLETE_ONBOARDING')
  ) {
    return null;
  }
  return capabilities.primaryReason === 'ONBOARDING_INCOMPLETE'
    ? 'resume'
    : capabilities.primaryReason === 'AWAITING_REVIEW'
      ? 'pending'
      : null;
}
