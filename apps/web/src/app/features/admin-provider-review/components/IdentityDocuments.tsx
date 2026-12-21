import type {
  AdminVerificationCase,
  AdminVerificationDocument,
} from '@homeservicemarketplace/contracts';
import { Check, Download, FileText, ScanSearch } from 'lucide-react';
import { EvidenceRetentionNotice } from '../../case-ui/EvidenceRetentionNotice';
import { DOCUMENT_KIND_LABELS } from '../../admin-verification/copy/verification-copy';
import { REVIEW_COPY, type ReviewLanguage } from '../copy';
import { IDENTITY_PREVIEW_COPY } from '../evidence/identity-preview-copy';
import { EVIDENCE_REVIEW_COPY, EVIDENCE_SCAN_LABELS } from '../evidence/evidence-review-copy';
import { formatReviewDate } from '../format-review-date';
import {
  canOpenIdentityDocument,
  IDENTITY_REVIEW_GUIDANCE,
  manualReviewStatus,
  usesManualImageQueue,
} from '../identity-review-guidance';
import { ReviewBadge, ReviewBanner } from './ReviewPrimitives';

/** Metadata only. Reading private content always requires a fresh, explicit request. */
export function IdentityDocuments({
  kase,
  lang,
  currentDocuments,
  canView,
  canInspect,
  readOnly,
  documentsNotRequired,
  inspected,
  onPreview,
  onDownload,
}: {
  kase: AdminVerificationCase;
  lang: ReviewLanguage;
  currentDocuments: AdminVerificationDocument[];
  canView: boolean;
  canInspect: boolean;
  readOnly: boolean;
  documentsNotRequired: boolean;
  inspected: (document: AdminVerificationDocument) => boolean;
  onPreview: (document: AdminVerificationDocument, opener: HTMLButtonElement) => void;
  onDownload: (documentId: string) => void;
}) {
  const t = REVIEW_COPY[lang];
  const evidenceCopy = EVIDENCE_REVIEW_COPY[lang];
  const previewCopy = IDENTITY_PREVIEW_COPY[lang];
  const guidance = IDENTITY_REVIEW_GUIDANCE[lang];
  const previousDocuments = kase.documents.filter((document) => !!document.supersededAt);
  const received = kase.requirements.filter((requirement) => requirement.satisfied).length;
  function reasonToWait(document: AdminVerificationDocument) {
    // The retention notice already explains the server's removal decision.
    if (document.retentionState && document.retentionState !== 'ACTIVE') return null;
    if (!canView) return t.evidenceDenied;
    if (
      kase.scanMode === 'MANUAL' &&
      ['PENDING', 'SCAN_FAILED'].includes(document.scanState) &&
      (usesManualImageQueue(kase, document) || kase.scanWorkerEnabled !== true)
    )
      return canInspect ? guidance.manualUnsupported : guidance.permission;
    if (
      kase.scanWorkerEnabled === false &&
      ['PENDING', 'SCAN_FAILED'].includes(document.scanState)
    ) {
      return evidenceCopy.paused;
    }
    switch (document.scanState) {
      case 'PENDING':
        return evidenceCopy.pending;
      case 'QUARANTINED':
        return evidenceCopy.quarantined;
      case 'SCAN_FAILED':
        return evidenceCopy.failed;
      case 'REJECTED':
        return evidenceCopy.rejected;
      default:
        return evidenceCopy.unavailable;
    }
  }

  function documentRow(document: AdminVerificationDocument, previous = false) {
    const original = canView && canOpenIdentityDocument(document);
    const manual = canInspect ? manualReviewStatus(kase, document) : undefined;
    const available = original || !!manual;
    const scanTone = manual
      ? 'info'
      : document.scanState === 'CLEAN'
        ? 'success'
        : document.scanState === 'PENDING'
          ? 'warning'
          : 'danger';
    const unavailableReason = reasonToWait(document);
    const description =
      !available && unavailableReason ? `review-evidence-reason-${document.id}` : undefined;
    return (
      <li className="ar-list-row ar-evidence-row" key={document.id}>
        <div className="ar-document">
          <FileText size={22} aria-hidden />
          <div className="ar-document-details">
            <div className="ar-meta">
              <strong>{DOCUMENT_KIND_LABELS[lang][document.kind]}</strong>
              {!previous && (
                <ReviewBadge tone={scanTone}>
                  {manual === 'CONFIRMED'
                    ? previewCopy.manualConfirmed
                    : manual === 'AVAILABLE'
                      ? previewCopy.manualAvailable
                      : EVIDENCE_SCAN_LABELS[lang][document.scanState]}
                </ReviewBadge>
              )}
              {available && inspected(document) && (
                <ReviewBadge tone="info">
                  <Check size={14} aria-hidden />
                  {guidance.inspected}
                </ReviewBadge>
              )}
            </div>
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
            <EvidenceRetentionNotice
              state={document.retentionState}
              lang={lang}
              className="ar-muted"
            />
            {!previous && !available && unavailableReason && (
              <p className="ar-muted" id={description}>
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
              className={
                available && !previous && !inspected(document)
                  ? 'ar-button ar-button-primary'
                  : 'ar-button'
              }
              disabled={readOnly || !available}
              aria-describedby={description}
              onClick={(event) => onPreview(document, event.currentTarget)}
            >
              <ScanSearch size={16} aria-hidden />
              {manual === 'AVAILABLE' ? previewCopy.manualOpen : previewCopy.open}
            </button>
            {!manual && (
              <button
                type="button"
                data-testid={`review-evidence-download-${document.id}`}
                className="ar-button"
                disabled={readOnly || !original}
                aria-describedby={description}
                onClick={() => onDownload(document.id)}
              >
                <Download size={16} aria-hidden />
                {t.download}
              </button>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <>
      {!!kase.requirements.length && (
        <details
          className="ar-requirements"
          open={kase.requirements.some((requirement) => !requirement.satisfied)}
        >
          <summary className="ar-disclosure">
            {t.requirements} · {t.satisfied}{' '}
            <bdi dir="ltr">
              {received.toLocaleString(lang)} / {kase.requirements.length.toLocaleString(lang)}
            </bdi>
          </summary>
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
        </details>
      )}
      {!canView && <ReviewBanner tone="warning">{t.evidenceDenied}</ReviewBanner>}
      <div className="ar-stack">
        {currentDocuments.length ? (
          <ul className="ar-list" aria-label={evidenceCopy.currentDocuments}>
            {currentDocuments.map((document) => documentRow(document))}
          </ul>
        ) : (
          <ReviewBanner tone={documentsNotRequired ? 'neutral' : 'warning'}>
            {documentsNotRequired ? guidance.noDocumentsRequired : evidenceCopy.noCurrentDocuments}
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
    </>
  );
}
