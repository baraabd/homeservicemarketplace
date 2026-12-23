import { extractAuthError, type ExtractedAuthError } from './auth-error-code';

// Keep localized verification copy with the deferred OTP panel. Only the
// operation and stable error fields need to survive a language change.
export interface OtpFailure extends ExtractedAuthError {
  kind: 'verify' | 'resend';
}

const OTP_ERROR_COPY = {
  en: {
    rateLimited: 'Too many requests. Please wait a moment and try again.',
    unavailable: 'The server could not confirm this request. Please try again.',
    locked: 'Too many attempts. Use the recovery option below to start again.',
    expired: 'This verification request has expired. Use the recovery option below to start again.',
    invalidCode: 'Incorrect code. Please try again.',
    invalidChallenge:
      'This verification request is no longer available. Use the recovery option below to continue.',
    resendLimit:
      'Resend limit reached. Enter the most recent code or use the recovery option below.',
    resendFailed: 'Could not resend the code. Please try again.',
  },
  ar: {
    rateLimited: 'طلبات كثيرة. انتظر قليلًا ثم حاول مجددًا.',
    unavailable: 'تعذّر تأكيد الطلب من الخادم. حاول مجددًا.',
    locked: 'بلغت الحد الأقصى للمحاولات. استخدم خيار الاستعادة أدناه للبدء مجددًا.',
    expired: 'انتهت صلاحية طلب التحقق. استخدم خيار الاستعادة أدناه للبدء مجددًا.',
    invalidCode: 'الرمز غير صحيح. تحقق منه وحاول مجددًا.',
    invalidChallenge: 'لم يعد طلب التحقق هذا متاحًا. استخدم خيار الاستعادة أدناه للمتابعة.',
    resendLimit: 'تم بلوغ حد إعادة طلب الرمز. أدخل أحدث رمز وصلك، أو استخدم خيار الاستعادة أدناه.',
    resendFailed: 'تعذّرت إعادة طلب الرمز. حاول مجددًا.',
  },
} as const;

// Only stable error codes determine copy. A refusal does not reveal whether
// an address exists; the existing recovery routes retain that same boundary.
export function otpErrorMessage(
  err: unknown,
  kind: 'verify' | 'resend',
  lang: 'en' | 'ar' = 'en',
): string {
  return formatOtpFailure({ ...extractAuthError(err), kind }, lang);
}

export function formatOtpFailure({ code, status, kind }: OtpFailure, lang: 'en' | 'ar'): string {
  const copy = OTP_ERROR_COPY[lang];
  if (status === 429) return copy.rateLimited;
  if ((status === null && code === null) || (status !== null && status >= 500))
    return copy.unavailable;
  if (code === 'AUTH_OTP_LOCKED') return copy.locked;
  if (code === 'AUTH_OTP_EXPIRED') return copy.expired;
  if (kind === 'verify') {
    return code === 'RATE_LIMITED' ? copy.rateLimited : copy.invalidCode;
  }
  // kind === 'resend'
  switch (code) {
    case 'AUTH_OTP_INVALID':
      return copy.invalidChallenge;
    case 'AUTH_OTP_RESEND_EXCEEDED':
      return copy.resendLimit;
    case 'RATE_LIMITED':
      return copy.rateLimited;
    default:
      return copy.resendFailed;
  }
}
