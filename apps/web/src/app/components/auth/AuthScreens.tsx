import { lazy, useEffect, useRef, useState } from 'react';
import { nativeRuntime } from '../../../runtime/environment';
import { Link, useNavigate } from 'react-router';
import { Mail, ArrowLeft } from 'lucide-react';
import { DEFAULT_AUTH_OTP_CHANNEL } from '@homeservicemarketplace/contracts';
import { Button } from '../ds/Button';
import { AsyncBoundary } from '../../AsyncBoundary';
import { TextField } from '../ds/TextField';
import { useLang, LangToggle } from '../../i18n/LanguageContext';
import type { OtpChannel } from '../../../lib/auth-channel';
import type { OtpResendResponse, SignupDetails } from '../../../lib/auth-api';
import { PhoneIdentityField } from './PhoneIdentityField';
import { toE164Phone, isValidPhoneIdentity } from '../../../lib/phone-identity';
import {
  AuthChannelNotice,
  SwitchChannel,
  AuthConnectionNotice,
  type AuthConfigurationState,
} from './AuthChannelNotice';
import { DeferredOtpPanel } from './DeferredOtpPanel';
import type { LoginOtpChallenge } from './otp-types';
import type { OtpFailure } from '../../../lib/otp-error-message';
export type { LoginOtpChallenge } from './otp-types';
import {
  extractAuthError,
  loginErrorMessage,
  otpRecoveryAction,
  type OtpRecoveryAction,
} from '../../../lib/auth-errors';
import {
  type AuthExperience,
  AUTH_EXPERIENCES,
  DEFAULT_EXPERIENCE_ID,
} from '../../../lib/auth-experience';

// ─────────────────────────────────────────────────────────────────────────────
// LOGIN SCREEN — server-selected identity (step 1) + OTP (step 2).
const CompleteSignup = lazy(() =>
  import('./SignUpScreen').then(({ SignUpScreen }) => ({ default: SignUpScreen })),
);
//
// onLogin returns the OTP challenge issued by the backend. When the login
// response resolves, this screen transitions to the OTP panel in the same
// card layout (no visual redesign). The session is only produced after
// onOtpVerify resolves successfully.
// ─────────────────────────────────────────────────────────────────────────────

interface LoginProps {
  embedded?: boolean;
  configuration: AuthConfigurationState;
  whatsappAvailable?: boolean;
  channel?: OtpChannel;
  onLogin: (identity: string, channel?: OtpChannel) => Promise<LoginOtpChallenge>;
  onOtpVerify: (challengeId: string, code: string, details?: SignupDetails) => Promise<void>;
  onOtpResend: (challengeId: string) => Promise<OtpResendResponse>;
  onSignUp?: (prefilledPhone?: string) => void;
  technical?: boolean | 'staff';
  banner?: string;
  // Sprint 5.1.1: experience-aware theming. Defaults to seeker so any
  // call site that hasn't been threaded yet keeps the historical orange
  // identity exactly. Layout / spacing / typography unchanged.
  experience?: AuthExperience;
}

