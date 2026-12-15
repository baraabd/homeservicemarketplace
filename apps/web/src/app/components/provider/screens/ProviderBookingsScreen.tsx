import { useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { bookingPath, useBookingScope } from '../bookings/booking-scope';
import { useLang } from '../../../i18n/LanguageContext';
import {
  flattenBookingPages,
  useProviderBookingPages,
} from '../../../hooks/provider/useProviderBookings';
import {
  ProviderButton,
  ProviderContainer,
  ProviderEmptyState,
  ProviderErrorState,
  ProviderNotice,
  ProviderPageHeader,
  ProviderSkeleton,
  ProviderStatusBadge,
} from '../../../features/provider-ui';
import {
  BOOKING_COPY,
  BOOKING_STATUS_TONE,
  bookingStatusLabel,
  formatBookingTime,
  formatOffer,
} from '../bookings/booking-copy';

// R17-E (E-5, E-7) — the provider's bookings, reachable on their own.
//
// Before this route the only booking surface was the accepted cards inside
// My Bids, which needs VIEW_MARKETPLACE. A RESTRICTED provider keeps
// MANAGE_BOOKINGS — "bookings already accepted are obligations to a seeker"
// (capability rank 4) — but had no screen that showed them. This list needs
// MANAGE_BOOKINGS only, exactly as GET /v1/provider/bookings does.
//
// R17-E closure — and it reaches every booking, not just the first page. The
// list reads the server's cursor pages (useProviderBookingPages); "Load more"
// asks for the next one only when the server said there is one, a later page
// that fails leaves the loaded rows usable with a retry of that same page,
// and focus moves to the first booking that arrived so keyboard and screen
// reader users continue where the list grew.

const COPY = {
  en: {
    title: 'Bookings',
    activeTitle: 'Active jobs',
    activeSubtitle:
      'Each job below uses a slot in your plan. Open its booking to start work or mark it finished once the work is done.',
    activeEmpty: 'No active jobs now',
    activeEmptyBody:
      'No booking is using your active job allowance. Return to the map to check for new requests.',
    map: 'Back to map',
    all: 'All bookings',
    openToStart: 'Open to start',
    openToFinish: 'Open to finish',
    subtitle: 'Jobs customers booked with you',
    loading: 'Loading your bookings…',
    failed: 'Couldn’t load your bookings.',
    retry: 'Try again',
    empty: 'No bookings yet',
    emptyBody: 'When a customer accepts one of your bids, the booking appears here.',
    restrictedTitle: 'You can’t take new work right now',
    restrictedBody:
      'Your existing bookings stay available: you can still start, complete or cancel them.',
    status: 'See account status',
    scheduledFor: 'Scheduled',
    asap: 'As soon as possible',
    open: 'Open',
    loadMore: 'Load more',
    loadingMore: 'Loading more bookings…',
    moreFailed: 'Couldn’t load more bookings.',
    moreFailedBody: 'The bookings above are still up to date.',
    allShown: 'All bookings shown',
    showing: (n: number) => `Showing ${n} bookings`,
  },
  ar: {
    title: 'الحجوزات',
    activeTitle: 'أعمالي النشطة',
    activeSubtitle:
      'كل حجز هنا يشغل مكانًا في باقتك. افتح الحجز لبدء العمل، وعند إنجازه سجّل انتهاءه لإتاحة مكان لطلب آخر.',
    activeEmpty: 'لا توجد أعمال نشطة الآن',
    activeEmptyBody:
      'لا يشغل أيّ حجز سعة باقتك الآن. ارجع إلى الخريطة للاطّلاع على الطلبات المتاحة.',
    map: 'العودة إلى الخريطة',
    all: 'كل الحجوزات',
    openToStart: 'فتح للبدء',
    openToFinish: 'فتح للإنهاء',
    subtitle: 'الأعمال التي حجزها العملاء معك',
    loading: 'جارٍ تحميل حجوزاتك…',
    failed: 'تعذّر تحميل حجوزاتك.',
    retry: 'إعادة المحاولة',
    empty: 'لا توجد حجوزات بعد',
    emptyBody: 'عندما يقبل عميل أحد عروضك، يظهر الحجز هنا.',
    restrictedTitle: 'لا يمكنك قبول أعمال جديدة حالياً',
    restrictedBody: 'تبقى حجوزاتك الحالية متاحة: لا يزال بإمكانك بدؤها أو إنهاؤها أو إلغاؤها.',
    status: 'عرض حالة الحساب',
    scheduledFor: 'الموعد',
    asap: 'في أقرب وقت ممكن',
    open: 'فتح',
    loadMore: 'عرض المزيد',
    loadingMore: 'جارٍ تحميل المزيد من الحجوزات…',
    moreFailed: 'تعذّر تحميل المزيد من الحجوزات.',
    moreFailedBody: 'الحجوزات المعروضة أعلاه لا تزال محدّثة.',
    allShown: 'تم عرض كل الحجوزات',
    showing: (n: number) => `عدد الحجوزات المعروضة: ${n}`,
  },
} as const;

export function ProviderBookingsScreen({ canTakeNewWork }: { canTakeNewWork: boolean }) {
  const { lang } = useLang();
  const language: 'en' | 'ar' = lang === 'ar' ? 'ar' : 'en';
  const c = COPY[language];
  const bookingCopy = BOOKING_COPY[language];
  const navigate = useNavigate();
  const scope = useBookingScope();
  const active = scope === 'active';
  const query = useProviderBookingPages({ scope });
  const items = useMemo(() => flattenBookingPages(query.data?.pages), [query.data]);
  const loadingMore = query.isFetchingNextPage;
  const moreFailed = query.isFetchNextPageError;
  // The map may have changed since a previous visit. Avoid showing a cached
  // booking as work to finish, or a cached empty list, until this read settles.
  const checkingSlots = active && query.isFetching && !query.isFetchedAfterMount;

  // Where focus goes once the requested page lands: the first new row.
  const firstNewIndex = useRef<number | null>(null);
  const rowRefs = useRef(new Map<string, HTMLAnchorElement>());
  useEffect(() => {
    const index = firstNewIndex.current;
    if (index === null || loadingMore) return;
    firstNewIndex.current = null;
    const next = items[index];
    if (next) rowRefs.current.get(next.id)?.focus();
  }, [items, loadingMore]);

  const loadMore = () => {
    // One page at a time: never a second request while one is in flight.
    if (!query.hasNextPage || loadingMore) return;
    firstNewIndex.current = items.length;
    void query.fetchNextPage({ cancelRefetch: false });
  };

  return (
    <div className="absolute inset-0 overflow-y-auto bg-pv-bg" data-testid="provider-bookings">
      <ProviderContainer width="form" className="flex flex-col gap-4 py-5">
        {active && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-pv-label font-semibold text-pv-accent">
            {canTakeNewWork && (
              <Link
                to="/provider/jobs"
                className="inline-flex min-h-11 items-center gap-1 rounded-xl focus-visible:outline"
              >
                <ChevronLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
                {c.map}
              </Link>
            )}
            <Link
              to={bookingPath()}
              className="inline-flex min-h-11 items-center rounded-xl underline underline-offset-4 focus-visible:outline"
            >
              {c.all}
            </Link>
          </div>
        )}
        <ProviderPageHeader
          title={active ? c.activeTitle : c.title}
          subtitle={active ? c.activeSubtitle : c.subtitle}
        />
        {!canTakeNewWork && (
          <ProviderNotice
            tone="blocked"
            title={c.restrictedTitle}
            description={c.restrictedBody}
            actionLabel={c.status}
            onAction={() => navigate('/provider/status')}
            data-testid="provider-bookings-restricted"
          />
        )}
        {query.isPending || checkingSlots ? (
          <ProviderSkeleton rows={3} label={c.loading} />
        ) : query.isError && (!query.data || (active && query.isRefetchError)) ? (
          <ProviderErrorState
            title={c.failed}
            retryLabel={c.retry}
            onRetry={() => void query.refetch()}
            testId="provider-bookings-error"
          />
        ) : items.length === 0 ? (
          <ProviderEmptyState
            title={active ? c.activeEmpty : c.empty}
            description={active ? (canTakeNewWork ? c.activeEmptyBody : undefined) : c.emptyBody}
          />
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {items.map((b) => {
                const service =
                  (language === 'ar' ? b.service.categoryLabelAr : b.service.categoryLabelEn) ??
                  b.service.customServiceText ??
                  '';
                const offer = formatOffer(
                  b.priceAmount,
                  b.currency,
                  b.amountScale,
                  b.pricingType,
                  language,
                );
                return (
                  <li key={b.id}>
                    <Link
                      ref={(node) => {
                        if (node) rowRefs.current.set(b.id, node);
                        else rowRefs.current.delete(b.id);
                      }}
                      to={bookingPath(scope, b.id)}
                      data-testid={`provider-booking-row-${b.id}`}
                      data-status={b.status}
                      className="flex min-h-[44px] items-start gap-3 rounded-xl border border-pv-border bg-pv-surface p-4 text-start transition-colors hover:border-pv-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-pv-heading font-semibold text-pv-text">
                          {service}
                        </p>
                        <p
                          dir="auto"
                          className="mt-0.5 break-words text-start text-pv-label text-pv-muted"
                        >
                          {b.seeker.firstName} · {b.seeker.city}
                        </p>
                        <p className="mt-1 text-pv-label text-pv-text">
                          <bdi dir="ltr">{offer.value}</bdi> {offer.basis}
                        </p>
                        <p className="mt-0.5 text-pv-help text-pv-muted">
                          {c.scheduledFor}:{' '}
                          {b.scheduledAt ? formatBookingTime(b.scheduledAt, language) : c.asap}
                        </p>
                      </div>
                      <div className="flex flex-shrink-0 flex-col items-end gap-2">
                        <ProviderStatusBadge
                          tone={BOOKING_STATUS_TONE[b.status]}
                          label={bookingStatusLabel(bookingCopy, b.status, b.execution)}
                        />
                        <span className="inline-flex items-center gap-1 text-pv-label font-semibold text-pv-accent">
                          {active
                            ? b.status === 'SCHEDULED'
                              ? c.openToStart
                              : c.openToFinish
                            : c.open}
                          <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
                        </span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <p className="sr-only" aria-live="polite" data-testid="provider-bookings-count">
              {c.showing(items.length)}
            </p>
            {moreFailed && (
              <div className="flex flex-col gap-2" data-testid="provider-bookings-more-error">
                <ProviderNotice tone="danger" title={c.moreFailed} description={c.moreFailedBody} />
                <ProviderButton tone="secondary" onClick={loadMore} disabled={loadingMore}>
                  {c.retry}
                </ProviderButton>
              </div>
            )}
            {query.hasNextPage && !moreFailed ? (
              <ProviderButton
                tone="secondary"
                size="block"
                onClick={loadMore}
                disabled={loadingMore}
                aria-busy={loadingMore}
                data-testid="provider-bookings-load-more"
              >
                {loadingMore ? c.loadingMore : c.loadMore}
              </ProviderButton>
            ) : null}
            {!query.hasNextPage && (query.data?.pages.length ?? 0) > 1 ? (
              <p
                className="text-center text-pv-label text-pv-muted"
                data-testid="provider-bookings-end"
              >
                {c.allShown}
              </p>
            ) : null}
          </>
        )}
      </ProviderContainer>
    </div>
  );
}
