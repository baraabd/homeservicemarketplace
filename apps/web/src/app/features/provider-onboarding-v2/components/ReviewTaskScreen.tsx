import { DeferredStepsNotice } from './TechnicalStepRecovery';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Send, ShieldCheck } from 'lucide-react';
import type {
  ProviderOnboardingDraftView,
  ProviderOnboardingReview,
  ReviewGroup,
} from '@homeservicemarketplace/contracts';

import {
  useAcceptTerms,
  useOnboardingReview,
  useSubmitApplication,
} from '../../../hooks/provider/useProviderOnboardingReview';
import { useOnboardingDraft } from '../../../hooks/provider/useProviderOnboarding';
import { useProviderProfile } from '../../../hooks/provider/useProviderProfile';
import { ProviderCard, ProviderNotice } from '../../provider-ui';
import { REVIEW_COPY, blockerLine, type Lang, type ReviewCopy } from '../copy/review-copy';
import {
  currentIdentityDocument,
  useVerificationCase,
} from '../../provider-verification/useVerificationCase';
import { ReviewApplication } from './ReviewApplication';
import { OnboardingAlert } from './OnboardingAlert';
import { OnboardingTimeline, type OnboardingTimelineStep } from './OnboardingTimeline';

// The same saved application is available from the review and the final consent step.
// The server owns readiness, lifecycle, accepted terms, and the draft version.
export type ReviewPart = 'review' | 'terms' | 'submitted';

/**
 * A primary action the CHROME draws but the body owns.
 *
 * The consent screen's action is a server command with preconditions the chrome
 * cannot see — `canSubmit`, the consent version, a readiness refetch that runs
 * first. The chrome cannot synthesise it, and a button up there that merely
 * looked like it submitted would be the worst kind of parity: right in a
 * screenshot, inert in use. So the body publishes it upward and the chrome
 * renders it in the approved position.
 */
export interface TaskPrimaryCommand {
  /**
   * `null` means "the words are the chrome's".
   *
   * The approved consent screen's action reads "Submit for review", which lives
   * in the chrome copy beside every other screen's primary. The body supplies a
   * label only for the state the chrome has no word for — the one in flight.
   */
  label: string | null;
  testId: string;
  disabled: boolean;
  pending: boolean;
  run: () => void;
}

interface ReviewTaskProps {
  lang: Lang;
  /** Which of the three approved screens. Resolved from the URL and the
   *  lifecycle by `taskScreenKeyFor`, so the chrome and the body cannot
   *  disagree about which one they are drawing. */
  part: ReviewPart;
  onPrimaryCommand?: (command: TaskPrimaryCommand | null) => void;
  onReadyChange?: (ready: boolean) => void;
}

// ─── Container ──────────────────────────────────────────────────────────────

