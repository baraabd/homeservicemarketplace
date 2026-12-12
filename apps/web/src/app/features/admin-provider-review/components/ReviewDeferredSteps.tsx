import { Link } from 'react-router';
import type { ProviderReviewSnapshot } from '@homeservicemarketplace/contracts';
import { formatReviewDate } from '../format-review-date';
import { ReviewBanner } from './ReviewPrimitives';

const STEP_LABELS = {
  PORTFOLIO: { ar: 'صور الأعمال', en: 'Portfolio images' },
  WORKING_HOURS: { ar: 'ساعات العمل', en: 'Working hours' },
  PUBLIC_PROFILE: { ar: 'الملف التعريفي', en: 'Public profile' },
};

/** A historical snapshot is evidence of deferral, never evidence of successful recovery. */
export function ReviewDeferredSteps({
  snapshot,
  lang,
}: {
  snapshot: ProviderReviewSnapshot | null;
  lang: 'ar' | 'en';
}) {
  const steps = snapshot?.deferredSteps ?? [];
  if (!steps.length) return null;
  const ar = lang === 'ar';
  return (
    <ReviewBanner tone="warning">
      <section className="ar-stack" aria-labelledby="review-deferred-heading">
        <h2 id="review-deferred-heading" className="font-bold">
          {ar ? 'خطوات مؤجلة بسبب أعطال تقنية' : 'Steps deferred after technical failures'}
        </h2>
        <p>
          {ar
            ? 'سُجلت هذه الخطوات مؤجلة في النسخة المعروضة. راجع البيانات الحالية للتأكد من استكمالها. إرسال الطلب للمراجعة أو إغلاق تذكرة العطل لا يعني اكتمال الخطوة أو منح صلاحية العمل.'
            : 'These steps were deferred in the displayed snapshot. Check the current profile for completion. Submitting for review or resolving an incident does not complete the step or authorize work.'}
        </p>
        <ul className="ar-stack">
          {steps.map((step) => (
            <li key={step.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{STEP_LABELS[step.taskId][lang]}</strong>
                {' · '}
                <time dateTime={step.createdAt}>{formatReviewDate(step.createdAt, lang, '—')}</time>
              </span>
              <Link
                className="ar-button"
                to={`/admin/technical-errors/${encodeURIComponent(step.incidentId)}`}
              >
                {ar ? 'عرض تذكرة العطل' : 'View incident ticket'}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </ReviewBanner>
  );
}
