import {
  canOpenIdentityDocument,
  identityScanRefreshInterval,
  manualReviewStep,
  manualReviewStatus,
  IDENTITY_REVIEW_GUIDANCE,
} from '../../admin-provider-review/identity-review-guidance';
import { IDENTITY_PREVIEW_COPY } from '../../admin-provider-review/evidence/identity-preview-copy';
import { EvidenceRetentionNotice } from '../../case-ui/EvidenceRetentionNotice';
import { AlertTriangle, Check, FileText, Lock, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type {
  AdminVerificationCase,
  AdminVerificationDocument,
  AdminVerificationRequirement,
} from '@homeservicemarketplace/contracts';

import {
  CASE_STATE_LABELS,
  DOCUMENT_KIND_LABELS,
  SCAN_STATE_LABELS,
  UI,
  type Lang,
} from '../copy/verification-copy';

// Sprint 9B — the reviewer's evidence surface.
//
// Replaces <DocumentsPlaceholder />, whose copy read "Document storage ships in
// a follow-up sprint." A reviewer approving against a placeholder is approving
// against no evidence at all (docs/sprint-09/INSPECTION.md D-4, seen from the
// UI side).
//
// WHY THIS IS A FEATURE-LOCAL COMPONENT rather than RequestMediaGallery
// (docs/sprint-09b/UX-UI-COMPONENT-AUDIT.md, decision 11):
//
//   RequestMediaGallery is public-media specific by design. It resolves a
//   permanent public URL through resolveMediaUrl and hands it to an <img>,
//   which is correct for a photo of a leaking tap and catastrophic for a
//   passport — that path is @Public(), unauthenticated, and cached
//   `public, immutable` for a year.
//
//   The security semantics here are genuinely different: scan-state gating,
//   short-lived single-use reads minted per open, no signed URL in the query
//   cache, and every open audited. None of that is a styling difference, which
//   is why it is a CREATE rather than an extension.
//
// It still reuses the visual vocabulary — slate surfaces, rounded-2xl controls,
// lucide icons, logical properties — so it reads as the same product.
//
// This component renders METADATA ONLY. It never receives a storage key or a
// signed URL; opening a document is a separate call the parent owns.

function ScanBadge({ doc, lang }: { doc: AdminVerificationDocument; lang: Lang }) {
  const label = SCAN_STATE_LABELS[lang][doc.scanState];

  // Non-colour cue as well as colour (WCAG 2.2 AA): each state carries its own
  // icon and its own words, so the meaning survives greyscale and colour
  // blindness.
  const tone =
    doc.scanState === 'CLEAN'
      ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
      : doc.scanState === 'QUARANTINED'
        ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
        : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';

  const Icon =
    doc.scanState === 'CLEAN'
      ? ShieldCheck
      : doc.scanState === 'QUARANTINED'
        ? ShieldAlert
        : AlertTriangle;

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-full ${tone}`}
      style={{ fontSize: '10px', fontWeight: 700 }}
    >
      <Icon size={11} aria-hidden />
      {label}
    </span>
  );
}

function RequirementRow({
  requirement,
  lang,
}: {
  requirement: AdminVerificationRequirement;
  lang: Lang;
}) {
  const copy = UI[lang];
  const label = DOCUMENT_KIND_LABELS[lang][requirement.kind];
  const category =
    lang === 'ar' ? requirement.serviceCategoryLabelAr : requirement.serviceCategoryLabelEn;

  return (
    <li className="flex items-center gap-2 py-1.5">
      {requirement.satisfied ? (
        <Check size={14} className="text-green-600 shrink-0" aria-hidden />
      ) : (
        <X size={14} className="text-rose-600 shrink-0" aria-hidden />
      )}
      <span className="text-slate-700 dark:text-slate-200" style={{ fontSize: '12px' }}>
        {label}
        {category ? ` — ${category}` : ''}
      </span>
      {/* The status word, not just the icon colour. */}
      <span className="text-slate-400 ms-auto" style={{ fontSize: '11px', fontWeight: 600 }}>
        {requirement.satisfied ? copy.satisfied : copy.outstanding}
      </span>
    </li>
  );
}

type OpenDocument = (doc: AdminVerificationDocument, opener: HTMLButtonElement) => void;

function DocumentRow({
  manual,
  doc,
  lang,
  onView,
  readOnly = false,
}: {
  doc: AdminVerificationDocument;
  manual?: AdminVerificationDocument['manualReview'];
  lang: Lang;
  onView?: OpenDocument;
  readOnly?: boolean;
}) {
  const copy = UI[lang];
  const kind = DOCUMENT_KIND_LABELS[lang][doc.kind];
  const previewCopy = IDENTITY_PREVIEW_COPY[lang];
  const available = !!manual || canOpenIdentityDocument(doc);
  const label = manual ? previewCopy.manualOpen : available ? copy.view : copy.notViewable;
  const category = lang === 'ar' ? doc.serviceCategoryLabelAr : doc.serviceCategoryLabelEn;

  return (
    <li className="flex flex-wrap items-start gap-3 py-2.5 border-b border-slate-50 dark:border-slate-700 last:border-0">
      <FileText size={16} className="text-slate-400 mt-0.5 shrink-0" aria-hidden />
      <div className="flex flex-col gap-1 min-w-[min(100%,10rem)] flex-1">
        <p
          className="text-slate-900 dark:text-white truncate"
          style={{ fontSize: '12px', fontWeight: 600 }}
        >
          {kind}
          {category ? ` — ${category}` : ''}
        </p>
        {/* The uploader's filename, already sanitised server-side: directory
            components stripped, double extensions defused, bidi overrides
            removed. Rendered as a label, never used as a path. */}
        {doc.displayFilename ? (
          <p className="text-slate-400 truncate" style={{ fontSize: '11px' }}>
            {doc.displayFilename}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {manual ? (
            <span className="ar-muted text-xs font-semibold">
              {manual === 'CONFIRMED' ? previewCopy.manualConfirmed : previewCopy.manualAvailable}
            </span>
          ) : (
            <ScanBadge doc={doc} lang={lang} />
          )}
          {doc.evidenceDeletedAt && !doc.retentionState ? (
            <span className="text-slate-400" style={{ fontSize: '10px' }}>
              {copy.evidenceDeleted}
            </span>
          ) : null}
          {doc.supersededAt ? (
            <span className="text-slate-400" style={{ fontSize: '10px' }}>
              {copy.superseded}
            </span>
          ) : null}
        </div>
        <EvidenceRetentionNotice
          state={doc.retentionState}
          lang={lang}
          className="text-slate-600 dark:text-slate-300"
        />
      </div>

      {/* Inconsistent metadata always disables access. Server permission is required. */}
      <button
        type="button"
        disabled={readOnly || !available || !onView}
        onClick={(event) => onView?.(doc, event.currentTarget)}
        // 44x44 minimum touch target (WCAG 2.2 AA target size).
        className="shrink-0 inline-flex items-center justify-center gap-1 px-3 rounded-2xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ fontSize: '11px', fontWeight: 700, minHeight: '44px', minWidth: '44px' }}
        aria-label={`${label}: ${kind}`}
      >
        <Lock size={11} aria-hidden />
        {label}
      </button>
    </li>
  );
}

export function VerificationEvidencePanel({
  verificationCase,
  lang,
  isLoading,
  isError,
  onView,
  readOnly = false,
}: {
  verificationCase: AdminVerificationCase | null | undefined;
  lang: Lang;
  isLoading?: boolean;
  isError?: boolean;
  onView?: OpenDocument;
  readOnly?: boolean;
}) {
  const copy = UI[lang];
  const guidance = IDENTITY_REVIEW_GUIDANCE[lang];
  const manualStep =
    verificationCase &&
    verificationCase.blockedReason !== 'SELF_REVIEW' &&
    verificationCase.blockedReason !== 'TERMINAL_STATE' &&
    manualReviewStep(verificationCase);
  const showScanSettings =
    manualStep === 'manualUnsupported' ||
    (verificationCase?.scanMode !== 'MANUAL' &&
      verificationCase?.scanWorkerEnabled === false &&
      !verificationCase.submissionQueued &&
      !!identityScanRefreshInterval(verificationCase));

  return (
    <section className="flex flex-col gap-2" aria-labelledby="verification-evidence-heading">
      <h3
        id="verification-evidence-heading"
        className="text-slate-500"
        style={{ fontSize: '11px', fontWeight: 700 }}
      >
        {copy.documents}
      </h3>

      {/* Reviewers are told their reads are audited. Detection is only a
          deterrent if the people it applies to know about it. */}
      <p className="text-slate-400" style={{ fontSize: '10px' }}>
        {copy.restrictedNotice}
      </p>

      {/* aria-live so a screen-reader user hears the panel resolve rather than
          discovering it by chance on a later tab stop. */}
      <div aria-live="polite" aria-busy={isLoading ? true : undefined}>
        {isLoading ? (
          <p className="text-slate-400 py-4" role="status" style={{ fontSize: '12px' }}>
            {copy.loading}
          </p>
        ) : isError ? (
          <p className="text-rose-600 py-4" role="status" style={{ fontSize: '12px' }}>
            {copy.failed}
          </p>
        ) : !verificationCase ? (
          // "Never submitted" is a STATE, not an error — the endpoint returns
          // null rather than 404 for exactly this reason.
          <p className="text-slate-400 py-4" role="status" style={{ fontSize: '12px' }}>
            {copy.noCase}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="px-2 py-1 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                style={{ fontSize: '10px', fontWeight: 700 }}
              >
                {CASE_STATE_LABELS[lang][verificationCase.state]}
              </span>
              {/* The policy version is shown because a reviewer is judging
                  under the rules in force at SUBMISSION, not today's. */}
              <span className="text-slate-400" style={{ fontSize: '10px' }}>
                {copy.policyVersion}: {verificationCase.policyVersion}
              </span>
            </div>

            {showScanSettings ? (
              <div className="ar-banner ar-banner-warning">
                <p>
                  {manualStep === 'manualUnsupported'
                    ? guidance.manualUnsupported
                    : guidance.scannerOff}
                </p>
                <a className="ar-button" href="/admin/settings#identity-scan">
                  {guidance.settings}
                </a>
              </div>
            ) : manualStep === 'manual' ? (
              <p role="status" className="ar-muted">
                {guidance.manual}
              </p>
            ) : verificationCase.submissionQueued ? (
              <p className="ar-muted">{guidance.queued}</p>
            ) : null}
            {verificationCase.requirements.length > 0 ? (
              <div>
                <h4 className="text-slate-500 mb-1" style={{ fontSize: '10px', fontWeight: 700 }}>
                  {copy.requirements}
                </h4>
                <ul className="flex flex-col">
                  {verificationCase.requirements.map((req) => (
                    <RequirementRow
                      key={`${req.kind}:${req.serviceCategoryId ?? ''}`}
                      requirement={req}
                      lang={lang}
                    />
                  ))}
                </ul>
              </div>
            ) : null}

            <ul className="flex flex-col">
              {verificationCase.documents.map((doc) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  manual={manualReviewStatus(verificationCase, doc)}
                  lang={lang}
                  onView={onView}
                  readOnly={readOnly}
                />
              ))}
            </ul>

            {/* Why an action a reviewer expects is absent. Stable codes, no
                policy detail — the same discipline as capability denial
                reasons. */}
            {verificationCase.blockedReason &&
            !(
              verificationCase.scanMode === 'MANUAL' &&
              verificationCase.blockedReason === 'NOT_SUBMITTED'
            ) &&
            !verificationCase.submissionQueued ? (
              <p className="text-amber-600 dark:text-amber-400" style={{ fontSize: '11px' }}>
                {verificationCase.blockedReason === 'SELF_REVIEW'
                  ? copy.selfReview
                  : verificationCase.blockedReason === 'NOT_SUBMITTED'
                    ? copy.notSubmitted
                    : copy.terminalState}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
