import { ServiceArtwork } from '../../home/ServiceArtwork';
import { isWriteCapacityError, writeCapacityCopy } from '../../../../lib/write-capacity';
import { Link, useLocation, useParams } from 'react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isAxiosError } from 'axios';
import { formatWorkDuration } from '../../../../lib/format-work-duration';
import { toast } from 'sonner';
import { useLang } from '../../../i18n/LanguageContext';
import type { ServiceRequest } from '../../../context/EcosystemContext';
import { useProviderProfile } from '../../../hooks/provider/useProviderProfile';
import {
  flattenAvailableRequestPages,
  useAvailableRequestPages,
} from '../../../hooks/provider/useAvailableRequests';
import { useSubmitBid } from '../../../hooks/provider/useMyBids';
import {
  APPROVED_CURRENCY_SCALES,
  containsExternalContact,
  isApprovedCurrency,
  annualPaymentCountry,
  normalizeDigits,
} from '@homeservicemarketplace/contracts';
import { bidPriceError } from '../../../../lib/money/bid-price';
import { useSupportedMarkets } from '../../../hooks/provider/useSupportedMarkets';
import { countryName } from '../../../features/provider-onboarding-v2/copy/market-copy';

import { listAvailableRequests } from '../../../../lib/provider/available-requests-api';
import { mapAvailableJobToLegacy } from '../../../../lib/provider/available-jobs-adapter';
import { RequestMediaGallery } from '../../ds/RequestMediaGallery';
import { DeclineDirectRequest } from '../../../features/certified-directory/DeclineDirectRequest';
import { MapAccessBanner } from './MapAccessBanner';
import { RequestNotes } from '../../ds/RequestNotes';
import { PullUpControl } from '../PullUpControl';
import { X, Star, CheckCircle2, MapPin, Navigation, Send, LocateFixed } from 'lucide-react';
import { StreetMap } from '../../ds/StreetMap';
import { hasMapPoint } from '../../../../lib/provider/job-clusters';
import { useJobClusterRadius } from '../../../hooks/provider/useJobClusterRadius';
import { JobClusterRadiusSelect } from '../JobClusterRadiusSelect';
import { JobListWindow } from '../JobListWindow';
import { JobMapLayer, DEFAULT_MAP_ZOOM, MAX_JOB_MAP_ZOOM } from '../JobMapLayer';
import { IN_APP_ONLY } from '../../chat/chat-guidance';
import { JobInquiry } from './JobInquiry';
import { RequestDistance } from '../RequestDistance';

interface BidFormSubmission {
  amountDecimal: string;
  pricingType: 'FIXED' | 'HOURLY';
  workMinutes: number;
  note: string;
}

// ─── Bidding Modal ────────────────────────────────────────────────────────────
const WORK_MINUTES = [30, 60, 120, 240, 360, 480] as const;

type QuoteIssue = 'duplicate' | 'workArea' | 'capacity' | 'conflict' | 'failed';

function quoteIssue(error: unknown): QuoteIssue {
  if (isWriteCapacityError(error)) return 'capacity';
  if (
    !isAxiosError<{ error?: { details?: { reason?: string } } }>(error) ||
    error.response?.status !== 409
  ) {
    return 'failed';
  }
  switch (error.response.data?.error?.details?.reason) {
    case 'WORK_AREA_REVIEW_REQUIRED':
      return 'workArea';
    case 'ACTIVE_BID_EXISTS':
      return 'duplicate';
    default:
      return 'conflict';
  }
}

