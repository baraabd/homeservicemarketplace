import { ProviderAssistance } from '../../tracking/ProviderAssistance';
import {
  DeferredStepsNotice,
  RetryDeferredDraft,
  TechnicalStepRecovery,
} from './TechnicalStepRecovery';
import { lazy, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import { Button } from '../../../components/ds/Button';
import { AsyncBoundary } from '../../../AsyncBoundary';
import { ProviderButton, ProviderSkeleton, ProviderStickyActionRow } from '../../provider-ui';
import { AutosaveStatus } from './AutosaveStatus';
import {
  useOnboardingAutosave,
  useOnboardingStepAutosave,
} from '../autosave/ProviderOnboardingAutosaveProvider';
import { mergeAutosaveStatus } from '../autosave-status';
import { useOnboardingDraft } from '../../../hooks/provider/useProviderOnboarding';
import { TASK_CHROME_COPY, TASK_SCREEN_ROUTES, taskScreenKeyFor } from '../copy/task-chrome-copy';
import { useLang } from '../../../i18n/LanguageContext';
import { useProviderOnboardingHub } from '../../../hooks/provider/useProviderOnboardingHub';
import { deriveHubView, isTaskActionable } from '../hub-view-state';
import { SCREEN_COPY, statusExplanation, taskCopy, type Lang } from '../copy/onboarding-hub-copy';
import { OnboardingShell } from './OnboardingShell';
import { ReviewFeedback } from './ReviewFeedback';
import { ExitBlockedNotice } from './ExitBlockedNotice';
import { useOnboardingExit } from '../autosave/useOnboardingExit';
import { EXIT_COPY } from '../copy/exit-copy';
import { ServicesTask } from './ServicesTaskScreen';
import { ServiceAreaTask } from './ServiceAreaTaskScreen';
import type { PublicProfilePart } from './PublicProfileTaskScreen';
import type { ReviewPart, TaskPrimaryCommand } from './ReviewTaskScreen';
import { useReviewCorrectionFocus } from '../useReviewCorrectionFocus';

// Defer the weekly schedule editor until the provider opens working hours.
const AvailabilityTask = lazy(() =>
  import('./AvailabilityTaskScreen').then((module) => ({ default: module.AvailabilityTask })),
);

// The photo pipeline and phone-country editor are needed only on the basic
// details route. Load that task on demand while keeping the shell and autosave
// coordinator mounted for navigation and recovery.
const BasicsTask = lazy(() =>
  import('./BasicsTaskScreen').then((module) => ({ default: module.BasicsTask })),
);

// Keep portfolio uploads, image editing and the live preview out of the hub
// and earlier steps. Both halves of this task reuse the same loaded module.
const PublicProfileTask = lazy(() =>
  import('./PublicProfileTaskScreen').then((module) => ({ default: module.PublicProfileTask })),
);

// Review reads the private case and portfolio. Keep this bundle off the hub
// and earlier routes. All three review states share the same loaded component.
const ReviewTask = lazy(() =>
  import('./ReviewTaskScreen').then((module) => ({ default: module.ReviewTask })),
);

// Sprint 9B.16 — the per-task route.
//
// This is what makes the hub RESUMABLE. The task the provider opened is in the
// URL, so a reload returns to it, and a session that expired mid-task comes
// back to it after login (RequireAuth carries the full path through as
// `returnTo`). Tab state in a component could do neither.
//
// It is deliberately thin. The task FORMS are not part of this release, and
// the honest thing for the screen to do is say so rather than render an input
// that saves nowhere. What it does own is the ACCESS DECISION, and that comes
// from the server like everything else: a task the hub reports as blocked or
// waiting cannot be entered by typing its id into the address bar.

const TASK_COPY_BY_LANG = {
  en: {
    pending: 'This step is not available in this preview yet.',
    back: 'Back to tasks',
    missing: 'We could not find that task',
    missingBody: 'It may have been renamed or it is not part of your application.',
    loadingAvailability: 'Loading working hours…',
    loadingBasics: 'Loading your details…',
    loadingReview: 'Loading your application…',
    loadingProfile: 'Loading your profile and work photos…',
  },
  ar: {
    pending: 'هذه الخطوة غير متاحة بعد في هذه النسخة.',
    back: 'العودة إلى المهام',
    missing: 'تعذّر العثور على هذه المهمة',
    missingBody: 'ربما تم تغيير اسمها أو أنها ليست جزءاً من طلبك.',
    loadingAvailability: 'جارٍ تحميل ساعات العمل…',
    loadingBasics: 'جارٍ تحميل بياناتك…',
    loadingReview: 'جارٍ تحميل طلبك…',
    loadingProfile: 'جارٍ تحميل ملفك وصور أعمالك…',
  },
} as const;

export function OnboardingTaskScreen() {
  const { lang: rawLang } = useLang();
  const lang = (rawLang === 'ar' ? 'ar' : 'en') as Lang;
  const { taskId } = useParams<{ taskId: string }>();

  // Sprint 9B.28 — the ONLY way out of a task.
  //
  // This used to be `() => navigate('/provider/onboarding')`, wired to both
  // the header Close and the footer button. It is synchronous, so an edit
  // resting in the autosave debounce — every edit made in the second before
  // the tap — died with the component that owned the timer. `exit()` drains
  // the whole draft first and stays put if the drain fails.
  const exit = useOnboardingExit();

  const query = useProviderOnboardingHub();
  const errorStatus = query.error?.response?.status ?? null;
  const view = deriveHubView({ isFetched: query.isFetched, data: query.data, errorStatus });

  // Sprint 09B.29 Phase 5A — which APPROVED SCREEN is showing.
  //
  // Derived from the URL rather than from component state, so a reload returns
  // to the half the provider was on and the back button steps between the two
  // halves of a two-screen task. Computed from the route PARAM, not from the
  // resolved task, because it feeds a hook and hooks cannot wait for a fetch.
  const location = useLocation();
  const navigate = useNavigate();

  // The server's own `lastSavedAt`, for the bar's resting state, and its
  // lifecycle, for which of the review task's three screens is showing. The
  // same query key every task body already reads, so this shares their cache
  // entry rather than issuing a second request for the same draft.
  const draft = useOnboardingDraft();
  const correctionRoot = useReviewCorrectionFocus({
    taskId,
    search: location.search,
    navigationKey: location.key,
    enabled: draft.data?.editable === true,
  });

  // One resolution of "which approved screen", from the URL and — for the
  // review task alone — the application's own state. Doing it here rather than
  // inside the body is what stops the header saying "Consent and submit" over a
  // confirmation, or offering a Submit on an application already in.
  const screenKey = taskId
    ? taskScreenKeyFor(taskId, location.hash, draft.data?.state ?? null)
    : null;
  const screenRoute = screenKey ? TASK_SCREEN_ROUTES[screenKey] : null;
  const chrome = screenKey ? TASK_CHROME_COPY[lang][screenKey] : null;

  // The save line the approved sticky bar carries. `REVIEW` collects nothing
  // of its own, so it is the harmless default for a screen with no step.
  const chromeAutosave = useOnboardingStepAutosave(screenRoute?.step ?? 'REVIEW');
  const { uploadStatus, pendingStep, failureOf, acceptDeferredStep, isRecovering } =
    useOnboardingAutosave();
  const recoverableStep =
    screenRoute?.step === 'AVAILABILITY' || screenRoute?.step === 'PROFILE'
      ? screenRoute.step
      : null;
  const pendingRecovery = recoverableStep ? pendingStep(recoverableStep) : undefined;
  const screenDeferrals = draft.data?.deferredSteps?.filter(
    (step) =>
      (screenKey === 'portfolio' && step.taskId === 'PORTFOLIO') ||
      (screenKey === 'profile' && step.taskId === 'PUBLIC_PROFILE') ||
      (taskId === 'WORKING_HOURS' && step.taskId === 'WORKING_HOURS'),
  );
  const timezoneAutosave = useOnboardingStepAutosave('AVAILABILITY');
  const chromeStatus =
    taskId === 'WORK_AREA'
      ? mergeAutosaveStatus(chromeAutosave.status, timezoneAutosave.status)
      : chromeAutosave.status;

  /**
   * A primary action the body owns, published up to the approved position.
   *
   * Only the consent screen uses it, and only because submission is a server
   * command rather than a navigation — see `TASK_SCREEN_ROUTES.terms`. Held in
   * state rather than context because exactly one screen has one and a context
   * would be machinery for a single caller.
   */
  const [bodyCommand, setBodyCommand] = useState<TaskPrimaryCommand | null>(null);
  const [reviewReady, setReviewReady] = useState(false);

  const local = TASK_COPY_BY_LANG[lang];
  const exitCopy = EXIT_COPY[lang];
  const backToHub = () => exit.exit('/provider/onboarding');

  /**
   * Where the quiet action goes.
   *
   * The hub on eight of the nine screens, and the review half on the consent
   * screen — a move WITHIN the task, so a plain navigation rather than an exit:
   * nothing is unmounted, the coordinator keeps its timers, and there is no
   * draft to drain because consent is a command, not a field.
   */
  const goBack = () => {
    const within = screenRoute?.backTo;
    if (within && within === location.pathname) {
      navigate({ pathname: location.pathname, hash: '' }, { replace: false });
      return;
    }
    if (within) {
      exit.exit(within);
      return;
    }
    backToHub();
  };

  /**
   * The one primary action, and what it promises.
   *
   * A move WITHIN a task is a plain navigation: the same screen stays mounted,
   * the coordinator keeps its timers, and nothing needs draining. A move OUT of
   * one goes through `exit()`, which flushes the draft first and stays put if
   * the flush fails — the same contract the Back control has always honoured,
   * and the reason an edit made a second before the tap is not lost.
   */
  const goNext = () => {
    const next = screenRoute?.next;
    if (!next) return;
    if (next.startsWith('#')) {
      navigate({ pathname: location.pathname, hash: next }, { replace: false });
      return;
    }
    exit.exit(next);
  };

  /**
   * The 4px rule: the approved screen's position in the journey.
   *
   * Not the hub's `complete / total`. Three of the nine values fall between
   * task boundaries because they mark the halfway point of a two-screen task,
   * so no count of completed tasks can produce them — see task-chrome-copy.ts
   * for why this stopped being server-derived and what still is.
   */
  const progress = screenRoute?.progress;

  // Until the hub has resolved there is nothing to decide. Rendering the task
  // optimistically would mean showing a surface for a task the server may say
  // is blocked.
  if (view.state === 'LOADING') {
    return (
      <OnboardingShell title={SCREEN_COPY[lang].LOADING.title} onClose={backToHub}>
        <div className="flex justify-center py-10" role="status" aria-live="polite">
          <span className="sr-only">{SCREEN_COPY[lang].LOADING.title}</span>
          <div className="w-10 h-10 rounded-full border-2 border-slate-200 border-t-blue-600 animate-spin" />
        </div>
      </OnboardingShell>
    );
  }

  const task = query.data?.tasks.find((t) => t.id === taskId);

  if (!task) {
    return (
      <OnboardingShell title={local.missing} onClose={backToHub}>
        <div
          className="flex flex-col items-center gap-3 py-10 text-center"
          data-testid="task-not-found"
          role="status"
          aria-live="polite"
        >
          <p className="max-w-[34ch] break-words text-slate-500" style={{ fontSize: '13px' }}>
            {local.missingBody}
          </p>
          <div className="w-full max-w-[260px]">
            <Button variant="primary" tone="provider" fullWidth onClick={backToHub}>
              {local.back}
            </Button>
          </div>
        </div>
      </OnboardingShell>
    );
  }

  const copy = taskCopy(task, lang);
  const actionable = isTaskActionable(task.status);
  const explanation = statusExplanation(task.status, lang);

  /**
   * Whether this screen draws its task body at all.
   *
   * Sprint 09B.29 Phase 5B, gap G-14. `actionable` alone left a COMPLETE task
   * rendering NOTHING: no form, because the server no longer calls the task
   * available, and no explanation either, because "complete" has none to give
   * — `STATUS_EXPLANATIONS` covers only WAITING and BLOCKED. What the provider
   * got was a header, a progress bar, a "Save and continue" and an empty
   * screen between them.
   *
   * That is not an exotic path. Finishing task 1 completes it, so a provider
   * who types their name and phone and then presses reload is looking at the
   * blank version of the screen they were just using. Any deep link to a
   * finished task does the same.
   *
   * A completed task is still the provider's to revise until the application
   * is handed in, so the honest screen is the one showing the answers it is
   * offering to save. Whether those fields ACCEPT input is a different
   * question and still the server's: each body reads the draft's own
   * `editable`, which is false once the application is in, and renders
   * read-only then. This only decides whether the body is drawn.
   *
   * R08 — the same holds for a task that is WAITING while the application is
   * still the provider's. Choosing a specialty and a year of experience leaves
   * only our approval outstanding, so the server reports SERVICES_EXPERIENCE
   * as WAITING the moment the year is acknowledged. Dropping the body then
   * removed the form from under the provider mid-task: the transport choices
   * on the same screen became unreachable, and a reload showed none of the
   * answers already saved. The explanation is still drawn above the body, and
   * a SUBMITTED application (WAITING with `editable` false) keeps its
   * explanation-only screen.
   */
  const showsBody =
    actionable ||
    task.status === 'COMPLETE' ||
    (task.status === 'WAITING' && draft.data?.editable === true);
  const experienceFormUnavailable =
    screenKey === 'experience' &&
    showsBody &&
    (!draft.isFetched || typeof draft.data?.version !== 'number' || draft.data.data === undefined);

  // ── The approved sticky bar ───────────────────────────────────────────────
  //
  // `.hsm-sticky`: a 7px-gap column holding the action row and, beneath it,
  // the save line. The reference puts the save state HERE rather than in the
  // form, which is why each task body no longer carries its own copy — the
  // provider looks in one place for "is my work safe", and it is the place
  // their thumb already is.
  // `null` is a real answer, not a missing one: the approved portfolio screen
  // draws ONE full-width action, because saving and returning to the hub is
  // the same move and a second button beside it would offer the same
  // destination twice.
  const secondaryLabel = chrome ? chrome.secondary : local.back;

  /**
   * The one primary, from whichever of the two places owns it.
   *
   * A navigation when the approved screen's action is one, and otherwise the
   * command the body published. Never both, and never a third possibility: a
   * screen whose route declares no destination and whose body offers no command
   * draws no primary at all, which is honest.
   */
  const primary = screenRoute?.next
    ? {
        label: chrome?.primary ?? '',
        testId: screenRoute.primaryTestId,
        disabled: exit.isLeaving || (screenKey === 'review' && !reviewReady),
        run: goNext,
      }
    : bodyCommand;

  const footer = (
    <div className="grid gap-[7px]">
      <ProviderStickyActionRow
        secondary={
          secondaryLabel === null ? null : (
            <ProviderButton
              tone="secondary"
              shape="onboarding"
              size="block"
              onClick={goBack}
              disabled={exit.isLeaving || isRecovering}
              data-testid="task-back-to-tasks"
            >
              {/* The label is the honest one while the flush runs: the button did
                not fail to respond, it is finishing the provider's last edit. */}
              {exit.isLeaving ? exitCopy.leaving : secondaryLabel}
            </ProviderButton>
          )
        }
        primary={
          primary ? (
            <ProviderButton
              tone="primary"
              shape="onboarding"
              size="block"
              type={screenKey === 'experience' && showsBody ? 'submit' : 'button'}
              form={
                screenKey === 'experience' && showsBody ? 'provider-experience-form' : undefined
              }
              onClick={screenKey === 'experience' && showsBody ? undefined : primary.run}
              disabled={primary.disabled || experienceFormUnavailable || isRecovering}
              data-testid={primary.testId}
            >
              {primary.label ?? chrome?.primary}
            </ProviderButton>
          ) : null
        }
      />
      {/* Omitted where the approved screen omits it: a submitted application has
          nothing left to save, and "Changes saved • 12:42" under a confirmation
          would be a sentence about work that is no longer happening. */}
      {chrome && screenRoute?.autosaveLine !== false ? (
        <div className="flex items-center justify-center">
          {screenDeferrals?.length && chromeStatus.kind === 'idle' ? (
            <p
              role="status"
              data-testid="task-save-status"
              data-status="deferred"
              className="text-xs text-amber-800"
            >
              {lang === 'ar'
                ? 'خطوة مؤجلة — يلزم إكمالها لاحقًا'
                : 'Deferred step — complete it later'}
            </p>
          ) : (
            <AutosaveStatus
              status={chromeStatus}
              uploadStatus={uploadStatus}
              lang={lang}
              testIdPrefix="task"
              lastSavedAt={draft.data?.lastSavedAt ?? null}
            />
          )}
        </div>
      ) : null}
    </div>
  );

  return (
    <OnboardingShell
      title={chrome?.title ?? copy.title}
      headerAction={
        screenKey &&
        screenKey !== 'submitted' && (
          <ProviderAssistance
            stage={screenKey}
            number={
              {
                basics: 1,
                services: 2,
                experience: 2,
                area: 3,
                hours: 4,
                profile: 5,
                portfolio: 5,
                review: 6,
                terms: 6,
              }[screenKey]
            }
            authenticated
            compact
          />
        )
      }
      subtitle={chrome?.subtitle}
      progress={progress}
      // A task screen steps BACK through a flow; it does not abandon one. The
      // confirmation is the exception and the reference draws it that way: there
      // is no step behind it to return to, so it gets the X.
      backAffordance={screenKey === 'submitted' ? 'close' : 'back'}
      onClose={backToHub}
      guardSignOut={exit.guardSignOut}
      closeBusy={exit.isLeaving || isRecovering || bodyCommand?.pending}
      // The centred confirmation needs the whole box and supplies its own
      // gutter; every other screen takes the shell's 16px inset.
      padded={screenKey !== 'submitted'}
      footer={
        chrome ? (
          footer
        ) : (
          <Button
            variant="secondary"
            tone="provider"
            fullWidth
            onClick={backToHub}
            state={exit.isLeaving ? 'loading' : 'default'}
          >
            {exit.isLeaving ? exitCopy.leaving : local.back}
          </Button>
        )
      }
    >
      {/* `.hsm-main`: an 18px column. The description line and the status pill
          that used to sit here are gone — the approved screen carries neither,
          and both were repeating what the header and the hub row already say. */}
      {/* `.hsm-main`: an 18px column. `flex-1` so a screen that centres itself
          vertically has a box with a resolved height to centre in; for a column
          of fields it changes nothing, because they stack from the top either
          way. */}
      <div
        ref={correctionRoot}
        className="flex flex-1 flex-col gap-[18px]"
        data-testid={`task-screen-${task.id}`}
      >
        <fieldset className="contents" disabled={isRecovering}>
          <DeferredStepsNotice
            steps={screenDeferrals}
            lang={lang}
            editable={draft.data?.editable}
          />
          {draft.data?.editable
            ? screenDeferrals?.map((step) => (
                <RetryDeferredDraft key={step.id} step={step} lang={lang} />
              ))
            : null}
          {recoverableStep && pendingRecovery && chromeStatus.kind === 'error' ? (
            <TechnicalStepRecovery
              taskId={recoverableStep === 'AVAILABILITY' ? 'WORKING_HOURS' : 'PUBLIC_PROFILE'}
              failure={failureOf(recoverableStep)}
              pendingData={pendingRecovery}
              lang={lang}
              onDeferred={() => {
                if (acceptDeferredStep(recoverableStep, pendingRecovery))
                  exit.exit('/provider/onboarding');
              }}
            />
          ) : null}
          <ReviewFeedback
            feedback={draft.data?.reviewFeedback}
            taskId={task.id === 'REVIEW_SUBMISSION' ? undefined : task.id}
            lang={lang}
            onOpen={(path) => exit.exit(path)}
          />
          {/* First in the column: it explains why a navigation the provider
            just asked for did not happen, so it must not be below the fold of
            a long form. */}
          <ExitBlockedNotice
            state={exit.state}
            lang={lang}
            onRetry={exit.retry}
            onDismiss={exit.dismiss}
            onDiscard={exit.discard}
            onLeaveWithoutSaving={exit.leaveWithoutSaving}
          />

          {/* A task reached by URL that the server says is not open gets the
            SAME sentence the row gives, rather than a form. */}
          {!actionable && explanation && screenKey !== 'submitted' ? (
            <p
              className="break-words text-slate-500 dark:text-slate-400"
              style={{ fontSize: '13px' }}
              data-testid="task-screen-blocked"
            >
              {explanation}
            </p>
          ) : null}

          {/* Sprint 9B.17 — Task 1 is built. The others still say so honestly
            rather than rendering an input that saves nowhere. Gated on
            `actionable` like everything else: a task the SERVER calls blocked
            does not get a form just because the client has one. */}
          {showsBody && task.id === 'BASICS_IDENTITY' ? (
            <AsyncBoundary loading={<ProviderSkeleton label={local.loadingBasics} />}>
              <BasicsTask lang={lang} />
            </AsyncBoundary>
          ) : showsBody && task.id === 'SERVICES_EXPERIENCE' ? (
            <ServicesTask
              lang={lang}
              part={screenKey === 'experience' ? 'experience' : 'services'}
              onContinue={goNext}
            />
          ) : showsBody && task.id === 'WORK_AREA' ? (
            <ServiceAreaTask lang={lang} />
          ) : showsBody && task.id === 'WORKING_HOURS' ? (
            <AsyncBoundary loading={<ProviderSkeleton label={local.loadingAvailability} />}>
              <AvailabilityTask
                lang={lang}
                onOpenWorkArea={() => exit.exit('/provider/onboarding/WORK_AREA')}
              />
            </AsyncBoundary>
          ) : showsBody && task.id === 'PORTFOLIO' ? (
            <AsyncBoundary loading={<ProviderSkeleton label={local.loadingProfile} />}>
              <PublicProfileTask
                lang={lang}
                part={
                  (screenKey === 'portfolio' ? 'portfolio' : 'profile') satisfies PublicProfilePart
                }
                onDeferred={() => exit.exit('/provider/onboarding')}
              />
            </AsyncBoundary>
          ) : /* The one task whose screen is not gated on the hub calling it open.
              A SUBMITTED application has no open task by definition — the hub
              reports the review as complete or waiting — and refusing to draw
              the confirmation on that basis would tell a provider who just
              submitted that the step is unavailable. The screen shown is decided
              by the application's own lifecycle, and none of its three offers an
              action the server has not authorised. */
          (showsBody || screenKey === 'submitted') && task.id === 'REVIEW_SUBMISSION' ? (
            <AsyncBoundary loading={<ProviderSkeleton label={local.loadingReview} />}>
              <ReviewTask
                lang={lang}
                part={
                  (screenKey === 'submitted'
                    ? 'submitted'
                    : screenKey === 'terms'
                      ? 'terms'
                      : 'review') satisfies ReviewPart
                }
                onPrimaryCommand={setBodyCommand}
                onReadyChange={setReviewReady}
              />
            </AsyncBoundary>
          ) : actionable ? (
            <p
              className="break-words text-slate-500 dark:text-slate-400"
              style={{ fontSize: '13px' }}
              data-testid="task-screen-pending"
            >
              {local.pending}
            </p>
          ) : null}
        </fieldset>
      </div>
    </OnboardingShell>
  );
}
