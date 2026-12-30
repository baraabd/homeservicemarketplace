import { watchClientAction } from '../../../../lib/technical/technical-handled';
import { publicMediaCrossOrigin } from '../../../../lib/media-url';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCw, Trash2, UserRound } from 'lucide-react';
import { ProviderButton, ProviderCard } from '../../provider-ui';
import { PhotoSourcePicker } from '../components/PhotoSourcePicker';

import {
  finalizeAvatar,
  keyFromUploadUrl,
  presignAvatar,
  putAvatarBytes,
  removeAvatar,
} from '../../../../lib/provider/provider-avatar-api';
import { ImageProcessingError, processAvatarImage } from './image-processing';
import { AVATAR_COPY, type Lang } from '../copy/basics-copy';

// Sprint 9B.17 — the avatar control.
//
// WHAT REPLACED WHAT
//
// The Sprint 8 wizard asked the provider to paste a URL into a text box. That
// asks someone to host an image somewhere else first, and it is why the field
// was almost always empty. This takes a photo, or a file, and does the rest.
//
// THE STATE THAT MATTERS
//
// `uploading` is not `saved`. The bytes reaching storage means only that: the
// server has not yet looked at them. Nothing here says the photo is set until
// FINALIZE returns, because finalize is where the object is read back, its
// size measured and its leading bytes checked. Reporting success at the end of
// the PUT would show a provider a photo the server may be about to refuse.

type UploadState =
  | { kind: 'idle' }
  | { kind: 'processing' }
  | { kind: 'uploading'; fraction: number }
  | { kind: 'finalizing' }
  | { kind: 'failed'; code: string; retry: () => void; localOnly?: boolean };

interface AvatarUploaderProps {
  /** The stored photo, from the server. Null when there is none. */
  imageUrl: string | null;
  /** The draft version, for the optimistic-concurrency contract. */
  version: number;
  lang: Lang;
  /** Called with the complete draft view returned by finalize/remove, so the
   *  caller can seed its cache rather than refetch. */
  onSaved: (view: unknown) => void;
  onDiscard?: () => void;
  disabled?: boolean;
  /**
   * Register the whole upload with the onboarding exit contract.
   *
   * Sprint 09B.29 Phase 4 — INJECTED, not reached for. This component is
   * rendered inside onboarding today and its own unit suite renders it bare;
   * a context lookup here would make it care where it is mounted, and would
   * add a third hook export to the coordinator module for one caller's
   * benefit. The screen that already holds the coordinator passes this in.
   *
   * Omitted outside onboarding, where there is no exit contract to join —
   * which is correct rather than a degraded mode.
   */
  trackWork?: (work: Promise<unknown>) => void;
}

