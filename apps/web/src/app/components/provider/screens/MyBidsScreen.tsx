import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { BidStatus } from '@homeservicemarketplace/contracts';
import { motion, useReducedMotion } from 'motion/react';
import { Briefcase, ChevronRight, Loader2, Undo2 } from 'lucide-react';

import { useLang } from '../../../i18n/LanguageContext';
import { flattenBidPages, useMyBidPages, useWithdrawBid } from '../../../hooks/provider/useMyBids';
import {
  ProviderButton,
  ProviderConfirmDialog,
  ProviderErrorState,
  ProviderNotice,
  ProviderSkeleton,
  ProviderStatusBadge,
} from '../../../features/provider-ui';
import { BidOverview } from '../bids/BidOverview';
import { BidDetails } from '../bids/BidDetails';
import { BID_DISPLAY, bidTotals, readBidStatus, type BidTotals } from '../bids/bid-status';
import { BookingActions } from '../bookings/BookingActions';
import { ProviderMessageButton } from '../bookings/ProviderMessageButton';
import {
  BOOKING_COPY,
  BOOKING_STATUS_TONE,
  bookingStatusLabel,
  classifyActionError,
} from '../bookings/booking-copy';

/** Withdraw one pending bid: confirm, then report what the server said. */
function WithdrawBid({ bidId, lang }: { bidId: string; lang: 'en' | 'ar' }) {
  const { dir } = useLang();
  const copy = BOOKING_COPY[lang];
  const withdraw = useWithdrawBid();
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<'done' | ReturnType<typeof classifyActionError> | null>(
    null,
  );
  const message =
    result === null
      ? null
      : result === 'done'
        ? copy.withdraw.done
        : result === 'CONFLICT'
          ? copy.withdraw.conflict
          : copy.errors[result];
  return (
    <div className="flex flex-col gap-1">
      <button
        ref={trigger}
        type="button"
        onClick={() => setConfirming(true)}
        disabled={withdraw.isPending}
        aria-busy={withdraw.isPending}
        data-testid={`provider-bid-withdraw-${bidId}`}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-pv-border-strong text-pv-label font-bold text-pv-muted transition-colors hover:bg-pv-danger-bg hover:text-pv-danger disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
      >
        {withdraw.isPending ? (
          <Loader2
            size={14}
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
        ) : (
          <Undo2 aria-hidden="true" size={16} />
        )}
        {withdraw.isPending ? copy.withdraw.pending : copy.withdraw.action}
      </button>
      {message && (
        <p
          role={result === 'done' ? 'status' : 'alert'}
          aria-live={result === 'done' ? 'polite' : undefined}
          data-testid={`provider-bid-withdraw-result-${bidId}`}
          data-result={result ?? undefined}
          className={`text-center text-pv-label font-semibold ${
            result === 'done' ? 'text-pv-done' : 'text-pv-danger'
          }`}
        >
          {message}
        </p>
      )}
      <ProviderConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={copy.withdraw.title}
        description={copy.withdraw.body}
        keepLabel={copy.withdraw.keep}
        confirmLabel={copy.withdraw.confirm}
        onConfirm={() => {
          setResult(null);
          withdraw.mutate(bidId, {
            onSuccess: () => setResult('done'),
            onError: (error) => setResult(classifyActionError(error)),
          });
        }}
        dir={dir === 'rtl' ? 'rtl' : 'ltr'}
        testId={`provider-bid-withdraw-dialog-${bidId}`}
        returnFocusRef={trigger}
      />
    </div>
  );
}

