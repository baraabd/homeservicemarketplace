import type { ReactNode } from 'react';
import { BadgeCheck, CalendarDays, ChevronRight, Clock3, Star } from 'lucide-react';

import {
  BidMessageButton,
  type BidMessageProps,
} from '../../features/bid-provider/BidMessageButton';
import { ProviderAvatar } from '../provider/ProviderProfilePreview';
import { ProviderRating } from './ProviderRating';

export interface ProBidCardProps extends BidMessageProps {
  initials: string;
  avatarBg: string;
  avatarColor: string;
  avatarUrl?: string;
  rating: number;
  reviewCount: number;
  jobCount: number;
  price: string;
  unit: string;
  verified: boolean;
  topPro: boolean;
  duration?: string;
  onBook?: (opener: HTMLButtonElement) => void;
  onViewProfile?: (opener: HTMLButtonElement) => void;
  trailingSlot?: ReactNode;
  callAction?: ReactNode;
  showPrice: boolean;
}

export function ProBidCard({
  initials,
  avatarBg,
  avatarColor,
  avatarUrl,
  rating,
  reviewCount,
  jobCount,
  price,
  unit,
  verified,
  topPro,
  duration,
  trailingSlot,
  callAction,
  onBook,
  onViewProfile,
  showPrice,
  ...message
}: ProBidCardProps) {
  const { name, lang } = message;
  const ar = lang === 'ar';
  const profileLabel = ar ? 'عرض الملف المهني' : 'View profile';
  return (
    <article className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm wrap-anywhere dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <div className="relative flex items-start gap-3">
        <div
          className={`mt-1 grid size-14 shrink-0 place-items-center overflow-hidden rounded-2xl text-lg font-bold ${avatarBg} ${avatarColor}`}
          aria-hidden
        >
          {avatarUrl ? <ProviderAvatar avatarUrl={avatarUrl} displayName={name} /> : initials}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-1.5 font-bold">
            <bdi>{name}</bdi>
            {verified && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-800 dark:text-sky-200">
                <BadgeCheck size={16} aria-hidden />
                {ar ? 'موثّق' : 'Verified'}
              </span>
            )}
            {topPro && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-800 dark:text-amber-200">
                <Star size={14} aria-hidden />
                {ar ? 'مهني متميز' : 'Top Pro'}
              </span>
            )}
          </h3>
          <ProviderRating
            ratingAvg={rating}
            reviewCount={reviewCount}
            lang={lang}
            className="mt-1 "
          />
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {ar
              ? `${jobCount} عمل مكتمل`
              : `${jobCount} ${jobCount === 1 ? 'job' : 'jobs'} completed`}
          </p>
          {onViewProfile && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`${profileLabel} · ${name}`}
              className="flex min-h-11 items-center gap-1 rounded-lg text-sm font-bold text-amber-800 after:absolute after:inset-0 hover:underline focus-visible:outline-2 focus-visible:outline-amber-700 dark:text-amber-300"
              onClick={(event) => onViewProfile(event.currentTarget)}
            >
              {profileLabel}
              <ChevronRight aria-hidden size={16} className="rtl:rotate-180" />
            </button>
          )}
        </div>
      </div>
      {trailingSlot}
      {(showPrice || duration) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-700">
          {showPrice && (
            <div className="min-w-0">
              <p className="text-xl font-extrabold leading-tight">
                <bdi dir="ltr">{price}</bdi>
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">{unit}</p>
            </div>
          )}
          {duration && (
            <span className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2 py-1.5 text-xs font-medium text-emerald-900">
              <Clock3 size={14} aria-hidden />
              {ar ? 'مدة التنفيذ المتوقّعة' : 'Estimated duration'} · {duration}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <BidMessageButton {...message} />
        {callAction}
        {onBook && (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => onBook(event.currentTarget)}
            className="flex min-h-12 min-w-28 flex-[1.4] items-center justify-center gap-2 rounded-2xl bg-amber-400 px-3 text-sm font-bold text-slate-950 hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-amber-800"
          >
            <CalendarDays size={18} aria-hidden />
            {ar ? 'مراجعة العرض' : 'Review offer'}
          </button>
        )}
      </div>
    </article>
  );
}
