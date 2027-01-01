import { useId, useState } from 'react';
import { Mail, MessageCircle } from 'lucide-react';
import type { AuthOtpChannel } from '@homeservicemarketplace/contracts';
import { normalizeDecimalDigits } from '../../../lib/normalize-decimal-digits';
import { useLang } from '../../i18n/LanguageContext';

export function SignInMethod({ channel, invite }: { channel: AuthOtpChannel; invite: boolean }) {
  const ar = useLang().lang === 'ar';
  const whatsapp = channel === 'whatsapp';
  const Icon = whatsapp ? MessageCircle : Mail;
  return (
    <div className="st-notice">
      <strong className="st-chips">
        <Icon size={17} aria-hidden />
        {whatsapp
          ? ar
            ? 'الدخول عبر واتساب'
            : 'Sign in with WhatsApp'
          : ar
            ? 'الدخول عبر بريد العمل'
            : 'Sign in with work email'}
      </strong>
      {invite && (
        <p>
          {ar
            ? 'يطلب الموظف رمز التحقق عند فتح رابط البوابة. لا تُرسل دعوة تلقائية.'
            : 'The employee requests a code at the staff portal. No invitation is sent automatically.'}
        </p>
      )}
      {!whatsapp && invite && (
        <p>
          {ar
            ? 'أضف الرقم الآن إذا كنت ستفعّل الدخول بواتساب لاحقًا.'
            : 'Add a number now if you plan to switch to WhatsApp later.'}
        </p>
      )}
    </div>
  );
}

export function ContactSummary({
  email,
  phoneNumber,
  channel,
}: {
  email: string;
  phoneNumber?: string | null;
  channel: AuthOtpChannel;
}) {
  const ar = useLang().lang === 'ar';
  return (
    <div className="st-contacts">
      {(['email', 'whatsapp'] as const).map((key) => {
        const value = key === 'email' ? email : phoneNumber;
        const Icon = key === 'email' ? Mail : MessageCircle;
        if (!value && key !== channel) return null;
        return (
          <div className="st-chips" key={key}>
            {value && (
              <span className="st-contact-value">
                <Icon size={15} aria-hidden />
                <bdi dir="ltr">{value}</bdi>
              </span>
            )}
            {key === channel && (
              <span className={'st-pill ' + (value ? 'st-signin' : 'st-missing')}>
                {!value
                  ? ar
                    ? 'أضف رقمًا للدخول عبر واتساب'
                    : 'Add a number for WhatsApp sign-in'
                  : key === 'email'
                    ? ar
                      ? 'الدخول بالبريد'
                      : 'Email sign-in'
                    : ar
                      ? 'الدخول بواتساب'
                      : 'WhatsApp sign-in'}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ContactField({
  type,
  value,
  onChange,
  required,
  error,
  rejected,
}: {
  type: 'email' | 'tel';
  value: string;
  onChange: (value: string) => void;
  required: boolean;
  error?: string;
  rejected: boolean;
}) {
  const id = useId();
  const ar = useLang().lang === 'ar';
  const [touched, setTouched] = useState(false);
  // Keep digit groups in the same visual order while typing in an RTL layout.
  const mobile = type === 'tel';
  const issue = rejected || touched ? error : undefined;
  return (
    <div className="st-field">
      <div className="st-line">
        <label htmlFor={id}>
          {mobile ? (ar ? 'رقم الموبايل' : 'Mobile number') : ar ? 'بريد العمل' : 'Work email'}
        </label>
        {!required && <small>{ar ? 'اختياري' : 'Optional'}</small>}
      </div>
      <input
        id={id}
        type={type}
        dir="ltr"
        autoComplete="off"
        autoFocus={rejected}
        required={required}
        maxLength={mobile ? 32 : 254}
        aria-invalid={!!issue}
        aria-describedby={`${id}-hint${issue ? ' ' + id + '-error' : ''}`}
        value={value}
        onBlur={() => setTouched(true)}
        onChange={(event) =>
          onChange(mobile ? normalizeDecimalDigits(event.target.value) : event.target.value)
        }
      />
      {issue && (
        <span id={id + '-error'} className="st-contact-error" role="alert">
          {issue}
        </span>
      )}
      <small id={id + '-hint'}>
        {mobile
          ? ar
            ? 'أدخل رقمًا سوريًا يبدأ بـ 09 أو رقمًا دوليًا يبدأ بعلامة +.'
            : 'Enter a Syrian number starting with 09 or an international number starting with +.'
          : ar
            ? 'استخدم بريدًا خاصًا بالموظف غير مسجّل في بأمرك.'
            : 'Use a work email the employee hasn’t registered with BAmrak.'}
      </small>
    </div>
  );
}
