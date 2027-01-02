import type { BookingStatus, CashExecution, PricingType } from '@homeservicemarketplace/contracts';

import { LAUNCH_MARKET } from '@homeservicemarketplace/contracts';

import type { ProviderTone } from '../../../features/provider-ui';
import { formatAmount } from '../../../../lib/money/format-amount';

// R17-E — one vocabulary for provider booking state, actions and failures.
//
// Every string a booking surface shows lives here, in both languages, so the
// list, the detail screen and the My Bids card cannot describe the same
// server state three ways.

export type BookingAction = 'start' | 'complete' | 'cancel';

/** Why a booking or bid mutation did not land, as far as the client can say. */
export type ProviderActionError =
  /** No answer came back. The server may still have applied it. */
  | 'NETWORK'
  /** The session ended (401). */
  | 'SESSION'
  /** The server says this provider may no longer do this (403). */
  | 'FORBIDDEN'
  /** The booking is not this provider's, or no longer exists (404). */
  | 'NOT_FOUND'
  /** The current plan limit or the queue order prevents a start (409). */
  | 'CAPACITY'
  | 'NOT_READY'
  /** The state changed underneath the screen (409). */
  | 'CONFLICT'
  | 'UNKNOWN';

export function classifyActionError(error: unknown): ProviderActionError {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === undefined) return 'NETWORK';
  if (status === 401) return 'SESSION';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) {
    const data = (error as { response?: { data?: { error?: { details?: { reason?: string } } } } })
      .response?.data;
    if (data?.error?.details?.reason === 'ACTIVE_JOB_CAPACITY_EXCEEDED') return 'CAPACITY';
    if (data?.error?.details?.reason === 'JOB_NOT_READY') return 'NOT_READY';
    return 'CONFLICT';
  }
  return 'UNKNOWN';
}

export const BOOKING_STATUS_TONE: Readonly<Record<BookingStatus, ProviderTone>> = Object.freeze({
  SCHEDULED: 'waiting',
  IN_PROGRESS: 'accent',
  COMPLETED: 'done',
  CANCELLED: 'blocked',
});

const en = {
  status: {
    SCHEDULED: 'Scheduled',
    IN_PROGRESS: 'In progress',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
  } satisfies Record<BookingStatus, string>,
  // The established labels; real-browser suites (R07, PLATFORM-TX-1) address them.
  cash: {
    queued: 'In queue',
    startIfAvailable: 'Start if a slot is available',
    awaiting_customer_confirmation: 'Awaiting customer confirmation',
    auto_closed: 'Automatically closed',
    promoted: 'Ready to start',
    complete: 'Finish job and acknowledge cash received',
    commission: 'Cash directly from the customer · 0 SYP commission',
  },
  action: { start: 'Start Job', complete: 'Mark Complete', cancel: 'Cancel Booking' },
  pending: { start: 'Starting…', complete: 'Completing…', cancel: 'Cancelling…' },
  done: {
    start: 'Job started.',
    complete: 'Job marked complete.',
    cancel: 'Booking cancelled.',
  },
  errors: {
    NETWORK:
      'We couldn’t reach the server. The change may not have been saved — the booking below shows its current state.',
    SESSION: 'Your session has ended. Sign in again to continue.',
    FORBIDDEN: 'Your account can’t make this change right now. Check your account status.',
    NOT_FOUND: 'This booking isn’t available to you any more.',
    CAPACITY: 'Finish an active job before starting another under your current plan.',
    NOT_READY: 'This job can’t start yet. Check its status and any earlier bookings in the queue.',
    CONFLICT: 'This booking changed in the meantime. It now shows its current state.',
    UNKNOWN: 'That didn’t work. Please try again.',
  } satisfies Record<ProviderActionError, string>,
  confirm: {
    title: 'Cancel this booking?',
    body: 'The customer will be told you cancelled. A cancelled booking can’t be restarted.',
    keep: 'Keep booking',
    confirm: 'Yes, cancel booking',
  },
  withdraw: {
    action: 'Withdraw bid',
    pending: 'Withdrawing…',
    done: 'Bid withdrawn.',
    title: 'Withdraw this bid?',
    body: 'The customer will no longer see your offer. You can send a new one while the request is open.',
    keep: 'Keep bid',
    confirm: 'Yes, withdraw',
    conflict: 'This bid can no longer be withdrawn. It now shows its current state.',
  },
  pricing: { HOURLY: 'per hour', FIXED: 'fixed price' } satisfies Record<PricingType, string>,
  timeline: {
    BOOKING_CREATED: 'Booking created',
    BOOKING_CANCELLED: 'Booking cancelled',
    changed: 'Status changed',
  },
};

