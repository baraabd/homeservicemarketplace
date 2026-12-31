import type { MailTemplateId } from '../mail/templates/mail-template.types';

// Only these purposes may be delivered to a phone. An email contact challenge
// must remain bound to its email address.
const purposes = {
  'auth.registration_otp': { ar: 'رمز إكمال التسجيل', en: 'sign-up code' },
  'auth.login_otp': { ar: 'رمز تسجيل الدخول', en: 'sign-in code' },
  'auth.password_reset_otp': { ar: 'رمز استعادة كلمة المرور', en: 'password reset code' },
  'auth.phone_verification_otp': { ar: 'رمز تأكيد رقم الهاتف', en: 'phone verification code' },
} as const satisfies Partial<Record<MailTemplateId, { ar: string; en: string }>>;

export interface WhatsAppOtpContext {
  template: keyof typeof purposes;
  minutes: number;
}

export function isWhatsAppOtpTemplate(
  template: string,
): template is WhatsAppOtpContext['template'] {
  return Object.hasOwn(purposes, template);
}

const duration = new Intl.NumberFormat('ar-SY-u-nu-latn', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'long',
});

// Keep the digits on their own line, free of formatting and bidi controls.
// A queued retry doesn't restart the clock.
export function renderWhatsAppOtp(code: string, context?: WhatsAppOtpContext): string {
  const purpose = context
    ? purposes[context.template]
    : { ar: 'رمز التحقق', en: 'verification code' };
  return [
    `*بأمرك · ${purpose.ar}*`,
    '',
    code,
    '',
    ...(context ? [`صالح لمدة ${duration.format(context.minutes)} من وقت الطلب.`] : []),
    'لا تشارك الرمز مع أحد، حتى فريق بأمرك.',
    '',
    `BAmrak ${purpose.en}${context ? ` · ${context.minutes} min` : ''}`,
    'Never share this code.',
  ].join('\n');
}
