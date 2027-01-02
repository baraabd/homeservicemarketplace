import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Check,
  LockKeyhole,
  Mail,
  MessageCircle,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { AUTH_LOGIN_MODES, type AuthLoginMode } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { getAuthConfiguration } from '../../../lib/auth-channel';
import { AUTH_CONFIG_QUERY_KEY } from '../../../lib/auth-policy-query';
import { refreshVerifiedContact } from '../../../lib/auth-contact-api';
import { AccountContactEnrollment } from '../account/AccountContactEnrollment';
import './auth-channel-setting.css';

const modeIcons = { whatsapp: MessageCircle, email: Mail, both: ArrowLeftRight };
const modeCopy = {
  ar: {
    whatsapp: ['واتساب فقط', 'يُدخل المستخدم رقم هاتفه ويتلقى الرمز عبر واتساب.'],
    email: [
      'البريد الإلكتروني فقط',
      'يُدخل المستخدم بريده الإلكتروني ويتلقى الرمز في صندوق الوارد.',
    ],
    both: [
      'واتساب أو البريد الإلكتروني',
      'يظهر واتساب أولًا، ويمكن للمستخدم التبديل إلى البريد الإلكتروني.',
    ],
  },
  en: {
    whatsapp: ['WhatsApp only', 'Users enter their phone number and receive a code on WhatsApp.'],
    email: ['Email only', 'Users enter their email address and receive a code in their inbox.'],
    both: ['WhatsApp or email', 'Users see WhatsApp first and can switch to email.'],
  },
} as const;

function unavailableMessage(saved: unknown, ar: boolean) {
  if (saved === 'whatsapp')
    return ar
      ? 'يتعذّر إرسال رموز الدخول حاليًا. تحقّق من إعدادات واتساب أو فعّل الدخول بالبريد الإلكتروني.'
      : 'Sign-in codes cannot be sent right now. Restore WhatsApp or enable email sign-in.';
  if (saved === 'both')
    return ar
      ? 'الدخول متاح بالبريد الإلكتروني فقط حتى تعود خدمة واتساب.'
      : 'Only email sign-in is available until WhatsApp is restored.';
  return ar
    ? 'لتفعيل الدخول عبر واتساب، أعدّ خدمة إرسال رموز التحقق على الخادم أولًا.'
    : 'To enable WhatsApp sign-in, configure the verification service on the server first.';
}