const ar: typeof en = {
  status: {
    SCHEDULED: 'مجدول',
    IN_PROGRESS: 'قيد التنفيذ',
    COMPLETED: 'مكتمل',
    CANCELLED: 'ملغى',
  },
  cash: {
    queued: 'في قائمة الانتظار',
    startIfAvailable: 'ابدأ العمل إذا توفرت سعة',
    awaiting_customer_confirmation: 'بانتظار تأكيد العميل',
    auto_closed: 'أُغلق تلقائياً',
    promoted: 'جاهز للبدء',
    complete: 'إنهاء العمل واستلام الكاش',
    commission: 'نقداً من العميل مباشرة · العمولة ٠ ل.س',
  },
  action: { start: 'ابدأ العمل', complete: 'إنهاء العمل', cancel: 'إلغاء الحجز' },
  pending: { start: 'جارٍ البدء…', complete: 'جارٍ الإنهاء…', cancel: 'جارٍ الإلغاء…' },
  done: {
    start: 'بدأ العمل.',
    complete: 'تم إنهاء العمل.',
    cancel: 'تم إلغاء الحجز.',
  },
  errors: {
    NETWORK: 'تعذّر الوصول إلى الخادم. ربما لم يُحفظ التغيير — يظهر الحجز أدناه بحالته الحالية.',
    SESSION: 'انتهت جلستك. سجّل الدخول مجدداً للمتابعة.',
    FORBIDDEN: 'لا يمكن لحسابك إجراء هذا التغيير حالياً. راجع حالة حسابك.',
    NOT_FOUND: 'لم يعد هذا الحجز متاحاً لك.',
    CAPACITY: 'بلغت حد الأعمال المتزامنة في باقتك. أنهِ عملاً جارياً قبل بدء عمل جديد.',
    NOT_READY: 'تعذّر بدء هذا العمل. راجع حالة الحجز والحجوزات التي تسبقه في قائمة الانتظار.',
    CONFLICT: 'تغيّر هذا الحجز في هذه الأثناء. يظهر الآن بحالته الحالية.',
    UNKNOWN: 'لم ينجح ذلك. حاول مرة أخرى.',
  },
  confirm: {
    title: 'إلغاء هذا الحجز؟',
    body: 'سيُبلَّغ العميل بأنك ألغيت الحجز. لا يمكن إعادة تشغيل حجز ملغى.',
    keep: 'الإبقاء على الحجز',
    confirm: 'نعم، ألغِ الحجز',
  },
  withdraw: {
    action: 'سحب العرض',
    pending: 'جارٍ السحب…',
    done: 'تم سحب العرض.',
    title: 'سحب هذا العرض؟',
    body: 'لن يرى العميل عرضك بعد الآن. يمكنك إرسال عرض جديد ما دام الطلب مفتوحاً.',
    keep: 'الإبقاء على العرض',
    confirm: 'نعم، اسحب العرض',
    conflict: 'لم يعد بالإمكان سحب هذا العرض. يظهر الآن بحالته الحالية.',
  },
  pricing: { HOURLY: 'للساعة', FIXED: 'سعر ثابت' },
  timeline: {
    BOOKING_CREATED: 'تم إنشاء الحجز',
    BOOKING_CANCELLED: 'تم إلغاء الحجز',
    changed: 'تغيّرت الحالة',
  },
};

export const BOOKING_COPY = { en, ar } as const;
export type BookingCopy = typeof en;

export function bookingStatusLabel(
  copy: BookingCopy,
  status: BookingStatus,
  execution?: CashExecution,
) {
  const state = execution?.state;
  if (state === 'queued' || state === 'awaiting_customer_confirmation' || state === 'auto_closed') {
    return copy.cash[state];
  }
  return copy.status[status];
}

/**
 * A stored offer in its own currency and unit (K02, hsm.amount-unit.v1).
 * Verified amounts (`amountScale` non-null) are exact currency text —
 * 10025 at scale 2 in SYP is "SYP 100.25". A pre-K02 amount (null scale)
 * is printed as stored and labelled unverified; it is never divided by 100.
 * `basis` says whether the figure is a whole-job price or an hourly rate.
 */
export function formatOffer(
  amount: number,
  currency: string,
  amountScale: number | null,
  pricingType: PricingType,
  lang: 'en' | 'ar',
): { value: string; basis: string } {
  return {
    value: formatAmount(amount, currency, amountScale, lang),
    basis: BOOKING_COPY[lang].pricing[pricingType],
  };
}

/** A server timestamp in the reader's language. */
export function formatBookingTime(iso: string, lang: 'en' | 'ar'): string {
  // K02 — always in the launch market's zone (Asia/Damascus).
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: LAUNCH_MARKET.timeZone,
  }).format(new Date(iso));
}
