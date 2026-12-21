import { IdentityDocuments } from './IdentityDocuments';
import { formatReviewDate } from '../format-review-date';
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type {
  AdminProviderReview,
  VerificationCaseActionCode,
} from '@homeservicemarketplace/contracts';
import { useEvidenceDownload } from '../../admin-verification/evidence/useEvidenceDownload';
import { ACTION_LABEL, REASONS, needsCaseReason } from '../../admin-verification/copy/case-actions';
import { UI } from '../../admin-verification/copy/verification-copy';
import { runCaseCommand } from '../../admin-verification/queue/verification-queue-api';
import { LockKeyhole, RefreshCw } from 'lucide-react';
import { REVIEW_COPY, type ReviewLanguage } from '../copy';
import { requestIdentitySubmission, requestStatus } from '../api';
import { ReviewBadge, ReviewBanner, StatusBadge } from './ReviewPrimitives';
import { ReviewDialog } from './ReviewDialog';
import { ReviewMutationNotice } from './ReviewMutationNotice';
import { IdentityEvidenceViewer } from '../evidence/IdentityEvidenceViewer';
import { verificationReasonLabel } from '../evidence/verification-reason-labels';
import {
  awaitingIdentityProcessing,
  canOpenIdentityDocument,
  inspectionKey,
  manualReviewStatus,
  matchesIdentityRequirement,
  requiredIdentityDocuments,
  IDENTITY_REVIEW_GUIDANCE,
  type IdentityReviewStep,
} from '../identity-review-guidance';
import {
  EVIDENCE_REVIEW_COPY,
  EVIDENCE_CONFLICT_COPY,
  evidenceConflictReason,
  type EvidenceConflictReason,
} from '../evidence/evidence-review-copy';