/** The server remains authoritative for provider readiness and verified ownership. */
export function AuthChannelSetting({
  value,
  savedValue,
  onChange,
  disabled,
  readOnly = false,
  lang,
}: {
  value: unknown;
  savedValue: unknown;
  onChange: (mode: AuthLoginMode) => void;
  disabled: boolean;
  readOnly?: boolean;
  lang: string;
}) {
  const ar = lang === 'ar';
  const { user } = useAuth();
  const qc = useQueryClient();
  const config = useQuery({
    queryKey: AUTH_CONFIG_QUERY_KEY,
    queryFn: getAuthConfiguration,
    staleTime: 0,
  });
  const verifiedPhone = Boolean(user?.phoneVerifiedAt && user.phoneNumber);
  const verifiedEmail = Boolean(user?.emailVerifiedAt && user.email);
  const ready = config.data?.whatsappAvailable === true;
  const configKnown = config.isSuccess && !config.isFetching;
  const canRequestWhatsApp = configKnown && ready;
  const [hadWhatsAppReadiness, setHadWhatsAppReadiness] = useState(false);
  if (canRequestWhatsApp && !hadWhatsAppReadiness) setHadWhatsAppReadiness(true);
  const selectable: Record<AuthLoginMode, boolean> = {
    whatsapp: ready && verifiedPhone,
    email: verifiedEmail,
    both: ready && (verifiedEmail || verifiedPhone),
  };
  const labels = ar ? modeCopy.ar : modeCopy.en;
  return (
    <section
      id="login-methods"
      className="auth-channel-setting"
      aria-labelledby="auth-channel-title"
      dir={ar ? 'rtl' : 'ltr'}
    >
      <h3 id="auth-channel-title" className="ar-heading flex items-center gap-2">
        <ShieldCheck className="shrink-0" size={22} aria-hidden />
        {ar ? 'طريقة تسجيل الدخول' : 'Sign-in method'}
      </h3>
      <p className="ar-muted" id="auth-channel-scope">
        {ar
          ? 'يسري الاختيار على دخول العملاء والمهنيين والإدارة، وعلى إنشاء حسابات العملاء والمهنيين.'
          : 'This applies to customer, professional and admin sign-in, and to customer and professional sign-up.'}
      </p>
      {readOnly && (
        <p className="ar-banner">
          <LockKeyhole size={18} aria-hidden />
          {ar
            ? 'يمكن للمسؤول الرئيسي فقط تغيير طريقة تسجيل الدخول.'
            : 'Only the primary administrator can change the sign-in method.'}
        </p>
      )}
      <fieldset
        className="min-w-0"
        disabled={readOnly || disabled || !configKnown}
        aria-describedby="auth-channel-scope"
      >
        <legend className="sr-only">
          {ar ? 'اختر طريقة تسجيل الدخول' : 'Choose a sign-in method'}
        </legend>
        <div className="auth-channel-options">
          {AUTH_LOGIN_MODES.map((mode) => {
            const [title, description] = labels[mode];
            const Icon = modeIcons[mode];
            const saved = mode === savedValue;
            const blocked = configKnown && !readOnly && !selectable[mode];
            return (
              <label className="auth-channel-option" key={mode}>
                <span className="flex items-center gap-2">
                  <Icon size={20} aria-hidden />
                  <input
                    type="radio"
                    name="auth-channel"
                    value={mode}
                    checked={value === mode}
                    onChange={() => onChange(mode)}
                    disabled={blocked}
                    className="ms-auto h-5 w-5 shrink-0"
                    aria-label={title}
                    aria-describedby={`auth-hint-${mode}`}
                  />
                </span>
                <strong className="text-base">{title}</strong>
                <span id={`auth-hint-${mode}`} className="ar-muted grid gap-2">
                  {description}
                  {saved && (
                    <span className="ar-badge ar-badge-success w-fit">
                      <Check size={14} aria-hidden />
                      {ar ? 'الخيار الحالي' : 'Current setting'}
                    </span>
                  )}
                  {blocked && (
                    <span className="ar-badge ar-badge-warning w-fit">
                      <LockKeyhole size={14} aria-hidden />
                      {mode !== 'email' && !ready
                        ? ar
                          ? 'واتساب غير مهيأ'
                          : 'WhatsApp not configured'
                        : ar
                          ? 'يلزم توثيق وسيلة التواصل'
                          : 'Verify your contact first'}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {config.isPending && (
        <p role="status">{ar ? 'جارٍ فحص جاهزية طرق الدخول…' : 'Checking sign-in methods…'}</p>
      )}
      {config.isError && (
        <div role="alert" className="ar-banner ar-banner-danger flex-wrap">
          {ar ? 'تعذّر تحميل إعدادات الدخول.' : 'Could not load sign-in settings.'}
          <button
            type="button"
            onClick={() => void config.refetch()}
            disabled={config.isFetching}
            className="ar-button"
          >
            {ar ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      )}
      {configKnown && !ready && (
        <p className="ar-banner ar-banner-warning" role="status">
          <TriangleAlert size={18} aria-hidden />
          {unavailableMessage(savedValue, ar)}
        </p>
      )}
      {value === 'whatsapp' && (
        <p className="ar-banner ar-banner-warning" role="status">
          <TriangleAlert size={18} aria-hidden />
          {ar
            ? 'يتوقف دخول الموظفين عبر بوابة العمل عند اختيار واتساب فقط، لأن دعواتهم مرتبطة ببريد العمل.'
            : 'WhatsApp-only sign-in blocks access to the staff portal because staff invitations require a work email.'}
        </p>
      )}
      {value !== savedValue && (
        <div className="grid gap-2" role="status">
          {value !== 'both' && (
            <p className="ar-banner ar-banner-warning">
              <TriangleAlert size={18} aria-hidden />
              {ar
                ? 'لن يتمكن المستخدمون وأعضاء الفريق من الدخول دون توثيق وسيلة التواصل المختارة. بعد الحفظ يتعذّر استخدام رموز الطريقة الأخرى أو طلب إعادة إرسالها.'
                : 'Users and team members who haven’t verified this contact won’t be able to sign in. Once you disable the other method, users cannot use or resend its pending codes.'}
            </p>
          )}
          <p className="font-medium text-blue-800 dark:text-blue-200">
            {ar
              ? 'اختيارك لم يُحفظ بعد. اضغط «حفظ التغييرات» لتطبيقه.'
              : 'This selection is not saved yet. Choose “Save changes” to apply it.'}
          </p>
        </div>
      )}
      {!verifiedEmail && (
        <AccountContactEnrollment
          experience="admin"
          channel="email"
          lang={lang}
          disabled={disabled}
          canRequest={configKnown}
          onVerified={(pending) => refreshVerifiedContact(qc, user?.id ?? '', 'email', pending)}
        />
      )}
      {(canRequestWhatsApp || hadWhatsAppReadiness) && !verifiedPhone && (
        <AccountContactEnrollment
          experience="admin"
          channel="whatsapp"
          lang={lang}
          disabled={disabled}
          canRequest={canRequestWhatsApp}
          onVerified={() => refreshVerifiedContact(qc, user?.id ?? '', 'whatsapp')}
        />
      )}
      {verifiedEmail && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-emerald-800 dark:text-emerald-300">
          <ShieldCheck size={18} aria-hidden />
          {ar ? 'بريد حسابك موثق:' : 'Your verified email:'}
          <bdi>{user?.email}</bdi>
        </p>
      )}
      {verifiedPhone && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-emerald-800 dark:text-emerald-300">
          <ShieldCheck size={18} aria-hidden />
          {ar ? 'رقم حسابك موثق:' : 'Your verified number:'}
          <bdi>{user?.phoneNumber}</bdi>
        </p>
      )}
    </section>
  );
}
