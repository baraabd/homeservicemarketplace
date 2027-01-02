import { visibleBid } from '../../../lib/money/bid-price';
import { isWriteCapacityError, writeCapacityCopy } from '../../../lib/write-capacity';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, TrendingDown, Star, CheckCircle2, Loader2 } from 'lucide-react';
import type { BidBadge, BidSortKey, BidSummary } from '@homeservicemarketplace/contracts';
import { BidProviderDialog } from '../../features/bid-provider/BidProviderDialog';
import { ProBidCard } from '../ds/ProBidCard';
import { BidNote } from '../ds/BidNote';
import { RequestNotes } from '../ds/RequestNotes';
import { LeadCardProps } from './LeadCard';
import {
  AcceptBidDialog,
  type ReviewSelection,
} from '../../features/bid-comparison/AcceptBidDialog';
import { BidComparison } from '../../features/bid-comparison/BidComparison';
import { comparableGroups, describeQuote, stillOffered } from '../../features/bid-comparison/quote';
import { useSwipe } from '../../hooks/useSwipe';
import { useLang } from '../../i18n/LanguageContext';
import { useEcosystem } from '../../context/EcosystemContext';
import { useOpenConversation } from '../../hooks/shared/useOpenConversation';
import { useConversationCall } from '../../hooks/shared/useConversationCall';
import { CallIconButton } from '../chat/CallIconButton';
import { openBidConversation } from '../../../lib/seeker/chat-api';
import { useAcceptBid, useBids } from '../../hooks/seeker/useBids';

// ─── Badge config ─────────────────────────────────────────────────────────────
// Keyed on the contract enum value so the API → UI mapping is direct.
// Visuals (colours, copy) are unchanged from the slice 1 mock to keep
// the UI design exactly the same.
const BADGE_CONFIG_EN: Record<BidBadge, { label: string; bg: string; text: string }> = {
  BEST_MATCH: { label: '⭐ Best Match', bg: 'bg-amber-500', text: 'text-white' },
  BEST_VALUE: { label: '💰 Best Value', bg: 'bg-green-500', text: 'text-white' },
  FASTEST: { label: '⚡ Fastest', bg: 'bg-blue-500', text: 'text-white' },
};
const BADGE_CONFIG_AR: Record<BidBadge, { label: string; bg: string; text: string }> = {
  BEST_MATCH: { label: '⭐ الأنسب', bg: 'bg-amber-500', text: 'text-white' },
  BEST_VALUE: { label: '💰 الأوفر', bg: 'bg-green-500', text: 'text-white' },
  FASTEST: { label: '⚡ الأسرع', bg: 'bg-blue-500', text: 'text-white' },
};

