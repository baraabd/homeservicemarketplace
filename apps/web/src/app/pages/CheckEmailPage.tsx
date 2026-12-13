import { useCallback, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Mail, RefreshCcw } from 'lucide-react';
import * as authApi from '../../lib/auth-api';
import { recoveryRequestErrorMessage } from '../../lib/auth-errors';
import { sanitizeAuthReturnTo } from '../../lib/auth-return-to';
import { resolveAuthExperience } from '../../lib/auth-experience';
import { useLang } from '../i18n/LanguageContext';
import { Button } from '../components/ds/Button';
import { TextField } from '../components/ds/TextField';

// ─────────────────────────────────────────────────────────────────────────────
// CHECK EMAIL PAGE  /check-email
// Landing page shown after register (state.email) or after forgot-password
// if the caller chose to redirect here. Offers a "resend verification"
// action hitting the real backend endpoint.
// ─────────────────────────────────────────────────────────────────────────────
export function CheckEmailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { lang } = useLang();
  const state = location.state as {
    email?: string;
    app?: 'seeker' | 'provider' | 'admin';
    returnTo?: string;
  } | null;
  const [email, setEmail] = useState(state?.email ?? '');
  const returnTo = sanitizeAuthReturnTo(state?.returnTo);
  const experience = resolveAuthExperience({ explicit: state?.app, returnTo });
  const [isResending, setIsResending] = useState(false);
  const [resendStatus, setResendStatus] = useState<'idle' | 'sent'>('idle');
  const [error, setError] = useState<string>();
  const flight = useRef(false);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email.trim());
  const onResend = useCallback(async () => {
    if (flight.current || !validEmail) return;
    flight.current = true;
    setIsResending(true);
    setError(undefined);
    setResendStatus('idle');
    try {
      await authApi.resendVerification(email.trim());
      setResendStatus('sent');
    } catch (cause) {
      setError(
        lang === 'ar'
          ? 'تعذر تأكيد الطلب. انتظر قليلاً ثم حاول مجدداً.'
          : recoveryRequestErrorMessage(cause),
      );
    } finally {
      flight.current = false;
      setIsResending(false);
    }
  }, [email, validEmail, lang]);
  return (
    <div className="flex flex-col bg-white" style={{ minHeight: '100svh' }}>
      <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
        <div
          data-testid={`auth-page-${experience.id}`}
          className={`w-24 h-24 rounded-full ${experience.classes.iconChipBg} flex items-center justify-center mb-6`}
        >
          <Mail size={44} className={experience.classes.iconChipText} />
        </div>
        <h1 className="text-slate-900 mb-2" style={{ fontSize: '24px', fontWeight: 800 }}>
          {lang === 'ar' ? 'التحقق من البريد الإلكتروني' : 'Check your email'}
        </h1>
        <p className="text-slate-500 max-w-sm mb-6" style={{ fontSize: '14px', lineHeight: '1.6' }}>
          {lang === 'ar'
            ? 'أدخل بريدك لطلب رابط تحقق جديد. استخدم الرابط لتفعيل حسابك ثم سجّل الدخول.'
            : 'Enter your email to request a new verification link. Use the link to activate your account, then sign in.'}
        </p>
        <div className="w-full max-w-sm flex flex-col gap-3">
          <TextField
            label={lang === 'ar' ? 'البريد الإلكتروني' : 'Email address'}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(value) => {
              setEmail(value);
              setResendStatus('idle');
            }}
            onEnter={() => {
              void onResend();
            }}
            disabled={isResending}
          />
          <Button
            variant="primary"
            tone={experience.id}
            fullWidth
            state={isResending ? 'loading' : !validEmail ? 'disabled' : 'default'}
            onClick={() => {
              void onResend();
            }}
            leadingIcon={<RefreshCcw size={16} />}
          >
            {lang === 'ar' ? 'طلب رابط تحقق' : 'Resend verification email'}
          </Button>
          {resendStatus === 'sent' && (
            <p role="status" className="text-green-700" style={{ fontSize: '13px' }}>
              {lang === 'ar'
                ? 'تم استلام الطلب. إذا كان الحساب مؤهلاً فستصلك تعليمات التحقق. تحقق أيضاً من البريد غير المرغوب فيه.'
                : 'Request received. If the account is eligible, check your inbox and spam folder for verification instructions.'}
            </p>
          )}
          {error && (
            <p role="alert" className="text-red-600" style={{ fontSize: '13px' }}>
              {error}
            </p>
          )}
          <Button
            variant="text"
            tone={experience.id}
            fullWidth
            onClick={() => navigate('/login', { state: { app: experience.id, returnTo } })}
          >
            {lang === 'ar' ? 'العودة لتسجيل الدخول' : 'Back to sign in'}
          </Button>
        </div>
      </div>
    </div>
  );
}