export function LoginScreen({
  embedded = false,
  configuration,
  channel = DEFAULT_AUTH_OTP_CHANNEL,
  whatsappAvailable = false,
  onLogin,
  onOtpVerify,
  onOtpResend,
  onSignUp,
  technical = false,
  banner,
  experience = AUTH_EXPERIENCES[DEFAULT_EXPERIENCE_ID],
}: LoginProps) {
  const { t, lang } = useLang();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [localNumber, setLocalNumber] = useState('');
  const selectedChannel = channel;
  const configurationReady = configuration.status === 'ready';
  const onChannelChanged = configurationReady ? configuration.onChannelChanged : undefined;
  const identity =
    selectedChannel === 'whatsapp' ? toE164Phone(countryCode, localNumber) : email.trim();
  const signupProof = useRef('');
  const [completing, setCompleting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginError, setLoginError] = useState<{
    messages: Record<'en' | 'ar', string>;
  }>();
  const [challenge, setChallenge] = useState<LoginOtpChallenge | null>(null);
  const showTechnicalEntry = experience.id === 'admin' && !challenge;
  const brand = lang === 'ar' && experience.brand.ar ? experience.brand.ar : experience.brand;
  const teamSignInLabel = lang === 'ar' ? 'دخول الفريق التقني' : 'Technical team sign-in';
  const [challengeIdentity, setChallengeIdentity] = useState('');
  const [expiresAt, setExpiresAt] = useState<number | undefined>();
  const [codeRevision, setCodeRevision] = useState(0);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [otpError, setOtpError] = useState<OtpFailure | Record<'en' | 'ar', string>>();
  const [otpRecovery, setOtpRecovery] = useState<OtpRecoveryAction>(null);
  const [resendNotice, setResendNotice] = useState<Record<'en' | 'ar', string> | undefined>();
  const [resendCount, setResendCount] = useState(0);
  const requestFlight = useRef(false);
  const credentialsRevision = useRef(0);

  const restart = () => {
    if (requestFlight.current) return;
    signupProof.current = '';
    setCompleting(false);
    if (configurationReady) configuration.bindChallenge?.();
    setChallenge(null);
    setExpiresAt(undefined);
    setOtpRecovery(null);
    setLoginError(undefined);
    credentialsRevision.current += 1;
    setOtpError(undefined);
    setResendNotice(undefined);
  };
  useEffect(() => {
    if (!completing || !expiresAt) return;
    const timeout = window.setTimeout(
      () => {
        signupProof.current = '';
        setCompleting(false);
        setOtpRecovery('restart');
      },
      Math.max(0, expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [completing, expiresAt]);

  const acceptChallenge = (
    issued: LoginOtpChallenge,
    recipient: string,
    issuedChannel: OtpChannel,
  ) => {
    if (!Number.isFinite(issued.expiresInSeconds) || issued.expiresInSeconds <= 0)
      throw new Error('The verification request could not be confirmed.');
    // A code always belongs to the method and recipient used to request it.
    if (configurationReady) configuration.bindChallenge?.(issuedChannel);
    setChallenge({ ...issued, channel: issued.channel ?? issuedChannel });
    setChallengeIdentity(recipient);
    setExpiresAt(Date.now() + issued.expiresInSeconds * 1000);
    setCodeRevision((current) => current + 1);
    setResendCount(0);
    setOtpRecovery(null);
    setOtpError(undefined);
    setResendNotice(undefined);
  };

  const handleLogin = async () => {
    if (
      !configurationReady ||
      requestFlight.current ||
      (selectedChannel === 'whatsapp' && !whatsappAvailable)
    )
      return;
    setLoginError(undefined);
    if (
      !identity ||
      (selectedChannel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(identity)) ||
      (selectedChannel === 'whatsapp' && !isValidPhoneIdentity(countryCode, localNumber))
    ) {
      setLoginError({
        messages: {
          en:
            selectedChannel === 'whatsapp'
              ? 'Enter a valid WhatsApp number.'
              : 'Enter a valid email address.',
          ar:
            selectedChannel === 'whatsapp'
              ? 'أدخل رقم واتساب صحيحًا.'
              : 'أدخل عنوان بريد إلكتروني صحيحًا.',
        },
      });
      return;
    }
    requestFlight.current = true;
    const revision = credentialsRevision.current;
    setIsLoading(true);
    try {
      const out = await onLogin(identity, selectedChannel);
      // Inputs remain editable during the request. A reply for an earlier
      // draft must not offer recovery or an OTP challenge for the new draft.
      if (revision !== credentialsRevision.current) return;
      acceptChallenge(out, identity, selectedChannel);
    } catch (err: unknown) {
      if (revision !== credentialsRevision.current) return;
      // Map the backend's stable error CODE to user copy here — never
      // render response.data.error.message verbatim. That used to leak raw
      // framework text like "Unauthorized Exception" onto the login form.
      if (extractAuthError(err).code === 'AUTH_CHANNEL_CHANGED') return onChannelChanged?.();
      setLoginError({
        messages: {
          en: loginErrorMessage(err, 'en', selectedChannel),
          ar: loginErrorMessage(err, 'ar', selectedChannel),
        },
      });
    } finally {
      requestFlight.current = false;
      setIsLoading(false);
    }
  };

  const handleOtpVerify = async (code: string) => {
    if (
      !challenge ||
      requestFlight.current ||
      otpRecovery === 'restart' ||
      (expiresAt !== undefined && Date.now() >= expiresAt)
    )
      return;
    requestFlight.current = true;
    setIsVerifying(true);
    setOtpError(undefined);
    try {
      await onOtpVerify(challenge.challengeId, code);
      // Success is surfaced by the parent (which navigates to /home or
      // the saved returnTo path). No further UI change needed here.
    } catch (err: unknown) {
      const failure = extractAuthError(err);
      if (failure.code === 'AUTH_CHANNEL_CHANGED') return onChannelChanged?.();
      if (!technical && failure.status === 409 && failure.code === 'AUTH_SIGNUP_REQUIRED') {
        // Keep proof only in this mounted flow, until expiry, cancel or completion.
        signupProof.current = code;
        setCompleting(true);
        return;
      }
      setOtpError({ ...failure, kind: 'verify' });
      const recovery = otpRecoveryAction(err, 'verify');
      if (recovery) setOtpRecovery(recovery);
      if (failure.code === 'AUTH_OTP_EXPIRED') setExpiresAt(Date.now());
    } finally {
      requestFlight.current = false;
      setIsVerifying(false);
    }
  };

  const deliveryAvailable = challenge?.channel !== 'whatsapp' || whatsappAvailable;
  const handleOtpResend = async () => {
    if (
      !challenge ||
      !deliveryAvailable ||
      requestFlight.current ||
      otpRecovery !== null ||
      resendCount >= 3 ||
      (expiresAt !== undefined && Date.now() >= expiresAt)
    )
      return;
    requestFlight.current = true;
    setIsResending(true);
    setResendNotice(undefined);
    setOtpError(undefined);
    try {
      const renewed = await onOtpResend(challenge.challengeId);
      setExpiresAt(Date.now() + renewed.expiresInSeconds * 1000);
      setCodeRevision((current) => current + 1);
      setResendCount((current) => current + 1);
      setResendNotice({
        ar: 'تم استلام الطلب. استخدم أحدث رمز يصلك.',
        en: 'Request received. Use the most recent code you receive.',
      });
    } catch (err: unknown) {
      const failure = extractAuthError(err);
      if (failure.code === 'AUTH_CHANNEL_CHANGED') return onChannelChanged?.();
      setOtpError({ ...failure, kind: 'resend' });
      const recovery = otpRecoveryAction(err, 'resend');
      if (recovery) setOtpRecovery(recovery);
      if (failure.code === 'AUTH_OTP_EXPIRED') setExpiresAt(Date.now());
    } finally {
      requestFlight.current = false;
      setIsResending(false);
    }
  };

  const handleRequestNewCode = async () => {
    if (
      !configurationReady ||
      !challenge ||
      selectedChannel !== challenge.channel ||
      (selectedChannel === 'whatsapp' && !whatsappAvailable) ||
      requestFlight.current ||
      expiresAt === undefined ||
      Date.now() < expiresAt
    )
      return;
    requestFlight.current = true;
    setIsResending(true);
    setOtpError(undefined);
    setResendNotice(undefined);
    try {
      const issued = await onLogin(challengeIdentity, selectedChannel);
      acceptChallenge(issued, challengeIdentity, selectedChannel);
    } catch (error: unknown) {
      if (extractAuthError(error).code === 'AUTH_CHANNEL_CHANGED') return onChannelChanged?.();
      setOtpError({
        en: loginErrorMessage(error, 'en', selectedChannel),
        ar: loginErrorMessage(error, 'ar', selectedChannel),
      });
    } finally {
      requestFlight.current = false;
      setIsResending(false);
    }
  };

  if (completing && challenge)
    return (
      <AsyncBoundary>
        <CompleteSignup
          configuration={configuration}
          channel={challenge.channel}
          experience={experience}
          onBack={restart}
          onOtpResend={onOtpResend}
          onOtpVerify={onOtpVerify}
          onVerifiedSignup={async (details) => {
            if (
              requestFlight.current ||
              !signupProof.current ||
              !expiresAt ||
              Date.now() >= expiresAt
            )
              throw new Error('Verification expired');
            requestFlight.current = true;
            try {
              await onOtpVerify(challenge.challengeId, signupProof.current, details);
              signupProof.current = '';
            } catch (error) {
              if (otpRecoveryAction(error, 'verify') === 'restart') {
                signupProof.current = '';
                setCompleting(false);
                setOtpError({ ...extractAuthError(error), kind: 'verify' });
                setOtpRecovery('restart');
              }
              throw error;
            } finally {
              requestFlight.current = false;
            }
          }}
        />
      </AsyncBoundary>
    );
  // Fit the mark between both navigation controls on shorter displays.
  const compactHero = challenge
    ? 'max-sm:pt-5 max-sm:pb-10'
    : '[@media(max-height:960px)]:pt-5 [@media(max-height:960px)]:pb-10';
  const compactMark = challenge
    ? 'max-sm:size-11 max-sm:rounded-xl max-sm:mb-1'
    : '[@media(max-height:960px)]:size-11 [@media(max-height:960px)]:rounded-xl [@media(max-height:960px)]:mb-1';
  return (
    <div
      className="flex flex-col bg-white"
      style={{ minHeight: embedded ? undefined : 'var(--app-height, 100svh)' }}
    >
      {/* ── Gradient Hero — driven by the resolved experience theme ── */}
      {!embedded && (
        <div
          data-testid={`auth-hero-${experience.id}`}
          className={`relative overflow-hidden bg-gradient-to-br ${experience.gradient} px-6 pt-16 ${compactHero} ${showTechnicalEntry ? 'pb-12' : 'pb-20'}`}
        >
          <div className="absolute -top-12 -end-12 w-48 h-48 rounded-full bg-white/10" />
          <div className="absolute -bottom-8 start-8 w-32 h-32 rounded-full bg-white/10" />
          <div className="absolute top-8 end-28 w-16 h-16 rounded-full bg-white/10" />

          {/* Language toggle — top-right corner */}
          <div className="absolute top-5 end-5 z-10">
            <LangToggle />
          </div>

          {/* Back to app selector — top-left */}
          <button
            onClick={() => navigate('/select')}
            className={`absolute top-5 start-5 z-10 flex min-h-11 items-center gap-1.5 bg-white hover:bg-slate-50 active:scale-95 transition-all rounded-xl px-3 py-2 border border-white/20 ${experience.classes.accentText}`}
          >
            <ArrowLeft size={14} className="rtl:rotate-180" />
            <span style={{ fontSize: '12px', fontWeight: 600 }}>
              {nativeRuntime
                ? lang === 'ar'
                  ? 'اختيار الدور'
                  : 'Choose role'
                : lang === 'ar'
                  ? 'التطبيقات'
                  : 'Apps'}
            </span>
          </button>

          <div
            className={`relative flex flex-col items-center text-center ${experience.id === 'seeker' ? 'text-slate-950' : 'text-white'}`}
          >
            <div
              className={`w-24 h-24 rounded-3xl bg-white/20 border border-white/30 flex items-center justify-center mb-4 shadow-xl ${compactMark} ${experience.heroShadow}`}
            >
              <img
                src="/bamrak/mark.svg"
                className="max-h-full rounded-xl bg-white p-1"
                width="84"
                height="84"
                alt=""
              />
            </div>
            <h1
              className={challenge ? 'max-sm:sr-only' : undefined}
              style={{ fontSize: '28px', fontWeight: 800 }}
            >
              {brand.title}
            </h1>
            <p
              className={
                challenge ? 'mt-1 max-sm:hidden' : 'mt-1 [@media(max-height:740px)]:hidden'
              }
              style={{ fontSize: '13px' }}
            >
              {brand.subtitle}
            </p>
            {showTechnicalEntry && (
              <Link
                to="/technical/login"
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 px-4 text-sm font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {teamSignInLabel}
                <ArrowLeft size={16} aria-hidden="true" className="ltr:rotate-180" />
              </Link>
            )}
          </div>
        </div>
      )}
      {/* ── Card ── */}
      <div
        className={`relative mx-auto w-full max-w-lg flex-1 bg-white rounded-t-3xl px-6 pb-6 ${embedded ? 'pt-4' : '-mt-6 pt-8'}`}
      >
        {banner && (
          <div className="mb-4 rounded-xl bg-green-50 border border-green-200 px-4 py-3">
            <p className="text-green-800" style={{ fontSize: '13px', fontWeight: 500 }}>
              {banner}
            </p>
          </div>
        )}
        {!embedded && (
          <div className={challenge ? 'max-sm:sr-only' : '[@media(max-height:740px)]:sr-only'}>
            <h2 className="text-slate-900 mb-1" style={{ fontSize: '22px', fontWeight: 800 }}>
              {t('welcomeBack')}
            </h2>
            <p className="text-slate-600 mb-6" style={{ fontSize: '14px' }}>
              {t('signInContinue')}
            </p>
          </div>
        )}
        {challenge ? (
          <>
            <AuthConnectionNotice configuration={configuration} tone={experience.id} />
            <DeferredOtpPanel
              channel={challenge.channel ?? selectedChannel}
              codeLength={challenge.codeLength}
              expiresAt={expiresAt}
              codeRevision={codeRevision}
              onVerify={handleOtpVerify}
              onResend={deliveryAvailable ? handleOtpResend : undefined}
              onRequestNewCode={
                configurationReady && selectedChannel === challenge.channel && deliveryAvailable
                  ? handleRequestNewCode
                  : undefined
              }
              isVerifying={isVerifying}
              isResending={isResending}
              resendLimitReached={resendCount >= 3}
              verifyError={otpError && 'kind' in otpError ? otpError : otpError?.[lang]}
              recovery={otpRecovery}
              resendNotice={resendNotice?.[lang]}
              experience={experience}
              onRestart={restart}
            />
            {challenge.channel === 'whatsapp' && whatsappAvailable && onSignUp && (
              <button
                type="button"
                disabled={isVerifying || isResending}
                onClick={() => onSignUp(challengeIdentity)}
                className={`mt-3 min-h-11 w-full rounded-xl border border-slate-200 px-3 py-2 font-semibold ${experience.classes.accentText}`}
                data-testid="otp-start-signup"
              >
                {lang === 'ar'
                  ? 'هل أنت مستخدم جديد؟ أنشئ حساباً بنفس الرقم'
                  : 'New here? Register with this phone number'}
              </button>
            )}
          </>
        ) : (
          <div className="flex flex-col gap-4">
            {(!technical ||
              !configurationReady ||
              configuration.changed ||
              selectedChannel === 'whatsapp') && (
              <AuthChannelNotice
                channel={selectedChannel}
                available={whatsappAvailable}
                configuration={configuration}
                tone={experience.id}
              />
            )}
            {configurationReady && (
              <>
                {selectedChannel === 'whatsapp' ? (
                  <PhoneIdentityField
                    experience={experience.id}
                    countryCode={countryCode}
                    onCountryChange={(value) => {
                      setCountryCode(value);
                      credentialsRevision.current += 1;
                      setLoginError(undefined);
                    }}
                    localNumber={localNumber}
                    onNumberChange={(value) => {
                      setLocalNumber(value);
                      credentialsRevision.current += 1;
                      setLoginError(undefined);
                    }}
                    error={loginError?.messages[lang]}
                  />
                ) : (
                  <TextField
                    contrast="strong"
                    label={technical && lang === 'en' ? 'Email' : t('emailAddress')}
                    type="email"
                    autoComplete="username webauthn"
                    onEnter={() => void handleLogin()}
                    value={email}
                    onChange={(value) => {
                      setEmail(value);
                      setLoginError(undefined);
                      credentialsRevision.current += 1;
                    }}
                    error={loginError?.messages[lang]}
                    leadingIcon={<Mail size={16} />}
                  />
                )}
                <Button
                  contrast="strong"
                  variant="primary"
                  tone={experience.id}
                  loadingLabel={lang === 'ar' ? 'يرجى الانتظار…' : 'Please wait…'}
                  state={
                    isLoading
                      ? 'loading'
                      : selectedChannel === 'whatsapp' && !whatsappAvailable
                        ? 'disabled'
                        : 'default'
                  }
                  fullWidth
                  onClick={handleLogin}
                >
                  {technical === 'staff'
                    ? lang === 'ar'
                      ? 'إرسال رمز التحقق'
                      : 'Send verification code'
                    : technical
                      ? lang === 'ar'
                        ? 'الدخول للفريق التقني'
                        : 'Sign in to technical portal'
                      : selectedChannel === 'whatsapp'
                        ? lang === 'ar'
                          ? 'إرسال رمز التحقق'
                          : 'Send verification code'
                        : t('login')}
                </Button>
                <SwitchChannel
                  channel={selectedChannel}
                  available={whatsappAvailable}
                  configuration={configuration}
                  disabled={isLoading}
                  onChange={restart}
                />
              </>
            )}

            {!embedded && onSignUp && (
              <p className="text-center text-slate-500 pb-2" style={{ fontSize: '14px' }}>
                {t('noAccount')}{' '}
                <button
                  onClick={() =>
                    onSignUp(
                      selectedChannel === 'whatsapp' &&
                        isValidPhoneIdentity(countryCode, localNumber)
                        ? identity
                        : undefined,
                    )
                  }
                  className={`${experience.classes.accentText} active:underline`}
                  style={{ fontWeight: 700 }}
                >
                  {t('signUp')}
                </button>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
