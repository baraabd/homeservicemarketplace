import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import {
  INTAKE_MAX_WORK_ITEMS,
  INTAKE_SHARED_QUESTION_IDS,
  type IntakeAnswerValue,
  type IntakeAnswers,
  type IntakeQuestion,
  type IntakeReadiness,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import { Button } from '../../components/ds/Button';
import { useIntakeLang } from './useIntakeLang';
import { IntakeQuestionField } from './IntakeQuestionField';
import { IntakeReviewCard } from './IntakeReviewCard';
import type { RequestIntakeController } from './useRequestIntake';

function answerLabel(
  answer: IntakeAnswerValue,
  question: IntakeQuestion,
  lang: 'ar' | 'en',
  unknown: string,
): string {
  if (answer === 'unknown') return unknown;
  const values = Array.isArray(answer) ? answer : [answer];
  return values
    .map(
      (value) =>
        question.options?.find((option) => option.value === value)?.label[lang] ??
        String(value ?? ''),
    )
    .join(lang === 'ar' ? '، ' : ', ');
}
function questionUnanswered(question: IntakeQuestion, answers: IntakeAnswers): boolean {
  const answer = answers[question.id];
  return (
    answer === undefined ||
    answer === null ||
    answer === '' ||
    (Array.isArray(answer) && answer.length === 0)
  );
}
export function RequestIntakePanel({
  controller: intake,
  reviewMode,
  onEdit,
  onCloseWithoutSaving,
}: {
  controller: RequestIntakeController;
  reviewMode: boolean;
  onEdit: () => void;
  onCloseWithoutSaving?: () => void;
}) {
  const { lang, dir, t } = useIntakeLang();
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const questionFocus = useRef<HTMLDivElement>(null);
  const workTypeSelect = useRef<HTMLSelectElement>(null);
  const errorFocus = useRef<HTMLDivElement>(null);
  const safetyFocus = useRef<HTMLDivElement>(null);
  const automaticRequest = useRef<string | null>(null);
  const navigationVersion = useRef(0);
  const lastAttention = useRef<{
    error: RequestIntakeController['error'];
    readiness: IntakeReadiness | undefined;
  }>({ error: null, readiness: undefined });
  const session = intake.session;
  const readiness = session?.evaluation.readiness;
  const isFirstItem = intake.activeWorkItemId === intake.workItems[0]?.id;
  const questions = intake.questions.filter(
    (question) =>
      isFirstItem ||
      question.group === 'safety' ||
      !(INTAKE_SHARED_QUESTION_IDS as readonly string[]).includes(question.id),
  );
  const safetyQuestion = questions.find(
    (question) => question.group === 'safety' && questionUnanswered(question, intake.answers),
  );
  const hasUnansweredQuestions = questions.some((question) =>
    questionUnanswered(question, intake.answers),
  );
  const safetyKey = safetyQuestion
    ? `${session?.id}:${safetyQuestion.id}:${safetyQuestion.options?.map((option) => option.value).join(',')}`
    : null;
  const selectedIndex = Math.max(
    0,
    questions.findIndex((question) => question.id === (safetyQuestion?.id ?? questionId)),
  );
  const currentQuestion = questions[selectedIndex];
  const hasOtherUnansweredQuestions = questions.some(
    (question, index) => index !== selectedIndex && questionUnanswered(question, intake.answers),
  );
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
  const ai = intake.aiResult ?? session?.ai;
  const assistantKey = session
    ? `${session.id}:${session.revision}:${intake.activeWorkItemId ?? 'primary'}:${lang}`
    : null;
  const descriptionKeys = {
    repair: 'intakeDescriptionRepair',
    install: 'intakeDescriptionInstall',
    replace: 'intakeDescriptionReplace',
    maintenance: 'intakeDescriptionMaintenance',
    clean: 'intakeDescriptionClean',
    inspect: 'intakeDescriptionInspect',
    project: 'intakeDescriptionProject',
  } as const;
  const descriptionKey =
    intake.workType && intake.workItems.length <= 1
      ? descriptionKeys[intake.workType]
      : 'intakeDescription';
  const stateKey =
    intake.saveState === 'saved'
      ? 'intakeSaved'
      : intake.saveState === 'saving'
        ? 'intakeSaving'
        : 'intakeUnsaved';
  useEffect(() => {
    if (!reviewMode && session?.id) questionFocus.current?.focus();
  }, [reviewMode, session?.id]);
  useEffect(
    () => () => {
      navigationVersion.current += 1;
    },
    [session?.id, intake.activeWorkItemId, reviewMode, lang],
  );
  useEffect(() => {
    if (!reviewMode && safetyKey) {
      navigationVersion.current += 1;
      questionFocus.current?.focus();
    }
  }, [reviewMode, safetyKey]);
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
  const moveQuestion = (index: number) => {
    navigationVersion.current += 1;
    setQuestionId(questions[index]?.id ?? null);
    focusQuestion();
  };
  const focusQuestion = () => {
    questionFocus.current?.focus({ preventScroll: true });
    questionFocus.current?.scrollIntoView?.({
      block: 'start',
      inline: 'nearest',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };
  const requestAssistance = async () => {
    automaticRequest.current = assistantKey;
    const navigation = ++navigationVersion.current;
    const response = await intake.assist(lang);
    const nextId = response?.result.questionId;
    if (
      navigation === navigationVersion.current &&
      nextId &&
      questions.some((question) => question.id === nextId)
    ) {
      setQuestionId(nextId);
      if (!showAll) focusQuestion();
    }
  };
  // Every acknowledged edit gives the assistant the current task and answers.
  // Debounce and key by revision/item/language so render cycles cannot generate
  // duplicate paid requests. A customer's answer or navigation always wins
  // over a slow response; subsequent questions use its selection on Next.
  useEffect(() => {
    if (
      !assistantKey ||
      reviewMode ||
      !intake.saved ||
      intake.busy ||
      intake.dependentQuestionsPending ||
      readiness === 'safety_hold' ||
      safetyQuestion ||
      ['disabled', 'not_configured'].includes(session?.ai.reason ?? '') ||
      automaticRequest.current === assistantKey ||
      !hasUnansweredQuestions
    )
      return;
    const timeout = window.setTimeout(() => {
      automaticRequest.current = assistantKey;
      const navigation = navigationVersion.current;
      void intake.assist(lang).then((response) => {
        const nextId = response?.result.questionId;
        if (
          navigation === navigationVersion.current &&
          nextId &&
          questions.some((question) => question.id === nextId)
        ) {
          // Choose the opening question automatically. Do not jump away from
          // a field the customer has started answering or reviewing.
          setQuestionId((current) => (current === null ? nextId : current));
        }
      });
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [
    assistantKey,
    reviewMode,
    intake,
    lang,
    readiness,
    session?.ai.reason,
    questions,
    safetyQuestion,
    hasUnansweredQuestions,
  ]);

  const nextQuestion = async () => {
    if (safetyQuestion) return;
    const navigation = ++navigationVersion.current;
    automaticRequest.current = assistantKey;
    if (!(await intake.flush()) || navigation !== navigationVersion.current) return;
    const response = await intake.assist(lang);
    if (navigation !== navigationVersion.current) return;
    const nextId = response?.result.questionId ?? intake.aiResult?.questionId;
    const nextIndex = questions.findIndex((question) => question.id === nextId);
    const remainingIndex = questions.findIndex(
      (question, index) => index !== selectedIndex && questionUnanswered(question, intake.answers),
    );
    moveQuestion(
      nextIndex >= 0 && nextIndex !== selectedIndex
        ? nextIndex
        : selectedIndex < questions.length - 1
          ? selectedIndex + 1
          : remainingIndex,
    );
  };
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
  return (
    <section
      className="mb-5 min-w-0 space-y-4 text-start [&_button]:h-auto [&_button]:min-h-11 [&_button]:max-w-full [&_button]:py-2 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-amber-700"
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
      {reviewMode && session ? (
        <>
          {saveStatus}
          <IntakeReviewCard session={session} focusHeading />
          <Button variant="secondary" contrast="strong" fullWidth onClick={onEdit}>
            {t('intakeEdit')}
          </Button>
        </>
      ) : (
        <>
          {session && (
            <div className="space-y-3" data-testid="intake-questions">
              {!isFirstItem && (
                <p className="rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                  {t('intakeSharedNotice')}
                </p>
              )}
              <div
                ref={questionFocus}
                tabIndex={-1}
                className="flex scroll-mt-2 flex-wrap items-center justify-between gap-1 outline-none"
              >
                <div className="min-w-0">
                  <p
                    className="text-sm font-semibold text-slate-700 dark:text-slate-200"
                    aria-live="polite"
                  >
                    {intake.workItems.length > 1 && (
                      <>
                        {t('intakeItem')}{' '}
                        {(
                          intake.workItems.findIndex(
                            (item) => item.id === intake.activeWorkItemId,
                          ) + 1
                        ).toLocaleString(lang)}{' '}
                        ·{' '}
                      </>
                    )}
                    {t('intakeQuestionCount')}{' '}
                    {(questions.length ? selectedIndex + 1 : 0).toLocaleString(lang)}{' '}
                    {t('intakeOf')} {questions.length.toLocaleString(lang)}
                  </p>
                  {saveStatus}
                </div>
                <button
                  type="button"
                  onClick={() => setShowAll((value) => !value)}
                  className="min-h-11 rounded-xl px-2 py-2 text-sm text-amber-800 underline focus-visible:outline-2 focus-visible:outline-amber-700 dark:text-amber-200"
                >
                  {t(showAll ? 'intakeShowOne' : 'intakeShowAll')}
                </button>
              </div>
              <div className="space-y-6">
                {(intake.activeProjectionCurrent
                  ? showAll
                    ? questions
                    : currentQuestion
                      ? [currentQuestion]
                      : []
                  : []
                ).map((question) => (
                  <IntakeQuestionField
                    key={question.id}
                    question={question}
                    value={intake.answers[question.id]}
                    disabled={
                      disabled ||
                      (intake.isPendingFollowup(question.id) && question.group === 'scope')
                    }
                    invalid={
                      intake.activeWorkItem?.evaluation.invalidAnswerIds.includes(question.id) ??
                      false
                    }
                    onChange={(value) => {
                      navigationVersion.current += 1;
                      setQuestionId(question.id);
                      intake.answer(question.id, value);
                    }}
                  />
                ))}
              </div>
              {intake.dependentQuestionsPending && (
                <p
                  role="status"
                  className={
                    intake.activeProjectionCurrent
                      ? 'sr-only'
                      : 'text-sm text-slate-600 dark:text-slate-300'
                  }
                >
                  {t('intakeUpdatingQuestions')}
                </p>
              )}
              {!showAll && (
                <div className="sticky bottom-0 z-10 grid grid-cols-2 gap-2 border-t border-slate-100 bg-white py-2.5 dark:border-slate-700 dark:bg-slate-900 [&_button]:px-2">
                  <Button
                    variant="secondary"
                    contrast="strong"
                    state={
                      selectedIndex <= 0 || intake.dependentQuestionsPending
                        ? 'disabled'
                        : 'default'
                    }
                    onClick={() => moveQuestion(selectedIndex - 1)}
                  >
                    {t('intakePrevious')}
                  </Button>
                  <Button
                    variant="primary"
                    contrast="strong"
                    state={
                      (currentQuestion?.required &&
                        questionUnanswered(currentQuestion, intake.answers)) ||
                      (selectedIndex >= questions.length - 1 && !hasOtherUnansweredQuestions) ||
                      intake.dependentQuestionsPending ||
                      disabled ||
                      Boolean(safetyQuestion)
                        ? 'disabled'
                        : 'default'
                    }
                    onClick={() => void nextQuestion()}
                  >
                    {t('intakeNext')}
                  </Button>
                </div>
              )}
            </div>
          )}
          {session && (
            <div
              ref={safetyFocus}
              tabIndex={session.evaluation.readiness === 'safety_hold' ? -1 : undefined}
              data-testid={
                session.evaluation.readiness === 'safety_hold' ? 'intake-safety-alert' : undefined
              }
              role={session.evaluation.readiness === 'safety_hold' ? 'alert' : 'status'}
              className={`rounded-xl border p-3 text-sm leading-relaxed outline-none ${session.evaluation.readiness === 'safety_hold' ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100' : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'}`}
            >
              {session.evaluation.readiness === 'safety_hold' ? (
                <>
                  <p className="font-bold">{t('intakeSafetyHold')}</p>
                  <p className="mt-1">
                    {session.evaluation.safetyMessage?.[lang] ?? t('intakeSafetyPause')}
                  </p>
                </>
              ) : session.evaluation.canPublish ? (
                t(
                  session.evaluation.readiness === 'inspection'
                    ? 'intakeInspection'
                    : 'intakeReady',
                )
              ) : (
                t('intakeIncomplete')
              )}
              <p className="mt-1">
                {t('intakeProgress')}{' '}
                <bdi dir="ltr">
                  {session.evaluation.answeredCount.toLocaleString(lang)} /{' '}
                  {session.evaluation.totalRequired.toLocaleString(lang)}
                </bdi>
              </p>
              {session.evaluation.readiness === 'incomplete' && (
                <Button
                  variant="text"
                  contrast="strong"
                  state={disabled || !intake.saved ? 'disabled' : 'default'}
                  onClick={() => {
                    const missing =
                      session.evaluation.invalidAnswerIds[0] ??
                      session.evaluation.missingRequiredIds[0];
                    if (!missing) return;
                    const separator = missing.indexOf('.');
                    const itemId =
                      separator > 0 &&
                      intake.workItems.some((item) => item.id === missing.slice(0, separator))
                        ? missing.slice(0, separator)
                        : intake.workItems[0]?.id;
                    if (itemId) intake.selectWorkItem(itemId);
                    setQuestionId(
                      itemId && missing.startsWith(`${itemId}.`)
                        ? missing.slice(itemId.length + 1)
                        : missing,
                    );
                    setShowAll(false);
                    focusQuestion();
                  }}
                >
                  {t('intakeCompleteNext')}
                </Button>
              )}
            </div>
          )}
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {t('intakeTitle')}
            </h2>
            {!session && (
              <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {t('intakeIntro')}
              </p>
            )}
          </div>
          {!session && intake.drafts.isPending && (
            <p role="status" className="text-sm text-slate-600">
              {t('intakeLoading')}
            </p>
          )}
          {!session && intake.drafts.isError && (
            <div role="alert" className="space-y-2 text-sm text-red-700">
              <p>{t('intakeUnavailable')}</p>
              <Button
                variant="secondary"
                contrast="strong"
                onClick={() => void intake.drafts.refetch()}
              >
                {t('intakeRetry')}
              </Button>
            </div>
          )}
          {!session && intake.ownDrafts.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('intakeDrafts')}
              </h3>
              {intake.ownDrafts.map((draft) => (
                <article
                  key={draft.id}
                  className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700"
                >
                  <p className="break-words text-sm text-slate-700 dark:text-slate-200">
                    {draft.review.title[lang]}
                  </p>
                  <time
                    className="block text-xs text-slate-600 dark:text-slate-300"
                    dateTime={draft.updatedAt}
                  >
                    {new Date(draft.updatedAt).toLocaleString(lang)}
                  </time>
                  {discardId === draft.id ? (
                    <div className="space-y-2">
                      <p className="text-sm text-slate-900 dark:text-slate-100">
                        {t('intakeDiscardConfirm')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          contrast="strong"
                          state={intake.busy ? 'disabled' : 'default'}
                          onClick={() => void intake.discard(draft).then(() => setDiscardId(null))}
                        >
                          {t('intakeDiscard')}
                        </Button>
                        <Button variant="text" contrast="strong" onClick={() => setDiscardId(null)}>
                          {t('intakeDiscardCancel')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        contrast="strong"
                        state={intake.busy ? 'disabled' : 'default'}
                        onClick={() => void intake.resume(draft.id)}
                      >
                        {t('intakeResume')}
                      </Button>
                      <Button
                        variant="text"
                        contrast="strong"
                        state={intake.busy ? 'disabled' : 'default'}
                        onClick={() => setDiscardId(draft.id)}
                      >
                        {t('intakeDiscard')}
                      </Button>
                    </div>
                  )}
                </article>
              ))}
              <p className="text-sm text-slate-600 dark:text-slate-300">{t('intakeNewDraft')}</p>
            </div>
          )}
          {session && (
            <section
              aria-labelledby="intake-items-heading"
              className="space-y-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700"
              data-testid="intake-work-items"
            >
              <h3
                id="intake-items-heading"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                {t('intakeItems')}
              </h3>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {t('intakeItemsHint')}
              </p>
              <ol className="space-y-2">
                {intake.workItems.map((item, index) => {
                  const projection = session.workItems?.find((entry) => entry.id === item.id);
                  const assetQuestion = (projection ?? intake.activeWorkItem)?.questions.find(
                    (question) => question.id === 'asset',
                  );
                  const asset =
                    assetQuestion && item.answers.asset
                      ? answerLabel(item.answers.asset, assetQuestion, lang, t('intakeUnknown'))
                      : null;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-pressed={item.id === intake.activeWorkItemId}
                        data-testid={`intake-item-${index + 1}`}
                        onClick={() => {
                          intake.selectWorkItem(item.id);
                          setQuestionId(null);
                          focusQuestion();
                        }}
                        className={`w-full rounded-xl border p-3 text-start ${item.id === intake.activeWorkItemId ? 'border-amber-700 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-50' : 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'}`}
                      >
                        <span className="block text-sm font-semibold">
                          {t('intakeItem')} {(index + 1).toLocaleString(lang)} ·{' '}
                          {intake.catalog.data?.workTypeLabels[item.workType][lang]}
                        </span>
                        <span className="mt-1 block text-base">
                          {asset ?? t('intakeItemPending')}
                        </span>
                        <span className="mt-1 block text-xs">
                          {t(
                            projection?.evaluation.canPublish
                              ? 'intakeItemReady'
                              : 'intakeItemIncomplete',
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  contrast="strong"
                  state={
                    disabled || intake.workItems.length >= INTAKE_MAX_WORK_ITEMS
                      ? 'disabled'
                      : 'default'
                  }
                  onClick={() => {
                    intake.addWorkItem();
                    setQuestionId(null);
                    workTypeSelect.current?.focus();
                  }}
                >
                  {t('intakeAddItem')}
                </Button>
                {intake.workItems.length > 1 && intake.activeWorkItemId && (
                  <Button
                    variant="text"
                    contrast="strong"
                    state={disabled ? 'disabled' : 'default'}
                    onClick={() => {
                      intake.removeWorkItem(intake.activeWorkItemId!);
                      setQuestionId(null);
                    }}
                  >
                    {t('intakeRemoveItem')}
                  </Button>
                )}
              </div>
              {intake.workItems.length >= INTAKE_MAX_WORK_ITEMS && (
                <p className="text-sm text-slate-600 dark:text-slate-300">{t('intakeItemLimit')}</p>
              )}
            </section>
          )}
          <div>
            <label
              htmlFor="intake-work-type"
              className="mb-2 block text-sm font-semibold text-slate-800 dark:text-slate-100"
            >
              {t('intakeWorkType')}
            </label>
            <select
              id="intake-work-type"
              ref={workTypeSelect}
              disabled={disabled}
              value={intake.workType}
              onChange={(event) => {
                if (session) {
                  navigationVersion.current += 1;
                  setQuestionId(null);
                  if (!showAll) focusQuestion();
                }
                intake.changeWorkType(event.target.value as IntakeWorkType);
              }}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="" disabled>
                {t('intakeChooseWorkType')}
              </option>
              {intake.template.allowedWorkTypes.map((type) => (
                <option key={type} value={type}>
                  {intake.catalog.data?.workTypeLabels[type][lang]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label
                htmlFor="intake-description"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-100"
              >
                {t(descriptionKey)}
              </label>
              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">
                {t('wizardOptional')}
              </span>
            </div>
            <textarea
              id="intake-description"
              disabled={disabled}
              rows={3}
              maxLength={2000}
              value={intake.description}
              onChange={(event) => intake.changeDescription(event.target.value)}
              aria-describedby="intake-description-help"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
            <p
              id="intake-description-help"
              className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300"
            >
              {t(
                intake.workType === 'install' || intake.workType === 'replace'
                  ? 'intakeDescriptionInstallHint'
                  : 'intakeDescriptionHint',
              )}
            </p>
          </div>
          {!session ? (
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
          ) : intake.guest ? (
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {t('guestIntakeHint')}
            </p>
          ) : (
            <>
              <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                  {t('intakeAiIntro')}
                </p>
                {intake.workItems.length > 1 && (
                  <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                    {t('intakeItemAiHint')}
                  </p>
                )}
                <Button
                  variant="secondary"
                  contrast="strong"
                  fullWidth
                  state={
                    disabled ||
                    Boolean(intake.busy) ||
                    intake.dependentQuestionsPending ||
                    Boolean(safetyQuestion)
                      ? 'disabled'
                      : 'default'
                  }
                  leadingIcon={<Sparkles size={16} />}
                  onClick={() => void requestAssistance()}
                >
                  {intake.busy === 'assist' ? t('intakeAssisting') : t('intakeAssist')}
                </Button>
                {ai && (
                  <p
                    role="status"
                    className="text-sm leading-relaxed text-slate-700 dark:text-slate-200"
                  >
                    <strong>{t(ai.mode === 'ai' ? 'intakeAiUsed' : 'intakeGuided')}: </strong>
                    {ai.message[lang]}
                  </p>
                )}
                {ai?.mode === 'ai' && ai.suggestions.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {t('intakeAiSuggestions')}
                    </h3>
                    {ai.suggestions.map((suggestion) => {
                      const question = questions.find((item) => item.id === suggestion.fieldId);
                      if (!question) return null;
                      return (
                        <article
                          key={suggestion.fieldId}
                          className="space-y-2 rounded-xl border border-amber-200 bg-white p-3 dark:border-amber-900 dark:bg-slate-900"
                        >
                          <p className="text-sm text-slate-800 dark:text-slate-100">
                            {question.label[lang]}{' '}
                            <strong>
                              {answerLabel(suggestion.value, question, lang, t('intakeUnknown'))}
                            </strong>
                          </p>
                          <p className="break-words text-sm text-slate-600 dark:text-slate-300">
                            {t('intakeSuggestionSource')} “{suggestion.evidence}”
                          </p>
                          <Button
                            variant="secondary"
                            contrast="strong"
                            state={disabled ? 'disabled' : 'default'}
                            onClick={() => intake.answer(suggestion.fieldId, suggestion.value)}
                          >
                            {t('intakeApplySuggestion')}
                          </Button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {t('intakeDraftNote')}
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
