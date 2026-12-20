import { isWriteCapacityError, writeCapacityCopy } from '../../../lib/write-capacity';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, TrendingDown, Star, CheckCircle2, Loader2 } from 'lucide-react';
import type { BidBadge, BidSortKey, BidSummary } from '@homeservicemarketplace/contracts';
import { BidProviderDialog } from '../../features/bid-provider/BidProviderDialog';
import { ProBidCard } from '../ds/ProBidCard';
import { BidNote } from '../ds/BidNote';
import { RequestNotes } from '../ds/RequestNotes';
import { LeadCardProps } from './LeadCard';
import { formatOffer } from '../provider/bookings/booking-copy';
import { useSwipe } from '../../hooks/useSwipe';
import { useLang } from '../../i18n/LanguageContext';
import { useEcosystem } from '../../context/EcosystemContext';
import { useOpenConversation } from '../../hooks/shared/useOpenConversation';
import { useConversationCall } from '../../hooks/shared/useConversationCall';
import { CallIconButton } from '../chat/CallIconButton';
import { openBidConversation } from '../../../lib/seeker/chat-api';
import { useAcceptBid, useBids } from '../../hooks/seeker/useBids';
import { formatPrivacyDisplayName } from '../../../lib/privacy-name';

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

// "within 5 min" / "within 20 min" — converts the API's optional
// responseTimeMinutes into the existing UI string the ProBidCard
// already renders. Returns undefined when no value is supplied so
// the ProBidCard hides the strip cleanly.
function responseTimeText(
  minutes: number | null | undefined,
  lang: 'en' | 'ar',
): string | undefined {
  if (typeof minutes !== 'number' || minutes <= 0) return undefined;
  return lang === 'ar' ? `خلال ${minutes} د` : `within ${minutes} min`;
}

