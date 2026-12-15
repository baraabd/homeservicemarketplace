// R11 — a provider's rating, as the server derived it from real reviews.
//
// A provider nobody has reviewed has no rating. Showing "0.0" with five empty
// stars says they were rated badly, which is false; this says what is true.

import { Star } from 'lucide-react';

interface ProviderRatingProps {
  ratingAvg: number | null | undefined;
  reviewCount: number | null | undefined;
  lang: 'en' | 'ar';
  className?: string;
}

/** True when there is at least one counted review to show a rating for. */
function hasRating(reviewCount: number | null | undefined): boolean {
  return typeof reviewCount === 'number' && reviewCount > 0;
}

export function ProviderRating({ ratingAvg, reviewCount, lang, className }: ProviderRatingProps) {
  if (!hasRating(reviewCount)) {
    return (
      <p
        className={`text-slate-600 dark:text-slate-300 text-xs ${className ?? ''}`}
        data-testid="provider-rating-none"
      >
        {lang === 'ar' ? 'لا توجد تقييمات بعد' : 'No reviews yet'}
      </p>
    );
  }
  const rating = ratingAvg ?? 0;
  const count = reviewCount as number;
  const shown = rating.toFixed(1);
  const label =
    lang === 'ar'
      ? `التقييم ${shown} من 5، ${count} تقييم`
      : `Rated ${shown} out of 5, ${count} ${count === 1 ? 'review' : 'reviews'}`;
  return (
    <div
      className={`flex items-center gap-2 flex-wrap ${className ?? ''}`}
      role="img"
      aria-label={label}
      data-testid="provider-rating"
      data-review-count={count}
    >
      <span className="flex items-center gap-0.5" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((index) => {
          const fraction = Math.max(0, Math.min(1, Number(shown) - index));
          return (
            <span className="relative inline-flex shrink-0" key={index}>
              <Star size={13} className="text-slate-300" />
              <span
                className="absolute inset-y-0 start-0 overflow-hidden"
                style={{ width: `${fraction * 100}%` }}
              >
                <Star size={13} className="max-w-none fill-amber-400 text-amber-600" />
              </span>
            </span>
          );
        })}
      </span>
      <span className="text-slate-600 dark:text-slate-300 text-xs" aria-hidden="true">
        {shown} · {count} {lang === 'ar' ? 'تقييم' : count === 1 ? 'review' : 'reviews'}
      </span>
    </div>
  );
}
