import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { IdCard, LockKeyhole } from 'lucide-react';
import type { ProviderVerificationCase } from '@homeservicemarketplace/contracts';
import {
  startVerificationCase,
  uploadEvidence,
} from '../../../../lib/provider/provider-verification-api';
import { ProviderButton, ProviderCard } from '../../provider-ui';
import {
  currentIdentityDocument,
  identityRequirement,
  useVerificationCase,
} from '../../provider-verification/useVerificationCase';
import {
  DOCUMENT_KIND_LABELS,
  SCAN_STATE_LABELS,
  STATE_COPY,
  UI_COPY,
} from '../../provider-verification/copy/provider-verification-copy';
import { VERIFICATION_CASE_QUERY_KEY } from '../../provider-verification/verification-query';
import { useOnboardingAutosave } from '../autosave/ProviderOnboardingAutosaveProvider';
import { IDENTITY_COPY, type Lang } from '../copy/basics-copy';
import { PhotoSourcePicker } from './PhotoSourcePicker';

function needsNewCase(current: ProviderVerificationCase | null) {
  return !current || current.state === 'REJECTED' || current.state === 'EXPIRED';
}

function acceptsIdentity(current: ProviderVerificationCase | null) {
  if (current?.state !== 'DRAFT' && current?.state !== 'ACTION_REQUIRED') return false;
  const scan = currentIdentityDocument(current)?.scanState;
  return !!identityRequirement(current) && scan !== 'PENDING' && scan !== 'SCAN_FAILED';
}

function failureReason(error: unknown) {
  const response = isAxiosError(error) ? error.response : undefined;
  const reason = response?.data?.error?.details?.reason;
  if (response?.status === 413 || reason === 'TOO_LARGE') return 'tooLarge';
  if (
    [
      'DISALLOWED_FORMAT',
      'DECLARED_TYPE_MISMATCH',
      'UNRECOGNISED_FORMAT',
      'INVALID_SIZE',
      'EMPTY_FILE',
    ].includes(reason)
  ) {
    return 'invalid';
  }
  return 'uploadFailed';
}

export function IdentityPhotoUploader({ lang, disabled }: { lang: Lang; disabled: boolean }) {
  const copy = IDENTITY_COPY[lang];
  const ui = UI_COPY[lang];
  const { trackExternalWork } = useOnboardingAutosave();
  const client = useQueryClient();
  const { canReadCase, loading, failed, verificationCase, view, retry } = useVerificationCase();
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState<ReturnType<typeof failureReason> | null>(null);
  const retryFile = useRef<File | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      retryFile.current = null;
    },
    [canReadCase, disabled],
  );

  const target = identityRequirement(verificationCase);
  const document = currentIdentityDocument(verificationCase);
  const title = target ? DOCUMENT_KIND_LABELS[lang][target.kind] : copy.title;
  const allowed =
    !loading &&
    !failed &&
    canReadCase &&
    (needsNewCase(verificationCase) || acceptsIdentity(verificationCase));
  // Returning from the native camera can trigger a background refetch just
  // before the file change event. Keep the mounted chooser enabled during it.
  const busy = progress !== null;

  // Case creation is an explicit action. Do not start a case on page load or
  // guess a document type before the server has selected its requirements.
  async function send(file: File, signal: AbortSignal) {
    try {
      const current = needsNewCase(verificationCase)
        ? (await startVerificationCase()).case
        : verificationCase;
      const slot = identityRequirement(current);
      if (signal.aborted || !slot || !acceptsIdentity(current)) return;

      await uploadEvidence({ file, ...slot, onProgress: setProgress, signal });
    } catch (error) {
      if (signal.aborted) return;
      const reason = failureReason(error);
      if (reason === 'uploadFailed') retryFile.current = file;
      setFailure(reason);
      throw error;
    } finally {
      // A paused offline status check must never stall navigation. Invalidation
      // also respects the disabled query when capabilities have been revoked.
      if (!signal.aborted) void client.invalidateQueries({ queryKey: VERIFICATION_CASE_QUERY_KEY });
      setProgress(null);
      active.current = null;
    }
  }

  function pick(file: File) {
    if (!allowed || disabled || active.current) return;
    retryFile.current = null;
    if (!file.size || !['image/jpeg', 'image/png'].includes(file.type)) {
      setFailure('invalid');
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setFailure(null);
    setProgress(0);
    // Keep bytes out of the draft, query cache, persistent storage and public previews.
    trackExternalWork(send(file, controller.signal), 'onboarding-identity');
  }

  function status() {
    if (failed) return ui.loadFailed;
    if (loading) return ui.loading;
    if (!canReadCase) return copy.unavailable;
    if (progress !== null) return `${ui.submitting} · ${progress}%`;
    if (!verificationCase) return null;
    if (verificationCase.state !== 'DRAFT' && verificationCase.state !== 'ACTION_REQUIRED') {
      return STATE_COPY[lang][view.state].title;
    }
    if (!target) return copy.notRequired;
    if (!document) return null;
    if (document.scanState === 'CLEAN') return copy.scanned;
    if (document.scanState === 'SCAN_FAILED') return ui.scanRetryNote;
    return SCAN_STATE_LABELS[lang][document.scanState];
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
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h2 className="text-pv-body font-bold text-pv-text">{title}</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-pv-accent-subtle px-2 py-1 text-pv-help font-bold text-pv-accent-hover">
              <LockKeyhole size={13} aria-hidden="true" />
              {copy.private}
            </span>
          </div>
          {allowed && (
            <p className="mt-1 text-pv-help leading-pv-help text-pv-muted">{copy.hint}</p>
          )}
        </div>
      </div>
      <p
        role="status"
        data-testid="identity-status"
        className="text-pv-help leading-pv-help text-pv-text empty:sr-only"
      >
        {status()}
      </p>
      {failed && (
        <ProviderButton shape="onboarding" tone="secondary" onClick={retry}>
          {ui.retry}
        </ProviderButton>
      )}
      {allowed && (
        <PhotoSourcePicker
          purpose="identity"
          lang={lang}
          label={title}
          disabled={disabled || busy}
          replacing={!!document}
          onPick={pick}
        />
      )}
      {failure && allowed && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-1 text-pv-help leading-pv-help text-pv-danger"
        >
          {failure === 'uploadFailed' ? (
            <>
              <span>{ui.uploadFailed}</span>
              <ProviderButton
                shape="onboarding"
                tone="ghost"
                data-testid="identity-retry"
                disabled={disabled || busy}
                onClick={() => retryFile.current && pick(retryFile.current)}
              >
                {ui.retry}
              </ProviderButton>
            </>
          ) : (
            copy[failure]
          )}
        </div>
      )}
    </ProviderCard>
  );
}
