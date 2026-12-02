import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { CircleCheck, Lock, LogIn, TriangleAlert } from 'lucide-react';
import type {
  ProviderOnboardingHubGroup,
  ProviderOnboardingHubTask,
} from '@homeservicemarketplace/contracts';

import { useStaleRoleRecovery } from '../session/useStaleRoleRecovery';

import { ProviderButton, ProviderCard, ProviderSkeleton } from '../../provider-ui';
import { useLang } from '../../../i18n/LanguageContext';
import { useProviderOnboardingHub } from '../../../hooks/provider/useProviderOnboardingHub';
import { deriveHubView, nextActionTaskId, splitReturnReason } from '../hub-view-state';
import { hubTaskSummary } from '../hub-task-summary';
import { useOnboardingDraft } from '../../../hooks/provider/useProviderOnboarding';
import { useProviderPortfolio } from '../../../hooks/provider/useProviderPortfolio';
import { useProviderProfile } from '../../../hooks/provider/useProviderProfile';
import {
  HUB_COMPLETE_NOTICE,
  HUB_LEAD,
  LIFECYCLE_COPY,
  SCREEN_COPY,
  taskCopy,
  groupLabel,
  nextActionLabel,
  progressLabel,
  sectionOf,
  type Lang,
} from '../copy/onboarding-hub-copy';
import { HubTaskRow } from './HubTaskRow';
import { OnboardingAlert } from './OnboardingAlert';
import { OnboardingShell } from './OnboardingShell';
import { ReviewFeedback } from './ReviewFeedback';

// Sprint 9B.16 — the resumable hub.
//
// It renders the server's answer and computes nothing about readiness. In
// particular it does NOT count completed tasks: `progress.complete` and
// `progress.total` arrive from the server, so a task the server chose to leave
// out of the count (an optional one) stays out of it here, and the client can
// never claim a different number from the API it is about to call.
//
// The hub is not itself a task. It has no row, it is not in `tasks`, and it
// never appears in the count.

/** Where the primary CTA goes.
 *
 *  COMPLETE_TASK names its own target. SUBMIT does not — submission lives on
 *  the REVIEW task, so that is what the button opens; if the server sends no
 *  review task there is nothing to open and no button is rendered rather than
 *  a guess. AWAIT_REVIEW and NONE have no destination by definition. */
function ctaTarget(view: {
  nextAction: { kind: string; taskId?: string } | undefined;
  tasks: ProviderOnboardingHubTask[];
}): string | null {
  const kind = view.nextAction?.kind;
  if (kind === 'COMPLETE_TASK') {
    return nextActionTaskId(
      view.nextAction as { kind: 'COMPLETE_TASK'; taskId: string },
      view.tasks,
    );
  }
  if (kind === 'SUBMIT') {
    return view.tasks.find((t) => t.group === 'REVIEW')?.id ?? null;
  }
  return null;
}

