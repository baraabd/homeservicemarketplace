import type { ReactNode } from 'react';
import { ListChecks } from 'lucide-react';
import { unanswered, type useQuestionNavigation } from './useQuestionNavigation';
import { useIntakeLang } from './useIntakeLang';
import { IntakeQuestionField } from './IntakeQuestionField';
import type { RequestIntakeController } from './useRequestIntake';

export function IntakeQuestions({
  intake,
  navigation,
  disabled,
  saveStatus,
}: {
  intake: RequestIntakeController;
  navigation: ReturnType<typeof useQuestionNavigation>;
  disabled: boolean;
  saveStatus: ReactNode;
}) {
  const { t, lang } = useIntakeLang();
  const {
    questions,
    currentQuestion,
    selectedIndex,
    isFirstItem,
    questionFocus,
    showAll,
    backward,
    toggleAll,
    changeAnswer,
    hasNext,
  } = navigation;
  const readiness = intake.session?.evaluation.readiness;
  return (
    <div className="flex min-w-0 grow flex-col gap-3" data-testid="intake-questions">
      <div
        ref={questionFocus}
        tabIndex={-1}
        className="flex scroll-mt-2 flex-wrap items-center justify-between gap-1 outline-none"
        aria-labelledby="intake-question-position"
        aria-describedby={
          !showAll && currentQuestion && intake.activeProjectionCurrent
            ? `intake-${currentQuestion.id}-label`
            : undefined
        }
        role="region"
      >
        <div className="min-w-0">
          <p
            id="intake-question-position"
            className="text-base font-bold text-slate-900 dark:text-slate-200"
            aria-live="polite"
          >
            {intake.workItems.length > 1 && (
              <>
                {t('intakeItem')}{' '}
                {(
                  intake.workItems.findIndex((item) => item.id === intake.activeWorkItemId) + 1
                ).toLocaleString(lang)}{' '}
                ·{' '}
              </>
            )}
            {t('intakeQuestionCount')}{' '}
            {(questions.length ? selectedIndex + 1 : 0).toLocaleString(lang)} {t('intakeOf')}{' '}
            {questions.length.toLocaleString(lang)}
          </p>
          {saveStatus}
        </div>
        <button
          type="button"
          onClick={toggleAll}
          aria-expanded={showAll}
          aria-controls="intake-fields"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-amber-50 px-2.5 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-200"
        >
          <ListChecks size={17} aria-hidden />
          {t(showAll ? 'intakeShowOne' : 'intakeShowAll')}
        </button>
      </div>
      {!showAll && (
        <div className="flex gap-1" aria-hidden>
          {questions.map((question) => {
            const answered =
              !unanswered(question, intake.answers) &&
              !intake.activeWorkItem?.evaluation.invalidAnswerIds.includes(question.id);
            return (
              <span
                key={question.id}
                className={`h-1 flex-1 rounded-full motion-safe:transition-colors ${question.id === currentQuestion?.id ? 'bg-amber-600' : answered ? 'bg-emerald-600' : 'bg-slate-200 dark:bg-slate-700'}`}
              />
            );
          })}
        </div>
      )}
      {!isFirstItem && (
        <p className="rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-600 dark:bg-slate-900 dark:text-slate-300">
          {t('intakeSharedNotice')}
        </p>
      )}

      {showAll && (
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{t('intakeTitle')}</h2>
      )}
      <div id="intake-fields" className="min-w-0 space-y-6 py-2">
        {(intake.activeProjectionCurrent
          ? showAll
            ? questions
            : currentQuestion
              ? [currentQuestion]
              : []
          : []
        ).map((question) => (
          <IntakeQuestionField
            key={`${intake.activeWorkItemId}:${question.id}`}
            question={question}
            direction={showAll ? undefined : backward ? 'back' : 'forward'}
            autoAdvance={
              !showAll &&
              question.kind === 'single_choice' &&
              hasNext &&
              readiness !== 'safety_hold' &&
              !intake.session?.evaluation.canPublish
            }
            value={intake.answers[question.id]}
            disabled={
              disabled || (intake.isPendingFollowup(question.id) && question.group === 'scope')
            }
            invalid={
              intake.activeWorkItem?.evaluation.invalidAnswerIds.includes(question.id) ?? false
            }
            onChange={(value, commit) => changeAnswer(question, value, commit)}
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
    </div>
  );
}
