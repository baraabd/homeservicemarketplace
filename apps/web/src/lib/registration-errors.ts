import { isAxiosError } from 'axios';
import { authNetworkErrorMessage, extractAuthError } from './auth-errors';

// Keep registration-only translations in the lazy signup form.
const REGISTRATION_ERROR_COPY = {
  en: {
    validation: 'Please check your account details and try again.',
    rateLimited: 'Too many requests. Please wait before trying again.',
    unavailable: 'The registration service is temporarily unavailable. Please try again shortly.',
    failed: 'Registration could not be confirmed. Please try again.',
  },
  ar: {
    validation: 'تحقق من بيانات الحساب ثم حاول مجددًا.',
    rateLimited: 'طلبات كثيرة. انتظر قليلًا قبل المحاولة مجددًا.',
    unavailable: 'خدمة إنشاء الحساب غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.',
    failed: 'تعذّر تأكيد التسجيل. حاول مجددًا.',
  },
} as const;

// Registration never renders raw driver/provider messages or exposes existence.
export function registrationErrorMessage(err: unknown, lang: 'en' | 'ar' = 'en'): string {
  const { code, status } = extractAuthError(err);
  const copy = REGISTRATION_ERROR_COPY[lang];
  if (status !== null && status >= 500) return copy.unavailable;
  if (code === 'VALIDATION_ERROR' || status === 400) return copy.validation;
  if (code === 'RATE_LIMITED' || status === 429) return copy.rateLimited;
  if (status === null && isAxiosError(err) && !err.response) return authNetworkErrorMessage(lang);
  return copy.failed;
}
