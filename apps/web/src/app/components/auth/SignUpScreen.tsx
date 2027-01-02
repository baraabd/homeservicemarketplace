import { PrivacyChoices } from '../../features/tracking/PrivacyChoices';
import { ProviderAssistance } from '../../features/tracking/ProviderAssistance';
import { authFailure, progress } from '../../../lib/tracking/registration';
import { getChoice, observeChoice } from '../../../lib/tracking/consent';
import { Suspense, lazy, useSyncExternalStore, useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Mail, User } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  CURRENT_LEGAL_DOCUMENTS,
  DEFAULT_AUTH_OTP_CHANNEL,
  type LegalAcceptanceInput,
} from '@homeservicemarketplace/contracts';
import { Button } from '../ds/Button';
import { TextField } from '../ds/TextField';
import { useLang } from '../../i18n/LanguageContext';
import { getLegalDocuments, type LoginInput, type SignupDetails } from '../../../lib/auth-api';
import {
  SIGNUP_CONSENT_COPY,
  clearSignupDraft,
  legalRefusalReason,
} from '../../features/legal/signup-consent';
import type { OtpChannel } from '../../../lib/auth-channel';
import { PhoneIdentityField } from './PhoneIdentityField';
import { toE164Phone, isValidPhoneIdentity } from '../../../lib/phone-identity';
import { SwitchChannel, AuthChannelNotice, type AuthConfigurationState } from './AuthChannelNotice';
import {
  extractAuthError,
  otpRecoveryAction,
  type OtpRecoveryAction,
} from '../../../lib/auth-errors';
import { registrationErrorMessage } from '../../../lib/registration-errors';
import {
  type AuthExperience,
  AUTH_EXPERIENCES,
  DEFAULT_EXPERIENCE_ID,
} from '../../../lib/auth-experience';
import { DeferredOtpPanel } from './DeferredOtpPanel';
import type { LoginOtpChallenge } from './otp-types';
import type { OtpFailure } from '../../../lib/otp-error-message';
import { AuthTopBar, SwipeableScreen } from './AuthLayout';

// Policy content loads only when its dialog is opened.
const PolicyDialog = lazy(() =>
  import('../../features/legal/components/PolicyDialog').then((module) => ({
    default: module.PolicyDialog,
  })),
);

// ─────────────────────────────────────────────────────────────────────────────
// SIGN UP SCREEN — server-selected identity, credentials, then OTP verification.
// Country is suggested from device settings; precise location remains opt-in.
// ─────────────────────────────────────────────────────────────────────────────
interface SignUpProps {
  configuration: AuthConfigurationState;
  channel?: OtpChannel;
  whatsappAvailable?: boolean;
  /** Optional login-screen carry-over; never an assertion that the number is registered. */
  initialPhoneNumber?: string;
  onBack: () => void;
  onVerifiedSignup?: (details: SignupDetails) => Promise<void>;
  // Parent POSTs the credentials, receives the OTP challenge, and returns
  // it so this screen can drive Step 3. Session issuance happens via the
  // OTP callbacks below, NOT here.
  onCredentialsSubmit?: (
    data: LoginInput & {
      name: string;
      legalAcceptance: LegalAcceptanceInput;
    },
  ) => Promise<LoginOtpChallenge>;
  onOtpVerify: (challengeId: string, code: string) => Promise<void>;
  onOtpResend: (challengeId: string) => Promise<{ expiresInSeconds: number }>;
  // Sprint 5.1.1: experience-aware theming. See LoginScreen prop
  // comment for rationale.
  experience?: AuthExperience;
}