export function ReviewTask({ lang, part, onPrimaryCommand, onReadyChange }: ReviewTaskProps) {
  const copy = REVIEW_COPY[lang];
  const navigate = useNavigate();
  const query = useOnboardingReview(lang);
  const draft = useOnboardingDraft();
  const accept = useAcceptTerms();
  const submit = useSubmitApplication();
  const identity = useVerificationCase();
  const document = currentIdentityDocument(identity.verificationCase);
  const identityDocumentId =
    identity.verificationCase?.state === 'DRAFT' &&
    document &&
    ['CLEAN', 'PENDING', 'SCAN_FAILED'].includes(document.scanState)
      ? document.id
      : undefined;
  const waitingForIdentity = identity.loading || (identity.canReadCase && identity.failed);
  const [conflict, setConflict] = useState(false);
  const [operationError, setOperationError] = useState<'consent' | 'submit' | null>(null);
  const [acceptingTerms, setAcceptingTerms] = useState(false);
  const accepting = useRef(false);

  const review = query.data;
  const preview = draft.data;
  const previewAvailable =
    Boolean(preview?.data) && typeof preview?.version === 'number' && !draft.isError;
  const reviewReady =
    Boolean(review) && !query.isPending && !query.isError && previewAvailable && !draft.isFetching;
  useEffect(() => {
    onReadyChange?.(reviewReady);
    return () => onReadyChange?.(false);
  }, [onReadyChange, reviewReady]);

  const onAcceptTerms = async () => {
    if (!review || accepting.current) return;
    accepting.current = true;
    setAcceptingTerms(true);
    setConflict(false);
    setOperationError(null);
    const displayedVersion = review.terms.version;
    try {
      // Another save/tab may have advanced the draft. Re-read its token, but
      // never accept a new terms document the provider has not seen yet.
      const fresh = await query.refetch();
      if (fresh.isError || !fresh.data) return;
      if (fresh.data.terms.version !== displayedVersion) {
        setConflict(true);
        return;
      }
      if (fresh.data.terms.accepted) return;
      await accept.mutateAsync({
        draftVersion: fresh.data.draftVersion,
        termsVersion: displayedVersion,
      });
    } catch (err) {
      setConflict(isConflict(err));
      if (!isConflict(err)) setOperationError('consent');
      // A rejected/stale write must not leave the checkbox retrying the same
      // version forever. The refreshed terms still require an explicit tick.
      await query.refetch();
    } finally {
      accepting.current = false;
      setAcceptingTerms(false);
    }
  };

  /**
   * One submission at a time, decided without waiting for a render.
   *
   * The button's `disabled` cannot close this window on its own: it is
   * published to the chrome from an effect, so it reflects `submitPending` one
   * render LATE, and two taps inside that gap both find an enabled control.
   * A ref is the only thing that answers "has one already started" at the
   * instant of the second tap, and filing two applications is not something the
   * server should have to de-duplicate for us.
   */
  const submitting = useRef(false);

  const onSubmit = async () => {
    if (
      submitting.current ||
      waitingForIdentity ||
      !reviewReady ||
      !preview?.editable ||
      !review?.canSubmit
    )
      return;
    submitting.current = true;
    setConflict(false);
    setOperationError(null);

    // REFRESH READINESS FIRST, and submit against what comes back.
    //
    // The review on screen may be seconds or minutes old — another tab could
    // have edited the draft, or an operator could have published new terms.
    // Submitting the version we rendered would hand the server a token it has
    // to reject, and the provider would see a 409 they did nothing to cause.
    const release = () => {
      submitting.current = false;
    };

    let fresh;
    try {
      fresh = await query.refetch();
    } catch {
      release();
      return;
    }

    const current = fresh.data;
    // Refetch retains cached data on failure unless throwOnError is enabled.
    // The retained verdict cannot satisfy this required readiness check.
    if (fresh.isError || !current || !current.canSubmit) {
      release();
      return;
    }

    // A provider may have edited the application in another tab. Never submit
    // answers or terms that differed from the ones on the confirmation screen.
    if (
      current.draftVersion !== preview.version ||
      current.terms.version !== review.terms.version
    ) {
      setConflict(true);
      try {
        await draft.refetch();
      } finally {
        release();
      }
      return;
    }

    submit.mutate(
      { draftVersion: current.draftVersion, ...(identityDocumentId ? { identityDocumentId } : {}) },
      {
        // Released on BOTH outcomes. A failed submit the provider can retry is
        // the whole reason the conflict line exists, and a latch that never
        // reopened would leave them reading it beside a button that does
        // nothing.
        onError: async (err) => {
          // A market can close between the readiness GET and this command.
          // Re-read the server blocker so another click cannot repeat the same
          // refusal without explaining which task now needs attention.
          try {
            const status = (err as { response?: { status?: number } }).response?.status;
            if (status === 409 || status === 422) {
              await Promise.all([query.refetch(), draft.refetch()]);
              if (identityDocumentId && identity.canReadCase) await identity.caseQuery.refetch();
            }
          } finally {
            release();
            setConflict(isConflict(err));
            if (!isConflict(err)) setOperationError('submit');
          }
        },
        onSuccess: release,
      },
    );
  };

  const editable =
    review !== undefined &&
    preview?.editable === true &&
    review.lifecycleState !== 'SUBMITTED' &&
    review.lifecycleState !== 'DOCUMENTS_REQUIRED' &&
    review.lifecycleState !== 'ACCEPTED';

  // ── Publishing the consent screen's action ────────────────────────────────
  //
  // `run` goes through a ref so the effect can depend on the four PRIMITIVE
  // values that actually change what the button looks like. Depending on the
  // handler itself would re-publish on every render, and a setState in an
  // effect that runs every render is an infinite loop.
  const submitRef = useRef(onSubmit);
  // Synced in an effect rather than during render: a ref written while
  // rendering is not safe under concurrent React, which may start a render it
  // then throws away. By the time anything can CLICK the button, effects have
  // flushed and the ref holds the current handler.
  useEffect(() => {
    submitRef.current = onSubmit;
  });

  const submitPending = submit.isPending || query.isRefetching || acceptingTerms;
  const canSubmit = review?.canSubmit === true && !waitingForIdentity;
  const submitLabel = submitPending ? copy.submitting : null;
  const publish = part === 'terms' && review !== undefined ? onPrimaryCommand : undefined;

  useEffect(() => {
    if (!publish) return;
    publish({
      label: submitLabel,
      testId: 'review-submit',
      // A REAL disabled attribute, not a styled-off div: it leaves the tab
      // order and screen readers announce it as unavailable. The reason is
      // rendered on the screen below, so "unavailable" is never the only thing
      // the provider learns.
      disabled: !canSubmit || !editable || submitPending || !reviewReady,
      pending: submitPending,
      run: () => void submitRef.current(),
    });
    return () => publish(null);
  }, [publish, submitLabel, canSubmit, editable, submitPending, reviewReady]);

  if (query.isPending || (part !== 'submitted' && draft.isPending)) {
    return (
      <div className="flex justify-center py-10" role="status" aria-live="polite">
        <span className="sr-only">{copy.heading}</span>
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-pv-border border-t-pv-accent motion-reduce:animate-none" />
      </div>
    );
  }

  if (part === 'submitted' && review && !query.isError) {
    return <SubmittedConfirmation review={review} lang={lang} draft={preview} />;
  }

  if (query.isError || !review || !preview || !previewAvailable) {
    return (
      <div className="flex flex-col items-start gap-3" data-testid="review-load-failed">
        <p className="break-words text-pv-label text-pv-danger" role="alert">
          {copy.loadFailed}
        </p>
        <button
          type="button"
          onClick={() => void Promise.all([query.refetch(), draft.refetch()])}
          disabled={query.isFetching || draft.isFetching}
          data-testid="review-retry"
          className="min-h-11 rounded-pv-action border border-pv-accent px-3 text-pv-label font-bold text-pv-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
        >
          {copy.retry}
        </button>
      </div>
    );
  }

  if (part === 'terms') {
    return (
      <ConsentScreen
        identity={identity}
        review={review}
        draft={preview}
        lang={lang}
        copy={copy}
        editable={editable}
        conflict={conflict}
        operationError={operationError}
        acceptPending={accept.isPending || acceptingTerms}
        onAcceptTerms={() => void onAcceptTerms()}
        onCompleteNow={(taskId) => navigate(`/provider/onboarding/${taskId}`)}
      />
    );
  }

  return (
    <ReviewSummaryScreen
      identity={identity}
      review={review}
      draft={preview}
      copy={copy}
      lang={lang}
      editable={editable}
      onCompleteNow={(taskId) => navigate(`/provider/onboarding/${taskId}`)}
    />
  );
}

