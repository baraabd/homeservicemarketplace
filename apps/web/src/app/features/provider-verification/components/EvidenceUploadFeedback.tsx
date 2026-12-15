import { ProviderNotice } from '../../provider-ui';
import { type Lang, UI_COPY } from '../copy/provider-verification-copy';
import type { useEvidenceUpload } from '../useEvidenceUpload';

interface UploadFeedbackProps {
  lang: Lang;
  upload: ReturnType<typeof useEvidenceUpload>;
  photoCopy?: { invalid: string; tooLarge: string };
  disabled?: boolean;
}

/** Never echo a server message, filename, storage path or document ID here. */
export function EvidenceUploadFeedback({ lang, upload, photoCopy, disabled }: UploadFeedbackProps) {
  const ui = UI_COPY[lang];
  const { progress, failure, retry } = upload;

  if (progress !== null) {
    return (
      <div className="space-y-1" data-testid="verification-progress">
        <p role="status" className="text-pv-label text-pv-text">
          {progress === 100 ? (
            ui.savingUpload
          ) : (
            <>
              {ui.submitting} · <bdi>{progress}%</bdi>
            </>
          )}
        </p>
        <progress
          value={progress}
          max="100"
          aria-label={ui.submitting}
          className="block h-2 w-full overflow-hidden rounded-full accent-pv-accent"
        />
      </div>
    );
  }
  if (!failure) return null;
  const message =
    photoCopy && failure === 'uploadInvalid'
      ? photoCopy.invalid
      : photoCopy && failure === 'uploadTooLarge'
        ? photoCopy.tooLarge
        : ui[failure];
  return (
    <ProviderNotice
      tone="danger"
      className="[&_button]:min-h-11!"
      title={message}
      data-testid="verification-error"
      actionTestId={photoCopy ? 'identity-retry' : 'verification-retry'}
      actionLabel={ui.retry}
      onAction={disabled ? undefined : retry}
    />
  );
}
