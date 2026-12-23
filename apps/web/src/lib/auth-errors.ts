import { isAxiosError } from 'axios';
import { extractAuthError } from './auth-error-code';

export { extractAuthError, type ExtractedAuthError } from './auth-error-code';
export { otpErrorMessage } from './otp-error-message';

// Centralized mapping from backend auth error codes to user-facing copy.
//
// The frontend MUST NOT display `response.data.error.message` verbatim on
// auth flows. Before the exception filter was hardened, NestJS auto-derived
// UnauthorizedException's message from its class name ("Unauthorized
// Exception") whenever the IAM layer threw with only a `{ code }` payload;
// that raw string was leaking to the login form. Even with the filter fixed,
// treating backend `message` as display copy couples the UI to server
// wording and risks re-introducing leaks on the next code that forgets an
// explicit message. The stable, contract-level surface is the error CODE;
// UI copy lives here.

// Login-screen copy. Narrow set — we only show the cases the login form can
// meaningfully surface. Unknown codes collapse to a generic, non-alarming
// fallback; never fall through to the backend's raw message.
const LOGIN_ERROR_COPY = {
  en: {
    invalid: 'Incorrect email or password.',
    locked:
      'Account temporarily locked due to too many failed attempts. Try again later or reset your password.',
    suspended: 'This account has been suspended. Contact support.',
    unverified: 'Please verify your email before signing in.',
    validation: 'Please check your email and password and try again.',
    rateLimited: 'Too many attempts. Please wait a moment and try again.',
    unavailable: 'The sign-in service is temporarily unavailable. Please try again shortly.',
    network: "We couldn't reach the server. Please try again.",
    failed: "Couldn't sign in. Please try again.",
  },
  ar: {
    invalid: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
    locked:
      'تم قفل الحساب مؤقتًا لكثرة المحاولات غير الناجحة. حاول لاحقًا أو أعد تعيين كلمة المرور.',
    suspended: 'تم تعليق هذا الحساب. تواصل مع الدعم.',
    unverified: 'يرجى التحقق من بريدك الإلكتروني قبل تسجيل الدخول.',
    validation: 'تحقق من البريد الإلكتروني وكلمة المرور ثم حاول مجددًا.',
    rateLimited: 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.',
    unavailable: 'خدمة تسجيل الدخول غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.',
    network: 'تعذّر الاتصال بالخادم. حاول مجددًا.',
    failed: 'تعذّر تسجيل الدخول. حاول مجددًا.',
  },
} as const;

export function loginErrorMessage(
  err: unknown,
  lang: 'en' | 'ar' = 'en',
  channel: 'email' | 'whatsapp' = 'email',
): string {
  const { code, status } = extractAuthError(err);
  const emailCopy = LOGIN_ERROR_COPY[lang];
  const copy =
    channel === 'email'
      ? emailCopy
      : {
          ...emailCopy,
          invalid:
            lang === 'ar'
              ? 'تعذّر بدء الدخول عبر واتساب. تحقق من الرقم وحاول مجددًا.'
              : 'Could not start WhatsApp sign-in. Check your number and try again.',
          validation:
            lang === 'ar'
              ? 'تحقق من رقم واتساب ثم حاول مجددًا.'
              : 'Check your WhatsApp number and try again.',
          locked:
            lang === 'ar'
              ? 'تم قفل الحساب مؤقتًا لكثرة المحاولات. حاول لاحقًا.'
              : 'Account temporarily locked due to too many attempts. Try again later.',
          unverified:
            lang === 'ar'
              ? 'تحقق من رقم واتساب لإكمال الدخول.'
              : 'Verify your WhatsApp number to continue.',
        };
  // A received 5xx is a service failure, not evidence of bad credentials or
  // an unreachable server. Transport failures have no HTTP response.
  if (status !== null && status >= 500) return copy.unavailable;
  switch (code) {
    case 'AUTH_CHANNEL_CHANGED':
      return lang === 'ar'
        ? 'تغيرت طريقة الدخول المعتمدة. تابع باستخدام الطريقة المحددة الآن.'
        : 'The selected sign-in method has changed. Continue with the method now shown.';
    case 'AUTH_INVALID_CREDENTIALS':
      return copy.invalid;
    case 'AUTH_ACCOUNT_LOCKED':
      return copy.locked;
    case 'AUTH_ACCOUNT_SUSPENDED':
      return copy.suspended;
    case 'AUTH_ACCOUNT_UNVERIFIED':
      return copy.unverified;
    case 'AUTH_TECHNICAL_LOGIN_REQUIRED':
      return lang === 'ar'
        ? 'لهذا الحساب بوابة خاصة. تابع الدخول من بوابة الفريق التقني.'
        : 'This account uses the technical team portal. Continue there to sign in.';
    case 'VALIDATION_ERROR':
      return copy.validation;
    case 'RATE_LIMITED':
      return copy.rateLimited;
    default:
      break;
  }
  if (status === 401 || status === 403) return copy.invalid;
  if (status === 429) return copy.rateLimited;
  if (status === null && isAxiosError(err) && !err.response) return copy.network;
  return copy.failed;
}

export type OtpRecoveryAction = 'restart' | 'use-latest-code' | null;

/** A wrong code can be retried, but an invalid resend challenge cannot. The
 * latest code remains usable when only the resend budget has been exhausted. */
export function otpRecoveryAction(err: unknown, kind: 'verify' | 'resend'): OtpRecoveryAction {
  const { code, status } = extractAuthError(err);
  if (status === 429 || (status !== null && status >= 500)) return null;
  if (
    code === 'AUTH_OTP_EXPIRED' ||
    code === 'AUTH_OTP_LOCKED' ||
    (kind === 'resend' && code === 'AUTH_OTP_INVALID')
  )
    return 'restart';
  if (kind === 'resend' && code === 'AUTH_OTP_RESEND_EXCEEDED') return 'use-latest-code';
  return null;
}

export function authNetworkErrorMessage(lang: 'en' | 'ar'): string {
  return LOGIN_ERROR_COPY[lang].network;
}
