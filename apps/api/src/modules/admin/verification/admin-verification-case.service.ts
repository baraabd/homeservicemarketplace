import { Injectable } from '@nestjs/common';
import type {
  AdminVerificationCase,
  AdminVerificationDocument,
  AdminVerificationRequirement,
  VerificationCaseActionCode,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';

import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';
import { offerableCaseActions } from '../../provider/verification/policy/case-transitions';
import {
  decideEvidenceRead,
  matchesEvidenceUpload,
} from '../../provider/verification/media/evidence-read.policy';
import { joiningSubmissionQueued } from '../../provider/verification/case/joining-submission';
import {
  manualDocumentSelect,
  manualMediaSelect,
  canInspectManualImage,
  resolveManualReviews,
} from '../../provider/verification/media/manual-identity-policy';
import { evidenceSatisfiesRequirement } from '../../provider/verification/case/evidence-readiness';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import { verificationSubmissionRequestKey } from './verification-submission-request-key';

// Sprint 9B — the reviewer's read of a verification case.
//
// docs/adr/0009 · docs/adr/0013
//
// Three rules this service exists to hold:
//
//   1. METADATA ONLY. No bytes, no storage key, no signed URL leaves here. A
//      reviewer opens a document through a separate, audited, short-lived
//      read. Putting a credential in this payload would persist it in the
//      client's query cache long after it should have expired.
//
//   2. THE SERVER DECIDES WHAT IS OFFERABLE. availableActions is computed from
//      the one transition table, with self-review already removed — so a
//      reviewer is never shown a button that will 409 or 403. That is D-3
//      (docs/sprint-09/INSPECTION.md) applied before the second copy exists.
//
//   3. `viewable` IS COMPUTED HERE. Only a CLEAN asset can be opened. Letting
//      the client derive it from scanState would put an authorization decision
//      in React and make every future scan state viewable by default.

@Injectable()
export class AdminVerificationCaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionResolverService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * The newest case for a provider, or null when they have never submitted.
   *
   * Null rather than a 404: "this provider has no verification case" is a
   * normal state a reviewer must be able to see, not an error the UI has to
   * treat as a failure. Same reasoning as the capabilities endpoint returning
   * an all-denied set rather than 403.
   */
  async forProvider(
    providerProfileId: string,
    reviewerUserId: string,
    transaction?: PrismaTx,
  ): Promise<AdminVerificationCase | null> {
    const profile = await (transaction ?? this.prisma.client).providerProfile.findFirst({
      where: { id: providerProfileId, deletedAt: null },
      select: { id: true, userId: true },
    });
    if (!profile) throw new AppError('NOT_FOUND', 'Provider profile not found.', 404);

    return this.project({ providerProfileId }, profile, reviewerUserId, transaction);
  }

  /**
   * Sprint 9B.6 — one SPECIFIC case, by its own id.
   *
   * Distinct from forProvider, which answers "the newest case for this
   * provider". A reviewer arriving from the queue clicked a particular row, and
   * handing them a different case because it happens to be newer would be a
   * quiet substitution at exactly the moment accuracy matters.
   *
   * A case that does not exist and a case whose provider profile is deleted
   * answer the same 404 — the reviewer has no need to tell those apart, and the
   * distinction would confirm the existence of an id they cannot see.
   */
  async forCase(caseId: string, reviewerUserId: string): Promise<AdminVerificationCase | null> {
    const kase = await this.prisma.client.verificationCase.findUnique({
      where: { id: caseId },
      select: { providerProfile: { select: { id: true, userId: true, deletedAt: true } } },
    });
    if (!kase?.providerProfile || kase.providerProfile.deletedAt !== null) {
      throw new AppError('NOT_FOUND', 'Verification case not found.', 404);
    }

    return this.project(
      { id: caseId },
      { id: kase.providerProfile.id, userId: kase.providerProfile.userId },
      reviewerUserId,
    );
  }

  private async project(
    where: { id: string } | { providerProfileId: string },
    profile: { id: string; userId: string | null },
    reviewerUserId: string,
    transaction?: PrismaTx,
  ): Promise<AdminVerificationCase | null> {
    const row = await (transaction ?? this.prisma.client).verificationCase.findFirst({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        providerProfileId: true,
        state: true,
        policyVersion: true,
        country: true,
        providerType: true,
        submittedAt: true,
        assignedToUserId: true,
        assignedAt: true,
        decidedAt: true,
        requirementsSnapshot: true,
        documents: {
          orderBy: { uploadedAt: 'asc' },
          select: {
            id: true,
            ...manualDocumentSelect,
            uploadedAt: true,
            category: { select: { labelEn: true, labelAr: true } },
            // Only the columns a reviewer needs to decide whether to OPEN the
            // document. storageKey is deliberately absent from this select —
            // absent, not filtered, so it cannot reach a serializer at all.
            mediaAsset: { select: { ...manualMediaSelect, originalFilename: true } },
          },
        },
        decisions: {
          orderBy: { decidedAt: 'desc' },
          select: {
            id: true,
            outcome: true,
            reasonCode: true,
            fromState: true,
            toState: true,
            policyVersion: true,
            decidedByUserId: true,
            decidedAt: true,
          },
        },
        providerProfile: {
          select: {
            // Sprint 9B.12 — the grants this provider holds, newest first.
            // A reviewer about to revoke needs to see whether there is
            // anything to revoke, and a reviewer looking at a VERIFIED case
            // needs to tell a live grant from one that lapsed last week.
            workAccessGrants: {
              orderBy: { grantedAt: 'desc' },
              take: 1,
              select: {
                status: true,
                source: true,
                grantedAt: true,
                expiresAt: true,
                revokedAt: true,
              },
            },
          },
        },
      },
    });

    if (!row) return null;

    const granted = await this.permissions.resolveFreshForUser(reviewerUserId, transaction);
    const observedAt = new Date();
    const { mode, states } = await resolveManualReviews(
      transaction ?? this.prisma.client,
      row.id,
      profile.userId,
      row.documents,
      true,
    );
    const canInspect =
      granted.has('verification:decide') &&
      granted.has('verification:evidence:view') &&
      reviewerUserId !== profile.userId;
    const documents: AdminVerificationDocument[] = row.documents.map((d) => ({
      manualReview:
        canInspect && canInspectManualImage(row.state, states.get(d.mediaAssetId))
          ? states.get(d.mediaAssetId)
          : undefined,
      id: d.id,
      kind: d.kind,
      serviceCategoryId: d.serviceCategoryId,
      serviceCategoryLabelEn: d.category?.labelEn ?? null,
      serviceCategoryLabelAr: d.category?.labelAr ?? null,
      detectedMimeType: d.mediaAsset?.detectedMimeType ?? null,
      sizeBytes: d.mediaAsset?.sizeBytes ?? 0,
      displayFilename: d.mediaAsset?.originalFilename ?? null,
      scanState: (d.mediaAsset?.scanState ?? 'PENDING') as AdminVerificationDocument['scanState'],
      // The same authorization/scan/retention decision as the audited byte
      // reader. A metadata-only administrator must not be offered a read the
      // protected endpoint will refuse. Replaced evidence stays readable for
      // history while its retention window remains open.
      viewable: d.mediaAsset
        ? decideEvidenceRead({
            actorUserId: reviewerUserId,
            actorHasEvidenceViewPermission: granted.has('verification:evidence:view'),
            ownerUserId: profile.userId,
            upload: d.mediaAsset,
            visibility: d.mediaAsset.visibility,
            scanState: d.mediaAsset.scanState,
            evidenceDeletedAt: d.mediaAsset.deletedAt,
            erasureStartedAt: d.mediaAsset.erasureStartedAt,
            retainUntil: d.mediaAsset.retainUntil,
            now: observedAt,
            caseId: row.id,
          }).allowed
        : false,
      uploadedAt: d.uploadedAt.toISOString(),
      evidenceDeletedAt: d.mediaAsset?.deletedAt?.toISOString() ?? null,
      retentionState: d.mediaAsset?.deletedAt
        ? 'ERASED'
        : d.mediaAsset?.erasureStartedAt
          ? 'ERASING'
          : d.mediaAsset?.retainUntil && d.mediaAsset.retainUntil <= observedAt
            ? 'EXPIRED'
            : 'ACTIVE',
      supersededAt: d.supersededAt?.toISOString() ?? null,
    }));

    // The checklist. Read from the SNAPSHOT taken at submission, not from the
    // live policy: a reviewer must judge what was asked at the time (ADR 0010).
    const snapshot = (row.requirementsSnapshot ?? null) as {
      policyVersion?: string;
      verificationRequired?: boolean;
      requirements?: Array<{ kind: string; serviceCategoryId: string | null }>;
    } | null;

    const pinnedRequirements = Array.isArray(snapshot?.requirements) ? snapshot.requirements : [];

    const requirements: AdminVerificationRequirement[] = pinnedRequirements.map((req) => {
      const match = row.documents.find(
        (d) =>
          d.kind === req.kind &&
          (d.serviceCategoryId ?? null) === (req.serviceCategoryId ?? null) &&
          d.supersededAt === null,
      );
      return {
        kind: req.kind as AdminVerificationRequirement['kind'],
        serviceCategoryId: req.serviceCategoryId ?? null,
        serviceCategoryLabelEn: match?.category?.labelEn ?? null,
        serviceCategoryLabelAr: match?.category?.labelAr ?? null,
        satisfied: match !== undefined,
      };
    });

    // ── what this reviewer may do ────────────────────────────────────────
    //
    // Self-review is removed HERE as well as refused at the mutation. A
    // reviewer who is also the subject should never see the buttons; showing
    // them and then refusing teaches people to click and hope.
    const isSelfReview = profile.userId !== null && profile.userId === reviewerUserId;
    // OFFERABLE, not merely legal. approve is legal from SUBMITTED and has no
    // command behind it until Sprint 9B.7; offering it would recreate D-3
    // exactly — a button the backend answers with 409.
    const evidenceReady =
      snapshot?.policyVersion === row.policyVersion &&
      typeof snapshot.verificationRequired === 'boolean' &&
      (!snapshot.verificationRequired || pinnedRequirements.length > 0) &&
      pinnedRequirements.every((required) =>
        row.documents.some(
          (doc) =>
            doc.mediaAsset &&
            matchesEvidenceUpload(doc.mediaAsset, row.id, profile.userId) &&
            evidenceSatisfiesRequirement(
              { ...doc, manuallyReviewed: states.get(doc.mediaAssetId) === 'CONFIRMED' },
              required,
              observedAt,
            ),
        ),
      );
    const actions =
      isSelfReview || !granted.has('verification:decide')
        ? []
        : (offerableCaseActions(row.state, 'reviewer') as VerificationCaseActionCode[]).filter(
            (action) =>
              action !== 'approve' || (granted.has('verification:evidence:view') && evidenceReady),
          );

    const blockedReason = isSelfReview
      ? ('SELF_REVIEW' as const)
      : offerableCaseActions(row.state, 'reviewer').length === 0
        ? row.state === 'DRAFT'
          ? ('NOT_SUBMITTED' as const)
          : ('TERMINAL_STATE' as const)
        : null;

    const submissionQueued =
      evidenceReady &&
      (await joiningSubmissionQueued(transaction ?? this.prisma.client, profile, row));
    const awaitsSubmission = row.state === 'DRAFT' || row.state === 'ACTION_REQUIRED';
    const submissionRequest = awaitsSubmission
      ? await (transaction ?? this.prisma.client).notification.findUnique({
          where: { dedupeKey: verificationSubmissionRequestKey(row) },
          select: { createdAt: true },
        })
      : null;

    return {
      id: row.id,
      providerProfileId: row.providerProfileId,
      state: row.state,
      policyVersion: row.policyVersion,
      country: row.country,
      providerType: row.providerType,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      assignedToUserId: row.assignedToUserId,
      assignedAt: row.assignedAt?.toISOString() ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      requirements,
      documents,
      submissionQueued,
      scanMode: mode,
      scanWorkerEnabled:
        this.config.get('EVIDENCE_SCAN_WORKER_ENABLED') === true &&
        this.config.get('EVIDENCE_SCANNER_DRIVER') !== 'none',
      decisions: row.decisions.map((x) => ({
        id: x.id,
        outcome: x.outcome,
        reasonCode: x.reasonCode,
        fromState: x.fromState,
        toState: x.toState,
        policyVersion: x.policyVersion,
        decidedByUserId: x.decidedByUserId,
        decidedAt: x.decidedAt.toISOString(),
      })),
      availableActions: actions,
      submissionRequest: {
        canRequest: Boolean(
          awaitsSubmission &&
          !submissionQueued &&
          profile.userId &&
          !isSelfReview &&
          granted.has('verification:decide') &&
          !submissionRequest,
        ),
        requestedAt: submissionRequest?.createdAt.toISOString() ?? null,
      },
      blockedReason,
      workAccess: toWorkAccess(row.providerProfile?.workAccessGrants?.[0] ?? null),
    };
  }
}

/**
 * The grant, as an ACCESS answer rather than a row.
 *
 * `active` is computed with the same read-time predicate the capability
 * service uses (ADR 0013): a grant whose expiry has passed is inactive even
 * though no sweep has relabelled it yet. Reporting the raw status column would
 * show a reviewer "ACTIVE" for access that is already gone, and they would
 * revoke something that had already lapsed — or, worse, decline to.
 */
function toWorkAccess(
  grant: {
    status: string;
    source: string | null;
    grantedAt: Date;
    expiresAt: Date | null;
    revokedAt: Date | null;
  } | null,
): AdminVerificationCase['workAccess'] {
  if (!grant) return null;
  const now = Date.now();
  const active =
    grant.status === 'ACTIVE' &&
    grant.revokedAt === null &&
    grant.grantedAt.getTime() <= now &&
    (grant.expiresAt === null || grant.expiresAt.getTime() > now);

  return {
    active,
    source: grant.source,
    status: grant.status,
    grantedAt: grant.grantedAt.toISOString(),
    expiresAt: grant.expiresAt ? grant.expiresAt.toISOString() : null,
    revokedAt: grant.revokedAt ? grant.revokedAt.toISOString() : null,
  };
}