export function SignUpScreen({
  configuration,
  channel = DEFAULT_AUTH_OTP_CHANNEL,
  whatsappAvailable = false,
  initialPhoneNumber,
  onBack,
  onVerifiedSignup,
  onCredentialsSubmit,
  onOtpVerify,
  onOtpResend,
  experience = AUTH_EXPERIENCES[DEFAULT_EXPERIENCE_ID],
}: SignUpProps) {
  const { t, lang } = useLang();

  const role = experience.id === 'provider' ? 'provider' : 'customer';
  const consent = useSyncExternalStore(observeChoice, getChoice);
  const track = consent.analytics && experience.id !== 'admin';
  useEffect(() => {
    if (track) void progress(role, 'signup_started');
  }, [track, role, consent]);

  useEffect(() => clearSignupDraft(), []);
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  // Phone is split into a dial code the user can override + the local number.
  const [countryCode, setCountryCode] = useState('');
  // The phone carries between login and signup only in in-memory router state.
  // Never restore it from sessionStorage or any other persistent browser store.
  const [localNumber, setLocalNumber] = useState(initialPhoneNumber ?? '');
  const [email, setEmail] = useState('');
  const [acceptance, setAcceptance] = useState<LegalAcceptanceInput | null>(null);
  const [policyOpen, setPolicyOpen] = useState<'terms' | 'privacy' | null>(null);
  const legalQuery = useQuery({
    queryKey: ['legal', 'documents'],
    queryFn: getLegalDocuments,
    staleTime: 5 * 60_000,
  });
  const legalDocs = legalQuery.data;
  const termsDoc = legalDocs?.documents.find((d) => d.kind === 'TERMS_OF_SERVICE');
  const privacyDoc = legalDocs?.documents.find((d) => d.kind === 'PRIVACY_NOTICE');
  // The dialog renders the policy text shipped with this web build. During a
  // rolling release it can lag behind the API's current document versions.
  const samePolicies =
    termsDoc?.version === CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.version &&
    privacyDoc?.version === CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.version;
  const legalReady = samePolicies && legalDocs?.acceptanceOpen === true;
  const canAccept = legalReady && !legalQuery.isError && !legalQuery.isFetching;
  const agreed =
    legalReady &&
    acceptance !== null &&
    acceptance.termsVersion === termsDoc?.version &&
    acceptance.privacyVersion === privacyDoc?.version &&
    acceptance.locale === lang;
  useEffect(() => {
    if (acceptance && !agreed) setAcceptance(null);
  }, [acceptance, agreed]);
  const consentCopy = SIGNUP_CONSENT_COPY[lang === 'ar' ? 'ar' : 'en'];

  const [isLoading, setIsLoading] = useState(false);
  const [signUpError, setSignUpError] = useState<string | undefined>();
  const [challenge, setChallenge] = useState<LoginOtpChallenge | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | undefined>();
  const [codeRevision, setCodeRevision] = useState(0);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [otpError, setOtpError] = useState<OtpFailure>();
  const [otpRecovery, setOtpRecovery] = useState<OtpRecoveryAction>(null);
  const [resendNotice, setResendNotice] = useState<string | undefined>();
  const requestFlight = useRef(false);

  const phoneNumber = toE164Phone(countryCode, localNumber);
  const configurationReady = configuration.status === 'ready';
  const onChannelChanged = configurationReady ? configuration.onChannelChanged : undefined;
  const canStep1 =
    configurationReady &&
    name.trim().length > 2 &&
    (onVerifiedSignup ||
      channel === 'email' ||
      (whatsappAvailable && isValidPhoneIdentity(countryCode, localNumber)));
  const canStep2 =
    configurationReady &&
    (onVerifiedSignup ||
      (channel === 'whatsapp'
        ? whatsappAvailable && isValidPhoneIdentity(countryCode, localNumber)
        : /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email.trim()))) &&
    agreed &&
    canAccept;

  const returnToDetails = () => {
    if (configurationReady) configuration.bindChallenge?.();
    setChallenge(null);
    setExpiresAt(undefined);
    setOtpError(undefined);
    setOtpRecovery(null);
    setResendNotice(undefined);
    setSignUpError(undefined);
    setStep(2);
  };

  const handleLegalRefusal = (error: unknown) => {
    const reason = legalRefusalReason(error);
    if (!reason) return false;
    // A code issued before a policy change is bound to the old acceptance.
    // Keep the contact fields, but never resubmit or infer a new choice.
    if (challenge) returnToDetails();
    setAcceptance(null);
    void legalQuery.refetch();
    setSignUpError(reason === 'LEGAL_VERSION_STALE' ? consentCopy.stale : consentCopy.closed);
    return true;
  };

  const goNext = async () => {
    if (!configurationReady || requestFlight.current) return;
    if (step === 1) {
      if (!canStep1) return;

      setStep(2);
      return;
    }
    if (step === 2) {
      requestFlight.current = true;
      setIsLoading(true);
      setSignUpError(undefined);
      try {
        if (!canStep2 || !acceptance) return;
        if (onVerifiedSignup) {
          const [firstName, ...rest] = name.trim().split(/\s+/u);
          await onVerifiedSignup({
            firstName,
            lastName: rest.join(' ') || firstName,
            legalAcceptance: acceptance,
          });
          return;
        }
        if (!onCredentialsSubmit) return;
        const issued = await onCredentialsSubmit({
          name,
          ...(channel === 'whatsapp' ? { phoneNumber } : { email: email.trim() }),
          legalAcceptance: acceptance,
        });
        if (!Number.isFinite(issued.expiresInSeconds) || issued.expiresInSeconds <= 0)
          throw new Error('The verification request could not be confirmed.');
        if (track) void progress(role, 'otp_sent');
        clearSignupDraft();
        if (configurationReady) configuration.bindChallenge?.(channel);
        setChallenge({ ...issued, channel: issued.channel ?? channel });
        setExpiresAt(Date.now() + issued.expiresInSeconds * 1000);
        setCodeRevision((current) => current + 1);
        setOtpRecovery(null);
        setOtpError(undefined);
        setResendNotice(undefined);
        setStep(3);
      } catch (err: unknown) {
        if (track) authFailure(role, false, err);
        if (extractAuthError(err).code === 'AUTH_CHANNEL_CHANGED') return onChannelChanged?.();
        if (!handleLegalRefusal(err)) setSignUpError(registrationErrorMessage(err, lang));
      } finally {
        requestFlight.current = false;
        setIsLoading(false);
      }
      return;
    }
    // Step 3 has its own primary CTA inside EmailOtpPanel — the sticky
    // bottom CTA is hidden in that step (see render below).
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
      if (track) void progress(role, 'otp_verified');
      // Parent takes over (navigation to /home / returnTo).
    } catch (err: unknown) {
      const failure = extractAuthError(err);
      if (track) authFailure(role, true, err);
      if (failure.code === 'AUTH_CHANNEL_CHANGED') return onChannelChanged?.();
      if (handleLegalRefusal(err)) return;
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
      setResendNotice(
        lang === 'ar'
          ? 'تم استلام الطلب. استخدم أحدث رمز يصلك.'
          : 'Request received. Use the most recent code you receive.',
      );
    } catch (err: unknown) {
      const failure = extractAuthError(err);
      if (track) authFailure(role, false, err);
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

  const restartRegistration = () => {
    if (!requestFlight.current) returnToDetails();
  };

  const handleBack = () => {
    if (requestFlight.current) return;
    if (step === 3) {
      restartRegistration();
    } else if (step > 1) {
      setStep((current) => current - 1);
    } else {
      if (track && role === 'provider') window.dispatchEvent(new Event('bm:signup-exit'));
      onBack();
    }
  };

  if (step < 3 && legalDocs && !legalReady) {
    return (
      <SwipeableScreen onBack={onBack}>
        <div className="flex min-h-svh flex-col bg-white">
          <AuthTopBar title={t('createAccount')} onBack={onBack} />
          <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-6 py-8">
            <h2 role="status" className="text-lg font-semibold text-slate-900">
              {legalDocs.acceptanceOpen ? consentCopy.updateRequired : consentCopy.closed}
            </h2>
            <a className="min-h-11 underline" href="/legal/terms">
              {consentCopy.readTerms}
            </a>
            <a className="min-h-11 underline" href="/legal/privacy">
              {consentCopy.readPrivacy}
            </a>
            <Button variant="primary" tone={experience.id} onClick={onBack}>
              {t('login')}
            </Button>
            {legalDocs.acceptanceOpen && (
              <button
                type="button"
                className="min-h-11 underline"
                onClick={() => window.location.reload()}
              >
                {consentCopy.reload}
              </button>
            )}
          </main>
        </div>
      </SwipeableScreen>
    );
  }

  const stepLabels = [
    t('accountInfo'),
    t('createAccount'),
    ...(onVerifiedSignup ? [] : [t('verification')]),
  ];

  return (
    <SwipeableScreen onBack={handleBack}>
      <div
        data-registration
        className="flex flex-col bg-white"
        style={{ height: 'var(--app-height, 100svh)' }}
      >
        <AuthTopBar title={t('createAccount')} onBack={handleBack} />

        <div
          className="flex-1 overflow-y-auto px-6 py-6"
          style={{
            scrollbarWidth: 'none',
            // Phase 1 Bug 1 — guarantee that the iOS safe-area inset
            // (home-bar / bottom gesture area) is never under the
            // sticky-bottom CTA. The form's own footer takes care of
            // its own padding; this is an additional gutter so any
            // future floating element (e.g. the desktop watermark)
            // can never re-creep over the scrollable content.
            paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <div className="mb-6">
            <h2 className="text-slate-900 mb-1" style={{ fontSize: '22px', fontWeight: 800 }}>
              {t('letsGetStarted')}
            </h2>
            <p className="text-slate-600" style={{ fontSize: '14px' }}>
              {t('fillDetails')}
            </p>
          </div>

          {/* Step indicator */}
          <div className="flex items-center gap-2 mb-6">
            {stepLabels.map((label, i) => (
              <div key={label} className="flex min-w-0 items-center gap-2 flex-1">
                <div
                  className={`flex items-center justify-center w-7 h-7 rounded-full flex-shrink-0 transition-all ${
                    i + 1 < step
                      ? `${experience.classes.accentBg} text-white`
                      : i + 1 === step
                        ? `${experience.classes.accentBg} text-white ring-2 ${experience.classes.activeRing}`
                        : 'bg-slate-100 text-slate-400'
                  }`}
                  style={{ fontSize: '11px', fontWeight: 800 }}
                >
                  {i + 1 < step ? (
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="white"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    i + 1
                  )}
                </div>
                <span
                  className={i + 1 <= step ? experience.classes.accentText : 'text-slate-600'}
                  style={{
                    fontSize: '10px',
                    fontWeight: i + 1 <= step ? 700 : 400,
                  }}
                >
                  {label}
                </span>
                {i < stepLabels.length - 1 && (
                  <div
                    className={`flex-1 h-0.5 rounded-full ${i + 1 < step ? experience.classes.activeConnector : 'bg-slate-100'}`}
                  />
                )}
              </div>
            ))}
          </div>

          {step < 3 && !onVerifiedSignup && (
            <div className="mb-4">
              <AuthChannelNotice
                channel={channel}
                available={whatsappAvailable}
                configuration={configuration}
                tone={experience.id}
              />
            </div>
          )}

          {/* ── Step 1: Personal Info ── */}
          {step === 1 && (
            <div className="flex flex-col gap-4">
              <TextField
                label={t('fullName')}
                value={name}
                onChange={setName}
                leadingIcon={<User size={16} />}
                hint={t('nameOnId')}
              />

              {configurationReady && !onVerifiedSignup && channel === 'whatsapp' && (
                <PhoneIdentityField
                  experience={experience.id}
                  countryCode={countryCode}
                  onCountryChange={setCountryCode}
                  localNumber={localNumber}
                  onNumberChange={setLocalNumber}
                />
              )}
              {!onVerifiedSignup && (
                <SwitchChannel
                  channel={channel}
                  available={whatsappAvailable}
                  configuration={configuration}
                  disabled={isLoading}
                  onChange={() => {
                    setAcceptance(null);
                    setSignUpError(undefined);
                  }}
                />
              )}
            </div>
          )}

          {/* ── Step 2: Account Credentials ── */}
          {step === 2 && (
            <div className="flex flex-col gap-4">
              {onVerifiedSignup ? null : channel === 'email' ? (
                <TextField
                  label={t('emailAddress')}
                  type="email"
                  autoComplete="username webauthn"
                  disabled={isLoading}
                  value={email}
                  onChange={setEmail}
                  leadingIcon={<Mail size={16} />}
                />
              ) : (
                <div className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-950">
                  <p>{lang === 'ar' ? 'رقم واتساب' : 'WhatsApp number'}</p>
                  <p dir="ltr" className="mt-1 font-semibold">
                    {'•••• ' + phoneNumber.slice(-3)}
                  </p>
                  <button
                    type="button"
                    className="mt-1 min-h-11 underline"
                    onClick={() => setStep(1)}
                  >
                    {lang === 'ar' ? 'تعديل الرقم' : 'Change number'}
                  </button>
                </div>
              )}
              <div className="flex flex-col gap-2" data-testid="signup-consent">
                <div className="flex items-start gap-3">
                  <input
                    id="signup-consent"
                    type="checkbox"
                    checked={agreed}
                    onChange={(event) =>
                      setAcceptance(
                        event.target.checked && canAccept && termsDoc && privacyDoc
                          ? {
                              termsVersion: termsDoc.version,
                              privacyVersion: privacyDoc.version,
                              locale: lang,
                            }
                          : null,
                      )
                    }
                    disabled={!canAccept}
                    aria-describedby="signup-consent-links"
                    className="mt-0.5 h-6 w-6 shrink-0 cursor-pointer accent-blue-600 disabled:cursor-not-allowed"
                  />
                  <label
                    htmlFor="signup-consent"
                    className="cursor-pointer text-slate-700"
                    style={{ fontSize: '15px', lineHeight: '1.5' }}
                  >
                    {consentCopy.statement}
                  </label>
                </div>
                <p
                  id="signup-consent-links"
                  className="flex flex-wrap gap-x-4 ps-9"
                  style={{ fontSize: '15px' }}
                >
                  {(['terms', 'privacy'] as const).map((id) => (
                    <a
                      key={id}
                      href={id === 'terms' ? '/legal/terms' : '/legal/privacy'}
                      onClick={(event) => {
                        // A plain click reads the policy in place; a
                        // modified or middle click opens the real page.
                        if (
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey ||
                          event.button !== 0
                        )
                          return;
                        event.preventDefault();
                        setPolicyOpen(id);
                      }}
                      className={`inline-flex min-h-11 items-center underline underline-offset-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${experience.classes.accentText}`}
                    >
                      {id === 'terms' ? consentCopy.readTerms : consentCopy.readPrivacy}
                    </a>
                  ))}
                </p>
                {legalQuery.isPending ? (
                  <p className="ps-9 text-slate-500" style={{ fontSize: '14px' }} role="status">
                    {consentCopy.loading}
                  </p>
                ) : legalQuery.isError ? (
                  <p className="ps-9 text-red-600" style={{ fontSize: '14px' }} role="alert">
                    {consentCopy.loadFailed}{' '}
                    <button
                      type="button"
                      onClick={() => void legalQuery.refetch()}
                      className="inline-flex min-h-11 items-center underline font-semibold"
                    >
                      {consentCopy.retry}
                    </button>
                  </p>
                ) : null}
              </div>
              {policyOpen !== null ? (
                <Suspense fallback={null}>
                  <PolicyDialog
                    id={policyOpen}
                    lang={lang === 'ar' ? 'ar' : 'en'}
                    onClose={() => setPolicyOpen(null)}
                  />
                </Suspense>
              ) : null}
            </div>
          )}

          {/* ── Step 3: Email OTP verification ── */}
          {step === 3 && challenge && (
            <DeferredOtpPanel
              channel={challenge.channel ?? channel}
              codeLength={challenge.codeLength}
              expiresAt={expiresAt}
              codeRevision={codeRevision}
              onVerify={handleOtpVerify}
              onResend={deliveryAvailable ? handleOtpResend : undefined}
              onRequestNewCode={deliveryAvailable ? restartRegistration : undefined}
              isVerifying={isVerifying}
              isResending={isResending}
              verifyError={otpError}
              recovery={otpRecovery}
              resendNotice={resendNotice}
              experience={experience}
              onRestart={restartRegistration}
              restartLabel={lang === 'ar' ? 'استكمال التسجيل' : 'Continue registration'}
            />
          )}

          {step === 3 && challenge && (challenge.channel ?? channel) === 'email' && (
            <p className="mt-4 text-center text-sm text-slate-600">
              {lang === 'ar'
                ? 'لم يصلك الرمز؟ تحقّق من البريد غير المرغوب فيه.'
                : 'No code? Check your junk folder.'}{' '}
              <button
                type="button"
                disabled={isVerifying || isResending}
                onClick={onBack}
                className={`min-h-11 font-semibold underline ${experience.classes.accentText}`}
              >
                {t('login')}
              </button>
            </p>
          )}

          <div className="h-4" />
        </div>

        {/* Sticky bottom CTA — hidden on Step 3 because the OTP panel
            ships its own primary action. */}
        {step !== 3 && (
          <div
            data-invalid-field={
              step === 1
                ? name.trim().length <= 2
                  ? 'name'
                  : 'contact'
                : !onVerifiedSignup && channel === 'email' && !email.includes('@')
                  ? 'contact'
                  : 'consent'
            }
            className="bg-white border-t border-slate-100 px-6 py-4 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]"
          >
            {signUpError && (
              <p
                role="alert"
                className="text-red-500 text-center mb-2"
                style={{ fontSize: '13px' }}
              >
                {signUpError}
              </p>
            )}
            <Button
              variant="primary"
              tone={experience.id}
              loadingLabel={lang === 'ar' ? 'يرجى الانتظار…' : 'Please wait…'}
              state={
                isLoading
                  ? 'loading'
                  : (step === 1 && !canStep1) || (step === 2 && !canStep2)
                    ? 'disabled'
                    : 'default'
              }
              fullWidth
              onClick={goNext}
              leadingIcon={step < 2 ? <ArrowRight size={16} /> : <CheckCircle2 size={16} />}
            >
              {step === 2 ? t('register') : t('next')}
            </Button>
            <p className="text-center text-slate-600 mt-3" style={{ fontSize: '12px' }}>
              {t('alreadyHaveAccount')}{' '}
              <button onClick={onBack} className={`${experience.classes.accentText} font-semibold`}>
                {t('login')}
              </button>
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-1 px-6 pb-2 text-slate-700">
          {experience.id === 'provider' && (
            <ProviderAssistance
              stage={step === 1 ? 'account' : step === 2 ? 'credentials' : 'otp'}
              number={step}
            />
          )}
          {experience.id !== 'admin' && <PrivacyChoices />}
        </div>
      </div>
    </SwipeableScreen>
  );
}