export function OnboardingHubScreen() {
  const { lang: rawLang } = useLang();
  const lang = (rawLang === 'ar' ? 'ar' : 'en') as Lang;
  const navigate = useNavigate();

  const query = useProviderOnboardingHub();
  const errorStatus = query.error?.response?.status ?? null;
  const view = deriveHubView({
    isFetched: query.isFetched,
    data: query.data,
    errorStatus,
  });

  // Sprint 9B.29 — the post-upgrade stale-role transition, recovered once.
  //
  // Scoped to `FORBIDDEN` rather than to any failure: this rotates the session,
  // and doing that for a 500 or a network blip would log providers out of
  // problems that have nothing to do with their token. On success the hub query
  // is refetched by name — the hook does not guess which query was refused.
  const refetchHub = useCallback(() => {
    void query.refetch();
  }, [query]);
  const recovery = useStaleRoleRecovery(view.state === 'FORBIDDEN', refetchHub);

  // The two resources a FINISHED row reports from. Both are existing hooks on
  // existing endpoints, and both are shared query keys — the task screens read
  // the same draft, so this adds no second notion of "current".
  const draft = useOnboardingDraft();
  const gallery = useProviderPortfolio();

  // The operator's note on a returned application. A shared query key — the
  // provider shell already holds this — so it costs no second request.
  // The rejection reason is only needed on a returned application. Fetching
  // the profile for a new seeker BEFORE the provider-role refresh produced a
  // stray 403 on every hub visit and could not improve the normal draft UI.
  const profileQuery = useProviderProfile({
    enabled: view.state === 'ACTION_REQUIRED' && !query.data?.reviewFeedback?.items.length,
  });

  const data = query.data;
  const screen = SCREEN_COPY[lang][view.state];
  const lifecycle = LIFECYCLE_COPY[lang];
  // /provider resolves back to this hub until onboarding is complete.
  // Close leaves the focused flow without opening a forbidden workspace.
  const closeApplication = () => navigate('/select');
  const openTask = (taskId: string) => navigate(`/provider/onboarding/${taskId}`);

  // The header's second line. Only the hub itself carries progress — an error
  // or a submitted application has no meaningful count to show, and printing
  // "0 of 6" over an error would read as data loss.
  const subtitle =
    view.showsTasks && data
      ? progressLabel(data.progress.complete, data.progress.total, lang)
      : null;

  const title = view.showsTasks ? SCREEN_COPY[lang].HUB.title : screen.title;

  /** The 4px rule under the header. The SERVER's counters, as a percentage. */
  const progress =
    view.showsTasks && data && data.progress.total > 0
      ? Math.round((data.progress.complete / data.progress.total) * 100)
      : undefined;

  // ── Screen 16: a genuine 401 ──────────────────────────────────────────────
  //
  // The approved screen, and it is deliberately NOT the one a 403 gets. A stale
  // role claim is a permission the server is still catching up on; telling that
  // provider their session ended would misdescribe the fault and hand them a
  // remedy that cannot fix it. `deriveHubView` keeps the two apart and this
  // branch is scoped to the one that really is a sign-in problem.
  if (view.state === 'UNAUTHORIZED') {
    return (
      <OnboardingShell
        title={lifecycle.expiredTitle}
        // 0%, drawn rather than omitted: the reference keeps the rule on this
        // screen, and an empty one is the honest picture of an application
        // nobody can currently read.
        progress={0}
        onClose={closeApplication}
        padded={false}
        footer={
          <ProviderButton
            tone="primary"
            shape="onboarding"
            size="block"
            onClick={() => navigate('/login', { state: { returnTo: '/provider/onboarding' } })}
            data-testid="session-expired-sign-in"
          >
            {lifecycle.expiredCta}
          </ProviderButton>
        }
      >
        <div
          className="grid flex-1 text-center"
          style={{ alignContent: 'center', gap: 16, padding: '28px 20px 31px' }}
          data-testid="session-expired"
          role="status"
          aria-live="polite"
        >
          <span
            className="flex items-center justify-center bg-pv-accent-subtle text-pv-accent-hover"
            style={{ width: '72px', height: '72px', borderRadius: 24, margin: 'auto' }}
            aria-hidden="true"
          >
            <LogIn size={16} strokeWidth={1.8} />
          </span>
          <h2
            className="break-words text-pv-hero text-pv-text"
            style={{ fontWeight: 500, lineHeight: 1.4 }}
          >
            {lifecycle.expiredHeading}
          </h2>
          <p className="break-words text-pv-body text-pv-muted" style={{ lineHeight: 1.8 }}>
            {lifecycle.expiredLead}
          </p>
          {/* The sentence a provider in this moment actually wants. An expired
              session is frightening in proportion to how much unsaved work they
              imagine they had; saying what survived is the whole job of this
              block. */}
          <OnboardingAlert
            tone="danger"
            icon={Lock}
            title={lifecycle.expiredSafeTitle}
            body={lifecycle.expiredSafeBody}
            data-testid="session-expired-safe"
          />
        </div>
      </OnboardingShell>
    );
  }

  // ── States with nothing to work on ────────────────────────────────────────
  if (!view.showsTasks) {
    const onCta = () => {
      if (view.state === 'ERROR') return void query.refetch();
      if (view.state === 'UNAUTHORIZED')
        return navigate('/login', { state: { returnTo: '/provider/onboarding' } });
      // Sprint 9B.29 — a 403 is NOT a sign-in problem, so its CTA does not go
      // to /login. The automatic recovery has already run once by the time this
      // is pressable; this hands the provider the same rotation deliberately.
      if (view.state === 'FORBIDDEN') {
        recovery.retry();
        return;
      }
      return navigate('/provider/profile');
    };

    return (
      <OnboardingShell title={title} onClose={closeApplication}>
        <div
          className="flex flex-col items-center justify-center gap-3 py-10 text-center"
          data-testid={`hub-state-${view.state}`}
          // Announced, so a state change that replaces the whole screen is not
          // silent for a screen-reader user.
          role="status"
          aria-live="polite"
        >
          {view.state === 'LOADING' ? (
            <div className="w-full" data-testid="hub-loading-spinner">
              {/* A skeleton the size of the task list, not a spinner in the
                  place content will appear: it says what is coming and stops
                  the layout jumping when it arrives. */}
              <span className="sr-only">{screen.title}</span>
              <ProviderSkeleton rows={4} />
            </div>
          ) : (
            <>
              <h2 className="break-words text-pv-title font-bold text-pv-text">{screen.title}</h2>
              <p className="max-w-[46ch] break-words text-pv-body text-pv-muted">{screen.body}</p>
              {screen.cta ? (
                <ProviderButton className="mt-2 min-w-[220px]" onClick={onCta}>
                  {screen.cta}
                </ProviderButton>
              ) : null}
            </>
          )}
        </div>
      </OnboardingShell>
    );
  }

  // ── The hub ───────────────────────────────────────────────────────────────
  const tasks = data!.tasks;
  const target = ctaTarget({ nextAction: data!.nextAction, tasks });

  /**
   * The SECTIONS the approved hub draws, in the server's task order.
   *
   * Four rather than the server's five: Review sits under the same heading as
   * the profile tasks (see `sectionOf`). Merged by walking the tasks in order
   * and starting a new section only when the SECTION changes, so a group the
   * server splits and re-opens would still be drawn where it sent it.
   */
  const sections: { section: ProviderOnboardingHubGroup; tasks: ProviderOnboardingHubTask[] }[] =
    [];
  for (const task of tasks) {
    const section = sectionOf(task.group);
    const current = sections[sections.length - 1];
    if (current && current.section === section) current.tasks.push(task);
    else sections.push({ section, tasks: [task] });
  }

  /**
   * Has the provider finished everything that is theirs to finish?
   *
   * The SERVER's counters, never a count of rows. The approved design draws
   * two different hubs: a partial one that opens with an instruction and
   * groups the work into sections, and a complete one that opens with a
   * success banner and lists the six rows flat. Sections orient someone who
   * still has work to do; once there is none they are a heading over a
   * finished checklist.
   */
  const allDone = data!.progress.total > 0 && data!.progress.complete >= data!.progress.total;

  // The approved label names its destination — "Start: Your services" — and
  // takes the section from the group of the task the SERVER nominated.
  const targetTask = target ? tasks.find((t) => t.id === target) : undefined;
  const ctaLabel = nextActionLabel(
    data!.nextAction?.kind ?? 'NONE',
    lang,
    targetTask ? groupLabel(sectionOf(targetTask.group), lang) : undefined,
  );

  // The approved hub's action is full width in its bar at every size: this is
  // the focused application column, not the workspace, and the column itself
  // is already capped at 480px.
  const footer =
    ctaLabel && target ? (
      <ProviderButton
        tone="primary"
        shape="onboarding"
        size="block"
        onClick={() => openTask(target)}
        data-testid="hub-primary-action"
      >
        {ctaLabel}
      </ProviderButton>
    ) : null;

  // ── Screen 15: sent back ──────────────────────────────────────────────────
  //
  // NOT the hub with a notice on top of it, which is what this used to be. The
  // old reasoning — that hiding the task list makes the notice unactionable —
  // is answered better by naming the ONE task and putting a button on it: a
  // provider should not have to find their own problem among five rows that are
  // already done.
  if (view.state === 'ACTION_REQUIRED') {
    if (data?.reviewFeedback?.items.length) {
      const reviewAvailable = tasks.some(
        (task) => task.id === 'REVIEW_SUBMISSION' && task.status === 'AVAILABLE',
      );
      return (
        <OnboardingShell
          title={lifecycle.returnedTitle}
          subtitle={lifecycle.returnedSubtitle}
          progress={draft.data?.percentComplete ?? progress}
          onClose={closeApplication}
        >
          <ReviewFeedback
            feedback={data.reviewFeedback}
            lang={lang}
            onOpen={(path) => navigate(path)}
            onResubmit={reviewAvailable ? () => openTask('REVIEW_SUBMISSION') : undefined}
          />
        </OnboardingShell>
      );
    }
    const flaggedTask = target ? tasks.find((t) => t.id === target) : undefined;
    const reason = splitReturnReason(profileQuery.data?.profile.rejectionReason);

    return (
      <OnboardingShell
        title={lifecycle.returnedTitle}
        subtitle={lifecycle.returnedSubtitle}
        // The DRAFT's own percentage, not the task count. A returned
        // application is 92% done in the server's terms and five of six in the
        // hub's, and the bar is answering the first question.
        progress={draft.data?.percentComplete ?? progress}
        onClose={closeApplication}
        footer={footer}
      >
        <div className="flex flex-col gap-[18px]" data-testid="onboarding-returned">
          {/* The server's own reason, verbatim, above a promise that is ours.
              The two are separated on purpose: one is a fact about this
              application and the other is a fact about how returns work. */}
          <OnboardingAlert
            tone="warning"
            icon={TriangleAlert}
            title={reason?.headline ?? lifecycle.returnedFallbackReason}
            // The operator's own explanation, then the promise that is ours.
            // Two facts of different kinds, in the order a provider needs them:
            // what is wrong, then how much of their work survived it.
            body={
              reason?.detail
                ? `${reason.detail} ${lifecycle.returnedReassurance}`
                : lifecycle.returnedReassurance
            }
            density="compact"
            data-testid="returned-reason"
          />

          <ProviderCard className="p-4" style={{ borderRadius: 14 }} data-testid="returned-todo">
            <h2
              className="break-words text-pv-input text-pv-text"
              style={{ marginBottom: 5, fontWeight: 500, lineHeight: 1.25 }}
            >
              {lifecycle.returnedDoTitle}
            </h2>
            <p className="break-words text-pv-label leading-pv-panel text-pv-muted">
              {(flaggedTask && lifecycle.returnedDoBody[flaggedTask.id]) ??
                lifecycle.returnedDoBodyFallback}
            </p>
          </ProviderCard>

          {/* Named, not "Complete now". The provider is being sent somewhere
              specific and the button should say where. */}
          {flaggedTask ? (
            <ProviderButton
              tone="secondary"
              shape="onboarding"
              size="block"
              onClick={() => openTask(flaggedTask.id)}
              data-testid="returned-complete-now"
            >
              {lifecycle.returnedCompleteNow(
                lifecycle.returnedTaskLabel[flaggedTask.id] ?? taskCopy(flaggedTask, lang).title,
              )}
            </ProviderButton>
          ) : null}
        </div>
      </OnboardingShell>
    );
  }

  return (
    <OnboardingShell
      title={title}
      subtitle={subtitle}
      progress={progress}
      onClose={closeApplication}
      footer={footer}
    >
      {/* `.hsm-main-tight`: a 12px column, which is what the two hubs use. */}
      <div className="flex flex-col gap-3">
        {/* One of two openings, never both: an instruction while there is work
            to do, a success banner once there is not. */}
        {allDone ? (
          <OnboardingAlert
            tone="success"
            icon={CircleCheck}
            title={HUB_COMPLETE_NOTICE[lang].title}
            body={HUB_COMPLETE_NOTICE[lang].body}
            density="compact"
            data-testid="hub-complete-notice"
          />
        ) : (
          // `.hsm-lead`: pulled up 8px against the column's own 20px inset,
          // exactly as the reference has it.
          <p className="-mt-2 break-words text-pv-body leading-pv-lead text-pv-muted">
            {HUB_LEAD[lang]}
          </p>
        )}

        {/* `.hsm-task-group`: ONE 8px grid holding the section titles and the
            rows together, rather than a list of separately spaced sections.
            The titles are grid items, which is why the spacing above a title
            and above a row is the same. */}
        <div className="grid gap-2" data-testid="hub-task-list">
          {sections.map(({ section, tasks: sectionTasks }) => (
            <section key={section} aria-labelledby={`hub-group-${section}`} className="grid gap-2">
              {/* Hidden on the complete hub, where every row is done and the
                  heading would be a label over a finished checklist. Kept in
                  the accessibility tree either way, so the list never loses
                  its structure for a screen-reader user. */}
              <h2
                id={`hub-group-${section}`}
                className={
                  allDone
                    ? 'sr-only'
                    : // `.hsm-group-title`: `margin: 6px 2px 2px`, 13px, 700.
                      // The 2px BOTTOM margin is load-bearing: it sits on top
                      // of the grid's own 8px gap, so dropping it made every
                      // section 2px short and the error accumulated down the
                      // list — 14px by the last row.
                      // `leading-pv-base` for the same reason the field label
                      // needs it: this is an `h2`, and the base layer gives
                      // every heading a 1.5 RATIO, which at 13px is 19.5px.
                      // Two pixels per section, four sections, and the last
                      // row of the hub sat 6px high of the reference.
                      'mx-0.5 mb-0.5 mt-1.5 break-words text-pv-label font-bold leading-pv-base text-pv-muted'
                }
              >
                {groupLabel(section, lang)}
              </h2>
              {sectionTasks.map((task) => (
                <HubTaskRow
                  key={task.id}
                  task={task}
                  lang={lang}
                  onOpen={openTask}
                  // Only the COMPLETE hub replaces guidance with the answer.
                  // While there is work left, a row still has to say what the
                  // task will ask for.
                  summary={
                    allDone
                      ? hubTaskSummary(
                          task.id,
                          task.status,
                          draft.data,
                          gallery.data?.items?.length ?? null,
                          lang,
                        )
                      : null
                  }
                />
              ))}
            </section>
          ))}
        </div>
      </div>
    </OnboardingShell>
  );
}
