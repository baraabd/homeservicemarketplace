import { useState } from 'react';
import { IdCard, LockKeyhole, RefreshCw } from 'lucide-react';
import { EvidenceUploadFeedback } from '../../provider-verification/components/EvidenceUploadFeedback';
import { providerDocumentState } from '../../provider-verification/verification-document';
import { canPickIdentity, useEvidenceUpload } from '../../provider-verification/useEvidenceUpload';
import { ProviderButton, ProviderCard } from '../../provider-ui';
import {
  currentIdentityDocument,
  identityRequirement,
  useVerificationCase,
} from '../../provider-verification/useVerificationCase';
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_STATUS_LABELS,
  STATE_COPY,
  UI_COPY,
} from '../../provider-verification/copy/provider-verification-copy';
import { useOnboardingAutosave } from '../autosave/ProviderOnboardingAutosaveProvider';
import { IDENTITY_COPY, type Lang } from '../copy/basics-copy';
import { PhotoSourcePicker } from './PhotoSourcePicker';

export function IdentityPhotoUploader({ lang, disabled }: { lang: Lang; disabled: boolean }) {
  const copy = IDENTITY_COPY[lang];
  const ui = UI_COPY[lang];
  const { trackExternalWork } = useOnboardingAutosave();
  const { canReadCase, loading, failed, verificationCase, view, retry } = useVerificationCase();
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const target = identityRequirement(verificationCase);
  const document = currentIdentityDocument(verificationCase);
  const title = target ? DOCUMENT_KIND_LABELS[lang][target.kind] : copy.title;
  const allowed = !loading && !failed && canReadCase && canPickIdentity(verificationCase);
  const upload = useEvidenceUpload({
    current: verificationCase,
    enabled: allowed && !disabled,
    track: (work) => trackExternalWork(work, 'onboarding-identity'),
  });
  const busy = upload.progress !== null;
  const saved =
    document &&
    (document.scanState === 'CLEAN' || !!document.manualReview) &&
    verificationCase?.state === 'DRAFT';
  const showPicker = allowed && (!saved || document.id === replacingId);

  function status() {
    if (failed) return ui.loadFailed;
    if (loading) return ui.loading;
    if (!canReadCase) return copy.unavailable;
    if (busy) return null;
    if (!verificationCase) return null;
    if (verificationCase.state !== 'DRAFT' && verificationCase.state !== 'ACTION_REQUIRED') {
      return STATE_COPY[lang][view.state].title;
    }
    if (!target) return copy.notRequired;
    if (!document) return null;
    const state = providerDocumentState(document);
    if (state === 'CLEAN') return copy.scanned;
    if (state === 'SCAN_FAILED') return ui.scanRetryNote;
    return DOCUMENT_STATUS_LABELS[lang][state];
  }

  return (
    <ProviderCard
      className="flex min-w-0 flex-col gap-3 p-3"
      data-testid="identity-uploader"
      data-review-field="identityDocument"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-pv-surface-sunken text-pv-accent-hover">
          <IdCard size={24} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h2 className="text-pv-body font-bold text-pv-text">{title}</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-pv-accent-subtle px-2 py-1 text-pv-help font-bold text-pv-accent-hover">
              <LockKeyhole size={13} aria-hidden="true" />
              {copy.private}
            </span>
          </div>
          {showPicker && (
            <p className="mt-1 text-pv-help leading-pv-help text-pv-muted">{copy.hint}</p>
          )}
        </div>
      </div>
      <p
        role="status"
        data-testid="identity-status"
        className={`text-pv-label leading-pv-help empty:sr-only ${
          saved ? 'rounded-xl bg-pv-done-bg p-3 font-semibold text-pv-done' : 'text-pv-text'
        }`}
      >
        {status()}
      </p>
      {failed && (
        <ProviderButton shape="onboarding" tone="secondary" onClick={retry}>
          {ui.retry}
        </ProviderButton>
      )}
      {allowed && saved && !showPicker && !disabled && (
        <ProviderButton
          tone="secondary"
          shape="onboarding"
          data-testid="identity-replace"
          disabled={busy}
          onClick={() => setReplacingId(document.id)}
        >
          <RefreshCw size={17} aria-hidden="true" />
          {ui.replace} {title}
        </ProviderButton>
      )}
      {showPicker && (
        <PhotoSourcePicker
          purpose="identity"
          lang={lang}
          label={title}
          disabled={disabled || busy}
          replacing={!!document}
          onPick={(file) => upload.pick(file, 'identity')}
        />
      )}
      {allowed && (
        <EvidenceUploadFeedback lang={lang} upload={upload} photoCopy={copy} disabled={disabled} />
      )}
    </ProviderCard>
  );
}
