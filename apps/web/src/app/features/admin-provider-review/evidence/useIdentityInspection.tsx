import { useEffect, useRef, useState } from 'react';
import type {
  AdminVerificationCase,
  AdminVerificationDocument,
} from '@homeservicemarketplace/contracts';
import type { ReviewLanguage } from '../copy';
import { IdentityEvidenceViewer } from './IdentityEvidenceViewer';

function inspectionKey(caseId: string, document: AdminVerificationDocument) {
  return JSON.stringify([
    caseId,
    document.id,
    document.uploadedAt,
    document.scanState,
    document.viewable,
    document.detectedMimeType,
    document.sizeBytes,
    document.retentionState,
    document.evidenceDeletedAt,
    document.supersededAt,
  ]);
}

/** A download alone never counts as inspection. Bind each rendered preview to one case and evidence version. */
export function useIdentityInspection(
  kase: AdminVerificationCase | null,
  canViewEvidence: boolean,
  lang: ReviewLanguage,
) {
  const previewOpenerRef = useRef<HTMLButtonElement | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewDocument = kase?.documents.find((document) => document.id === previewId);
  const [inspected, setInspected] = useState<ReadonlySet<string>>(new Set());
  const currentDocuments = kase?.documents.filter((document) => !document.supersededAt) ?? [];
  const previousDocuments = kase?.documents.filter((document) => !!document.supersededAt) ?? [];
  const requiredDocuments = currentDocuments.filter(
    (document) =>
      !kase?.requirements.length ||
      kase.requirements.some(
        (requirement) =>
          requirement.kind === document.kind &&
          requirement.serviceCategoryId === document.serviceCategoryId,
      ),
  );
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
        document.scanState === 'CLEAN' &&
        document.viewable &&
        !document.evidenceDeletedAt &&
        (!document.retentionState || document.retentionState === 'ACTIVE'),
    ) &&
    (kase?.requirements.every((requirement) =>
      requiredDocuments.some(
        (document) =>
          document.kind === requirement.kind &&
          document.serviceCategoryId === requirement.serviceCategoryId,
      ),
    ) ??
      false);
  const evidenceKeys = kase
    ? requiredDocuments.map((document) => inspectionKey(kase.id, document)).sort()
    : [];
  const evidenceSignature = JSON.stringify(evidenceKeys);
  const inspectedAll =
    canViewEvidence &&
    requiredReady &&
    !!kase &&
    ['SUBMITTED', 'IN_REVIEW'].includes(kase.state) &&
    evidenceKeys.every((key) => inspected.has(key));
  const [reviewedCase, setReviewedCase] = useState(kase?.id);
  const [previousCanView, setPreviousCanView] = useState(canViewEvidence);
  if (reviewedCase !== kase?.id || previousCanView !== canViewEvidence) {
    setReviewedCase(kase?.id);
    setPreviousCanView(canViewEvidence);
    setInspected(new Set());
    if (reviewedCase !== kase?.id) setPreviewId(null);
  }
  useEffect(() => {
    const clear = () => setInspected(new Set());
    window.addEventListener('auth:session-expired', clear);
    return () => window.removeEventListener('auth:session-expired', clear);
  }, []);

  function openPreview(documentId: string, opener: HTMLButtonElement) {
    previewOpenerRef.current = opener;
    setPreviewId(documentId);
  }
  const viewer = kase && previewDocument && (
    <IdentityEvidenceViewer
      key={inspectionKey(kase.id, previewDocument)}
      document={previewDocument}
      allowed={canViewEvidence && previewDocument.viewable}
      lang={lang}
      onClose={() => setPreviewId(null)}
      openerRef={previewOpenerRef}
      onRendered={() => {
        const key = inspectionKey(kase.id, previewDocument);
        setInspected((current) => (current.has(key) ? current : new Set([...current, key])));
      }}
    />
  );
  return {
    currentDocuments,
    previousDocuments,
    documentsNotRequired,
    requiresDocumentInspection,
    evidenceSignature,
    inspectedAll,
    openPreview,
    viewer,
  };
}
