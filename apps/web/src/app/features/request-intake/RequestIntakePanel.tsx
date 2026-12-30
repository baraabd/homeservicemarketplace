import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import type { IntakeReadiness } from '@homeservicemarketplace/contracts';
import { Button } from '../../components/ds/Button';
import { unanswered, useQuestionNavigation } from './useQuestionNavigation';
import { useIntakeLang } from './useIntakeLang';
import { IntakeDrafts } from './IntakeDrafts';
import { IntakeOptions } from './IntakeOptions';
import { IntakeQuestions } from './IntakeQuestions';
import { IntakeWorkType } from './IntakeWorkType';
import { IntakeReviewCard } from './IntakeReviewCard';
import type { RequestIntakeController } from './useRequestIntake';

const footer =
  'sticky bottom-0 z-10 flex min-w-0 gap-2 border-t border-slate-100 bg-white py-3 dark:border-slate-700 dark:bg-slate-900 [&_button]:min-w-0 [&_button]:flex-1 [&_button]:px-2';

export function RequestIntakePanel({
  controller: intake,
  reviewMode,
  onEdit,
  onCloseWithoutSaving,
  reviewAction,
  categoryPicker,
}: {
  controller: RequestIntakeController;
  reviewMode: boolean;
  onEdit: () => void;
  onCloseWithoutSaving?: () => void;
  reviewAction?: ReactNode;
  categoryPicker?: ReactNode;
}) {
  const { lang, dir, t } = useIntakeLang();
  const navigation = useQuestionNavigation(intake, reviewMode, lang);
  const {
    currentQuestion,
    safetyQuestion,
    showAll,
    resetQuestion,
    focusQuestion,
    canAdvance,
    advance,
    hasPrevious,
    hasNext,
    goBack,
  } = navigation;
  const session = intake.session;
  const needsAnswer = currentQuestion && unanswered(currentQuestion, intake.answers);
  const showNext =
    (hasNext || safetyQuestion) &&
    !(currentQuestion?.kind === 'single_choice' && currentQuestion.required && needsAnswer);
  const missing =
    session?.evaluation.invalidAnswerIds[0] ?? session?.evaluation.missingRequiredIds[0];
  const missingIsCurrent =
    missing === currentQuestion?.id ||
    missing === `${intake.activeWorkItemId}.${currentQuestion?.id}`;
  const errorFocus = useRef<HTMLDivElement>(null);
  const safetyFocus = useRef<HTMLDivElement>(null);
  const lastAttention = useRef<{
    error: RequestIntakeController['error'];
    readiness: IntakeReadiness | undefined;
  }>({ error: null, readiness: undefined });
  const readiness = session?.evaluation.readiness;
  const disabled =
    Boolean(intake.busy && intake.busy !== 'assist') ||
    intake.error === 'conflict' ||
    intake.error === 'auth' ||
    intake.error === 'missing';
  const errorKey =
    intake.error === 'conflict'
      ? 'intakeConflict'
      : intake.error === 'auth'
        ? 'intakeAuth'
        : intake.error === 'missing'
          ? 'intakeMissing'
          : 'intakeSaveFailed';
  const stateKey =
    intake.saveState === 'saved'
      ? 'intakeSaved'
      : intake.saveState === 'saving'
        ? 'intakeSaving'
        : 'intakeUnsaved';
  useEffect(() => {
    const newError = intake.error !== null && intake.error !== lastAttention.current.error;
    const newSafetyHold =
      readiness === 'safety_hold' && lastAttention.current.readiness !== 'safety_hold';
    lastAttention.current = { error: intake.error, readiness };
    const alert = newError
      ? errorFocus.current
      : newSafetyHold && !intake.error
        ? safetyFocus.current
        : null;
    alert?.focus({ preventScroll: true });
    alert?.scrollIntoView?.({ block: 'start', inline: 'nearest', behavior: 'auto' });
  }, [intake.error, readiness]);
  if (intake.catalog.isPending)
    return (
      <p role="status" className="mb-4 text-sm text-slate-600">
        {t('intakeLoading')}
      </p>
    );
  if (intake.catalog.isError)
    return (
      <div
        role="alert"
        className="mb-4 space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
      >
        <p>{t('intakeUnavailable')}</p>
        <Button variant="secondary" contrast="strong" onClick={() => void intake.catalog.refetch()}>
          {t('intakeRetry')}
        </Button>
      </div>
    );
  if (!intake.template) return null;
  const saveStatus = intake.guest ? null : (
    <p
      role="status"
      aria-live="polite"
      className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
      data-testid="intake-save-status"
    >
      {intake.saveState === 'saving' ? (
        <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
      ) : intake.saved ? (
        <CheckCircle2 className="size-4 text-green-700 dark:text-green-400" aria-hidden />
      ) : null}
      {intake.error ? t(errorKey) : t(stateKey)}
    </p>
  );

  function editQuestion(id: string, itemId = intake.workItems[0]?.id) {
    if (itemId) intake.selectWorkItem(itemId);
    resetQuestion(id);
    if (reviewMode) onEdit();
    else focusQuestion();
  }
  const options = { intake, navigation, disabled };
  const safetyHold = readiness === 'safety_hold';
  const review =
    session && (session.evaluation.canPublish || safetyHold || intake.error) ? reviewAction : null;
  const previous = !showAll && hasPrevious;
  const next = !showAll && showNext && !review;
  return (
    <section
      className="flex min-w-0 grow flex-col gap-4 [overflow-wrap:anywhere] text-start [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:py-2 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-amber-700"
      dir={dir}
      lang={lang}
      data-testid="request-intake"
    >
      {intake.error && (
        <div
          ref={errorFocus}
          tabIndex={-1}
          data-testid="intake-error-alert"
          role="alert"
          className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-relaxed text-red-800 outline-none dark:border-red-800 dark:bg-red-950 dark:text-red-100"
        >
          <p>{t(errorKey)}</p>
          {intake.error === 'conflict' && session && (
            <Button
              variant="secondary"
              contrast="strong"
              onClick={() => void intake.resume(session.id)}
            >
              {t('intakeReload')}
            </Button>
          )}
          {intake.error === 'save' && (
            <Button
              variant="secondary"
              contrast="strong"
              onClick={() => void (session ? intake.flush() : intake.start())}
            >
              {t('intakeRetry')}
            </Button>
          )}
          {intake.error === 'auth' && session && (
            <Button
              variant="secondary"
              contrast="strong"
              state={intake.busy ? 'disabled' : 'default'}
              onClick={() => void intake.retrySession()}
            >
              {t('intakeRetrySession')}
            </Button>
          )}
          {intake.error === 'missing' && (
            <Button variant="secondary" contrast="strong" onClick={intake.reset}>
              {t('intakeAllDrafts')}
            </Button>
          )}
          {onCloseWithoutSaving && (
            <div className="space-y-2 border-t border-red-200 pt-3 dark:border-red-800">
              <p>{t('intakeLeaveUnsavedWarning')}</p>
              <Button variant="secondary" contrast="strong" onClick={onCloseWithoutSaving}>
                {t('intakeLeaveUnsaved')}
              </Button>
            </div>
          )}
        </div>
      )}

      {!session ? (
        <>
          <IntakeDrafts intake={intake} />
          <div className="grow">
            <IntakeWorkType intake={intake} disabled={disabled} onChange={intake.changeWorkType} />
          </div>
          <IntakeOptions key="notes" {...options} />
          <div className={footer}>
            <Button
              fullWidth
              contrast="strong"
              state={
                intake.busy || !intake.workType || !intake.drafts.isSuccess ? 'disabled' : 'default'
              }
              onClick={() => void intake.start()}
            >
              {t('intakeStart')}
            </Button>
          </div>
        </>
      ) : reviewMode ? (
        <div className="pb-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-[420ms]">
          <IntakeReviewCard
            session={session}
            focusHeading
            onEditAnswer={disabled ? undefined : editQuestion}
          />
          <Button
            variant="secondary"
            contrast="strong"
            fullWidth
            state={disabled ? 'disabled' : 'default'}
            onClick={onEdit}
          >
            {t('intakeEdit')}
          </Button>
        </div>
      ) : (
        <>
          <IntakeQuestions {...options} saveStatus={saveStatus} />
          <div
            ref={safetyFocus}
            tabIndex={safetyHold ? -1 : undefined}
            data-testid={safetyHold ? 'intake-safety-alert' : undefined}
            role={safetyHold ? 'alert' : 'status'}
            className={`relative text-sm leading-relaxed outline-none ${safetyHold ? 'rounded-xl border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100' : 'text-slate-700 dark:text-slate-200'}`}
          >
            {safetyHold ? (
              <>
                <p className="font-bold">{t('intakeSafetyHold')}</p>
                <p className="mt-1">
                  {session.evaluation.safetyMessage?.[lang] ?? t('intakeSafetyPause')}
                </p>
              </>
            ) : session.evaluation.canPublish ? (
              t(session.evaluation.readiness === 'inspection' ? 'intakeInspection' : 'intakeReady')
            ) : (
              <span className="sr-only">{t('intakeIncomplete')}</span>
            )}
            <p
              className={
                showAll ? 'flex items-center justify-between gap-2 font-semibold' : 'sr-only'
              }
            >
              {t('intakeProgress')}{' '}
              <bdi dir="ltr">
                {session.evaluation.answeredCount.toLocaleString(lang)} /{' '}
                {session.evaluation.totalRequired.toLocaleString(lang)}
              </bdi>
            </p>
            {session.evaluation.readiness === 'incomplete' &&
              missing &&
              (showAll || !missingIsCurrent) &&
              !canAdvance && (
                <Button
                  variant="text"
                  contrast="strong"
                  state={disabled || !intake.saved ? 'disabled' : 'default'}
                  onClick={() => {
                    const separator = missing.indexOf('.');
                    const itemId =
                      separator > 0 &&
                      intake.workItems.some((item) => item.id === missing.slice(0, separator))
                        ? missing.slice(0, separator)
                        : intake.workItems[0]?.id;
                    editQuestion(
                      itemId && missing.startsWith(`${itemId}.`)
                        ? missing.slice(itemId.length + 1)
                        : missing,
                      itemId,
                    );
                  }}
                >
                  {t('intakeCompleteNext')}
                </Button>
              )}
          </div>
          <IntakeOptions {...options} categoryPicker={categoryPicker} />
          {(previous || next || review) && (
            <div className={footer}>
              {previous && (
                <Button
                  variant="text"
                  contrast="strong"
                  state={disabled || intake.dependentQuestionsPending ? 'disabled' : 'default'}
                  leadingIcon={<ArrowLeft size={17} className="rtl:rotate-180" aria-hidden />}
                  onClick={goBack}
                >
                  {t('intakePrevious')}
                </Button>
              )}
              {next && (
                <Button
                  contrast="strong"
                  state={!canAdvance || disabled ? 'disabled' : 'default'}
                  onClick={() => void advance()}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {t(!currentQuestion.required && needsAnswer ? 'intakeSkip' : 'intakeNext')}
                    <ArrowRight size={17} className="rtl:rotate-180" aria-hidden />
                  </span>
                </Button>
              )}

              {review}
            </div>
          )}
        </>
      )}
    </section>
  );
}
