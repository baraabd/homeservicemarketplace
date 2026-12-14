import { AlertTriangle, CloudOff, RefreshCw } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { EXIT_COPY, type Lang } from '../copy/exit-copy';
import { isRetryable, isUploadFailure, type ExitState } from '../autosave/useOnboardingExit';

// A shared, accessible 44px action target; avoid repeating style objects in every button.
const ACTION_STYLE = { fontSize: '13px', fontWeight: 600, minHeight: '44px' } as const;

// Sprint 9B.28 — why the provider is still on this screen.
//
// docs/sprint-09b28/PROVIDER_ONBOARDING_PERSISTENCE_MOBILE_FIRST.md
//
// A blocked exit is the ONE moment where the app refuses something the
// provider explicitly asked for. Refusing silently — which is the failure mode
// a naive `await flush(); navigate()` produces when the flush rejects — reads
// as a broken button. So this states the reason, says the work is still held,
// and offers the action that actually resolves the case in hand.
//
// `assertive`, not `polite`. Every other status on these screens is polite
// because it narrates background work; this one interrupts a navigation the
// provider is waiting on, and a screen-reader user who has already moved on
// would otherwise never learn the exit did not happen.

interface ExitBlockedNoticeProps {
  state: ExitState;
  lang: Lang;
  onRetry: () => void;
  onDismiss: () => void;
  /** Leave without the failed upload. Sprint 09B.29 Phase 4. */
  onDiscard: () => void;
  onLeaveWithoutSaving: () => void;
}

export function ExitBlockedNotice({
  state,
  lang,
  onRetry,
  onDismiss,
  onDiscard,
  onLeaveWithoutSaving,
}: ExitBlockedNoticeProps) {
  const copy = EXIT_COPY[lang];
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The sign-out action stays visible even when the form is scrolled down.
    if (state.kind === 'blocked' && state.signOut) notice.current?.focus();
  }, [state]);
  if (state.kind !== 'blocked') return null;

  const { result } = state;
  const conflict = result.reason === 'conflict';
  const offline = result.reason === 'offline';
  const uploadFailed = isUploadFailure(result);
  const StatusIcon = offline ? CloudOff : AlertTriangle;

  const body = uploadFailed
    ? copy.blockedUpload
    : conflict
      ? copy.blockedConflict
      : offline
        ? copy.blockedOffline
        : result.reason === 'not-loaded'
          ? copy.blockedNotLoaded
          : copy.blockedError;

  return (
    <div
      ref={notice}
      tabIndex={-1}
      role="alert"
      aria-live="assertive"
      data-testid="onboarding-exit-blocked"
      data-reason={result.reason ?? 'error'}
      className="flex flex-col gap-2 rounded-2xl border p-3 border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950"
    >
      <div className="flex items-start gap-2">
        {/* Icon AND text carry the state — colour alone fails a monochrome
            screenshot and a colour-blind reader, and this is the message that
            must not be missed. */}
        <StatusIcon size={16} className="mt-0.5 flex-shrink-0 text-amber-700" aria-hidden="true" />
        <div className="min-w-0">
          <p
            className="break-words text-amber-900 dark:text-amber-100"
            style={{ fontSize: '13px', fontWeight: 700 }}
          >
            {copy.blockedTitle}
          </p>
          <p
            className="break-words text-amber-800 dark:text-amber-200"
            style={{ fontSize: '13px' }}
          >
            {body}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {conflict ? (
          // Reload, never "save anyway". Forcing the write past a 409 would
          // overwrite whatever the other tab wrote, unseen.
          <button
            type="button"
            onClick={() => window.location.reload()}
            data-testid="onboarding-exit-reload"
            className="flex items-center gap-1 rounded-xl bg-amber-700 px-3 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            style={ACTION_STYLE}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {copy.reload}
          </button>
        ) : null}

        {isRetryable(result) ? (
          <button
            type="button"
            onClick={onRetry}
            data-testid="onboarding-exit-retry"
            className="rounded-xl bg-amber-700 px-3 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            style={ACTION_STYLE}
          >
            {copy.retry}
          </button>
        ) : null}

        {uploadFailed ? (
          // Leaving WITHOUT the photo, and named for what it gives up.
          //
          // Retrying is not offered here: the exit cannot re-run an upload,
          // only the uploader can, and it still has the file and its own retry
          // control on the screen behind this notice. Offering a Retry that
          // re-ran the flush would look like it was re-trying the photo and
          // would resolve nothing.
          //
          // This is also the ONLY thing that clears the failure, so pressing
          // Close a second time cannot become the discard by accident.
          <button
            type="button"
            onClick={onDiscard}
            data-testid="onboarding-exit-discard"
            className="rounded-xl bg-amber-700 px-3 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            style={ACTION_STYLE}
          >
            {state.signOut ? copy.signOutWithoutPhoto : copy.discardUpload}
          </button>
        ) : null}

        {!uploadFailed ? (
          <button
            type="button"
            onClick={onLeaveWithoutSaving}
            data-testid="onboarding-exit-leave-unsaved"
            className="rounded-xl border border-amber-700 px-3 text-amber-900 dark:text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            style={ACTION_STYLE}
          >
            {state.signOut ? copy.signOutUnsaved : copy.leaveWithoutSaving}
          </button>
        ) : null}

        <button
          type="button"
          onClick={onDismiss}
          data-testid="onboarding-exit-stay"
          className="rounded-xl px-3 text-amber-900 underline dark:text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          style={ACTION_STYLE}
        >
          {copy.stay}
        </button>
      </div>
    </div>
  );
}