// Stable avatar palette keyed on the provider id. Keeps the visual
// identity unchanged from the mock SEED_BIDS while never relying on
// the backend to ship Tailwind colour classes.
const AVATAR_PALETTE: { bg: string; color: string }[] = [
  { bg: 'bg-amber-100', color: 'text-amber-700' },
  { bg: 'bg-blue-100', color: 'text-blue-700' },
  { bg: 'bg-green-100', color: 'text-green-700' },
  { bg: 'bg-purple-100', color: 'text-purple-700' },
  { bg: 'bg-slate-100', color: 'text-slate-700' },
  { bg: 'bg-red-100', color: 'text-red-700' },
];
function avatarFor(providerId: string): { bg: string; color: string } {
  let h = 0;
  for (let i = 0; i < providerId.length; i++) h = (h * 31 + providerId.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

// ─── Props ────────────────────────────────────────────────────────────────────
interface BidsScreenProps {
  lead: LeadCardProps;
  onBack: () => void;
  // Fires AFTER the backend confirms the acceptance + the in-screen
  // success overlay completes. The parent uses the bidder name for
  // the snackbar copy and the bookingId to wire the "View booking"
  // CTA on the snackbar action (Sprint 7.5 — post-acceptance UX).
  // bookingId is always present because the backend response carries
  // it on a successful accept; we type it as required so the parent
  // is forced to handle the navigation case.
  onOpenChat?: (target: { conversationId: string }) => void;
  onBookBid: (bidderName: string, bookingId: string, queued?: boolean) => void;
  onManageRequest?: () => void;
  focusedBidId?: string;
}

// ═════════════════════════════════════════════════════════════════════════════
export function BidsScreen({
  lead,
  onBack,
  onBookBid,
  onOpenChat,
  onManageRequest,
  focusedBidId,
}: BidsScreenProps) {
  const { t, lang, dir } = useLang();
  const { showHourlyRate } = useEcosystem();
  const [profile, setProfile] = useState<{ bidId: string; opener: HTMLButtonElement } | null>(null);
  const [sortKey, setSortKey] = useState<BidSortKey>('recommended');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<{ id: string; queued: boolean } | null>(null);
  const [selection, setSelection] = useState<ReviewSelection | null>(null);
  const focusedCard = useRef<HTMLDivElement>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (successTimer.current !== null) clearTimeout(successTimer.current);
    },
    [lead.id],
  );
  const [acceptError, setAcceptError] = useState<string | null>(null);

  // Real bids feed for THIS request. Empty array on first load / 401
  // / network error — every render path below treats `bids` as
  // possibly empty so the existing empty / loading / error UI is
  // safe by construction.
  const bidsQuery = useBids(lead.id, sortKey);
  const bids: BidSummary[] = useMemo(
    () => bidsQuery.data?.items?.filter(visibleBid) ?? [],
    [bidsQuery.data],
  );
  const quotes = useMemo(() => bids.map((bid) => describeQuote(bid, lang)), [bids, lang]);
  const groups = useMemo(() => comparableGroups(quotes), [quotes]);
  const mixed = quotes.length > 1 && groups[0]?.length !== quotes.length;
  const focusedBid = bids.find(
    (bid) => !!focusedBidId && (bid.id === focusedBidId || bid.publicCode === focusedBidId),
  );
  const hasFocusedBid = !!focusedBid;
  useEffect(() => {
    if (!hasFocusedBid) return;
    focusedCard.current?.focus({ preventScroll: true });
    focusedCard.current?.scrollIntoView?.({ block: 'center' });
  }, [focusedBidId, hasFocusedBid]);
  const available =
    !!selection &&
    lead.status === 'pending' &&
    selection.quote.bid.requestId === lead.id &&
    stillOffered(selection.quote.bid, bids);
  const acceptMut = useAcceptBid(lead.id);
  const voice = useConversationCall('seeker');
  const chat = useOpenConversation(
    accepted ? null : lead.id,
    (bidId) => openBidConversation(bidId, lead.id),
    (conversation) => {
      setProfile(null);
      onOpenChat?.({ conversationId: conversation.id });
    },
  );

  const isInitialLoading = bidsQuery.isLoading && !bidsQuery.data;
  const isError = bidsQuery.isError && !bidsQuery.data;

  const BADGE_CONFIG = lang === 'ar' ? BADGE_CONFIG_AR : BADGE_CONFIG_EN;

  // ── Swipe right (LTR) or left (RTL) → back ───────────────────────────────
  const { onTouchStart, onTouchMove, onTouchEnd, dragX } = useSwipe({
    onSwipeRight: dir === 'ltr' ? onBack : undefined,
    onSwipeLeft: dir === 'rtl' ? onBack : undefined,
    threshold: 70,
    edgeStartOnly: true,
    edgeWidth: 55,
  });

  const confirmOffer = () => {
    if (!selection || !available || acceptMut.isPending || accepted) return;
    const { bid, name } = selection.quote;
    setAcceptError(null);
    acceptMut.mutate(bid.id, {
      onSuccess: ({ booking }) => {
        const queued = booking.execution?.state === 'queued';
        setSelection(null);
        setAccepted({ id: bid.id, queued });
        successTimer.current = setTimeout(() => {
          setAccepted(null);
          onBookBid(name, booking.id, queued);
        }, 900);
      },
      onError: (err) => {
        if (isWriteCapacityError(err)) return setAcceptError(writeCapacityCopy[lang]);
        const response = (
          err as
            | {
                response?: {
                  status?: number;
                  data?: { error?: { details?: { reason?: string } } };
                };
              }
            | undefined
        )?.response;
        const status = response?.status ?? null;
        // R17-E — the server refused because this provider can no longer take
        // new work (restricted, suspended, or their access lapsed since they
        // bid). Retrying would not help; another offer may.
        const reason = response?.data?.error?.details?.reason;
        if (status === 409 && reason === 'ACTIVE_JOB_CAPACITY_EXCEEDED') {
          setAcceptError(
            lang === 'ar'
              ? 'اكتملت حجوزات هذا المهني حالياً. اختر عرضاً آخر أو حاول لاحقاً.'
              : 'This provider is fully booked. Choose another offer or try again later.',
          );
          void bidsQuery.refetch();
        } else if (status === 409 && reason === 'DIRECT_BOOKING_NOT_ALLOWED') {
          setAcceptError(
            lang === 'ar'
              ? 'لم يعد الحجز المباشر متاحاً لدى هذا المهني. يمكنك اختيار مهني آخر من الدليل.'
              : 'This provider no longer accepts direct bookings. Choose another provider in the directory.',
          );
          void bidsQuery.refetch();
        } else if (status === 409 && reason === 'PROVIDER_UNAVAILABLE') {
          setAcceptError(
            lang === 'ar'
              ? 'لا يستطيع مزود الخدمة هذا قبول حجوزات جديدة حالياً. اختر عرضاً آخر.'
              : 'This provider can’t take new bookings right now. Choose another offer.',
          );
          void bidsQuery.refetch();
        } else if (status === 409) {
          setAcceptError(
            lang === 'ar'
              ? 'لم يعد بالإمكان قبول هذا العرض. حدّث الصفحة وحاول مرة أخرى.'
              : 'This bid can no longer be accepted. Refresh and try again.',
          );
        } else if (status === 404) {
          setAcceptError(
            lang === 'ar'
              ? 'لم يتم العثور على هذا الطلب أو العرض.'
              : 'This request or bid was not found.',
          );
        } else {
          setAcceptError(
            lang === 'ar'
              ? 'تعذر تأكيد الحجز. حاول مرة أخرى.'
              : "We couldn't confirm the booking. Please try again.",
          );
        }
      },
    });
  };

  return (
    <div
      className="absolute inset-0 bg-slate-50 flex flex-col z-20"
      style={{
        transform: `translateX(${dir === 'ltr' ? Math.max(dragX, 0) : Math.min(dragX, 0)}px)`,
        transition: dragX !== 0 ? 'none' : 'transform 0.3s cubic-bezier(0.4,0,0.2,1)',
      }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      {/* ── Sticky Header ── */}
      <div className="flex-shrink-0 bg-white border-b border-slate-100 shadow-sm">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <button
            onClick={onBack}
            aria-label={lang === 'ar' ? 'رجوع' : 'Back'}
            className="size-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center active:scale-90 transition-all flex-shrink-0"
          >
            {dir === 'rtl' ? (
              <ChevronRight size={20} className="text-slate-700" />
            ) : (
              <ChevronLeft size={20} className="text-slate-700" />
            )}
          </button>
          <div className="flex-1">
            <p className="text-slate-900" style={{ fontSize: '16px', fontWeight: 800 }}>
              {lang === 'ar'
                ? bids.length === 1
                  ? 'عرض واحد'
                  : bids.length === 2
                    ? 'عرضان'
                    : `العروض (${bids.length})`
                : `${bids.length} ${bids.length === 1 ? 'Bid' : t('bids')}`}{' '}
              · {lead.service}
            </p>
            <p className="text-slate-600" style={{ fontSize: '11px' }}>
              {t('postedAt')} {lead.postedAt}
            </p>
          </div>
          {onManageRequest && (
            <button
              type="button"
              className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-800 hover:bg-amber-50"
              onClick={onManageRequest}
            >
              {lang === 'ar' ? 'تفاصيل الطلب' : 'Request details'}
            </button>
          )}
        </div>

        {/* Sort tabs */}
        <div className="flex flex-wrap px-4 gap-2 pb-3">
          {[
            { id: 'recommended' as const, label: t('bestMatch'), icon: <Star size={11} /> },
            {
              id: 'price' as const,
              label: lang === 'ar' ? 'حسب السعر' : 'By price',
              icon: <TrendingDown size={11} />,
            },
            {
              id: 'rating' as const,
              label: lang === 'ar' ? 'الأعلى تقييمًا' : 'Top rated',
              icon: <Star size={11} />,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSortKey(tab.id)}
              aria-pressed={sortKey === tab.id}
              className={`flex min-h-11 items-center gap-1.5 px-3 py-1.5 rounded-xl border transition-all active:scale-95 ${
                sortKey === tab.id
                  ? 'border-amber-500 bg-amber-50 text-amber-700'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
              style={{ fontSize: '11px', fontWeight: 700 }}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Scrollable content ── */}
      <div className="flex-1 overflow-y-auto px-4 py-4" style={{ scrollbarWidth: 'none' }}>
        <RequestNotes
          description={lead.description}
          lang={lang === 'ar' ? 'ar' : 'en'}
          collapsible
        />
        {focusedBidId && bidsQuery.isSuccess && !hasFocusedBid && (
          <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
            {lang === 'ar'
              ? 'العرض الذي فتحته لم يعد متاحاً.'
              : 'The linked offer is no longer available.'}
          </p>
        )}
        {isInitialLoading ? (
          /* Loading state — neutral skeleton-style spinner; existing colour idiom. */
          <div
            className="flex flex-col items-center justify-center py-20 gap-3"
            role="status"
            aria-live="polite"
          >
            <Loader2 size={28} className="text-slate-400 animate-spin" />
            <p className="text-slate-500" style={{ fontSize: '13px' }}>
              {lang === 'ar' ? 'جاري تحميل العروض...' : 'Loading bids...'}
            </p>
          </div>
        ) : isError ? (
          /* Error state — safe friendly copy, no raw backend message. */
          <div className="flex flex-col items-center justify-center py-20 gap-3" role="alert">
            <p className="text-slate-700 text-center" style={{ fontSize: '14px', fontWeight: 600 }}>
              {lang === 'ar'
                ? 'تعذر تحميل العروض. حاول مرة أخرى.'
                : "We couldn't load bids. Please try again."}
            </p>
            <button
              onClick={() => bidsQuery.refetch()}
              className="px-5 py-2.5 rounded-2xl bg-amber-500 text-white active:scale-95 transition-all shadow-sm shadow-amber-200"
              style={{ fontSize: '13px', fontWeight: 700 }}
            >
              {lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}
            </button>
          </div>
        ) : bids.length === 0 ? (
          /* Empty state — neutral neutral copy; uses existing slate idiom. */
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <p className="text-slate-700 text-center" style={{ fontSize: '14px', fontWeight: 700 }}>
              {lang === 'ar' ? 'لا توجد عروض بعد' : 'No bids yet'}
            </p>
            <p className="text-slate-400 text-center" style={{ fontSize: '12px' }}>
              {lang === 'ar'
                ? 'سيظهر مقدمو الخدمة هنا فور تقديم عروضهم.'
                : 'Providers will appear here as they submit bids.'}
            </p>
          </div>
        ) : (
          <>
            {showHourlyRate && (
              <div className="space-y-3">
                {mixed && (
                  <p className="rounded-xl bg-sky-50 p-3 text-sm leading-6 text-sky-950">
                    {lang === 'ar'
                      ? 'نقارن العروض التي تتطابق في نوع السعر والعملة ووحدتها فقط. أجرة الساعة لا تشمل تكلفة العمل كاملاً.'
                      : 'We compare only matching rate types, currencies and units. An hourly rate is not a job total.'}
                  </p>
                )}
                {groups.map((group) => (
                  <BidComparison key={group[0].bid.id} group={group} selectedId={hoveredId} />
                ))}
              </div>
            )}

            {/* Bid cards */}
            <div className="flex flex-col gap-4 mt-3">
              {quotes.map((quote) => {
                const { bid, name, duration } = quote;
                const badgeCfg =
                  bid.badge && !(bid.badge === 'BEST_VALUE' && mixed)
                    ? BADGE_CONFIG[bid.badge]
                    : null;
                const isAccepted = accepted?.id === bid.id;
                const isFocused = focusedBid?.id === bid.id;
                const chatState =
                  chat.state.kind !== 'idle' && chat.state.targetId === bid.id ? chat.state : null;
                const message = {
                  name,
                  lang,
                  onMessage:
                    onOpenChat && bid.canMessage === true
                      ? () => void chat.open(bid.id)
                      : undefined,
                  openingMessage: chatState?.kind === 'opening' && !chatState.calling,
                  openingCall: chatState?.kind === 'opening' && chatState.calling,
                };
                const unavailable =
                  chatState?.kind === 'failed' &&
                  ['PAID_PLAN_REQUIRED', 'NOT_FOUND'].includes(chatState.error);
                const messageError =
                  chatState?.kind !== 'failed'
                    ? undefined
                    : chatState.error === 'CALL_UNAVAILABLE'
                      ? lang === 'ar'
                        ? 'لم يعد الاتصال متاحًا لهذا العرض.'
                        : 'Calling is no longer available for this quote.'
                      : unavailable
                        ? lang === 'ar'
                          ? 'لم تعد المراسلة متاحة لهذا العرض.'
                          : 'Messaging is no longer available for this quote.'
                        : lang === 'ar'
                          ? 'تعذّر فتح المحادثة. حاول مرة أخرى.'
                          : 'Could not open chat. Try again.';
                const av = avatarFor(bid.provider?.id ?? '');
                return (
                  <div
                    key={bid.id}
                    tabIndex={isFocused ? -1 : undefined}
                    ref={isFocused ? focusedCard : undefined}
                    aria-current={isFocused || undefined}
                    className={
                      isFocused
                        ? 'relative rounded-3xl ring-2 ring-amber-500 ring-offset-2'
                        : 'relative'
                    }
                    onMouseEnter={() => setHoveredId(bid.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    {bid.isPriorityRanked && sortKey === 'recommended' && (
                      <p className="mb-1 inline-block rounded-full bg-sky-50 px-3 py-1 text-xs font-medium text-sky-900 dark:bg-sky-950 dark:text-sky-100">
                        {lang === 'ar' ? 'أولوية ظهور ضمن الاشتراك' : 'Subscription placement'}
                      </p>
                    )}
                    {badgeCfg && (
                      <div className="absolute -top-3 start-4 z-10 flex items-center gap-1">
                        <div
                          className={`${badgeCfg.bg} ${badgeCfg.text} px-3 py-1 rounded-full shadow-sm`}
                          style={{ fontSize: '10px', fontWeight: 800 }}
                        >
                          {badgeCfg.label}
                        </div>
                      </div>
                    )}

                    {isAccepted && (
                      <div
                        role="status"
                        className="absolute inset-0 z-20 rounded-3xl bg-emerald-800/95 flex items-center justify-center gap-3 p-4"
                      >
                        <CheckCircle2 size={32} className="text-white" />
                        <p className="text-white" style={{ fontSize: '16px', fontWeight: 800 }}>
                          {accepted.queued
                            ? lang === 'ar'
                              ? 'قُبل العرض. حجزك في قائمة الانتظار.'
                              : 'Offer accepted. Your booking is in the queue.'
                            : lang === 'ar'
                              ? 'تم تأكيد الحجز!'
                              : 'Booking confirmed!'}
                        </p>
                      </div>
                    )}

                    <div
                      className={`transition-all duration-300 ${badgeCfg ? 'mt-3' : ''} ${isAccepted ? 'scale-95 opacity-60' : ''}`}
                    >
                      <ProBidCard
                        {...message}
                        callAction={
                          bid.status === 'PENDING' &&
                          bid.canMessage === true &&
                          !accepted && (
                            <CallIconButton
                              testId={`bid-call-${bid.id}`}
                              label={lang === 'ar' ? `اتصال بـ ${name}` : `Call ${name}`}
                              note={voice.note}
                              disabled={
                                !!voice.reason || message.openingMessage || acceptMut.isPending
                              }
                              loading={message.openingCall}
                              onCall={() => void chat.open(bid.id, voice.callRoom)}
                            />
                          )
                        }
                        initials={bid.provider?.initials ?? ''}
                        avatarBg={av.bg}
                        avatarColor={av.color}
                        avatarUrl={bid.provider?.avatarUrl ?? undefined}
                        rating={bid.provider?.ratingAvg ?? 0}
                        reviewCount={bid.provider?.reviewCount ?? 0}
                        jobCount={bid.provider?.completedJobs ?? 0}
                        price={quote.value}
                        unit={quote.basis}
                        onViewProfile={
                          bid.canViewProvider
                            ? (opener) => setProfile({ bidId: bid.id, opener })
                            : undefined
                        }
                        verified={bid.provider?.verified ?? false}
                        topPro={bid.provider?.topPro ?? false}
                        duration={duration}
                        trailingSlot={
                          <BidNote
                            note={bid.note}
                            lang={lang === 'ar' ? 'ar' : 'en'}
                            viewer="seeker"
                          />
                        }
                        showPrice={showHourlyRate}
                        onBook={
                          bid.status === 'PENDING' &&
                          lead.status === 'pending' &&
                          !accepted &&
                          showHourlyRate
                            ? (opener) => {
                                setAcceptError(null);
                                setSelection({ quote, opener });
                              }
                            : undefined
                        }
                      />
                      {profile?.bidId === bid.id ? (
                        <BidProviderDialog
                          {...message}
                          requestId={lead.id}
                          bidId={bid.id}
                          opener={profile.opener}
                          messageError={messageError}
                          onClose={() => setProfile(null)}
                        />
                      ) : (
                        messageError && (
                          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                            {messageError}
                          </p>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="h-4" />
      </div>
      {selection && (
        <AcceptBidDialog
          {...selection}
          service={lead.service}
          busy={acceptMut.isPending}
          available={available}
          error={acceptError}
          onClose={() => setSelection(null)}
          onConfirm={confirmOffer}
        />
      )}
    </div>
  );
}
