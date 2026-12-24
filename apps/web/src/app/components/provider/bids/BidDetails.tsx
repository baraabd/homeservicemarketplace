import type { MyBidSummary } from '@homeservicemarketplace/contracts';
import {
  Clock3,
  Hammer,
  MapPin,
  PaintRoller,
  Snowflake,
  Sparkles,
  Tag,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

import { useLang } from '../../../i18n/LanguageContext';
import {
  formatRelativeTime,
  iconForCategorySlug,
} from '../../../../lib/provider/available-jobs-adapter';
import { formatWorkDuration } from '../../../../lib/format-work-duration';
import { formatOffer } from '../bookings/booking-copy';
import { RequestDistance } from '../RequestDistance';
import { RequestNotes } from '../../ds/RequestNotes';
import { BidNote } from '../../ds/BidNote';
import { BID_DISPLAY } from './bid-status';

const serviceIcons = new Map<string, LucideIcon>([
  ['plumbing', Wrench],
  ['electrical', Zap],
  ['cleaning', Sparkles],
  ['carpentry', Hammer],
  ['painting', PaintRoller],
  ['air-conditioning', Snowflake],
  ['ac-repair', Snowflake],
]);

export function BidDetails({ bid, title }: { bid: MyBidSummary; title: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { request } = bid;
  const { category } = request;
  const ServiceIcon = category && serviceIcons.get(category.slug);
  const { icon: StatusIcon, tint, [lang]: statusLabel } = BID_DISPLAY[bid.status];
  const offer = formatOffer(bid.amount, bid.currency, bid.amountScale, bid.pricingType, lang);
  const duration = formatWorkDuration(bid.responseTimeMinutes, lang);

  return (
    <>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-2xl bg-pv-accent-subtle text-pv-display text-pv-accent"
        >
          {ServiceIcon ? (
            <ServiceIcon size={23} strokeWidth={1.9} />
          ) : (
            iconForCategorySlug(category?.slug ?? null)
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <h2 className="min-w-0 text-pv-title leading-6 font-extrabold text-pv-text wrap-anywhere">
              <bdi>{title || (ar ? 'خدمة أخرى' : 'Other service')}</bdi>
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-pv-help font-bold ${tint}`}
              data-testid={`provider-bid-status-${bid.id}`}
            >
              <StatusIcon size={15} aria-hidden="true" />
              {statusLabel}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-pv-label text-pv-muted">
            {request.city?.trim() && (
              <>
                <span className="inline-flex min-w-0 items-center gap-1 wrap-anywhere">
                  <MapPin size={14} className="shrink-0" aria-hidden="true" />
                  <bdi>{request.city}</bdi>
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <time dateTime={bid.submittedAt}>{formatRelativeTime(bid.submittedAt, lang)}</time>
          </div>
        </div>
      </div>
      <RequestDistance
        lang={lang}
        distanceKm={request.distanceKm}
        estimatedDistanceKm={request.estimatedDistanceKm}
      />

      <dl className="grid grid-cols-[1fr_1fr] min-[375px]:grid-cols-[1.15fr_1fr] items-start rounded-2xl bg-pv-bg py-3 dark:bg-pv-surface-sunken">
        <div
          className="min-w-0 px-2 min-[375px]:px-3 sm:px-4"
          data-testid={`provider-bid-price-${bid.id}`}
        >
          <dt className="flex items-center gap-1.5 text-pv-label font-semibold text-pv-muted">
            <Tag size={15} aria-hidden="true" />
            <span className="first-letter:uppercase">{offer.basis}</span>
          </dt>
          <dd className="mt-1 text-pv-heading min-[375px]:text-pv-title leading-6 font-extrabold text-pv-text tabular-nums wrap-anywhere">
            <bdi dir="ltr">{offer.value}</bdi>
          </dd>
        </div>
        <div className="min-w-0 border-s border-pv-border px-2 min-[375px]:px-3 sm:px-4">
          <dt className="flex items-center gap-1.5 text-pv-label font-semibold text-pv-muted">
            <Clock3 size={15} aria-hidden="true" />
            {ar ? 'مدة التنفيذ المتوقّعة' : 'Estimated duration'}
          </dt>
          <dd className="mt-1 text-pv-body min-[375px]:text-pv-heading leading-6 font-bold text-pv-text wrap-anywhere">
            {duration || (ar ? 'غير محددة' : 'Not specified')}
          </dd>
        </div>
      </dl>
      <RequestNotes description={request.description} lang={lang} collapsible compact />
      <BidNote note={bid.note} lang={lang} viewer="provider" />
    </>
  );
}