export function MyBidsScreen() {
  const { lang: language } = useLang();
  const [params, setParams] = useSearchParams();
  const status = readBidStatus(params.get('status'));
  const myBidsQuery = useMyBidPages({ status });
  const reduceMotion = useReducedMotion();
  const loadingMore = myBidsQuery.isFetchingNextPage;
  const moreFailed = myBidsQuery.isFetchNextPageError;
  const hasMore = myBidsQuery.hasNextPage;
  const pages = myBidsQuery.data?.pages;
  const items = useMemo(() => flattenBidPages(pages), [pages]);
  const totals = bidTotals(pages?.[0], items, hasMore, status);
  const [previousTotals, setPreviousTotals] = useState<BidTotals>();

  const myBids = useMemo(() => {
    return items.map((b) => {
      const labelEn = b.request.category?.labelEn ?? b.request.customServiceText ?? '';
      const labelAr = b.request.category?.labelAr ?? b.request.customServiceText ?? '';
      return {
        id: b.id,
        requestId: b.request.id,
        canMessage: b.canMessage,
        messageUnavailableReason: b.messageUnavailableReason,
        requestService: labelEn,
        requestServiceAr: labelAr,
        bookingId: b.booking?.id,
        bookingStatus: b.booking?.status,
        execution: b.booking?.execution,
        status: b.status,
        details: b,
      };
    });
  }, [items]);

  // Where focus goes once the requested page lands: the first new card.
  const firstNewIndex = useRef<number | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    const index = firstNewIndex.current;
    if (index === null || loadingMore) return;
    firstNewIndex.current = null;
    const next = myBids[index];
    if (next) cardRefs.current.get(next.id)?.focus();
  }, [myBids, loadingMore]);

  const loadMore = () => {
    // One page at a time: never a second request while one is in flight.
    if (!hasMore || loadingMore) return;
    firstNewIndex.current = myBids.length;
    void myBidsQuery.fetchNextPage({ cancelRefetch: false });
  };

  // Keep the overview available during a filter request, but never show
  // a previous status's cards or move pagination focus into the new list.
  function selectStatus(next?: BidStatus) {
    if (next === status) return;
    if (totals) setPreviousTotals(totals);
    firstNewIndex.current = null;
    const search = new URLSearchParams(params);
    if (next) search.set('status', next);
    else search.delete('status');
    setParams(search, { replace: true });
  }

  const L = {
    openBooking: language === 'ar' ? 'فتح الحجز' : 'Open booking',
    bookingStatus: language === 'ar' ? 'حالة الحجز' : 'Booking status',
    showAll: language === 'ar' ? 'عرض كل العروض' : 'Show all bids',
    nearby: language === 'ar' ? 'تصفّح الطلبات' : 'Browse requests',
    bookingPending: language === 'ar' ? 'بانتظار الحجز…' : 'Waiting for booking…',
    noBids: language === 'ar' ? 'لم تقدم أي عروض بعد' : 'No bids submitted yet',
    noBidsSub:
      language === 'ar'
        ? 'ابدأ بتقديم عروض على الطلبات القريبة'
        : 'Start placing bids on nearby requests',
    loading: language === 'ar' ? 'جارٍ تحميل عروضك…' : 'Loading your bids…',
    loadFailed: language === 'ar' ? 'تعذّر تحميل عروضك.' : 'Couldn’t load your bids.',
    retry: language === 'ar' ? 'إعادة المحاولة' : 'Try again',
    loadMore: language === 'ar' ? 'عرض المزيد' : 'Load more',
    loadingMore: language === 'ar' ? 'جارٍ تحميل المزيد من العروض…' : 'Loading more bids…',
    moreFailed: language === 'ar' ? 'تعذّر تحميل المزيد من العروض.' : 'Couldn’t load more bids.',
    moreFailedBody:
      language === 'ar'
        ? 'العروض المعروضة أعلاه لا تزال محدّثة.'
        : 'The bids above are still up to date.',
    allShown: language === 'ar' ? 'تم عرض كل العروض' : 'All bids shown',
    showing: (n: number) => (language === 'ar' ? `عدد العروض المعروضة: ${n}` : `Showing ${n} bids`),
  };
  const failed = myBidsQuery.isError && !myBidsQuery.data;
  const EmptyIcon = status ? BID_DISPLAY[status].icon : Briefcase;

  return (
    <div className="absolute inset-0 overflow-y-auto bg-pv-bg text-pv-text">
      <BidOverview totals={totals ?? previousTotals} selected={status} onSelect={selectStatus} />
      <div
        className="mx-auto w-full max-w-6xl px-4 py-4 md:px-6"
        id="provider-bid-results"
        aria-busy={myBidsQuery.isPending || loadingMore}
      >
        {myBidsQuery.isPending ? (
          <ProviderSkeleton rows={3} label={L.loading} />
        ) : failed ? (
          <ProviderErrorState
            title={L.loadFailed}
            retryLabel={L.retry}
            onRetry={() => void myBidsQuery.refetch()}
            testId="provider-bids-error"
          />
        ) : myBids.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-3xl border border-pv-border bg-pv-surface px-5 py-12 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-pv-accent-subtle text-pv-accent">
              <EmptyIcon size={28} aria-hidden="true" />
            </span>
            <p role="status" className="text-pv-title font-bold">
              {status ? BID_DISPLAY[status].empty[language] : L.noBids}
            </p>
            {status ? (
              <ProviderButton onClick={() => selectStatus()}>{L.showAll}</ProviderButton>
            ) : (
              <>
                <p className="text-pv-body text-pv-muted">{L.noBidsSub}</p>
                <Link
                  to="/provider/jobs"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-pv-accent px-5 text-pv-body font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent dark:text-pv-bg"
                >
                  {L.nearby}
                  <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
                </Link>
              </>
            )}
          </div>
        ) : (
          <div className="grid items-start gap-4 min-[880px]:grid-cols-2">
            {myBids.map((bid) => {
              const finished =
                bid.bookingStatus === 'COMPLETED' || bid.bookingStatus === 'CANCELLED';
              return (
                <motion.div
                  key={bid.id}
                  ref={(node: HTMLDivElement | null) => {
                    if (node) cardRefs.current.set(bid.id, node);
                    else cardRefs.current.delete(bid.id);
                  }}
                  tabIndex={-1}
                  initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex min-w-0 flex-col gap-3 rounded-3xl border border-pv-border bg-pv-surface p-4 shadow-[0_4px_14px_-7px_rgba(15,35,80,0.15)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent sm:p-5"
                  data-testid={`provider-bid-${bid.id}`}
                  data-status={bid.status.toLowerCase()}
                >
                  <BidDetails
                    bid={bid.details}
                    title={language === 'ar' ? bid.requestServiceAr : bid.requestService}
                  />
                  {bid.status === 'PENDING' && (
                    <div className="flex flex-col gap-2 border-t border-pv-border pt-3">
                      <ProviderMessageButton
                        requestId={bid.requestId}
                        canMessage={bid.canMessage}
                        messageUnavailableReason={bid.messageUnavailableReason}
                        lang={language}
                      />
                      <WithdrawBid bidId={bid.id} lang={language} />
                    </div>
                  )}
                  {bid.status === 'ACCEPTED' &&
                    (bid.bookingId && bid.bookingStatus ? (
                      <div className="flex flex-col gap-3 border-t border-pv-border pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex flex-wrap items-center gap-2 text-pv-label font-semibold text-pv-muted">
                            {L.bookingStatus}
                            <span
                              data-testid={`provider-bid-booking-status-${bid.id}`}
                              data-status={bid.bookingStatus}
                            >
                              <ProviderStatusBadge
                                tone={BOOKING_STATUS_TONE[bid.bookingStatus]}
                                label={bookingStatusLabel(
                                  BOOKING_COPY[language],
                                  bid.bookingStatus,
                                  bid.execution,
                                )}
                              />
                            </span>
                          </span>
                          <Link
                            to={`/provider/bookings/${encodeURIComponent(bid.bookingId)}`}
                            data-testid={`provider-bid-open-booking-${bid.id}`}
                            className={`inline-flex min-h-11 grow items-center justify-center gap-1 rounded-xl px-3 text-pv-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent min-[400px]:grow-0 ${finished ? 'bg-pv-accent text-white hover:bg-pv-accent-hover dark:text-pv-bg' : 'bg-pv-accent-subtle text-pv-accent hover:underline'}`}
                          >
                            {L.openBooking}
                            <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
                          </Link>
                        </div>
                        <BookingActions
                          bookingId={bid.bookingId}
                          status={bid.bookingStatus}
                          execution={bid.execution}
                        />
                        <ProviderMessageButton
                          bookingId={bid.bookingId}
                          bookingStatus={bid.bookingStatus}
                          canMessage={bid.canMessage}
                          messageUnavailableReason={bid.messageUnavailableReason}
                          lang={language}
                        />
                      </div>
                    ) : (
                      <p role="status" className="py-2 text-center text-pv-label text-pv-muted">
                        {L.bookingPending}
                      </p>
                    ))}
                </motion.div>
              );
            })}
            <div className="col-span-full">
              <p className="sr-only" aria-live="polite" data-testid="provider-bids-shown">
                {status && BID_DISPLAY[status][language]} {L.showing(myBids.length)}
              </p>
              {moreFailed && (
                <div className="flex flex-col gap-2 mb-3" data-testid="provider-bids-more-error">
                  <ProviderNotice
                    tone="danger"
                    title={L.moreFailed}
                    description={L.moreFailedBody}
                  />
                  <ProviderButton tone="secondary" onClick={loadMore} disabled={loadingMore}>
                    {L.retry}
                  </ProviderButton>
                </div>
              )}
              {hasMore && !moreFailed ? (
                <ProviderButton
                  tone="secondary"
                  size="block"
                  onClick={loadMore}
                  disabled={loadingMore}
                  aria-busy={loadingMore}
                  data-testid="provider-bids-load-more"
                >
                  {loadingMore ? L.loadingMore : L.loadMore}
                </ProviderButton>
              ) : null}
              {!hasMore && (myBidsQuery.data?.pages.length ?? 0) > 1 ? (
                <p
                  className="text-center text-pv-label text-pv-muted"
                  data-testid="provider-bids-end"
                >
                  {status ? L.showing(myBids.length) : L.allShown}
                </p>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
