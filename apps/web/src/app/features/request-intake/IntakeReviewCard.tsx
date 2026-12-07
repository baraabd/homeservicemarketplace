import { useEffect, useRef } from 'react';
import type { IntakeSessionView } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';

export function IntakeReviewCard({
  session,
  compact = false,
  focusHeading = false,
}: {
  session: IntakeSessionView;
  compact?: boolean;
  focusHeading?: boolean;
}) {
  const { t, lang } = useLang();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (compact || !focusHeading) return;
    const heading = headingRef.current;
    // Focusing the entire tall card can align its bottom with the viewport.
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'start', inline: 'nearest', behavior: 'auto' });
  }, [compact, focusHeading, session.id]);
  return (
    <section
      className="mb-4 space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-start dark:border-slate-700 dark:bg-slate-900"
      aria-labelledby="intake-review-heading"
      data-testid="intake-review"
    >
      <h2
        ref={headingRef}
        tabIndex={focusHeading && !compact ? -1 : undefined}
        id="intake-review-heading"
        className="text-base font-bold text-slate-900 outline-none dark:text-slate-100"
      >
        {compact ? t('intakePublishedScope') : t('intakeReviewTitle')}
      </h2>
      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
        {session.review.title[lang]}
      </h3>
      <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-slate-700 dark:text-slate-200">
        {session.review.summary[lang]}
      </p>
      {!compact && (
        <dl className="space-y-3">
          {session.review.observations.map((observation) => (
            <div
              key={observation.questionId}
              className="border-t border-slate-200 pt-2 dark:border-slate-700"
            >
              <dt className="text-sm text-slate-600 dark:text-slate-300">
                {observation.label[lang]}
              </dt>
              <dd className="mt-1 break-words text-base font-medium text-slate-900 dark:text-slate-100">
                {observation.value[lang]}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {session.review.requiresInspection && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {t('intakeInspection')}
        </p>
      )}
      {session.review.unknowns.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('intakeUnknowns')}
          </h3>
          <ul className="list-inside list-disc space-y-1 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
            {session.review.unknowns.map((unknown, index) => (
              <li key={index}>{unknown[lang]}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {session.review.disclaimer[lang]}
      </p>
    </section>
  );
}
