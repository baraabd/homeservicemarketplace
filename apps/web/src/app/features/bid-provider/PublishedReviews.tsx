import type { BidProviderReview } from '@homeservicemarketplace/contracts';
import { Star } from 'lucide-react';
import type { Lang } from '../../i18n/translations';
import { workDate } from './work-date';

export function PublishedReviews({
  reviews,
  lang,
}: {
  reviews: readonly BidProviderReview[];
  lang: Lang;
}) {
  return (
    <ul className="divide-y divide-slate-200 dark:divide-slate-700">
      {reviews.map((review, index) => (
        <li key={`${review.createdAt}-${index}`} className="space-y-2 py-3 first:pt-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-sm font-bold">
              <Star className="fill-amber-400 text-amber-600" size={16} aria-hidden />
              <bdi dir="ltr">{review.rating} / 5</bdi>
            </span>
            <time
              dateTime={review.createdAt}
              className="text-xs text-slate-600 dark:text-slate-300"
            >
              {workDate(review.createdAt, lang)}
            </time>
          </div>
          {review.comment && (
            <p dir="auto" className="whitespace-pre-wrap text-[15px] leading-relaxed">
              {review.comment}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
