import { EvidenceRetentionNotice } from '../../case-ui/EvidenceRetentionNotice';
import { formatReviewDate } from '../format-review-date';
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type {
  AdminProviderReview,
  AdminVerificationDocument,
  VerificationCaseActionCode,
} from '@homeservicemarketplace/contracts';
import { useEvidenceDownload } from '../../admin-verification/evidence/useEvidenceDownload';
import { DOCUMENT_KIND_LABELS, UI } from '../../admin-verification/copy/verification-copy';
import { runCaseCommand } from '../../admin-verification/queue/verification-queue-api';
import { Download, FileText, LockKeyhole, ScanSearch } from 'lucide-react';
import { REVIEW_COPY, type ReviewLanguage } from '../copy';
import { requestIdentitySubmission, requestStatus } from '../api';
import { ReviewBadge, ReviewBanner, StatusBadge } from './ReviewPrimitives';
import { ReviewDialog } from './ReviewDialog';
import { ReviewMutationNotice } from './ReviewMutationNotice';
import { useIdentityInspection } from '../evidence/useIdentityInspection';
import { IDENTITY_PREVIEW_COPY } from '../evidence/identity-preview-copy';
import { verificationReasonLabel } from '../evidence/verification-reason-labels';
import { identityReviewStep, IDENTITY_REVIEW_GUIDANCE } from '../identity-review-guidance';
import {
  EVIDENCE_REVIEW_COPY,
  EVIDENCE_SCAN_LABELS,
  EVIDENCE_CONFLICT_COPY,
  evidenceConflictReason,
  type EvidenceConflictReason,
} from '../evidence/evidence-review-copy';

const ACTION_LABEL: Record<VerificationCaseActionCode, string> = {
  assign: 'actionAssign',
  requestAction: 'actionRequestAction',
  approve: 'actionApprove',
  reject: 'actionReject',
  reverify: 'actionReverify',
  revoke: 'actionRevoke',
};
const REASONS: Partial<Record<VerificationCaseActionCode, string[]>> = {
  approve: ['DOCUMENTS_COMPLETE_AND_LEGIBLE'],
  requestAction: ['DOCUMENT_MISSING', 'DOCUMENT_ILLEGIBLE', 'DOCUMENT_EXPIRED', 'OTHER'],
  reject: ['DOCUMENT_MISMATCH', 'SUSPECTED_FORGERY', 'DUPLICATE_IDENTITY', 'OTHER'],
  reverify: ['POLICY_PERIOD_ELAPSED', 'OTHER'],
  revoke: ['TRUST_AND_SAFETY_ACTION', 'PROVIDER_REQUESTED', 'OTHER'],
};

