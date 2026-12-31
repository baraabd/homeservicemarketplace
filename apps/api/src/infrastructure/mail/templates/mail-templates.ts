import { z } from 'zod';
import type { WhatsAppNotice } from '../../auth-channel/whatsapp-auth.transport';
import { renderEmail, type MailLocale } from './email-layout';
import { appUrl } from './escape';
import type { MailCategory, MailTemplateId, MailTemplateVars } from './mail-template.types';
import { marketplaceVars, renderMarketplace } from './marketplace/definition';

export interface MailRenderContext {
  frontendUrl: string | null;
  locale?: MailLocale;
}

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
  notice?: WhatsAppNotice;
}

interface TemplateDef<Vars> {
  category: MailCategory;
  schema: z.ZodType<Vars>;
  render(vars: Vars, ctx: MailRenderContext): RenderedMail;
}

type Localized<T> = Record<MailLocale, T>;
type Copy = { heading: string; body: string };
const ignore: Localized<string> = {
  en: 'If you did not request this, you can ignore this email.',
  ar: 'إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة.',
};

const otpSchema = z
  .object({
    code: z.string().regex(/^\d{4,8}$/),
    minutes: z.number().int().min(1).max(1440),
  })
  .strict();

function validity(minutes: number, locale: MailLocale) {
  if (locale === 'en')
    return `This code expires in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  if (minutes === 1) return 'هذا الرمز صالح لمدة دقيقة واحدة.';
  if (minutes === 2) return 'هذا الرمز صالح لمدة دقيقتين.';
  return `هذا الرمز صالح لمدة ${minutes} ${minutes <= 10 ? 'دقائق' : 'دقيقة'}.`;
}

function otp(
  heading: Localized<string>,
  instruction?: Localized<string>,
): TemplateDef<z.infer<typeof otpSchema>> {
  return {
    category: 'AUTH',
    schema: otpSchema,
    render: ({ code, minutes }, { locale = 'en' }) => {
      const warning = locale === 'ar' ? 'لا تشارك الرمز مع أي شخص.' : 'Never share your code.';
      return renderEmail({
        locale,
        heading: heading[locale],
        body: [instruction?.[locale], validity(minutes, locale)].filter(Boolean).join(' '),
        code,
        footer: `${warning} ${ignore[locale]}`,
      });
    },
  };
}

function accountLink(
  path: '/verify-email' | '/reset-password',
  copy: Localized<Copy & { action: string }>,
): TemplateDef<{ token: string }> {
  return {
    category: 'AUTH',
    schema: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{16,512}$/) }).strict(),
    render: ({ token }, { frontendUrl, locale = 'en' }) => {
      const { heading, body, action } = copy[locale];
      const url = appUrl(frontendUrl, path, { token });
      return renderEmail({
        locale,
        heading,
        body: url ? body : `token=${token}`,
        action: url ? { label: action, url } : undefined,
        footer: ignore[locale],
      });
    },
  };
}

const verification: Record<
  'action_required' | MailTemplateVars['provider.verification_outcome']['outcome'],
  Localized<Copy>
> = {
  action_required: {
    en: {
      heading: 'Your verification needs attention',
      body: 'Review the requested changes and update your application so the team can continue its review.',
    },
    ar: {
      heading: 'طلب التحقق يحتاج إلى تعديل',
      body: 'راجع التعديلات المطلوبة وحدّث بياناتك ليتمكن الفريق من متابعة طلبك.',
    },
  },
  approved: {
    en: {
      heading: 'Your verification is complete',
      body: 'We checked your documents. Open your professional workspace to see your current access.',
    },
    ar: {
      heading: 'اكتمل التحقق من حسابك',
      body: 'راجعنا مستنداتك. افتح حسابك المهني للاطّلاع على صلاحياتك الحالية.',
    },
  },
  rejected: {
    en: {
      heading: 'Your verification could not be completed',
      body: 'The review team closed your application. Open your verification page for details.',
    },
    ar: {
      heading: 'تعذّر إكمال التحقق من حسابك',
      body: 'أغلق فريق المراجعة طلبك. افتح صفحة التحقق لمعرفة التفاصيل.',
    },
  },
  expired: {
    en: {
      heading: 'Your verification needs renewing',
      body: 'Your verification has expired. Submit current documents to keep taking work.',
    },
    ar: {
      heading: 'حان وقت تجديد التحقق',
      body: 'انتهت صلاحية التحقق من حسابك. أرسل مستندات جديدة لمواصلة استقبال الطلبات.',
    },
  },
};

const payments: Record<MailTemplateVars['account.payment_status']['status'], Localized<Copy>> = {
  succeeded: {
    en: {
      heading: 'Your payment was received',
      body: 'You can review the confirmed payment in your account.',
    },
    ar: { heading: 'استلمنا دفعتك', body: 'يمكنك مراجعة تفاصيل الدفعة المؤكدة في حسابك.' },
  },
  failed: {
    en: {
      heading: 'Your payment did not go through',
      body: 'No new charge was confirmed. Check your payment details in your account.',
    },
    ar: {
      heading: 'لم تكتمل عملية الدفع',
      body: 'لم نؤكّد أي دفعة جديدة. راجع تفاصيل الدفع في حسابك.',
    },
  },
  action_required: {
    en: {
      heading: 'Your payment needs attention',
      body: 'Open your account and follow the instructions to finish your payment.',
    },
    ar: { heading: 'أكمل خطوات الدفع', body: 'افتح حسابك واتبع التعليمات لإتمام عملية الدفع.' },
  },
};

function providerNotice(
  { frontendUrl, locale = 'en' }: MailRenderContext,
  copy: Localized<Copy>,
  path: '/provider' | '/provider/verification',
) {
  const url = appUrl(frontendUrl, path);
  const label =
    path === '/provider'
      ? { en: 'Open your account', ar: 'فتح حسابك' }
      : { en: 'Open verification', ar: 'فتح صفحة التحقق' };
  return renderEmail({
    locale,
    audience: 'provider',
    ...copy[locale],
    action: url ? { label: label[locale], url } : undefined,
    footer:
      locale === 'ar'
        ? 'لحماية خصوصيتك، سجّل الدخول إلى حسابك للاطّلاع على التفاصيل.'
        : 'For your privacy, sign in to your account to see the details.',
  });
}

const TEMPLATES: { [K in MailTemplateId]: TemplateDef<MailTemplateVars[K]> } = {
  'marketplace.activity': {
    category: 'NOTIFICATION',
    schema: marketplaceVars,
    render: renderMarketplace,
  },
  'auth.registration_otp': otp({
    en: 'Confirm your email to finish signing up',
    ar: 'رمز تأكيد بريدك لإكمال التسجيل',
  }),
  'auth.login_otp': otp({ en: 'Your sign-in code', ar: 'رمز تسجيل الدخول' }),
  'auth.password_reset_otp': otp({ en: 'Your password reset code', ar: 'رمز استعادة كلمة المرور' }),
  'auth.phone_verification_otp': otp({ en: 'Verify your phone', ar: 'رمز تأكيد رقم الهاتف' }),
  'auth.email_contact_otp': otp(
    { en: 'Confirm your account email', ar: 'رمز ربط البريد بحسابك' },
    {
      en: 'Only enter this code in the account where you requested it.',
      ar: 'أدخل الرمز فقط في الحساب الذي طلبت ربط البريد به.',
    },
  ),
  'auth.email_verification': accountLink('/verify-email', {
    en: {
      heading: 'Verify your email',
      body: 'Confirm this email address to continue setting up your account.',
      action: 'Verify email',
    },
    ar: {
      heading: 'تأكيد بريدك الإلكتروني',
      body: 'أكّد عنوان بريدك الإلكتروني لمتابعة إعداد حسابك.',
      action: 'تأكيد البريد الإلكتروني',
    },
  }),
  'auth.password_reset': accountLink('/reset-password', {
    en: {
      heading: 'Reset your password',
      body: 'Use this temporary link to choose a new password for your account.',
      action: 'Reset password',
    },
    ar: {
      heading: 'إعادة تعيين كلمة المرور',
      body: 'استخدم هذا الرابط المؤقت لاختيار كلمة مرور جديدة لحسابك.',
      action: 'إعادة تعيين كلمة المرور',
    },
  }),
  'provider.verification_action_required': {
    category: 'NOTIFICATION',
    schema: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
    render: (_vars, ctx) =>
      providerNotice(ctx, verification.action_required, '/provider/verification'),
  },
  'provider.verification_outcome': {
    category: 'NOTIFICATION',
    schema: z.object({ outcome: z.enum(['approved', 'rejected', 'expired']) }).strict(),
    render: ({ outcome }, ctx) =>
      providerNotice(ctx, verification[outcome], '/provider/verification'),
  },
  'account.payment_status': {
    category: 'NOTIFICATION',
    schema: z.object({ status: z.enum(['succeeded', 'failed', 'action_required']) }).strict(),
    render: ({ status }, ctx) => providerNotice(ctx, payments[status], '/provider'),
  },
};

export function isMailTemplateId(value: string): value is MailTemplateId {
  return Object.prototype.hasOwnProperty.call(TEMPLATES, value);
}

export function templateCategory(id: MailTemplateId): MailCategory {
  return TEMPLATES[id].category;
}

/** Validates producer variables. Throws on anything outside the template's
 *  strict schema, so a malformed or oversized value never reaches storage. */
export function validateTemplateVars<T extends MailTemplateId>(
  id: T,
  vars: unknown,
): MailTemplateVars[T] {
  const def = TEMPLATES[id] as TemplateDef<MailTemplateVars[T]>;
  const parsed = def.schema.safeParse(vars);
  if (!parsed.success) throw new Error(`Invalid variables for mail template "${id}"`);
  return parsed.data;
}

export function renderMail<T extends MailTemplateId>(
  id: T,
  vars: MailTemplateVars[T],
  ctx: MailRenderContext,
): RenderedMail {
  const def = TEMPLATES[id] as TemplateDef<MailTemplateVars[T]>;
  return def.render(validateTemplateVars(id, vars), ctx);
}