// ─── Screen 11: the summary ─────────────────────────────────────────────────

function ReviewSummaryScreen({
  identity,
  review,
  draft,
  copy,
  lang,
  editable,
  onCompleteNow,
}: {
  identity: ReturnType<typeof useVerificationCase>;
  review: ProviderOnboardingReview;
  draft: ProviderOnboardingDraftView;
  copy: ReviewCopy;
  lang: Lang;
  editable: boolean;
  onCompleteNow: (taskId: string) => void;
}) {
  const byKind = new Map(review.groups.map((g) => [g.kind, g]));

  return (
    <div className="grid min-w-0 gap-4" data-testid="review-screen">
      <DeferredStepsNotice
        steps={review.deferredSteps}
        lang={lang}
        onOpen={onCompleteNow}
        editable={editable}
      />
      <p className="break-words text-pv-body leading-pv-lead text-pv-muted">{copy.approvedLead}</p>
      <ReviewApplication
        identity={identity}
        draft={draft}
        lang={lang}
        editable={editable}
        onEdit={onCompleteNow}
      />

      <GroupNotices
        group={byKind.get('BLOCKING')}
        copy={copy}
        tone="blocked"
        editable={editable}
        onCompleteNow={onCompleteNow}
      />
      <GroupNotices
        group={byKind.get('OPTIONAL')}
        copy={copy}
        tone="todo"
        editable={editable}
        onCompleteNow={onCompleteNow}
      />
    </div>
  );
}