// ─── Price Range Chart ────────────────────────────────────────────────────────
// Takes API bids; visual identical to the slice-1 mock.
function PriceChart({ bids, selectedId }: { bids: BidSummary[]; selectedId: string | null }) {
  const { t, lang } = useLang();
  if (bids.length < 2) return null;
  // Amounts in different currencies or on different bases (hourly vs fixed)
  // cannot be averaged or ranked; the chart is shown only when they agree.
  // K02 — and never across units: a legacy (null-scale) amount cannot be
  // ranked against a verified one.
  const { currency, pricingType, amountScale } = bids[0];
  if (
    bids.some(
      (b) =>
        b.currency !== currency || b.pricingType !== pricingType || b.amountScale !== amountScale,
    )
  )
    return null;
  const money = (n: number) =>
    formatOffer(n, currency, amountScale, pricingType, lang === 'ar' ? 'ar' : 'en').value;
  const basis = formatOffer(
    0,
    currency,
    amountScale,
    pricingType,
    lang === 'ar' ? 'ar' : 'en',
  ).basis;
  const prices = bids.map((b) => b.amount);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const avg = Math.round(prices.reduce((s, p) => s + p, 0) / prices.length);
  const range = max - min || 1;

  return (
    <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100">
      <div className="flex items-center justify-between mb-3">
        <span className="text-slate-600" style={{ fontSize: '12px', fontWeight: 600 }}>
          {t('priceComparison')}
        </span>
        <span className="text-slate-600" style={{ fontSize: '11px' }}>
          {lang === 'ar' ? 'المتوسط ' : 'Avg: '}
          <strong className="text-slate-700">
            <bdi dir="ltr">{money(avg)}</bdi> {basis}
          </strong>
        </span>
      </div>

      {/* Bar */}
      <div className="relative h-6 mb-1">
        <div className="absolute inset-y-0 start-0 end-0 flex items-center">
          <div className="w-full h-1.5 bg-slate-200 rounded-full" />
        </div>
        <div
          className="absolute top-0 bottom-0 flex flex-col items-center pointer-events-none"
          style={{ left: `${((avg - min) / range) * 100}%`, transform: 'translateX(-50%)' }}
        >
          <div className="w-px h-6 bg-amber-400 opacity-60" />
        </div>
        {bids.map((bid) => {
          const pct = ((bid.amount - min) / range) * 100;
          const isSelected = bid.id === selectedId;
          return (
            <div
              key={bid.id}
              className="absolute top-1/2 -translate-y-1/2"
              style={{ left: `${pct}%`, transform: `translate(-50%, -50%)` }}
            >
              <div
                className={`rounded-full border-2 transition-all duration-200 ${
                  isSelected
                    ? 'w-4 h-4 bg-amber-500 border-amber-500 shadow-md shadow-amber-200'
                    : 'w-3 h-3 bg-white border-slate-400'
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="flex justify-between mt-2">
        <span className="text-green-600" style={{ fontSize: '11px', fontWeight: 700 }}>
          <bdi dir="ltr">{money(min)}</bdi> {lang === 'ar' ? 'الأدنى' : 'low'}
        </span>
        <span className="text-slate-600" style={{ fontSize: '10px' }}>
          {lang === 'ar' ? 'المتوسط' : 'avg'} <bdi dir="ltr">{money(avg)}</bdi>
        </span>
        <span className="text-red-400" style={{ fontSize: '11px', fontWeight: 700 }}>
          <bdi dir="ltr">{money(max)}</bdi> {lang === 'ar' ? 'الأعلى' : 'high'}
        </span>
      </div>
    </div>
  );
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
  onBookBid: (bidderName: string, bookingId: string) => void;
}

// ═════════════════════════════════════════════════════════════════════════════
export function BidsScreen({ lead, onBack, onBookBid, onOpenChat }: BidsScreenProps) {
  const { t, lang, dir } = useLang();
  const { showHourlyRate } = useEcosystem();
  const [profile, setProfile] = useState<{ bidId: string; opener: HTMLButtonElement } | null>(null);
  const [sortKey, setSortKey] = useState<BidSortKey>('recommended');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [acceptedId, setAcceptedId] = useState<string | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  // Real bids feed for THIS request. Empty array on first load / 401
  // / network error — every render path below treats `bids` as
  // possibly empty so the existing empty / loading / error UI is
  // safe by construction.
  const bidsQuery = useBids(lead.id, sortKey);
  const bids: BidSummary[] = useMemo(() => bidsQuery.data?.items ?? [], [bidsQuery.data]);
  const acceptMut = useAcceptBid(lead.id);
  const voice = useConversationCall('seeker');
  const chat = useOpenConversation(
    acceptedId ? null : lead.id,
    (bidId) => openBidConversation(bidId, lead.id),
    (conversation) => {
      setProfile(null);
      onOpenChat?.({ conversationId: conversation.id });
    },
  );

  const isInitialLoading = bidsQuery.isLoading && !bidsQuery.data;
  const isError = bidsQuery.isError && !bidsQuery.data;

  const BADGE_CONFIG = lang === 'ar' ? BADGE_CONFIG_AR : BADGE_CONFIG_EN;

  // Sprint 7.13 — privacy-safe provider name (initial + family name)
  // for the seeker-facing bid surfaces.
  const providerNamePrivacy = (displayName: string): string =>
    formatPrivacyDisplayName(
      { displayName },
      { roleFallback: lang === 'ar' ? 'مزود الخدمة' : 'Provider' },
    );

  // ── Swipe right (LTR) or left (RTL) → back ───────────────────────────────
  const { onTouchStart, onTouchMove, onTouchEnd, dragX } = useSwipe({
    onSwipeRight: dir === 'ltr' ? onBack : undefined,
    onSwipeLeft: dir === 'rtl' ? onBack : undefined,
    threshold: 70,
    edgeStartOnly: true,
    edgeWidth: 55,
  });

  // The server returns bids already ordered for the requested sort
  // (recommended / price / rating / submittedAt). We do not re-sort
  // client-side — that would diverge from the documented contract
  // and from the price chart's interpretation.

  // Slice-2.2 wires Book → real backend accept. The green "Booking
  // confirmed!" overlay is preserved exactly, but it now appears ONLY
  // after the backend returns 200 — never via a fake setTimeout. The
  // parent snackbar continues to fire for visual continuity. On
  // failure we surface a safe friendly message; the raw backend
  // payload is never rendered. 409 (already-accepted / cancelled
  // request) gets a distinct, actionable copy so the user understands
  // why the action was rejected.
  const handleBook = (bid: BidSummary) => {
    if (acceptMut.isPending) return;
    setAcceptError(null);
    acceptMut.mutate(bid.id, {
      onSuccess: (response) => {
        setAcceptedId(bid.id);
        // Brief overlay so the visual confirmation stays on-screen
        // long enough to be perceived; the parent's snackbar then
        // takes over and the BidsScreen typically closes. The new
        // booking id is threaded back so the parent can offer a
        // "View booking" action on the snackbar (Sprint 7.5).
        setTimeout(() => {
          setAcceptedId(null);
          onBookBid(providerNamePrivacy(bid.provider?.displayName ?? ''), response.booking.id);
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
        </div>

        {/* Sort tabs */}
        <div className="flex flex-wrap px-4 gap-2 pb-3">
          {[
            { id: 'recommended' as const, labelKey: 'bestMatch', icon: <Star size={11} /> },
            { id: 'price' as const, labelKey: 'bestValue', icon: <TrendingDown size={11} /> },
            { id: 'rating' as const, labelKey: 'rating', icon: <Star size={11} /> },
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
              {tab.id === 'rating'
                ? lang === 'ar'
                  ? 'الأعلى تقييمًا'
                  : 'Top rated'
                : t(tab.labelKey)}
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
            {showHourlyRate && <PriceChart bids={bids} selectedId={hoveredId} />}

            {acceptError && (
              <div
                className="mt-3 px-4 py-3 rounded-2xl bg-red-50 border border-red-100 text-red-700"
                style={{ fontSize: '13px', fontWeight: 600 }}
                role="alert"
              >
                {acceptError}
              </div>
            )}

            {/* Bid cards */}
            <div className="flex flex-col gap-4 mt-3">
              {bids.map((bid) => {
                const badgeCfg = bid.badge ? BADGE_CONFIG[bid.badge] : null;
                const isAccepted = acceptedId === bid.id;
                const offer = formatOffer(
                  bid.amount,
                  bid.currency,
                  bid.amountScale,
                  bid.pricingType,
                  lang,
                );
                const name = providerNamePrivacy(bid.provider?.displayName ?? '');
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
                const respText = responseTimeText(
                  bid.responseTimeMinutes,
                  lang === 'ar' ? 'ar' : 'en',
                );

                return (
                  <div
                    key={bid.id}
                    className="relative"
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
                      <div className="absolute inset-0 z-20 rounded-3xl bg-green-500/90 flex items-center justify-center gap-3">
                        <CheckCircle2 size={32} className="text-white" />
                        <p className="text-white" style={{ fontSize: '16px', fontWeight: 800 }}>
                          {lang === 'ar' ? 'تم تأكيد الحجز!' : 'Booking confirmed!'}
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
                          !acceptedId && (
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
                        price={offer.value}
                        unit={offer.basis}
                        onViewProfile={
                          bid.canViewProvider
                            ? (opener) => setProfile({ bidId: bid.id, opener })
                            : undefined
                        }
                        verified={bid.provider?.verified ?? false}
                        topPro={bid.provider?.topPro ?? false}
                        responseTime={respText}
                        trailingSlot={
                          <BidNote
                            note={bid.note}
                            lang={lang === 'ar' ? 'ar' : 'en'}
                            viewer="seeker"
                          />
                        }
                        showPrice={showHourlyRate}
                        onBook={bid.status === 'PENDING' ? () => handleBook(bid) : undefined}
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

            {/* Comparison table */}
            {bids.length > 1 && (
              <div className="mt-6 bg-white rounded-3xl border border-slate-100 shadow-sm p-4">
                <p className="text-slate-700 mb-3" style={{ fontSize: '13px', fontWeight: 700 }}>
                  {lang === 'ar' ? 'مقارنة سريعة' : 'Quick Comparison'}
                </p>
                <div className="overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
                  <table className="w-full" style={{ fontSize: '11px' }}>
                    <thead>
                      <tr className="text-slate-400">
                        <th className="text-start py-2 pe-3 font-semibold">{t('pro')}</th>
                        <th className="text-center py-2 px-2 font-semibold">
                          {lang === 'ar' ? 'التقييم' : 'Rating'}
                        </th>
                        {showHourlyRate && (
                          <th className="text-center py-2 px-2 font-semibold">
                            {lang === 'ar' ? 'السعر' : 'Price'}
                          </th>
                        )}
                        <th className="text-center py-2 px-2 font-semibold">
                          {lang === 'ar' ? 'الردّ' : 'Response'}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {bids.slice(0, 4).map((bid) => {
                        const av = avatarFor(bid.provider?.id ?? '');
                        const respText = responseTimeText(
                          bid.responseTimeMinutes,
                          lang === 'ar' ? 'ar' : 'en',
                        );
                        return (
                          <tr key={bid.id} className="border-t border-slate-50">
                            <td className="py-2 pe-3">
                              <div className="flex items-center gap-2">
                                <div
                                  className={`w-6 h-6 rounded-lg flex items-center justify-center ${av.bg}`}
                                >
                                  <span
                                    className={av.color}
                                    style={{ fontSize: '8px', fontWeight: 800 }}
                                  >
                                    {bid.provider?.initials ?? ''}
                                  </span>
                                </div>
                                <span
                                  className="text-slate-700 font-semibold truncate"
                                  style={{ maxWidth: '70px' }}
                                >
                                  {providerNamePrivacy(bid.provider?.displayName ?? '')}
                                </span>
                              </div>
                            </td>
                            <td className="text-center py-2 px-2">
                              {/* No reviews is not a rating of zero. */}
                              {(bid.provider?.reviewCount ?? 0) > 0 ? (
                                <span className="text-amber-600 font-bold">
                                  {(bid.provider?.ratingAvg ?? 0).toFixed(1)}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            {showHourlyRate && (
                              <td className="text-center py-2 px-2">
                                <bdi dir="ltr" className="text-slate-900 font-bold">
                                  {
                                    formatOffer(
                                      bid.amount,
                                      bid.currency,
                                      bid.amountScale,
                                      bid.pricingType,
                                      lang === 'ar' ? 'ar' : 'en',
                                    ).value
                                  }
                                </bdi>
                              </td>
                            )}
                            <td className="text-center py-2 px-2 text-slate-500">
                              {respText
                                ? respText.replace('within ', '').replace('خلال ', '')
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        <div className="h-4" />
      </div>
    </div>
  );
}