export function ReviewIdentity({
  review,
  lang,
  onChanged,
  readOnly = false,
}: {
  review: AdminProviderReview;
  lang: ReviewLanguage;
  onChanged: () => Promise<unknown>;
  readOnly?: boolean;
}) {
  const t = REVIEW_COPY[lang];
  const evidenceCopy = EVIDENCE_REVIEW_COPY[lang];
  const actionLabel = (action: VerificationCaseActionCode) =>
    action === 'approve'
      ? lang === 'ar'
        ? 'تأكيد توثيق الهوية'
        : 'Confirm identity verification'
      : action === 'reverify'
        ? lang === 'ar'
          ? 'طلب ملف توثيق جديد'
          : 'Request fresh verification'
        : UI[lang][ACTION_LABEL[action]];
  const kase = review.verification;
  const nextStep = identityReviewStep(review);
  const guidance = IDENTITY_REVIEW_GUIDANCE[lang];
  const expired = kase?.state === 'EXPIRED';
  const documentsTitle = expired ? UI[lang].expiredDocuments : evidenceCopy.currentDocuments;
  const evidence = useEvidenceDownload();
  const {
    currentDocuments,
    previousDocuments,
    documentsNotRequired,
    requiresDocumentInspection,
    evidenceSignature,
    inspectedAll,
    openPreview,
    viewer,
  } = useIdentityInspection(kase, review.permissions.canViewEvidence, lang);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const [chosen, setChosen] = useState<{
    caseId: string;
    action: VerificationCaseActionCode;
    expectedState: string;
    evidenceSignature: string;
  } | null>(null);
  const [inspectionConfirmed, setInspectionConfirmed] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<number | null>(null);
  const [conflictReason, setConflictReason] = useState<EvidenceConflictReason | null>(null);
  const [invalid, setInvalid] = useState(false);
  const mutation = useMutation({ mutationFn: runCaseCommand });
  const submissionRequest = useMutation({
    mutationFn: requestIdentitySubmission.bind(null, kase?.id ?? ''),
  });
  const submissionCycle = JSON.stringify([kase?.id, kase?.state, kase?.submittedAt]);
  const resetSubmissionRequest = submissionRequest.reset;
  const [submissionRequestResult, setSubmissionRequestResult] = useState<{
    cycle: string;
    refreshFailed: boolean;
  } | null>(null);
  useEffect(() => {
    resetSubmissionRequest();
  }, [submissionCycle, resetSubmissionRequest]);
  async function askForSubmission() {
    if (
      !kase ||
      !kase.submissionRequest?.canRequest ||
      readOnly ||
      mutation.isPending ||
      submissionRequest.isPending ||
      (kase.state !== 'DRAFT' && kase.state !== 'ACTION_REQUIRED')
    )
      return;
    try {
      await submissionRequest.mutateAsync({
        expectedState: kase.state,
        expectedSubmittedAt: kase.submittedAt,
      });
    } catch {
      return;
    }
    setSubmissionRequestResult({ cycle: submissionCycle, refreshFailed: false });
    try {
      await onChanged();
    } catch {
      setSubmissionRequestResult({ cycle: submissionCycle, refreshFailed: true });
    }
  }
  function documentRow(document: AdminVerificationDocument, previous = false) {
    const available = review.permissions.canViewEvidence && document.viewable;
    const scanTone =
      document.scanState === 'CLEAN'
        ? 'success'
        : document.scanState === 'PENDING'
          ? 'warning'
          : 'danger';
    const unavailableReason =
      document.retentionState && document.retentionState !== 'ACTIVE'
        ? null // The retention notice already explains this server-authored availability.
        : !review.permissions.canViewEvidence
          ? t.evidenceDenied
          : document.scanState === 'PENDING'
            ? evidenceCopy.pending
            : document.scanState === 'QUARANTINED'
              ? evidenceCopy.quarantined
              : document.scanState === 'SCAN_FAILED'
                ? evidenceCopy.failed
                : document.scanState === 'REJECTED'
                  ? evidenceCopy.rejected
                  : evidenceCopy.unavailable;
    return (
      <li className="ar-list-row ar-evidence-row" key={document.id}>
        <div className="ar-document">
          <FileText size={22} aria-hidden />
          <div className="ar-document-details">
            <strong>{DOCUMENT_KIND_LABELS[lang][document.kind]}</strong>
            <p className="ar-muted">
              <bdi dir="auto">{document.displayFilename || evidenceCopy.unnamedFile}</bdi>
            </p>
            <small className="ar-muted">
              {evidenceCopy.uploaded}: {formatReviewDate(document.uploadedAt, lang, t.notCaptured)}
            </small>
            {(document.serviceCategoryLabelAr || document.serviceCategoryLabelEn) && (
              <p>
                {lang === 'ar'
                  ? document.serviceCategoryLabelAr || document.serviceCategoryLabelEn
                  : document.serviceCategoryLabelEn || document.serviceCategoryLabelAr}
              </p>
            )}
            {!previous && (
              <ReviewBadge tone={scanTone}>
                {EVIDENCE_SCAN_LABELS[lang][document.scanState]}
              </ReviewBadge>
            )}
            <EvidenceRetentionNotice
              state={document.retentionState}
              lang={lang}
              className="ar-muted"
            />
            {!previous && !available && unavailableReason && (
              <p className="ar-muted" id={`review-evidence-reason-${document.id}`}>
                {unavailableReason}
              </p>
            )}
          </div>
        </div>
        {(!previous || available) && (
          <div className="ar-actions">
            <button
              type="button"
              data-testid={`review-evidence-${document.id}`}
              className="ar-button"
              disabled={!available}
              aria-describedby={
                !available && unavailableReason
                  ? `review-evidence-reason-${document.id}`
                  : undefined
              }
              onClick={(event) => openPreview(document.id, event.currentTarget)}
            >
              <ScanSearch size={16} aria-hidden />
              {IDENTITY_PREVIEW_COPY[lang].open}
            </button>
            <button
              type="button"
              data-testid={`review-evidence-download-${document.id}`}
              className="ar-button"
              disabled={!available}
              aria-describedby={
                !available && unavailableReason
                  ? `review-evidence-reason-${document.id}`
                  : undefined
              }
              onClick={() => evidence.open(document.id)}
            >
              <Download size={16} aria-hidden />
              {t.download}
            </button>
          </div>
        )}
      </li>
    );
  }
  // Never retarget an open confirmation to a replacement case, even when
  // both cases happen to have the same state. The server still owns actions.
  const selectionCurrent =
    !!chosen &&
    !!kase &&
    chosen.caseId === kase.id &&
    chosen.expectedState === kase.state &&
    review.permissions.canDecide &&
    kase.availableActions.includes(chosen.action) &&
    (chosen.action !== 'approve' ||
      (inspectedAll && chosen.evidenceSignature === evidenceSignature));
  async function confirm() {
    if (
      !chosen ||
      readOnly ||
      mutation.isPending ||
      submissionRequest.isPending ||
      !selectionCurrent ||
      error === 403 ||
      error === 409
    )
      return;
    if (chosen.action === 'approve' && requiresDocumentInspection && !inspectionConfirmed) return;
    if (chosen.action !== 'assign' && !reason) {
      setInvalid(true);
      return;
    }
    try {
      await mutation.mutateAsync({
        caseId: chosen.caseId,
        action: chosen.action,
        expectedState: chosen.expectedState,
        reasonCode: reason || undefined,
        note: note.trim() || undefined,
      });
      setChosen(null);
      setError(null);
      setNote('');
      setReason('');
      await onChanged();
    } catch (failure) {
      setError(requestStatus(failure) ?? 500);
      setConflictReason(evidenceConflictReason(failure));
    }
  }
  return (
    <div className="ar-stack" data-testid="review-identity">
      <div className="ar-divider" />
      <div className="ar-subheader">
        <h3 className="ar-subheading" id="review-identity-heading" tabIndex={-1}>
          {t.evidence}
        </h3>
        <ReviewBadge>
          <LockKeyhole size={14} aria-hidden />
          {evidenceCopy.secure}
        </ReviewBadge>
      </div>
      <p className="ar-muted">{t.evidenceHint}</p>
      <div data-testid="review-identity-next-step" data-step={nextStep}>
        <ReviewBanner tone={nextStep === 'verified' ? 'success' : 'neutral'}>
          <strong>{guidance.title}</strong>
          <p>
            {nextStep === 'review' && documentsNotRequired
              ? guidance.reviewWithoutDocuments
              : nextStep === 'review' && kase?.isRenewal
                ? guidance.reviewRenewal
                : guidance[nextStep]}
          </p>
          {nextStep === 'verified' && (
            <p>{review.canWork ? guidance.verifiedWorkAllowed : guidance.verifiedWorkPending}</p>
          )}
          {nextStep === 'review' && !!kase?.availableActions.length && (
            <a className="ar-button" href="#review-identity-actions">
              {guidance.identityDecision}
            </a>
          )}
          {nextStep === 'verified' && !review.canWork && (
            <a className="ar-button" href="#review-decision-panel">
              {guidance.decision}
            </a>
          )}
        </ReviewBanner>
      </div>
      {!kase ? (
        <ReviewBanner>{t.noEvidence}</ReviewBanner>
      ) : (
        <>
          <div className="ar-meta">
            <StatusBadge value={kase.state} lang={lang} />
            <span>
              {t.policyVersion}: <bdi dir="ltr">{kase.policyVersion}</bdi>
            </span>
            <span>
              {kase.submittedAt
                ? formatReviewDate(kase.submittedAt, lang, t.notCaptured)
                : evidenceCopy.notSubmitted}
            </span>
          </div>
          {!expired && !!kase.requirements.length && (
            <div>
              <h4 className="ar-subheading">{t.requirements}</h4>
              <ul className="ar-list">
                {kase.requirements.map((requirement, i) => (
                  <li
                    className="ar-list-row"
                    key={`${requirement.kind}-${requirement.serviceCategoryId}-${i}`}
                  >
                    <div>
                      {DOCUMENT_KIND_LABELS[lang][requirement.kind]}
                      {requirement.serviceCategoryId && (
                        <p className="ar-muted">
                          {lang === 'ar'
                            ? requirement.serviceCategoryLabelAr
                            : requirement.serviceCategoryLabelEn}
                        </p>
                      )}
                    </div>
                    <ReviewBadge tone={requirement.satisfied ? 'success' : 'warning'}>
                      {requirement.satisfied ? t.satisfied : t.outstanding}
                    </ReviewBadge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!review.permissions.canViewEvidence && (
            <ReviewBanner tone="warning">{t.evidenceDenied}</ReviewBanner>
          )}
          <div className="ar-stack">
            <h4 className="ar-subheading">{documentsTitle}</h4>
            {currentDocuments.length ? (
              <ul className="ar-list" aria-label={documentsTitle}>
                {currentDocuments.map((document) => documentRow(document, expired))}
              </ul>
            ) : expired ? null : (
              <ReviewBanner tone={documentsNotRequired ? 'neutral' : 'warning'}>
                {documentsNotRequired
                  ? guidance.noDocumentsRequired
                  : evidenceCopy.noCurrentDocuments}
              </ReviewBanner>
            )}
            {!!previousDocuments.length && (
              <details className="ar-evidence-history">
                <summary className="ar-disclosure">
                  {evidenceCopy.previousDocuments} ({previousDocuments.length.toLocaleString(lang)})
                </summary>
                <p className="ar-muted">{evidenceCopy.previousHint}</p>
                <ul className="ar-list" aria-label={evidenceCopy.previousDocuments}>
                  {previousDocuments.map((document) => documentRow(document, true))}
                </ul>
              </details>
            )}
          </div>
          {evidence.failed && (
            <ReviewBanner tone="danger" role="alert">
              {t.evidenceFailed}
            </ReviewBanner>
          )}
          {review.permissions.canDecide && !!kase.availableActions.length && (
            <section className="ar-stack" id="review-identity-actions" aria-label={t.caseAction}>
              <h4 className="ar-subheading">{t.caseAction}</h4>
              <p className="ar-muted">{UI[lang].axisNote}</p>
              {kase.availableActions.includes('approve') && !inspectedAll && (
                <p className="ar-muted" id="review-identity-inspection-hint">
                  {guidance.inspectBeforeApproval}
                </p>
              )}
              <div className="ar-actions">
                {kase.availableActions.map((action) => (
                  <button
                    key={action}
                    type="button"
                    className="ar-button"
                    data-testid={`review-case-${action}`}
                    disabled={
                      readOnly ||
                      mutation.isPending ||
                      submissionRequest.isPending ||
                      (action === 'approve' && !inspectedAll)
                    }
                    aria-describedby={
                      action === 'approve' && !inspectedAll
                        ? 'review-identity-inspection-hint'
                        : undefined
                    }
                    onClick={(event) => {
                      if (
                        readOnly ||
                        mutation.isPending ||
                        submissionRequest.isPending ||
                        (action === 'approve' && !inspectedAll)
                      )
                        return;
                      openerRef.current = event.currentTarget;
                      setChosen({
                        caseId: kase.id,
                        action,
                        expectedState: kase.state,
                        evidenceSignature,
                      });
                      setInspectionConfirmed(false);
                      setReason('');
                      setError(null);
                      setInvalid(false);
                    }}
                  >
                    {actionLabel(action)}
                  </button>
                ))}
              </div>
            </section>
          )}
          {kase.submissionRequest &&
            (kase.state === 'DRAFT' || kase.state === 'ACTION_REQUIRED') && (
              <section className="ar-stack" aria-label={guidance.requestSubmission}>
                <p className="ar-muted">{guidance.submissionRequestHint}</p>
                {(kase.submissionRequest.requestedAt ||
                  submissionRequestResult?.cycle === submissionCycle) && (
                  <ReviewBanner role="status" tone="success">
                    {submissionRequestResult?.cycle === submissionCycle &&
                    submissionRequestResult.refreshFailed
                      ? guidance.submissionRequestRefresh
                      : guidance.submissionRequested}
                  </ReviewBanner>
                )}
                {submissionRequest.isError && (
                  <ReviewBanner role="alert" tone="danger">
                    {requestStatus(submissionRequest.error) === 409
                      ? t.conflict
                      : requestStatus(submissionRequest.error) === 403
                        ? t.noActions
                        : t.mutationFailed}
                  </ReviewBanner>
                )}
                {kase.submissionRequest.canRequest &&
                  !kase.submissionRequest.requestedAt &&
                  submissionRequestResult?.cycle !== submissionCycle && (
                    <button
                      className="ar-button ar-button-primary"
                      type="button"
                      data-testid="review-identity-request-submission"
                      disabled={
                        readOnly ||
                        mutation.isPending ||
                        submissionRequest.isPending ||
                        (submissionRequest.isError &&
                          [401, 403, 409].includes(requestStatus(submissionRequest.error) ?? 0))
                      }
                      onClick={() => void askForSubmission()}
                    >
                      {submissionRequest.isPending
                        ? guidance.requestingSubmission
                        : guidance.requestSubmission}
                    </button>
                  )}
              </section>
            )}
          <details>
            <summary className="ar-disclosure">{t.verifiedEvidence}</summary>
            {kase.decisions.length ? (
              <ul className="ar-timeline">
                {kase.decisions.map((decision) => (
                  <li key={decision.id} className="ar-timeline-item">
                    <StatusBadge value={decision.toState} lang={lang} />
                    <p>{verificationReasonLabel(decision.reasonCode, lang)}</p>
                    <small className="ar-muted">
                      {formatReviewDate(decision.decidedAt, lang, t.notProvided)} ·{' '}
                      <bdi dir="ltr">{decision.policyVersion}</bdi>
                    </small>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ar-muted">{t.noDocumentHistory}</p>
            )}
          </details>
        </>
      )}
      {viewer}
      <ReviewDialog
        open={!!chosen}
        onClose={() => {
          if (!mutation.isPending) setChosen(null);
        }}
        title={chosen ? actionLabel(chosen.action) : t.caseAction}
        description={chosen?.action === 'reverify' ? UI[lang].confirmReverify : UI[lang].axisNote}
        openerRef={openerRef}
      >
        <ReviewMutationNotice lang={lang} paused={readOnly} stale={!!chosen && !selectionCurrent} />
        {chosen?.action === 'approve' && requiresDocumentInspection && (
          <label className="ar-label">
            <input
              type="checkbox"
              checked={inspectionConfirmed}
              onChange={(event) => setInspectionConfirmed(event.target.checked)}
              data-testid="review-identity-inspection-confirm"
            />
            {kase?.isRenewal ? UI[lang].confirmRenewal : guidance.confirmInspection}
          </label>
        )}
        {chosen?.action !== 'assign' && (
          <label className="ar-label">
            {t.caseReason}
            <select
              className="ar-input"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setInvalid(false);
              }}
            >
              <option value="">{t.reasonRequired}</option>
              {(chosen?.action === 'approve' && documentsNotRequired
                ? ['OTHER']
                : (REASONS[chosen?.action ?? 'assign'] ?? [])
              ).map((code) => (
                <option key={code} value={code}>
                  {verificationReasonLabel(code, lang)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="ar-label">
          {t.privateNote}
          <textarea
            className="ar-input"
            maxLength={2000}
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <small>{t.privateHint}</small>
        </label>
        {invalid && (
          <ReviewBanner role="alert" tone="danger">
            {t.requiresReason}
          </ReviewBanner>
        )}
        {error && (
          <ReviewBanner role="alert" tone="danger">
            {error === 409
              ? conflictReason
                ? EVIDENCE_CONFLICT_COPY[lang][conflictReason]
                : t.conflict
              : error === 403
                ? t.noActions
                : t.mutationFailed}
          </ReviewBanner>
        )}
        <div className="ar-actions">
          {(error === 409 || readOnly || (!!chosen && !selectionCurrent)) && (
            <button
              className="ar-button"
              type="button"
              disabled={mutation.isPending}
              onClick={async () => {
                try {
                  await onChanged();
                  setChosen(null);
                } catch {
                  /* Preserve the conflict and private note. */
                }
              }}
            >
              {t.refresh}
            </button>
          )}
          {error !== 409 && (
            <button
              className="ar-button ar-button-primary"
              type="button"
              data-testid="review-case-confirm"
              disabled={
                readOnly ||
                mutation.isPending ||
                !selectionCurrent ||
                error === 403 ||
                (chosen?.action === 'approve' && requiresDocumentInspection && !inspectionConfirmed)
              }
              onClick={() => void confirm()}
            >
              {mutation.isPending ? t.saving : t.confirm}
            </button>
          )}
          <button
            className="ar-button"
            type="button"
            disabled={mutation.isPending}
            onClick={() => setChosen(null)}
          >
            {t.cancel}
          </button>
        </div>
      </ReviewDialog>
    </div>
  );
}
