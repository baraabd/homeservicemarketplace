import { useEffect, useRef } from 'react';
import { ListChecks, Pencil } from 'lucide-react';
import {
  INTAKE_SHARED_QUESTION_IDS,
  type IntakeAnswers,
  type IntakeQuestion,
  type IntakeReviewObservation,
  type IntakeSessionView,
} from '@homeservicemarketplace/contracts';
import { answerLabel } from './answerLabel';
import { useIntakeLang } from './useIntakeLang';

type EditAnswer = (questionId: string, itemId?: string) => void;

const sharedIds = new Set<string>(INTAKE_SHARED_QUESTION_IDS);

function ReviewAnswers({
  questions,
  observations,
  answers,
  itemId,
  itemLabel,
  onEditAnswer,
}: {
  questions: IntakeQuestion[];
  observations: IntakeReviewObservation[];
  answers: IntakeAnswers;
  itemId?: string;
  itemLabel?: string;
  onEditAnswer?: EditAnswer;
}) {
  const { t, lang } = useIntakeLang();
  // The review omits skipped questions. Use the acknowledged branch for order and
  // edit targets, and keep additional saved observations (e.g. legacy notes) read-only.
  const remaining = new Map(observations.map((entry) => [entry.questionId, entry]));
  const rows = questions.map((question) => {
    const { id } = question;
    const observation = remaining.get(id);
    remaining.delete(id);
    return {
      id,
      label: (observation?.label ?? question.label)[lang],
      value:
        observation?.value[lang] ??
        answerLabel(answers[id] ?? null, question, lang, t('intakeUnknown')),
      editable: true,
    };
  });
  for (const { questionId, label, value } of remaining.values()) {
    rows.push({ id: questionId, label: label[lang], value: value[lang], editable: false });
  }
  if (!rows.length) return null;
  return (
    <dl className="divide-y divide-slate-100 dark:divide-slate-700">
      {rows.map(({ id, label, value, editable }) => (
        <div key={id} className={`relative py-3 ${editable && onEditAnswer ? 'pe-14' : ''}`}>
          <dt className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">{label}</dt>
          <dd className="mt-1 whitespace-pre-wrap text-base leading-relaxed">
            {value ? (
              <bdi className="font-semibold">{value}</bdi>
            ) : (
              <span className="text-sm text-slate-600 dark:text-slate-300">
                {t('intakeSkipped')}
              </span>
            )}
            {editable && onEditAnswer && (
              <button
                type="button"
                data-testid={`edit-answer-${id}`}
                aria-label={[t('intakeEditAnswer'), itemLabel, label].filter(Boolean).join(' · ')}
                className="absolute end-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-xl bg-amber-50 text-amber-800 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:bg-amber-950 dark:text-amber-200 dark:hover:bg-amber-900"
                onClick={() => onEditAnswer(id, itemId)}
              >
                <Pencil size={17} aria-hidden />
              </button>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function IntakeReviewCard({
  session,
  compact = false,
  focusHeading = false,
  onEditAnswer,
}: {
  session: IntakeSessionView;
  compact?: boolean;
  focusHeading?: boolean;
  onEditAnswer?: EditAnswer;
}) {
  const { t, lang } = useIntakeLang();
  const { review, workItems } = session;
  const items = review.workItems;
  const multipleItems = items && items.length > 1;
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (compact || !focusHeading) return;
    const heading = headingRef.current;
    // Focusing the entire tall card can align its bottom with the viewport.
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'start', inline: 'nearest', behavior: 'auto' });
  }, [compact, focusHeading, session.id]);
  const summary = (
    <p className="whitespace-pre-wrap text-base leading-relaxed text-slate-700 dark:text-slate-200">
      {review.summary[lang]}
    </p>
  );
  return (
    <section
      className="mb-4 min-w-0 space-y-4 text-start text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100"
      aria-labelledby="intake-review-heading"
      data-testid="intake-review"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
          <ListChecks size={22} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={focusHeading && !compact ? -1 : undefined}
            id="intake-review-heading"
            className="scroll-mt-2 text-lg font-bold leading-relaxed outline-none"
          >
            {compact ? t('intakePublishedScope') : t('intakeReviewTitle')}
          </h2>
          <h3 className="mt-1 text-sm font-medium text-slate-600 dark:text-slate-300">
            {review.title[lang]}
          </h3>
        </div>
      </div>
      {compact && !multipleItems ? (
        summary
      ) : (
        <ReviewAnswers
          questions={
            multipleItems ? session.questions.filter((q) => sharedIds.has(q.id)) : session.questions
          }
          observations={
            multipleItems
              ? review.observations.filter((o) => sharedIds.has(o.questionId))
              : review.observations
          }
          answers={session.answers}
          itemId={workItems?.[0]?.id}
          onEditAnswer={compact ? undefined : onEditAnswer}
        />
      )}
      {multipleItems && (
        <ol className="space-y-4" aria-label={t('intakeItems')}>
          {items.map((item, index) => {
            const projection = workItems?.find((entry) => entry.id === item.id);
            const itemLabel = `${t('intakeItem')} ${(index + 1).toLocaleString(lang)}`;
            return (
              <li
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white px-3 py-1 dark:border-slate-700 dark:bg-slate-900"
                data-testid={`intake-review-item-${index + 1}`}
              >
                <h4 className="py-2 text-base font-semibold">
                  {itemLabel} · {item.title[lang]}
                </h4>
                {compact ? (
                  <p className="whitespace-pre-wrap pb-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                    {item.summary[lang]}
                  </p>
                ) : (
                  <ReviewAnswers
                    questions={projection?.questions.filter((q) => !sharedIds.has(q.id)) ?? []}
                    observations={item.observations}
                    answers={projection?.answers ?? {}}
                    itemId={item.id}
                    itemLabel={itemLabel}
                    onEditAnswer={onEditAnswer}
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}
      {(!compact || multipleItems) && session.description && (
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
          <h3 className="mb-1 text-sm font-semibold">{t('intakeCustomerNote')}</h3>
          <p className="whitespace-pre-wrap text-base leading-relaxed">
            <bdi>{session.description}</bdi>
          </p>
        </div>
      )}
      {review.requiresInspection && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {t('intakeInspection')}
        </p>
      )}
      {review.unknowns.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">{t('intakeUnknowns')}</h3>
          <ul className="list-inside list-disc space-y-1 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
            {review.unknowns.map((unknown, index) => (
              <li key={index}>{unknown[lang]}</li>
            ))}
          </ul>
        </div>
      )}
      {!compact && (
        <details className="rounded-xl border border-slate-200 px-3 dark:border-slate-700">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-amber-800 focus-visible:outline-2 focus-visible:outline-amber-700 dark:text-amber-200">
            {t('intakeFullSummary')}
          </summary>
          <div className="pb-3">{summary}</div>
        </details>
      )}
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {review.disclaimer[lang]}
      </p>
    </section>
  );
}