export function IdentityReviewContent({
  nextStep,
  review,
  lang,
  onChanged,
  readOnly = false,
}: {
  nextStep: IdentityReviewStep;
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
  const processing = awaitingIdentityProcessing(nextStep);
  const guidance = IDENTITY_REVIEW_GUIDANCE[lang];
  const evidence = useEvidenceDownload();
  const previewOpenerRef = useRef<HTMLButtonElement | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const previewDocument = kase?.documents.find(
    (document) => inspectionKey(kase.id, document) === previewKey,
  );
  const manualPreview =
    kase && previewDocument ? manualReviewStatus(kase, previewDocument) : undefined;
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const [chosen, setChosen] = useState<{
    caseId: string;
    action: VerificationCaseActionCode;
    expectedState: string;
    evidenceSignature: string;
  } | null>(null);
  const [inspected, setInspected] = useState<ReadonlySet<string>>(new Set());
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
  const currentDocuments = kase?.documents.filter((document) => !document.supersededAt) ?? [];
  const requiredDocuments = kase ? requiredIdentityDocuments(kase) : [];
  const requiresDocumentInspection = requiredDocuments.length > 0;
  // Only the server can authorize an approval under a pinned policy with no
  // document requirements. Missing evidence for a required slot still fails
  // the coverage check below.
  const documentsNotRequired =
    !!kase &&
    !kase.requirements.length &&
    !currentDocuments.length &&
    kase.availableActions.includes('approve');
  const requiredReady =
    requiredDocuments.every(
      (document) =>
        canOpenIdentityDocument(document) ||
        (kase && manualReviewStatus(kase, document) === 'CONFIRMED'),
    ) &&
    (kase?.requirements.every((requirement) =>
      requiredDocuments.some((document) => matchesIdentityRequirement(document, requirement)),
    ) ??
      false);
  const evidenceKeys = kase
    ? requiredDocuments.map((document) => inspectionKey(kase.id, document)).sort()
    : [];
  const evidenceSignature = JSON.stringify(evidenceKeys);
  const canInspect = review.permissions.canViewEvidence && review.permissions.canDecide;
  const inspectedAll =
    canInspect &&
    requiredReady &&
    !!kase &&
    ['SUBMITTED', 'IN_REVIEW'].includes(kase.state) &&
    evidenceKeys.every((key) => inspected.has(key));
  const [previousCanView, setPreviousCanView] = useState(canInspect);
  if (previousCanView !== canInspect) {
    setPreviousCanView(canInspect);
    if (!canInspect) setInspected(new Set());
  }
  useEffect(() => {
    const clear = () => setInspected(new Set());
    window.addEventListener('auth:session-expired', clear);
    return () => window.removeEventListener('auth:session-expired', clear);
  }, []);
  async function askForSubmission() {
    if (
      !kase ||
      processing ||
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
    if (needsCaseReason(chosen.action) && !reason) {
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
  const offered = kase?.availableActions ?? [];
  const reviewActions = offered.filter((action) =>
    ['approve', 'assign', 'requestAction'].includes(action),
  );
  const otherActions = offered.filter((action) => !reviewActions.includes(action));
  function actionButton(action: VerificationCaseActionCode) {
    const inspectionMissing = action === 'approve' && !inspectedAll;
    const disabled =
      readOnly || mutation.isPending || submissionRequest.isPending || inspectionMissing;
    return (
      <button
        key={action}
        type="button"
        className={
          action === 'approve' && inspectedAll ? 'ar-button ar-button-primary' : 'ar-button'
        }
        data-testid={`review-case-${action}`}
        disabled={disabled}
        aria-describedby={inspectionMissing ? 'review-identity-inspection-hint' : undefined}
        onClick={(event) => {
          if (!kase || disabled) return;
          openerRef.current = event.currentTarget;
          setChosen({
            caseId: kase.id,
            action,
            expectedState: kase.state,
            evidenceSignature,
          });
          setInspectionConfirmed(false);
          setReason(
            action === 'approve' && requiresDocumentInspection ? (REASONS.approve[0] ?? '') : '',
          );
          setError(null);
          setInvalid(false);
        }}
      >
        {actionLabel(action)}
      </button>
    );
  }
  return (
    <div className="ar-stack" data-testid="review-identity">
      <div className="ar-subheader">
        <h3 className="ar-subheading">{t.evidence}</h3>
        <ReviewBadge>
          <LockKeyhole size={14} aria-hidden />
          {evidenceCopy.secure}
        </ReviewBadge>
      </div>
      <div className="ar-guidance" data-testid="review-identity-next-step" data-step={nextStep}>
        <ReviewBanner
          tone={
            nextStep === 'verified'
              ? 'success'
              : ['scannerOff', 'scanFailed', 'replace'].includes(nextStep)
                ? 'warning'
                : 'neutral'
          }
        >
          <strong>{guidance.title}</strong>
          <p aria-live="polite" aria-atomic="true">
            {nextStep === 'review' && documentsNotRequired
              ? guidance.reviewWithoutDocuments
              : guidance[nextStep]}
          </p>
          {['scannerOff', 'scanFailed', 'manualUnsupported'].includes(nextStep) && (
            <a className="ar-button" href="/admin/settings#identity-scan">
              {guidance.settings}
            </a>
          )}
          {processing && (
            <button
              type="button"
              className="ar-button"
              disabled={readOnly || mutation.isPending || submissionRequest.isPending}
              onClick={() => void onChanged().catch(() => undefined)}
            >
              <RefreshCw size={16} aria-hidden />
              {nextStep === 'queued' ? t.refresh : guidance.refreshScan}
            </button>
          )}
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
          <small className="ar-muted">{t.evidenceHint}</small>
          <IdentityDocuments
            kase={kase}
            lang={lang}
            currentDocuments={currentDocuments}
            canView={review.permissions.canViewEvidence}
            canInspect={canInspect}
            readOnly={readOnly}
            documentsNotRequired={documentsNotRequired}
            inspected={(document) => inspected.has(inspectionKey(kase.id, document))}
            onPreview={(document, opener) => {
              previewOpenerRef.current = opener;
              setPreviewKey(inspectionKey(kase.id, document));
            }}
            onDownload={evidence.open}
          />
          {evidence.failed && (
            <ReviewBanner tone="danger" role="alert">
              {t.evidenceFailed}
            </ReviewBanner>
          )}
          {kase.submissionRequest &&
            !processing &&
            !['manual', 'manualUnsupported'].includes(nextStep) &&
            (kase.state === 'DRAFT' || kase.state === 'ACTION_REQUIRED') &&
            (kase.submissionRequest.canRequest ||
              kase.submissionRequest.requestedAt ||
              submissionRequestResult?.cycle === submissionCycle) && (
              <section className="ar-stack" aria-label={guidance.requestSubmission}>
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
                    <div className="ar-request-submission">
                      <p className="ar-muted">{guidance.submissionRequestHint}</p>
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
                    </div>
                  )}
              </section>
            )}
          {review.permissions.canDecide && !!kase.availableActions.length && (
            <section className="ar-stack" id="review-identity-actions" aria-label={t.caseAction}>
              {!!reviewActions.length && (
                <>
                  <h4 className="ar-subheading">{t.caseAction}</h4>
                  {reviewActions.includes('approve') && !inspectedAll && (
                    <p className="ar-muted" id="review-identity-inspection-hint">
                      {guidance.inspectBeforeApproval}
                    </p>
                  )}
                  <div className="ar-actions">{reviewActions.map(actionButton)}</div>
                </>
              )}
              {!!otherActions.length && (
                <details>
                  <summary className="ar-disclosure">{guidance.otherActions}</summary>
                  <div className="ar-actions">{otherActions.map(actionButton)}</div>
                </details>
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
      {kase && previewDocument && (
        <IdentityEvidenceViewer
          key={previewKey}
          document={previewDocument}
          allowed={
            review.permissions.canViewEvidence &&
            (canOpenIdentityDocument(previewDocument) || (!!manualPreview && canInspect))
          }
          readOnly={readOnly}
          manualReview={manualPreview}
          onManualConfirmed={onChanged}
          lang={lang}
          onClose={() => setPreviewKey(null)}
          openerRef={previewOpenerRef}
          onRendered={() => {
            const key = inspectionKey(kase.id, previewDocument);
            setInspected((current) => (current.has(key) ? current : new Set([...current, key])));
          }}
        />
      )}
      <ReviewDialog
        open={!!chosen}
        onClose={() => {
          if (!mutation.isPending) setChosen(null);
        }}
        title={chosen ? actionLabel(chosen.action) : t.caseAction}
        description={chosen?.action === 'reverify' ? guidance.reverifyWarning : UI[lang].axisNote}
        openerRef={openerRef}
      >
        <ReviewMutationNotice lang={lang} paused={readOnly} stale={!!chosen && !selectionCurrent} />
        {chosen?.action === 'approve' && requiresDocumentInspection && (
          <label className="ar-check">
            <input
              type="checkbox"
              checked={inspectionConfirmed}
              onChange={(event) => setInspectionConfirmed(event.target.checked)}
              data-testid="review-identity-inspection-confirm"
            />
            {guidance.confirmInspection}
          </label>
        )}
        {chosen && needsCaseReason(chosen.action) && (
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
                : REASONS[chosen.action]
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