/** A server group, as notices. Renders nothing for a group the server omitted
 *  or sent empty, which is what the approved ready state produces. */
function GroupNotices({
  group,
  copy,
  tone,
  editable,
  onCompleteNow,
}: {
  group: ReviewGroup | undefined;
  copy: ReviewCopy;
  tone: 'blocked' | 'todo';
  editable: boolean;
  onCompleteNow: (taskId: string) => void;
}) {
  if (!group || group.items.length === 0) return null;
  const headingId = `review-group-${group.kind.toLowerCase()}`;

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-2">
      {/* The heading stays in the accessibility tree but off the screen: the
          approved design has no section titles here, and a provider reading a
          single amber card does not need "Needs your attention" written above
          it. A screen-reader user moving by landmark still gets the grouping. */}
      <h3 id={headingId} className="sr-only">
        {group.kind === 'BLOCKING' ? copy.groupBlocking : copy.groupOptional}
      </h3>
      <ul className="grid min-w-0 gap-2 p-0" data-testid={`review-group-${group.kind}`}>
        {group.items.map((item) => (
          <li key={item.id} className="min-w-0 list-none">
            <ProviderNotice
              tone={tone}
              title={
                group.kind === 'BLOCKING'
                  ? blockerLine(copy, item.field, item.code)
                  : copy.optionalPortfolioEmpty
              }
              actionLabel={item.taskId && editable ? copy.completeNow : undefined}
              onAction={
                item.taskId && editable ? () => onCompleteNow(item.taskId as string) : undefined
              }
              data-testid={
                group.kind === 'BLOCKING'
                  ? `review-blocking-${item.field ?? item.code}`
                  : `review-optional-${item.code}`
              }
              actionTestId={
                group.kind === 'BLOCKING'
                  ? `review-complete-now-${item.field ?? item.code}`
                  : `review-optional-link-${item.code}`
              }
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─── Screen 12: consent and submission ──────────────────────────────────────

function ConsentScreen({
  identity,
  review,
  draft,
  lang,
  copy,
  editable,
  conflict,
  operationError,
  acceptPending,
  onAcceptTerms,
  onCompleteNow,
}: {
  identity: ReturnType<typeof useVerificationCase>;
  review: ProviderOnboardingReview;
  draft: ProviderOnboardingDraftView;
  copy: ReviewCopy;
  lang: Lang;
  editable: boolean;
  conflict: boolean;
  operationError: 'consent' | 'submit' | null;
  acceptPending: boolean;
  onAcceptTerms: () => void;
  onCompleteNow: (taskId: string) => void;
}) {
  const accepted = review.terms.accepted;
  const versionId = 'terms-version-line';
  const blockedReason = review.canSubmit ? null : review.blockedReason;
  // The profile-ready alert still belongs on the consent-only screen. A
  // blocker routed to a collecting task replaces it with that task's action.
  // Read every server BLOCKING item: consent can be the first blocker while
  // another task, such as a withdrawn market, still needs correction.
  const taskBlocker = review.canSubmit
    ? null
    : [
        ...review.groups.flatMap((group) => (group.kind === 'BLOCKING' ? group.items : [])),
        ...(blockedReason ? [blockedReason] : []),
      ].find((item) => item.taskId && item.taskId !== 'REVIEW_SUBMISSION');
  const blockedTaskId = editable ? taskBlocker?.taskId : null;

  return (
    <div className="grid min-w-0 gap-3" data-testid="terms-section">
      <ReviewApplication
        identity={identity}
        compact
        draft={draft}
        lang={lang}
        editable={editable && !acceptPending}
        onEdit={onCompleteNow}
      />
      {/* `.hsm-alert-success`. It says what the provider has achieved AND what
          is still somebody else's — that moderation continues after submission
          — so "ready" cannot be read as "approved". */}
      {taskBlocker ? (
        <ProviderNotice
          tone="blocked"
          title={`${copy.blockedPrefix} ${blockerLine(copy, taskBlocker.field, taskBlocker.code)}`}
          actionLabel={blockedTaskId ? copy.completeNow : undefined}
          onAction={blockedTaskId ? () => onCompleteNow(blockedTaskId) : undefined}
          data-testid="review-blocked-reason"
          actionTestId={`review-complete-now-${taskBlocker.field ?? taskBlocker.code}`}
        />
      ) : (
        <OnboardingAlert
          tone="success"
          icon={ShieldCheck}
          title={copy.readyTitle}
          body={copy.readyBody}
          density="compact"
          data-testid="terms-ready"
        />
      )}

      {/* `.hsm-consent`: a real `<label>` wrapping a real checkbox, so the
          whole 358px row is the target and the sentence is the accessible name.
          The 20px box with the UA's own side margins is what the reference
          measures, which is why no reset is applied to it here. */}
      <label
        className="flex items-start gap-2.5 rounded-xl border border-pv-border bg-pv-surface p-3.5 text-pv-label leading-pv-help"
        data-testid="terms-consent"
      >
        <input
          type="checkbox"
          checked={accepted}
          // Controlled, and a transition the server has no command for is
          // simply not made: there is no "un-accept" endpoint, so unchecking
          // snaps back rather than pretending to revoke a recorded agreement.
          onChange={() => {
            if (!accepted) onAcceptTerms();
          }}
          disabled={!editable || acceptPending}
          aria-describedby={versionId}
          data-testid="terms-accept"
          data-review-field="consent"
          className="mt-0.5 h-5 w-5 accent-pv-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
          style={{ marginInlineStart: '4px', marginInlineEnd: '3px' }}
        />
        <span className="min-w-0">
          <strong className="break-words font-medium text-pv-text">{copy.consentLabel}</strong>
          <br />
          {/* The wording carries the SERVER's version. A version the client
              picked would let the screen display one document while the server
              recorded agreement to another. */}
          {/* `font-normal` explicitly: the base layer gives a `<label>` weight
              500 and everything inside it inherits that, so `.hsm-help`'s 400
              had to be asked for rather than assumed. */}
          <span
            id={versionId}
            className="break-words text-pv-help font-normal leading-pv-help text-pv-muted"
            data-testid={accepted ? 'terms-accepted' : 'terms-body'}
          >
            {copy.consentVersion(review.terms.version)}
          </span>
        </span>
      </label>

      {/* Announced, not drawn silently: a provider who agreed to v1 has not
          agreed to v2, and the screen has to say why the tick went away. */}
      {!accepted && review.terms.acceptedVersion !== null ? (
        <p
          className="break-words text-pv-help text-pv-blocked"
          data-testid="terms-stale"
          role="status"
          aria-live="polite"
        >
          {copy.termsStale}
        </p>
      ) : null}

      {/* `.hsm-panel`: what submitting costs. The reference puts it here rather
          than after the fact, which is the only place it can change a
          decision. */}
      <ProviderCard className="p-4" style={{ borderRadius: 14 }} data-testid="terms-after-submit">
        <h3
          className="break-words text-pv-input text-pv-text"
          style={{ marginBottom: 5, fontWeight: 500, lineHeight: 1.25 }}
        >
          {copy.afterSubmitTitle}
        </h3>
        <p className="break-words text-pv-label leading-pv-panel text-pv-muted">
          {copy.afterSubmitBody}
        </p>
      </ProviderCard>

      {/* A draft-version conflict asks the provider to reread the application. */}
      {conflict ? (
        <p
          className="break-words text-pv-help text-pv-danger"
          data-testid="review-conflict"
          role="alert"
        >
          {copy.conflict}
        </p>
      ) : null}

      {operationError ? (
        <p
          className="break-words text-pv-help text-pv-danger"
          data-testid="review-operation-error"
          role="alert"
        >
          {operationError === 'consent' ? copy.consentFailed : copy.submitFailed}
        </p>
      ) : null}

      {blockedReason && !taskBlocker ? (
        <p
          className="break-words text-pv-help text-pv-blocked"
          data-testid="review-blocked-reason"
          role="status"
          aria-live="polite"
        >
          <span className="font-bold">{copy.blockedPrefix} </span>
          {blockerLine(copy, blockedReason.field, blockedReason.code)}
        </p>
      ) : null}
    </div>
  );
}

// ─── Screen 13: the confirmation ────────────────────────────────────────────

function SubmittedConfirmation({
  review,
  lang,
  draft,
}: {
  review: ProviderOnboardingReview;
  lang: Lang;
  draft?: ProviderOnboardingDraftView;
}) {
  const copy = REVIEW_COPY[lang];
  const profile = useProviderProfile();

  // The SERVER's record of when it was handed in, in the provider's own zone.
  // Formatted here rather than sent as prose, and omitted entirely when the
  // server has not told us — a fabricated time under "Submitted" would be the
  // one line on this screen a provider might quote back to us.
  const submittedAt = profile.data?.profile.submittedForReviewAt ?? null;
  const zone = draft?.data?.timezone ?? draft?.data?.resolvedTimezone?.resolved ?? undefined;
  const when = submittedAt ? describeSubmission(submittedAt, zone, lang, copy) : null;

  const steps: OnboardingTimelineStep[] = [
    { id: 'submitted', title: copy.stepSubmitted, detail: when, tone: 'done' },
    {
      id: 'under-review',
      title: copy.stepUnderReview,
      detail: copy.stepUnderReviewNow,
      tone: 'current',
    },
    {
      id: 'activation',
      title: copy.stepActivation,
      // No visible detail in the reference; the hollow ring is the statement.
      srDetail: copy.stepActivationDetail,
      tone: 'pending',
    },
  ];

  return (
    // `.hsm-center`: `align-content: center` in a box whose height the shell
    // resolves, with the reference's own 28px top gutter and a 16px column gap.
    // 31px at the bottom rather than the reference's 110px — its sticky bar is
    // absolutely positioned and overlaps this area, ours is a flex sibling and
    // does not. Both arrive at the same 638px centring box.
    <div
      className="grid flex-1 text-center"
      style={{ alignContent: 'center', gap: 16, padding: '28px 20px 31px' }}
      data-testid="review-submitted"
      role="status"
      aria-live="polite"
    >
      {/* `.hsm-center-icon`: 72px, radius 24, on the soft accent with the STRONG
          accent as its foreground. `margin: auto` rather than centring the grid,
          because the reference stretches every other child to the full column
          and centres only this one. */}
      <span
        className="flex items-center justify-center bg-pv-accent-subtle text-pv-accent-hover"
        style={{ width: '72px', height: '72px', borderRadius: 24, margin: 'auto' }}
        aria-hidden="true"
        data-testid="submitted-icon"
      >
        <Send size={16} strokeWidth={1.8} />
      </span>

      {/* `<h2>`, not the reference's `<h1>`: the shell's header already owns the
          page's h1, and skipping a level to match a tag name would break the
          heading order for no visual difference. Weight 500 — `.hsm-center h1`
          declares none and takes the prototype wrapper's medium. */}
      <h2
        className="break-words text-pv-hero text-pv-text"
        style={{ fontWeight: 500, lineHeight: 1.4 }}
      >
        {copy.sentHeading}
      </h2>

      {/* No width cap. The reference paragraph is the full column, and a
          `max-w-[46ch]` here broke its lines earlier than the reference does. */}
      <p className="break-words text-pv-body text-pv-muted" style={{ lineHeight: 1.8 }}>
        {copy.sentLead}
      </p>

      {/* Where the application actually is. The old surface said "submitted"
          and stopped, which left the provider to guess whether anything else
          was expected of them. */}
      <OnboardingTimeline steps={steps} data-testid="submitted-timeline" />

      {/* Said once, for a screen reader, when the server has told us the
          application can be pulled back. There is no control for it on the
          approved screen — withdrawal lives on the status centre — so this
          does not offer one. */}
      {review.canWithdraw ? <span className="sr-only">{copy.afterSubmitBody}</span> : null}
    </div>
  );
}

/**
 * "Today • 12:43", or a date when it was not today.
 *
 * In the PROVIDER's timezone, not the browser's: a provider in Aleppo who
 * submitted at lunchtime should not read a morning time because their phone is
 * reporting UTC. "Today" is only said when it is genuinely today in that same
 * zone, so the two halves of the sentence cannot disagree.
 */
function describeSubmission(
  iso: string,
  zone: string | undefined,
  lang: Lang,
  copy: ReviewCopy,
): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;

  const locale = lang === 'ar' ? 'ar-EG' : 'en-GB';
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: zone,
  }).format(at);

  const day = (value: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: zone,
    }).format(value);

  if (day(at) === day(new Date())) return copy.submittedAt(time);

  const date = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: zone,
  }).format(at);
  return `${date} • ${time}`;
}

/** A 409 means the draft moved under us and needs rereading. */
function isConflict(err: unknown): boolean {
  const status = (err as { response?: { status?: number } } | null)?.response?.status;
  return status === 409;
}