function BiddingModal({
  request,
  onClose,
  onSubmit,
}: {
  request: ServiceRequest;
  onClose: () => void;
  // Returns a promise that resolves on success, rejects on failure.
  // The modal drives its own sending / done / error state from the
  // promise — no setTimeout placeholders.
  onSubmit: (input: BidFormSubmission) => Promise<void>;
}) {
  const { lang } = useLang();
  const [price, setPrice] = useState('');
  // K02 — the provider states what the figure means. FIXED is the default:
  // only a whole-job price is a booked value; an hourly rate is a rate.
  const [pricingType, setPricingType] = useState<'FIXED' | 'HOURLY'>('FIXED');
  const [priceTouched, setPriceTouched] = useState(false);
  const [workMinutes, setWorkMinutes] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const invalidNote = containsExternalContact(note);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [submitError, setSubmitError] = useState<QuoteIssue | null>(null);

  const quoteCurrency = request.currency;
  const pricingAvailable =
    isApprovedCurrency(quoteCurrency) &&
    request.amountScale === APPROVED_CURRENCY_SCALES[quoteCurrency];
  const currencyLabel = quoteCurrency ?? '—';

  const L = {
    title: lang === 'ar' ? 'تقديم عرض' : 'Submit Offer',
    requestFor: lang === 'ar' ? 'طلب:' : 'For:',
    priceLabel:
      pricingType === 'HOURLY'
        ? lang === 'ar'
          ? `سعرك للساعة (${currencyLabel})`
          : `Your hourly rate (${currencyLabel})`
        : lang === 'ar'
          ? `سعرك الإجمالي للعمل (${currencyLabel})`
          : `Your total price for the job (${currencyLabel})`,
    pricePlh: lang === 'ar' ? 'مثال: 150.50' : 'e.g. 150.50',
    basisLabel: lang === 'ar' ? 'نوع السعر' : 'Price type',
    fixed: lang === 'ar' ? 'سعر ثابت للعمل' : 'Fixed price',
    hourly: lang === 'ar' ? 'سعر بالساعة' : 'Hourly rate',
    priceUnit:
      pricingType === 'HOURLY'
        ? `${currencyLabel}/${lang === 'ar' ? 'ساعة' : 'hr'}`
        : currencyLabel,
    priceInvalid:
      lang === 'ar'
        ? `أدخل مبلغاً بين 0.01 و1,000,000 ${currencyLabel}، بخانتين عشريتين على الأكثر.`
        : `Enter an amount from 0.01 to 1,000,000 ${currencyLabel}, with at most 2 decimal places.`,
    pricingUnavailable:
      lang === 'ar'
        ? 'عملة التسعير لهذا الطلب غير متاحة. حدّث الطلبات أو أعد تحميل الصفحة قبل تقديم عرض.'
        : 'Quote currency is unavailable for this request. Refresh the requests or reload the page before submitting an offer.',
    timeLabel: lang === 'ar' ? 'مدة التنفيذ المتوقّعة' : 'Estimated work duration',
    hourlyHint:
      lang === 'ar'
        ? 'سيظهر للعميل سعر الساعة ومدة العمل المتوقّعة. اتّفقا على عدد الساعات قبل البدء.'
        : 'The customer sees your hourly rate and estimated duration. Agree on the hours before starting.',
    capacity: writeCapacityCopy[lang],
    workArea:
      lang === 'ar'
        ? 'يلزم التحقّق من منطقة عملك قبل تقديم عرض.'
        : 'Your work area needs review before you can submit an offer.',
    duplicate:
      lang === 'ar'
        ? 'لديك عرض قائم على هذا الطلب.'
        : 'You already have an active offer for this request.',
    conflict:
      lang === 'ar'
        ? 'تعذّر تأكيد العرض. راجع الطلب وعروضك قبل المحاولة مجددًا.'
        : 'Could not confirm the offer. Check this request and your bids before trying again.',
    noteLabel: lang === 'ar' ? 'ملاحظة للعميل' : 'Note to Client',
    notePlh: lang === 'ar' ? 'أخبر العميل عن خبرتك…' : 'Tell the client about your experience…',
    submit: lang === 'ar' ? 'إرسال العرض' : 'Send Offer',
    sending: lang === 'ar' ? 'جارٍ الإرسال…' : 'Sending…',
    sent: lang === 'ar' ? 'تم إرسال عرضك! 🎉' : 'Offer sent! 🎉',
    failed:
      lang === 'ar'
        ? 'تعذّر إرسال العرض. الرجاء المحاولة مرة أخرى.'
        : 'Could not send your offer. Please try again.',
  };

  // Exact validation with the same rule the server applies — no float.
  const priceError = price.trim() === '' ? null : bidPriceError(price, quoteCurrency ?? '');
  const showPriceError = priceTouched && priceError !== null;
  const cannotSubmit =
    invalidNote ||
    !pricingAvailable ||
    !price.trim() ||
    priceError !== null ||
    !workMinutes ||
    sending ||
    submitError === 'duplicate' ||
    submitError === 'workArea';

  useEffect(() => {
    if (!done) return;
    const timeout = window.setTimeout(onClose, 1600);
    return () => window.clearTimeout(timeout);
  }, [done, onClose]);

  const handleSubmit = async () => {
    setPriceTouched(true);
    if (cannotSubmit || !workMinutes) return;
    setSending(true);
    setSubmitError(null);
    try {
      await onSubmit({
        amountDecimal: normalizeDigits(price.trim()),
        pricingType,
        workMinutes,
        note,
      });
      setDone(true);
    } catch (error) {
      setSubmitError(quoteIssue(error));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <motion.div
        className="absolute inset-0 bg-slate-900/70 backdrop-blur-sm z-30"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      />
      <motion.div
        className="absolute bottom-0 start-0 end-0 mx-auto max-w-3xl bg-white dark:bg-slate-800 rounded-t-3xl z-40 max-h-full overflow-y-auto overscroll-contain"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
      >
        <div className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-600 mx-auto mt-3 mb-4" />

        {/* Header */}
        <div className="flex items-center justify-between px-5 mb-4">
          <div>
            <p
              className="text-slate-900 dark:text-white"
              style={{ fontSize: '18px', fontWeight: 800 }}
            >
              {L.title}
            </p>
            <p className="text-slate-400" style={{ fontSize: '12px' }}>
              {L.requestFor}{' '}
              <span className="text-blue-600 font-semibold">
                {lang === 'ar' ? request.serviceAr : request.service}
              </span>
            </p>
            <RequestDistance
              distanceKm={request.distanceKm}
              estimatedDistanceKm={request.estimatedDistanceKm}
              lang={lang}
              className="mt-1"
            />
          </div>
          <button
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center active:scale-90"
          >
            <X size={16} className="text-slate-500" />
          </button>
        </div>

        {/* R14 — no budget note: the seeker never states a budget, so the
            provider prices from the request itself. */}

        {done ? (
          <motion.div
            className="flex flex-col items-center justify-center py-10 gap-3"
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
          >
            <div className="w-16 h-16 rounded-2xl bg-green-100 dark:bg-green-900/40 flex items-center justify-center">
              <CheckCircle2 size={36} className="text-green-500" />
            </div>
            <p
              className="text-slate-900 dark:text-white"
              style={{ fontSize: '16px', fontWeight: 700 }}
            >
              {L.sent}
            </p>
          </motion.div>
        ) : (
          <div className="px-5 pb-6 flex flex-col gap-4">
            {!pricingAvailable && (
              <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
                {L.pricingUnavailable}
              </p>
            )}
            {/* Price type and currency are explicit before an offer is sent. */}
            <fieldset disabled={sending}>
              <legend
                className="text-slate-600 dark:text-slate-300 mb-2"
                style={{ fontSize: '13px', fontWeight: 600 }}
              >
                {L.basisLabel}
              </legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={L.basisLabel}>
                {(['FIXED', 'HOURLY'] as const).map((basis) => (
                  <button
                    key={basis}
                    type="button"
                    role="radio"
                    aria-checked={pricingType === basis}
                    onClick={() => setPricingType(basis)}
                    className={`min-h-[44px] px-3 rounded-xl border-2 transition-all ${
                      pricingType === basis
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200'
                    }`}
                    style={{ fontSize: '14px', fontWeight: 600 }}
                  >
                    {basis === 'FIXED' ? L.fixed : L.hourly}
                  </button>
                ))}
              </div>
            </fieldset>
            <div>
              <label
                htmlFor="bid-price-input"
                className="block text-slate-600 dark:text-slate-300 mb-2"
                style={{ fontSize: '13px', fontWeight: 600 }}
              >
                {L.priceLabel}
              </label>
              <div
                className={`flex items-center gap-3 bg-slate-100 dark:bg-slate-700 rounded-2xl px-4 py-3 border-2 ${
                  showPriceError ? 'border-red-500' : 'border-transparent'
                }`}
              >
                <input
                  id="bid-price-input"
                  disabled={!pricingAvailable || sending}
                  maxLength={32}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  dir="ltr"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  onBlur={() => setPriceTouched(true)}
                  placeholder={L.pricePlh}
                  aria-invalid={showPriceError}
                  aria-describedby={showPriceError ? 'bid-price-error' : undefined}
                  className="flex-1 min-w-0 bg-transparent outline-none text-slate-900 dark:text-white placeholder-slate-400"
                  style={{ fontSize: '18px', fontWeight: 700 }}
                />
                <span
                  className="text-slate-500 dark:text-slate-300 shrink-0"
                  style={{ fontSize: '13px' }}
                >
                  {L.priceUnit}
                </span>
              </div>
              <p
                id="bid-price-error"
                role="alert"
                className="text-red-600 mt-1"
                style={{ fontSize: '13px' }}
              >
                {showPriceError ? L.priceInvalid : ''}
              </p>
            </div>

            <fieldset disabled={sending}>
              <legend className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">
                {L.timeLabel}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {WORK_MINUTES.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    aria-pressed={workMinutes === minutes}
                    onClick={() => setWorkMinutes(minutes)}
                    className={`min-h-11 px-2 py-2 text-sm font-semibold rounded-xl border-2 transition-colors active:scale-95 ${
                      workMinutes === minutes
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {formatWorkDuration(minutes, lang)}
                  </button>
                ))}
              </div>
              {pricingType === 'HOURLY' && (
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{L.hourlyHint}</p>
              )}
            </fieldset>

            {/* Note */}
            <div>
              <p
                className="text-slate-600 dark:text-slate-300 mb-2"
                style={{ fontSize: '13px', fontWeight: 600 }}
              >
                {L.noteLabel}
              </p>
              <textarea
                disabled={sending}
                value={note}
                aria-label={L.noteLabel}
                maxLength={1024}
                aria-invalid={invalidNote}
                aria-describedby={invalidNote ? 'bid-note-error' : undefined}
                onChange={(e) => setNote(e.target.value)}
                placeholder={L.notePlh}
                rows={2}
                className="w-full bg-slate-100 dark:bg-slate-700 rounded-2xl px-4 py-3 text-slate-700 dark:text-slate-200 placeholder-slate-400 outline-none focus:ring-2 focus:ring-blue-300 resize-none"
                style={{ fontSize: '16px' }}
              />
              {invalidNote && (
                <p
                  id="bid-note-error"
                  role="alert"
                  className="mt-1 text-sm text-red-700 dark:text-red-300"
                >
                  {IN_APP_ONLY[lang]}
                </p>
              )}
            </div>

            {/* Submit */}
            <button
              onClick={handleSubmit}
              disabled={cannotSubmit}
              className={`w-full flex items-center justify-center gap-2 py-4 rounded-2xl transition-all active:scale-95 ${
                cannotSubmit
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-400 cursor-not-allowed'
                  : 'bg-blue-600 text-white shadow-lg shadow-blue-300/40'
              }`}
              style={{ fontSize: '15px', fontWeight: 800 }}
            >
              {sending ? (
                <>
                  <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  {L.sending}
                </>
              ) : (
                <>
                  <Send size={16} />
                  {L.submit}
                </>
              )}
            </button>

            {submitError && (
              <p
                role="alert"
                className="text-red-600 dark:text-red-400 text-center"
                style={{ fontSize: '12px', fontWeight: 600 }}
              >
                {L[submitError]}{' '}
                {submitError === 'workArea' && (
                  <Link className="underline" to="/provider/profile/work-area">
                    {lang === 'ar' ? 'مراجعة منطقة العمل' : 'Review work area'}
                  </Link>
                )}
                {submitError === 'duplicate' && (
                  <Link className="underline" to="/provider/bids">
                    {lang === 'ar' ? 'عروضي' : 'My bids'}
                  </Link>
                )}
              </p>
            )}
          </div>
        )}
      </motion.div>
    </>
  );
}

function JobDetailOverlay({
  req,
  lang,
  canInquire,
  annualMarket,
  onClose,
  onPlaceBid,
  labels,
}: {
  req: ServiceRequest;
  canInquire: boolean;
  annualMarket: boolean;
  lang: 'en' | 'ar';
  onClose: () => void;
  onPlaceBid: (req: ServiceRequest) => void;
  labels: {
    title: string;
    placeBid: string;
    seeker: string;
    urgent: string;
    standard: string;
  };
}) {
  const color =
    req.urgency === 'urgent' ? '#ef4444' : req.status === 'bidding' ? '#f59e0b' : '#3b82f6';
  const hasSeeker = Boolean(req.seekerName && req.seekerName.trim());

  return (
    <>
      <motion.div
        className="absolute inset-0 bg-slate-900/70 backdrop-blur-sm z-30"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        aria-hidden="true"
      />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={labels.title}
        data-testid="job-detail-overlay"
        className="absolute bottom-0 start-0 end-0 mx-auto max-w-3xl flex max-h-full flex-col bg-white dark:bg-slate-800 rounded-t-3xl z-40 overflow-hidden"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
      >
        <div className="w-10 h-1 shrink-0 rounded-full bg-slate-200 dark:bg-slate-600 mx-auto mt-3 mb-4" />

        {/* Header */}
        <div className="flex shrink-0 items-center justify-between px-5 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 border-2 border-white shadow-md"
              style={{ background: color }}
            >
              <span style={{ fontSize: '22px', lineHeight: 1 }}>
                <ServiceArtwork slug={req.categorySlug} size={32} />
              </span>
            </div>
            <div className="min-w-0">
              <p
                className="text-slate-900 dark:text-white truncate"
                style={{ fontSize: '17px', fontWeight: 800 }}
              >
                {lang === 'ar' ? req.serviceAr : req.service}
              </p>
              <div className="flex items-center gap-2 mt-0.5">
                <span
                  className={`px-1.5 py-0.5 rounded-md ${
                    req.urgency === 'urgent'
                      ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-400'
                      : 'bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400'
                  }`}
                  style={{ fontSize: '10px', fontWeight: 700 }}
                >
                  {req.urgency === 'urgent' ? labels.urgent : labels.standard}
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">
                  {lang === 'ar' ? req.locationAr : req.location}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
            data-testid="job-detail-close"
            className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center active:scale-90 flex-shrink-0"
          >
            <X size={16} className="text-slate-500" />
          </button>
        </div>

        <div
          role="region"
          aria-label={labels.title}
          data-testid="job-detail-body"
          tabIndex={0}
          className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-4 space-y-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
        >
          {req.isDirectBooking && (
            <p className="rounded-xl bg-amber-100 p-3 text-sm font-bold text-amber-950">
              {lang === 'ar'
                ? 'طلب مباشر لك وحدك. أرسل السعر للعميل لتأكيد الحجز.'
                : 'Private request for you. Send your price for customer approval.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <div className="flex min-w-36 flex-1 items-center rounded-2xl bg-slate-50 px-3 py-2.5 dark:bg-slate-700">
              <RequestDistance
                distanceKm={req.distanceKm}
                estimatedDistanceKm={req.estimatedDistanceKm}
                lang={lang}
              />
            </div>
            {hasSeeker && (
              <div className="min-w-28 flex-1 bg-slate-50 dark:bg-slate-700 rounded-2xl px-3 py-2.5">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {labels.seeker}
                </p>
                <p
                  className="text-slate-900 dark:text-white mt-0.5 truncate"
                  style={{ fontSize: '13px', fontWeight: 700 }}
                >
                  {req.seekerName}
                </p>
              </div>
            )}
          </div>

          <RequestMediaGallery urls={req.mediaUrls} testId="job-detail-media" previewLang={lang} />

          {req.inquiryRequiresNewBid ? (
            <p className="text-sm text-slate-700 dark:text-slate-200">
              {lang === 'ar'
                ? 'أُغلقت المحادثة السابقة. قدّم عرضًا جديدًا ليتمكن العميل من التواصل معك.'
                : 'The previous chat is closed. Submit a new bid so the customer can contact you.'}
            </p>
          ) : (
            <JobInquiry
              requestId={req.id}
              lang={lang}
              canInquire={canInquire}
              annualMarket={annualMarket}
            />
          )}

          <RequestNotes
            description={lang === 'ar' ? req.descriptionAr : req.description}
            lang={lang}
          />
          {req.isDirectBooking && <DeclineDirectRequest requestId={req.id} onDismiss={onClose} />}
        </div>

        {/* Long descriptions scroll independently of both actions. */}
        {req.status !== 'assigned' && req.status !== 'completed' && (
          <div className="shrink-0 border-t border-slate-100 px-5 py-3 dark:border-slate-700">
            <motion.button
              whileTap={{ scale: 0.97 }}
              onClick={() => onPlaceBid(req)}
              data-testid="job-detail-place-bid"
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-blue-600 text-white shadow-md shadow-blue-200 dark:shadow-none"
              style={{ fontSize: '14px', fontWeight: 700 }}
            >
              <Send size={14} />
              {labels.placeBid}
            </motion.button>
          </div>
        )}
      </motion.div>
    </>
  );
}

// ─── Live Jobs Screen (Map) ───────────────────────────────────────────────────
export function LiveJobsScreen() {
  const { lang } = useLang();
  const profileQuery = useProviderProfile();
  const approvedProfile = profileQuery.data?.profile;
  const marketsQuery = useSupportedMarkets();
  const clusterPreference = useJobClusterRadius(approvedProfile?.id);
  const [resetView, setResetView] = useState(0);
  const [groupIds, setGroupIds] = useState<Set<string> | null>(null);
  const workAreaKey = JSON.stringify([
    approvedProfile?.id,
    approvedProfile?.serviceAreaRevision,
    approvedProfile?.serviceAreaCountryCode,
    approvedProfile?.serviceAreaCountry,
    approvedProfile?.serviceAreaCity,
    approvedProfile?.serviceAreaLat,
    approvedProfile?.serviceAreaLng,
    approvedProfile?.serviceAreaRadiusKm,
    approvedProfile?.serviceAreaCityId,
    approvedProfile?.serviceAreaValidation,
    approvedProfile?.serviceAreaCityCenter,
  ]);
  // Both full scans and live changes use the same server-side eligibility
  // rules for the profile, approved categories, plan, area and prior bids.
  const availableRequestsQuery = useAvailableRequestPages(
    {},
    {
      workAreaKey,
      enabled: Boolean(approvedProfile),
    },
  );
  const apiRequests = useMemo(
    () =>
      flattenAvailableRequestPages(availableRequestsQuery.data?.pages).map(mapAvailableJobToLegacy),
    [availableRequestsQuery.data],
  );
  const feedError = availableRequestsQuery.isError || availableRequestsQuery.paginationError;
  // Server-side ProviderActiveGuard returns 403 when the provider's
  // status is not ACTIVE (DRAFT / PENDING_REVIEW / SUSPENDED /
  // REJECTED). Surface a "blocked" copy instead of an empty list so
  // the operator understands why the feed is empty.
  const isBlockedByStatus =
    availableRequestsQuery.isError &&
    /** axios error with response.status === 403 */
    Boolean(
      (availableRequestsQuery.error as { response?: { status?: number } } | null)?.response
        ?.status === 403,
    );
  // Sprint 5.3: real submit-bid mutation. Replaces the
  // `useEcosystem().submitBid` mock; the modal awaits the mutation
  // and React Query invalidates `provider/jobs` and `provider/bids`
  // on success so the feed and My Bids reflect the new state.
  const submitBidMutation = useSubmitBid();
  const [sheetOpen, setSheetOpen] = useState(false);
  // Phase 6 — JobDetailOverlay sits between the feed and the bidding
  // modal. Tapping a marker popup or a bottom-sheet card sets
  // `detailReq`; the overlay's "Place Bid" CTA clears it and sets
  // `biddingReq`, which mounts the BiddingModal as before.
  const [detailReq, setDetailReq] = useState<ServiceRequest | null>(null);
  const [biddingReq, setBiddingReq] = useState<ServiceRequest | null>(null);
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'bidding'>('all');

  // Sprint 7.0 — "new job nearby" toast.
  //
  // The realtime socket invalidates the available-requests cache on
  // `request.available` events. Policy-driven fallback reads can
  // also surface new rows. Either way, the next refetch lands
  // a fresh items list. We compare it against the previous render's
  // ids to detect FRESH rows (not just refetch noise) and toast once
  // per arrival batch.
  //
  // Two correctness rules:
  //   1. The first successful fetch is NOT a "new job" — it's the
  //      initial state. We seed the seen-ids set on the first non-null
  //      data and skip the toast.
  //   2. On screen unmount the ref naturally GCs with the component;
  //      there is no global toast spam if the operator switches tabs
  //      mid-poll (the effect cleanup + remount re-establishes the
  //      baseline cleanly).
  const seenRequestIdsRef = useRef<Set<string> | null>(null);
  const previousWorkAreaKey = useRef(workAreaKey);
  useEffect(() => {
    // Initial state already belongs to this area. Resetting on mount can
    // overwrite a click made before the first passive effects have run.
    if (previousWorkAreaKey.current === workAreaKey && !availableRequestsQuery.accessLost) return;
    previousWorkAreaKey.current = workAreaKey;
    // A detail/offer selected in the previous area must not survive approval
    // of a new one. Existing bookings live on their separate route.
    setDetailReq(null);
    setBiddingReq(null);
    setSheetOpen(false);
    setGroupIds(null);
    seenRequestIdsRef.current = null;
  }, [workAreaKey, availableRequestsQuery.accessLost]);
  // Check a notification against the current provider's eligible jobs, even
  // if the row is beyond the first map page. Never derive job data or access
  // from a link. Cancel a late result on navigation, access or area changes.
  const { requestId } = useParams();
  const { key: navigationKey } = useLocation();
  const handledLink = useRef<string | null>(null);
  const canCheckLink = Boolean(approvedProfile) && !availableRequestsQuery.accessLost;
  useEffect(() => {
    if (
      !requestId ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(requestId) ||
      !canCheckLink ||
      handledLink.current === navigationKey
    )
      return;
    const controller = new AbortController();
    const unavailable = () => {
      if (controller.signal.aborted) return;
      handledLink.current = navigationKey;
      setDetailReq(null);
      toast.info(
        lang === 'ar' ? 'تعذّر فتح هذا الطلب حاليًا.' : 'This request is currently unavailable.',
      );
    };
    void listAvailableRequests({ ids: requestId }, controller.signal)
      .then(({ items }) => {
        if (controller.signal.aborted) return;
        const match = items.find((request) => request.id === requestId);
        if (!match) return unavailable();
        handledLink.current = navigationKey;
        setDetailReq(mapAvailableJobToLegacy(match));
      })
      .catch(unavailable);
    return () => controller.abort();
  }, [requestId, navigationKey, canCheckLink, workAreaKey, lang]);

  const mapAccess = availableRequestsQuery.data?.pages[0]?.mapAccess;
  const latestRequests = availableRequestsQuery.data?.pages[0]?.items;
  useEffect(() => {
    if (!latestRequests) return;
    // Only the newest page can announce an arrival. Loading older requests
    // must not tell the provider that those requests have just been created.
    const ids = latestRequests.map((it) => it.id);
    const seen = seenRequestIdsRef.current;
    if (seen === null) {
      seenRequestIdsRef.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !seen.has(id));
    if (fresh.length > 0) {
      const priority =
        mapAccess?.priorityAlerts &&
        latestRequests.some((item) => fresh.includes(item.id) && item.scheduleType === 'ASAP');
      if (priority)
        toast.info(
          lang === 'ar'
            ? 'تنبيه أولوية · طلب فوري بالقرب منك'
            : 'Priority alert · Immediate request nearby',
        );
      else toast.success(lang === 'ar' ? 'طلب خدمة جديد بالقرب منك!' : 'New job nearby!');
    }
    seenRequestIdsRef.current = new Set(ids);
  }, [latestRequests, lang, mapAccess?.priorityAlerts]);

  // Map status pill: the provider's configured service area. With none
  // (or before the profile loads) it says so; it is not a presence claim.
  const serviceAreaLabel = (() => {
    const unset = lang === 'ar' ? 'لم تُحدَّد منطقة الخدمة' : 'No service area set';
    const profile = profileQuery.data?.profile;
    if (!profile) return profileQuery.isPending ? '…' : unset;
    if (profile.serviceAreaValidation === 'REVIEW_REQUIRED')
      return lang === 'ar' ? 'منطقة العمل تحتاج مراجعة' : 'Work area needs review';
    const city = profile.serviceAreaCity?.trim();
    const country = profile.serviceAreaCountryCode
      ? countryName(profile.serviceAreaCountryCode, lang)
      : profile.serviceAreaCountry?.trim();
    if (city && country) return `${city}, ${country}`;
    if (city) return city;
    if (country) return country;
    return unset;
  })();

  // R18 — the presence pill reads the server's availability. It used to say
  // "Online · Ready" whatever the provider had set, including OFFLINE.
  const availability = profileQuery.data?.profile?.availability;

  // The feed only ships OPEN_FOR_BIDS rows (status maps to 'pending'
  // when bidsCount === 0 and 'bidding' otherwise). Sprint 5.4 will add
  // SCHEDULED bookings into a separate view; until then 'assigned' /
  // 'completed' do not appear here.
  const activeReqs = apiRequests;
  const filteredReqs = useMemo(
    () =>
      filterStatus === 'all' ? activeReqs : activeReqs.filter((r) => r.status === filterStatus),
    [activeReqs, filterStatus],
  );
  const sheetRequests = groupIds
    ? filteredReqs.filter((job) => groupIds.has(job.id))
    : filteredReqs;
  function closeSheet() {
    setFirstNewIndex(null);
    setSheetOpen(false);
    setGroupIds(null);
  }
  const [firstNewIndex, setFirstNewIndex] = useState<number | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    if (firstNewIndex === null) return;
    // Give the newly mounted window a layout pass before scrolling to the
    // first additional result. Closing or filtering cancels a stale focus.
    const frame = requestAnimationFrame(() => {
      const next = filteredReqs[firstNewIndex];
      if (next) rowRefs.current.get(next.id)?.focus();
      setFirstNewIndex(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [filteredReqs, firstNewIndex]);
  const loadMore = () => {
    if (!availableRequestsQuery.hasNextPage || availableRequestsQuery.isFetching) return;
    const index = filteredReqs.length;
    void availableRequestsQuery.fetchNextPage({ cancelRefetch: false }).then((result) => {
      if (result.isSuccess) setFirstNewIndex(index);
    });
  };

  // Only requests with real coordinates render as map pins. Rows with
  // null lat/lng still appear in the bottom-sheet list — they're valid
  // jobs the provider can bid on, the wire just hasn't captured precise
  // coords for them. Synthesising fake locations would be worse than a
  // missing pin.
  const geolocatedReqs = useMemo(() => filteredReqs.filter(hasMapPoint), [filteredReqs]);

  // Coordinates are meaningful only with a verified country/city pair. The
  // server's catalog centre is display metadata; it never becomes a saved pin.
  const market = Array.isArray(marketsQuery.data?.markets)
    ? marketsQuery.data.markets.find(
        (item) => item.countryCode === approvedProfile?.serviceAreaCountryCode,
      )
    : undefined;
  const bounds = market?.bounds;
  const validPoint = (lat: unknown, lng: unknown): lat is number =>
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    Math.abs(lat) < 85.06 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180;
  const lat = approvedProfile?.serviceAreaLat;
  const lng = approvedProfile?.serviceAreaLng;
  const hasSavedPoint = lat != null || lng != null;
  const savedPointValid =
    validPoint(lat, lng) &&
    bounds &&
    lat >= bounds.south &&
    lat <= bounds.north &&
    lng! >= bounds.west &&
    lng! <= bounds.east;
  const cityCenter = approvedProfile?.serviceAreaCityCenter;
  const areaVerified = approvedProfile?.serviceAreaValidation === 'VERIFIED';
  const dynamicCenter: [number, number] | null = !areaVerified
    ? null
    : hasSavedPoint
      ? savedPointValid
        ? [lat!, lng!]
        : null
      : cityCenter && validPoint(cityCenter.lat, cityCenter.lng)
        ? [cityCenter.lat, cityCenter.lng]
        : null;
  const mapLoading =
    profileQuery.isPending || (areaVerified && hasSavedPoint && marketsQuery.isPending);
  const mapNeedsReview =
    approvedProfile?.serviceAreaValidation === 'REVIEW_REQUIRED' ||
    (areaVerified && hasSavedPoint && Boolean(bounds) && !savedPointValid);
  const [tileAttempt, setTileAttempt] = useState(0);
  const [tileStatus, setTileStatus] = useState<{ key: string; loaded: boolean; failed: boolean }>({
    key: '',
    loaded: false,
    failed: false,
  });
  const tileKey = workAreaKey + ':' + tileAttempt;
  const tileFailed = tileStatus.key === tileKey && tileStatus.failed && !tileStatus.loaded;
  const tileEvents = useMemo(
    () => ({
      // Many tiles finish together. Only the first success or failure
      // changes visible state, so keep the marker tree stable after that.
      tileload: () =>
        setTileStatus((previous) =>
          previous.key === tileKey && previous.loaded
            ? previous
            : { key: tileKey, loaded: true, failed: false },
        ),
      tileerror: () =>
        setTileStatus((previous) =>
          previous.key === tileKey && (previous.failed || previous.loaded)
            ? previous
            : { key: tileKey, loaded: false, failed: true },
        ),
    }),
    [tileKey],
  );

  const L = {
    title: lang === 'ar' ? 'الوظائف النشطة' : 'Live Jobs',
    online: lang === 'ar' ? 'متصل' : 'Online',
    offline: lang === 'ar' ? 'غير متصل' : 'Offline',
    paused: lang === 'ar' ? 'متوقف مؤقتاً' : 'Paused',
    availabilityUnknown: lang === 'ar' ? 'الحالة غير معروفة' : 'Status unknown',
    all: lang === 'ar' ? 'الكل' : 'All',
    pending: lang === 'ar' ? 'جديد' : 'New',
    bidding: lang === 'ar' ? 'عروض' : 'Bidding',
    bid: lang === 'ar' ? 'قدم عرض' : 'Place Bid',
    nearby: lang === 'ar' ? 'طلبات قريبة منك' : 'Nearby requests',
    noJobs: lang === 'ar' ? 'لا توجد وظائف حالياً' : 'No jobs right now',
    feedScope:
      lang === 'ar'
        ? 'تظهر هنا طلبات العملاء الآخرين المطابقة لخدماتك المعتمدة ومنطقة عملك. طلباتك الشخصية لا تظهر ضمن فرص العمل الخاصة بك.'
        : 'These are other customers’ requests matching your approved services and work area. Requests you post yourself are not your own job opportunities.',
    ownRequests: lang === 'ar' ? 'عرض طلباتي كعميل' : 'View my requests as a customer',
    noLoadedMatches:
      lang === 'ar'
        ? 'لا توجد طلبات مطابقة ضمن النتائج المحمّلة. اعرض المزيد للمتابعة.'
        : 'No matching jobs in the loaded results. Load more to continue.',
    loadMore: lang === 'ar' ? 'عرض المزيد' : 'Load more',
    loadingMore: lang === 'ar' ? 'جارٍ تحميل المزيد من الطلبات…' : 'Loading more requests…',
    retry: lang === 'ar' ? 'إعادة المحاولة' : 'Try again',
    allShown: lang === 'ar' ? 'تم عرض كل الطلبات المتاحة' : 'All available requests shown',
    showing: (n: number) =>
      lang === 'ar' ? `عدد الطلبات المحمّلة: ${n}` : `Showing ${n} loaded requests`,
    loading: lang === 'ar' ? 'جارٍ التحميل…' : 'Loading nearby jobs…',
    locationReview:
      lang === 'ar'
        ? 'دولة العمل أو المدينة أو النقطة المحفوظة تحتاج مراجعة. اطلب تصحيح منطقة العمل لتظهر الخريطة الصحيحة.'
        : 'Your saved work country, city or point needs review. Request a work area correction to show the right map.',
    reviewArea: lang === 'ar' ? 'مراجعة منطقة العمل' : 'Review work area',
    tilesUnavailable:
      lang === 'ar'
        ? 'تعذر تحميل صور الخريطة. ما زالت قائمة الطلبات متاحة.'
        : 'Map imagery could not be loaded. The request list is still available.',
    locationUnavailable:
      lang === 'ar'
        ? 'تعذّر عرض موقع منطقة عملك على الخريطة. يمكنك عرض الطلبات من الزر أدناه.'
        : 'Your work-area location could not be shown on the map. You can still open the requests below.',
    blocked:
      lang === 'ar'
        ? 'حسابك ليس نشطًا. يمكن للمسؤول تفعيله من لوحة الإدارة.'
        : 'Your provider account is not active. An admin can reactivate it.',
    failed:
      lang === 'ar'
        ? 'تعذّر تحميل الطلبات. حاول مرة أخرى لاحقاً.'
        : 'Could not load nearby jobs. Try again later.',
    drag: lang === 'ar' ? 'اسحب للأعلى لرؤية الطلبات' : 'Pull up to see requests',
    urgentTag: lang === 'ar' ? 'عاجل' : 'Urgent',
    detailTitle: lang === 'ar' ? 'تفاصيل الطلب' : 'Request details',
    seekerLabel: lang === 'ar' ? 'صاحب الطلب' : 'Seeker',
    standardTag: lang === 'ar' ? 'عادي' : 'Standard',
  };

  const mapControlsVisible = !sheetOpen && !detailReq && !biddingReq;
  const closeQuote = useCallback(() => setBiddingReq(null), []);
  const handleBidSubmit = async (input: BidFormSubmission) => {
    if (
      !biddingReq ||
      !isApprovedCurrency(biddingReq.currency) ||
      biddingReq.amountScale !== APPROVED_CURRENCY_SCALES[biddingReq.currency]
    ) {
      throw new Error('The request quote currency is unavailable');
    }
    await submitBidMutation.mutateAsync({
      requestId: biddingReq.id,
      amountDecimal: input.amountDecimal,
      currency: biddingReq.currency,
      pricingType: input.pricingType,
      note: input.note.trim() || null,
      // Preserve the established wire field for estimated work duration.
      responseTimeMinutes: input.workMinutes,
    });
  };

  return (
    // Clip emerging sheets without creating a scroll container. Focusing a
    // note while the sheet enters must never scroll the entire workspace.
    <div className="absolute inset-0 flex flex-col overflow-clip">
      {/* Reserve space above the map for plan limits. The grouping controls,
          popups and pin fitting all use coordinates relative to the map. */}
      {mapAccess && !feedError && mapControlsVisible && (
        <div className="mx-auto w-full max-w-lg shrink-0 px-4 py-2 [@media(max-height:500px)]:hidden">
          <MapAccessBanner
            access={mapAccess}
            ar={lang === 'ar'}
            refresh={availableRequestsQuery.refetch}
          />
        </div>
      )}
      <div
        className="flex-1 min-h-0 relative isolate overflow-hidden"
        data-testid="provider-jobs-map-area"
      >
        {/* Isolate Leaflet panes and map controls below every request sheet. */}
        {dynamicCenter === null ? (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-50 px-8 text-center dark:bg-slate-900"
            role="status"
            aria-live="polite"
            data-testid="provider-map-location-status"
          >
            <span
              className="text-slate-600 dark:text-slate-300"
              style={{ fontSize: '13px', fontWeight: 600 }}
            >
              {mapLoading ? L.loading : mapNeedsReview ? L.locationReview : L.locationUnavailable}
            </span>
            {!mapLoading && (
              <button
                type="button"
                className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm dark:text-white"
                onClick={() => void Promise.all([profileQuery.refetch(), marketsQuery.refetch()])}
              >
                {L.retry}
              </button>
            )}
            {!mapLoading && (
              <Link
                className="min-h-11 rounded-xl px-4 py-3 font-semibold text-blue-700 underline dark:text-blue-300"
                to="/provider/profile/work-area"
              >
                {L.reviewArea}
              </Link>
            )}
          </div>
        ) : (
          <StreetMap
            tileKey={tileKey}
            tileEvents={tileEvents}
            center={dynamicCenter}
            zoom={DEFAULT_MAP_ZOOM}
            maxZoom={MAX_JOB_MAP_ZOOM}
            zoomControl={false}
            attributionControl
            scrollWheelZoom
            style={{ position: 'absolute', inset: 0, zIndex: 0 }}
            aria-label={lang === 'ar' ? 'خريطة الوظائف الحية' : 'Live jobs map'}
          >
            <JobMapLayer
              jobs={geolocatedReqs}
              center={dynamicCenter}
              lang={lang}
              bidLabel={L.bid}
              radiusKm={clusterPreference.radiusKm}
              reset={JSON.stringify([
                resetView,
                filterStatus,
                workAreaKey,
                availableRequestsQuery.data?.pages.length,
              ])}
              onOpen={(job) => {
                closeSheet();
                setDetailReq(job);
              }}
              onChoose={(ids) => {
                setGroupIds(ids);
                setSheetOpen(true);
              }}
            />
          </StreetMap>
        )}

        {tileFailed && mapControlsVisible && (
          <div
            role="status"
            className="absolute bottom-28 start-4 end-4 z-[900] rounded-xl bg-white/95 p-3 text-center text-sm text-slate-800 shadow dark:bg-slate-800/95 dark:text-white"
          >
            <p>{L.tilesUnavailable}</p>
            <button
              type="button"
              className="mt-2 min-h-11 rounded-xl border px-4 font-semibold"
              onClick={() => setTileAttempt((attempt) => attempt + 1)}
            >
              {L.retry}
            </button>
          </div>
        )}

        {/* Top status bar */}
        <div className="pointer-events-none absolute top-4 start-4 end-4 flex items-center gap-2 justify-between z-[1000]">
          <div className="flex items-center gap-2 bg-black/60 backdrop-blur-md rounded-2xl px-3 py-2 border border-white/10">
            <div
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${
                availability === 'ONLINE'
                  ? 'bg-green-400 animate-pulse motion-reduce:animate-none'
                  : availability === 'PAUSED'
                    ? 'bg-amber-400'
                    : 'bg-slate-400'
              }`}
            />
            <span
              className="text-white"
              style={{ fontSize: '12px', fontWeight: 600 }}
              data-testid="provider-map-availability"
              data-availability={availability ?? 'unknown'}
            >
              {availability === 'ONLINE'
                ? L.online
                : availability === 'PAUSED'
                  ? L.paused
                  : availability === 'OFFLINE'
                    ? L.offline
                    : L.availabilityUnknown}
            </span>
          </div>
          <div className="flex items-center gap-2 bg-black/60 backdrop-blur-md rounded-2xl px-3 py-2 border border-white/10">
            <Navigation size={12} className="text-blue-400" />
            <span
              className="text-white"
              style={{ fontSize: '12px' }}
              data-testid="provider-map-work-area"
            >
              {serviceAreaLabel}
            </span>
          </div>
        </div>

        {dynamicCenter && mapControlsVisible && (
          <div className="pointer-events-none absolute start-4 end-4 top-[66px] z-[900] flex items-center justify-between gap-2">
            <div className="pointer-events-auto">
              <JobClusterRadiusSelect {...clusterPreference} compact />
            </div>
            <div className="pointer-events-auto flex items-center gap-2">
              {availableRequestsQuery.hasNextPage && (
                <button
                  type="button"
                  className="min-h-11 rounded-2xl bg-pv-surface px-2 text-xs font-semibold text-pv-text shadow-md"
                  disabled={availableRequestsQuery.isFetching}
                  onClick={() =>
                    void availableRequestsQuery.fetchNextPage({ cancelRefetch: false })
                  }
                >
                  {availableRequestsQuery.isFetchingNextPage ? '…' : L.loadMore}
                </button>
              )}
              <button
                type="button"
                aria-label={
                  lang === 'ar' ? 'عرض كل المواقع على الخريطة' : 'Fit all locations on the map'
                }
                className="grid size-11 shrink-0 place-items-center rounded-2xl bg-pv-surface text-pv-accent shadow-md focus-visible:outline-2"
                onClick={() => setResetView((value) => value + 1)}
              >
                <LocateFixed size={20} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {mapControlsVisible && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-[1000] flex justify-center px-4">
            <PullUpControl
              label={L.drag}
              count={filteredReqs.length}
              hasMore={availableRequestsQuery.hasNextPage}
              onOpen={() => setSheetOpen(true)}
            />
          </div>
        )}
      </div>

      {/* Bottom Sheet */}
      <AnimatePresence>
        {sheetOpen && (
          <motion.div
            className="absolute bottom-0 start-0 end-0 mx-auto max-w-3xl bg-white dark:bg-slate-800 rounded-t-3xl shadow-2xl z-20 flex flex-col"
            style={{ maxHeight: '65%' }}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
          >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2">
              <div className="flex w-full items-center justify-between gap-1">
                <h2 className="font-bold text-base text-slate-900 dark:text-white">
                  {groupIds
                    ? lang === 'ar'
                      ? 'طلبات في هذا الموقع'
                      : 'Requests at this location'
                    : L.nearby}
                  {' · '}
                  <span className="text-blue-700 dark:text-blue-300">
                    {sheetRequests.length}
                    {!groupIds && availableRequestsQuery.hasNextPage ? '+' : ''}
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={closeSheet}
                  aria-label={lang === 'ar' ? 'العودة إلى الخريطة' : 'Back to map'}
                  className="grid size-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-white"
                >
                  <X size={18} />
                </button>
              </div>
              {!groupIds && (
                <div className="flex w-full gap-1">
                  {(['all', 'pending', 'bidding'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={filterStatus === f}
                      onClick={() => {
                        setFirstNewIndex(null);
                        setFilterStatus(f);
                      }}
                      className={`min-h-11 flex-1 rounded-xl text-sm font-bold transition-all ${
                        filterStatus === f
                          ? 'bg-blue-700 text-white'
                          : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200'
                      }`}
                    >
                      {f === 'all' ? L.all : f === 'pending' ? L.pending : L.bidding}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Leads list */}
            <div
              data-testid="provider-jobs-scroll"
              className="flex-1 overflow-y-auto px-4 pb-4"
              style={{ scrollbarWidth: 'none' }}
            >
              {mapAccess && !feedError && (
                <div className="mb-3">
                  <MapAccessBanner
                    access={mapAccess}
                    ar={lang === 'ar'}
                    refresh={availableRequestsQuery.refetch}
                  />
                </div>
              )}
              {!groupIds && (
                <div className="mb-3 rounded-xl bg-blue-50 p-3 text-xs leading-relaxed text-slate-600 dark:bg-slate-700 dark:text-slate-200">
                  <p>{L.feedScope}</p>
                  <Link
                    to="/home"
                    className="mt-2 inline-flex min-h-11 items-center font-semibold text-blue-700 underline dark:text-blue-300"
                  >
                    {L.ownRequests}
                  </Link>
                </div>
              )}
              {sheetRequests.length === 0 ? (
                <div className="flex flex-col items-center py-10 gap-3">
                  <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center">
                    <MapPin size={24} className="text-slate-300" />
                  </div>
                  <p
                    role="status"
                    className="text-slate-400 text-center px-4"
                    style={{ fontSize: '14px' }}
                  >
                    {isBlockedByStatus
                      ? L.blocked
                      : availableRequestsQuery.isPending
                        ? L.loading
                        : feedError
                          ? L.failed
                          : availableRequestsQuery.hasNextPage
                            ? L.noLoadedMatches
                            : L.noJobs}
                  </p>
                </div>
              ) : (
                <JobListWindow
                  items={sheetRequests}
                  ar={lang === 'ar'}
                  focusIndex={firstNewIndex}
                  focus={(job) => rowRefs.current.get(job.id)?.focus()}
                >
                  {(req) => (
                    <div
                      key={req.id}
                      className="mb-3 rounded-3xl bg-slate-50 dark:bg-slate-700 [content-visibility:auto] [contain-intrinsic-size:auto_140px]"
                    >
                      <motion.div
                        ref={(node) => {
                          if (node) rowRefs.current.set(req.id, node);
                          else rowRefs.current.delete(req.id);
                        }}
                        whileTap={{ scale: 0.98 }}
                        role="button"
                        tabIndex={0}
                        aria-label={
                          req.isDirectBooking
                            ? lang === 'ar'
                              ? req.serviceAr + ' · طلب خاص'
                              : req.service + ' · Private request'
                            : lang === 'ar'
                              ? req.serviceAr
                              : req.service
                        }
                        data-testid={`job-card-${req.id}`}
                        onClick={() => setDetailReq(req)}
                        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setDetailReq(req);
                          }
                        }}
                        className="rounded-3xl p-4 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <div className="flex items-start gap-3">
                          <div className="w-12 h-12 rounded-2xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center flex-shrink-0 text-2xl">
                            <ServiceArtwork slug={req.categorySlug} size={32} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap mb-0.5">
                              <p className="wrap-anywhere text-base font-bold text-slate-900 dark:text-white">
                                {lang === 'ar' ? req.serviceAr : req.service}
                              </p>
                              {req.isDirectBooking && (
                                <span className="rounded-lg bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">
                                  {lang === 'ar' ? 'طلب خاص' : 'Private request'}
                                </span>
                              )}
                              {req.urgency === 'urgent' && (
                                <span
                                  className="px-1.5 py-0.5 rounded-lg bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400"
                                  style={{ fontSize: '12px', fontWeight: 700 }}
                                >
                                  {L.urgentTag}
                                </span>
                              )}
                              <span
                                className={`px-1.5 py-0.5 rounded-lg ${
                                  req.status === 'pending'
                                    ? 'bg-blue-100 text-blue-700'
                                    : 'bg-amber-100 text-amber-700'
                                }`}
                                style={{ fontSize: '12px', fontWeight: 700 }}
                              >
                                {req.status === 'pending'
                                  ? L.pending
                                  : lang === 'ar'
                                    ? `العروض: ${req.bidsCount ?? req.bids.length}`
                                    : `${req.bidsCount ?? req.bids.length} bids`}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {lang === 'ar' ? req.locationAr : req.location}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <RequestDistance
                                distanceKm={req.distanceKm}
                                estimatedDistanceKm={req.estimatedDistanceKm}
                                lang={lang}
                              />
                              {req.seekerName.trim().length > 0 && (
                                <span className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-200">
                                  <Star size={13} className="text-amber-500 fill-amber-500" />
                                  <bdi>{req.seekerName}</bdi>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </motion.div>
                      <RequestMediaGallery
                        urls={req.mediaUrls}
                        previewLang={lang}
                        className="flex gap-2 overflow-x-auto px-4 pb-4"
                        thumbClassName="size-12 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-600"
                        testId={`job-preview-media-${req.id}`}
                      />
                    </div>
                  )}
                </JobListWindow>
              )}
              {feedError && filteredReqs.length > 0 && (
                <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">
                  {isBlockedByStatus ? L.blocked : L.failed}
                </p>
              )}
              {!groupIds &&
              !isBlockedByStatus &&
              (availableRequestsQuery.hasNextPage || feedError) ? (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      availableRequestsQuery.paginationError ||
                      (availableRequestsQuery.isError &&
                        !availableRequestsQuery.isFetchNextPageError)
                    )
                      void availableRequestsQuery.refetch();
                    else if (availableRequestsQuery.hasNextPage) loadMore();
                    else void availableRequestsQuery.refetch();
                  }}
                  disabled={availableRequestsQuery.isFetching}
                  aria-busy={availableRequestsQuery.isFetching}
                  data-testid="provider-requests-load-more"
                  className="mt-3 min-h-11 w-full rounded-xl border border-slate-400 bg-white px-4 py-3 text-sm font-semibold text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100"
                >
                  {availableRequestsQuery.isFetchingNextPage
                    ? L.loadingMore
                    : feedError
                      ? L.retry
                      : L.loadMore}
                </button>
              ) : !groupIds &&
                !feedError &&
                !availableRequestsQuery.isPending &&
                activeReqs.length > 0 ? (
                <p
                  data-testid="provider-requests-end"
                  className="mt-3 text-center text-sm text-slate-600 dark:text-slate-300"
                >
                  {L.allShown}
                </p>
              ) : null}
              <p className="sr-only" aria-live="polite" data-testid="provider-requests-count">
                {L.showing(groupIds ? sheetRequests.length : activeReqs.length)}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Job detail overlay (Phase 6) — sits between feed and bidding */}
      <AnimatePresence>
        {detailReq && !availableRequestsQuery.accessLost && (
          <JobDetailOverlay
            key={detailReq.id}
            req={apiRequests.find((req) => req.id === detailReq.id) ?? detailReq}
            canInquire={
              !feedError && availableRequestsQuery.data?.pages[0]?.canInquireBeforeBid === true
            }
            annualMarket={Boolean(approvedProfile && annualPaymentCountry(approvedProfile))}
            lang={lang}
            onClose={() => setDetailReq(null)}
            onPlaceBid={(r) => {
              setDetailReq(null);
              setBiddingReq(r);
            }}
            labels={{
              title: L.detailTitle,
              placeBid: L.bid,
              seeker: L.seekerLabel,
              urgent: L.urgentTag,
              standard: L.standardTag,
            }}
          />
        )}
      </AnimatePresence>

      {/* Bidding modal */}
      <AnimatePresence>
        {biddingReq && !availableRequestsQuery.accessLost && (
          <BiddingModal
            key={biddingReq.id}
            request={biddingReq}
            onClose={closeQuote}
            onSubmit={handleBidSubmit}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