export function AvatarUploader({
  imageUrl,
  version,
  lang,
  onSaved,
  onDiscard,
  disabled = false,
  trackWork,
}: AvatarUploaderProps) {
  const copy = AVATAR_COPY[lang];
  const [state, setState] = useState<UploadState>({ kind: 'idle' });
  const [preview, setPreview] = useState<string | null>(null);
  const [turns, setTurns] = useState(0);
  // Whether a file was picked IN THIS SESSION. State rather than a read of
  // `original.current` during render: rotation re-processes the original, and a
  // stored photo has no original here to turn.
  const [hasPicked, setHasPicked] = useState(false);

  // The picked file is kept so ROTATE can re-process from the original rather
  // than re-encoding an already-encoded JPEG each time, which would visibly
  // degrade the photo after three presses.
  const original = useRef<File | null>(null);
  const abort = useRef<AbortController | null>(null);
  const previewRef = useRef<string | null>(null);

  // Retry has to call the very function that produced the failure, and a
  // callback cannot close over itself. These refs hold the latest version, so
  // the retry button reaches it without the declaration referring to itself.
  const runRef = useRef<((file: File, turns: number) => void) | null>(null);
  const removeRef = useRef<(() => void) | null>(null);

  // Sprint 09B.29 Phase 4 — THE VERSION IS READ WHEN THE WRITE HAPPENS.
  //
  // `finalizeAvatar` and `removeAvatar` both go through
  // `patchStep('IDENTITY', …)`, under the same optimistic lock as every text
  // field. Reading `version` out of the closure meant presenting the value as
  // it was when the file was PICKED — seconds, and one whole upload, earlier.
  //
  // A provider who carries on typing their name while the photo uploads moves
  // the draft 3 -> 4 underneath it. Finalize then presented 3, the server
  // answered 409, and bytes already sitting in object storage were never
  // attached to anything: an upload bar that filled to the end and then
  // reported failure.
  //
  // A ref rather than a dependency because the in-flight invocation of `run`
  // cannot be re-created mid-upload; it has to be able to READ forward.
  const versionRef = useRef(version);
  useEffect(() => {
    versionRef.current = version;
  }, [version]);

  /**
   * Register the WHOLE operation, not the byte transfer.
   *
   * The promise handed over covers process → presign → PUT → finalize →
   * `onSaved` (which seeds the authoritative view and version). Registering
   * only the PUT would release navigation in the window between the bytes
   * landing and the server attaching them, which is exactly the window that
   * strands an object in storage.
   */
  const track = useCallback(
    <T,>(work: Promise<T>): void => {
      trackWork?.(work);
      // The chain ENDS here, always.
      //
      // `run` rethrows so the coordinator can tell a failed upload from a
      // finished one, and the component has already put that failure on screen
      // with its own retry. Nothing further is owed to this promise — but a
      // rejection with no handler is an unhandled rejection, which is a crash
      // under strict runtimes and a noisy warning everywhere else. Outside
      // onboarding there is no coordinator at all, so this is the only
      // handler there is.
      void work.catch(() => {});
    },
    [trackWork],
  );

  const setPreviewUrl = useCallback((url: string | null) => {
    // Object URLs are a leak if they are not revoked, and this component can
    // create one per rotation.
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreview(url);
  }, []);

  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      abort.current?.abort();
    },
    [],
  );

  const run = useCallback(
    async (file: File, quarterTurns: number) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      const report = watchClientAction('avatar_upload');
      let finalizeStarted = false;

      try {
        setState({ kind: 'processing' });
        const processed = await processAvatarImage(file, { rotateQuarterTurns: quarterTurns });
        if (controller.signal.aborted) {
          URL.revokeObjectURL(processed.previewUrl);
          return;
        }
        setPreviewUrl(processed.previewUrl);

        setState({ kind: 'uploading', fraction: 0 });
        const presigned = await presignAvatar({
          contentType: processed.contentType,
          sizeBytes: processed.blob.size,
          filename: file.name,
        });

        if (controller.signal.aborted) return;
        await putAvatarBytes(processed.blob, presigned.uploadUrl, {
          signal: controller.signal,
          onProgress: (fraction) => setState({ kind: 'uploading', fraction }),
        });

        if (controller.signal.aborted) return;
        // The bytes are stored. They are not yet a photo.
        setState({ kind: 'finalizing' });
        finalizeStarted = true;
        const view = await finalizeAvatar({
          key: keyFromUploadUrl(presigned.uploadUrl),
          version: versionRef.current,
        });

        if (controller.signal.aborted) return;
        onSaved(view);
        setState({ kind: 'idle' });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (!(err instanceof ImageProcessingError) || err.code === 'ENCODE_FAILED') report(err);
        const response = (
          err as {
            response?: { status?: number; data?: { error?: { details?: { reason?: string } } } };
          }
        )?.response;
        const code =
          err instanceof ImageProcessingError
            ? err.code
            : response?.status === 503
              ? 'UPLOAD_UNAVAILABLE'
              : (response?.data?.error?.details?.reason ?? 'UPLOAD_FAILED');
        setState({
          kind: 'failed',
          code,
          localOnly: !finalizeStarted,
          // Retry re-runs the WHOLE pipeline from the original file, because a
          // presigned URL expires and a half-finished upload is not resumable.
          retry: () => runRef.current?.(file, quarterTurns),
        });
        // Sprint 09B.29 Phase 4 — AND TELL THE EXIT CONTRACT.
        //
        // Swallowing this here is what let a failed upload look like a
        // completed one to `trackExternalWork`: the promise resolved, the
        // coordinator counted the work done, and the provider was released
        // into a navigation that discarded the photo without ever saying so.
        //
        // The rethrow is consumed by `track` below, which is the only caller;
        // it never reaches an unhandled rejection.
        throw err;
      }
    },
    // `version` is deliberately NOT a dependency: it is read through
    // `versionRef` at write time, and re-creating this callback mid-upload
    // would not help the invocation already running.
    [onSaved, setPreviewUrl],
  );

  // Kept current so the retry closures above reach the latest callbacks.
  useEffect(() => {
    // Retry is a fresh full operation, so it is tracked like any other.
    runRef.current = (file, quarterTurns) => track(run(file, quarterTurns));
  }, [run, track]);

  const onPick = useCallback(
    (file: File) => {
      original.current = file;
      setHasPicked(true);
      setTurns(0);
      track(run(file, 0));
    },
    [run, track],
  );

  const onRotate = useCallback(() => {
    const file = original.current;
    if (!file) return;
    const next = (turns + 1) % 4;
    setTurns(next);
    track(run(file, next));
  }, [run, track, turns]);

  const onRemove = useCallback(async () => {
    const report = watchClientAction();
    try {
      setState({ kind: 'finalizing' });
      const view = await removeAvatar(versionRef.current);
      original.current = null;
      setHasPicked(false);
      setTurns(0);
      setPreviewUrl(null);
      onSaved(view);
      setState({ kind: 'idle' });
    } catch (error) {
      report(error);
      setState({ kind: 'failed', code: 'REMOVE_FAILED', retry: () => removeRef.current?.() });
      throw error;
    }
  }, [onSaved, setPreviewUrl]);

  useEffect(() => {
    removeRef.current = () => track(onRemove());
  }, [onRemove, track]);

  const busy =
    state.kind === 'processing' || state.kind === 'uploading' || state.kind === 'finalizing';
  const shown = preview ?? imageUrl;
  const hasPhoto = Boolean(shown);
  const unsavedPreview = state.kind === 'failed' && state.localOnly;

  // Before finalize, the server still owns the previous photo. Discard only
  // this selection and its own exit blocker, leaving identity work intact.
  const discardPreview = () => {
    original.current = null;
    setHasPicked(false);
    setTurns(0);
    setPreviewUrl(null);
    setState({ kind: 'idle' });
    onDiscard?.();
  };

  return (
    <ProviderCard
      className="flex min-w-0 flex-col gap-3 p-3"
      data-testid="avatar-uploader"
      data-review-field="profileImageUrl"
    >
      <div className="flex items-center gap-3">
        <div
          className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-full bg-pv-accent-subtle text-pv-accent-hover"
          data-testid={hasPhoto ? 'avatar-preview' : 'avatar-empty-prompt'}
        >
          {shown ? (
            <img
              src={shown}
              crossOrigin={publicMediaCrossOrigin(shown)}
              alt={copy.previewAlt}
              className="size-full object-cover"
              data-testid="avatar-preview-image"
            />
          ) : (
            <UserRound size={28} aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0">
          <h2 className="text-pv-body font-bold text-pv-text">{copy.title}</h2>
          <p className="mt-1 text-pv-help leading-pv-help text-pv-muted">{copy.hint}</p>
        </div>
      </div>
      <PhotoSourcePicker
        purpose="avatar"
        lang={lang}
        label={copy.title}
        replacing={hasPhoto}
        disabled={disabled || busy}
        onPick={onPick}
      />
      {hasPhoto ? (
        <div className="flex flex-wrap justify-evenly gap-2">
          {hasPicked ? (
            <ProviderButton
              shape="onboarding"
              tone="ghost"
              data-testid="avatar-rotate"
              onClick={onRotate}
              disabled={disabled || busy}
            >
              <RotateCw size={16} aria-hidden="true" />
              {copy.rotate}
            </ProviderButton>
          ) : null}
          <ProviderButton
            shape="onboarding"
            tone="ghost"
            className="text-pv-danger"
            data-testid="avatar-remove"
            onClick={unsavedPreview ? discardPreview : () => track(onRemove())}
            disabled={disabled || busy}
          >
            <Trash2 size={16} aria-hidden="true" />
            {unsavedPreview ? copy.discard : copy.remove}
          </ProviderButton>
        </div>
      ) : null}
      {/* The live region stays in the DOM at all times — an `aria-live` region
          inserted at the same moment as its content is announced unreliably —
          but while it is IDLE it is taken out of flow rather than left as an
          empty box. A zero-height flex item still earns the column's 12px gap,
          which pushed every field on the screen down by that much. `sr-only`
          is absolutely positioned, so it is not a flex item at all, and it is
          still readable by assistive technology. */}
      <div
        role="status"
        aria-live="polite"
        data-testid="avatar-status"
        className={state.kind === 'idle' ? 'sr-only' : undefined}
      >
        {state.kind === 'processing' ? (
          <StatusLine text={copy.processing} />
        ) : state.kind === 'uploading' ? (
          <div className="flex flex-col gap-1">
            <StatusLine text={copy.uploading} />
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-pv-surface-sunken"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(state.fraction * 100)}
              aria-label={copy.uploading}
            >
              <div
                className="h-full rounded-full bg-pv-accent motion-safe:transition-[width] duration-150"
                style={{ width: `${Math.round(state.fraction * 100)}%` }}
                data-testid="avatar-progress-bar"
              />
            </div>
          </div>
        ) : state.kind === 'finalizing' ? (
          // A distinct message, because this is the wait the provider cannot
          // otherwise account for: the bytes are sent, and the server is
          // deciding whether they are usable.
          <StatusLine text={copy.checking} />
        ) : state.kind === 'failed' ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words text-pv-help text-pv-danger">
              {copy.failure[state.code] ?? copy.failure.UPLOAD_FAILED}
            </span>
            <ProviderButton
              shape="onboarding"
              tone="ghost"
              disabled={disabled}
              onClick={state.retry}
              data-testid="avatar-retry"
            >
              {copy.retry}
            </ProviderButton>
          </div>
        ) : null}
      </div>
    </ProviderCard>
  );
}

function StatusLine({ text }: { text: string }) {
  return <span className="break-words text-pv-help text-pv-muted">{text}</span>;
}
