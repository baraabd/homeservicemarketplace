import { lazy, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth-provider';
import {
  clearSignupPhone,
  peekSignupPhone,
  prepareSignupPhone,
} from '../../lib/auth-phone-handoff';
import * as authApi from '../../lib/auth-api';
import { sanitizeAuthReturnTo, selectAuthReturnTo } from '../../lib/auth-return-to';
import { getIntendedApp } from '../../lib/intended-app';
import { useAuthExperience } from '../../lib/use-auth-experience';
import { resolvePostAuthDestination } from '../../lib/auth-experience';
import { LoginScreen } from '../components/auth/AuthScreens';
import { AuthConfigurationGate } from '../components/auth/AuthConfigurationGate';
import { AUTH_CONFIG_QUERY_KEY } from '../../lib/auth-policy-query';
import { AsyncBoundary } from '../AsyncBoundary';

// Login does not fetch sign-up policy orchestration or recovery-only forms.
const CheckEmailRoute = lazy(() => import('./CheckEmailPage'));
const VerifyEmailRoute = lazy(() =>
  import('./VerifyEmailPage').then((module) => ({ default: module.VerifyEmailPage })),
);
const ForgotPasswordScreen = lazy(() =>
  import('../components/auth/ForgotPasswordScreen').then((module) => ({
    default: module.ForgotPasswordScreen,
  })),
);
const SignUpScreen = lazy(() =>
  import('../components/auth/SignUpScreen').then((module) => ({ default: module.SignUpScreen })),
);

// ─────────────────────────────────────────────────────────────────────────────
// LOGIN PAGE  /login
//
// Two responsibilities:
//   1. THEME — resolve the right experience (Seeker / Provider / Admin)
//      from explicit state, returnTo, or sessionStorage intent. This is
//      what makes "click Provider → /login" render with the Provider
//      identity instead of orange Seeker branding.
//   2. ROUTE — after a successful OTP verify, send the user to the
//      strongest available destination signal:
//        returnTo > intent > role inference > /home.
// ─────────────────────────────────────────────────────────────────────────────
export function LoginPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { login, user } = useAuth();
  const state = location.state as {
    registered?: boolean;
    returnTo?: string;
    email?: string;
    // Some internal navigations (e.g. an "Admin login" button on a
    // landing page) can pass an explicit experience id so the theme
    // resolves without waiting for sessionStorage to kick in.
    app?: 'seeker' | 'provider' | 'admin';
  } | null;
  const justRegistered = state?.registered;
  // Internal navigation carries returnTo in router state. A cold/direct login
  // URL cannot, so accept the sanitized query parameter as the fallback.
  // GuestOnly uses the same resolver so its authenticated rerender cannot win
  // the OTP navigation race and drop a valid deep link.
  const returnTo = selectAuthReturnTo(state?.returnTo, searchParams.get('returnTo'));

  const { verifyOtp, resendOtp } = useAuth();

  // Theme decision happens at render time — explicit state.app wins,
  // then returnTo prefix, then sessionStorage intent, then default.
  const experience = useAuthExperience({
    explicit: state?.app,
    returnTo,
  });

  return (
    <AuthConfigurationGate experience={experience}>
      {(channel, whatsappAvailable, configuration) => (
        <LoginScreen
          configuration={configuration}
          channel={channel}
          whatsappAvailable={whatsappAvailable}
          experience={experience}
          onLogin={async (identity, password, selectedChannel) => {
            return login(
              selectedChannel === 'whatsapp'
                ? { phoneNumber: identity }
                : { email: identity, password },
            );
          }}
          onOtpVerify={async (challengeId: string, code: string) => {
            await verifyOtp(challengeId, code);
            // After OTP verify the auth provider has refetched /me. The
            // destination resolver applies the full precedence chain;
            // experienceId is the load-bearing fallback when no intent
            // is present (e.g., a direct /login deep-link without a prior
            // /select bounce).
            //
            // Sprint 7.x — DO NOT call clearIntendedApp() here. The intent
            // is per-tab sessionStorage; the canonical consumption point
            // is `useAuth().logout`. Clearing it in-flight introduced a
            // render race where GuestOnly re-rendered after /me populated
            // but before navigate landed, found intent already null, fell
            // through to customer role inference, and sent the user to
            // /home instead of the intended /provider.
            const dest = resolvePostAuthDestination({
              returnTo,
              intentApp: getIntendedApp(),
              experienceId: experience.id,
              userRoles: user?.roles ?? null,
            });
            navigate(dest, { replace: true });
          }}
          onOtpResend={resendOtp}
          onChannelChanged={() =>
            queryClient.invalidateQueries({ queryKey: AUTH_CONFIG_QUERY_KEY })
          }
          onRecoverVerification={(email) =>
            navigate('/check-email', { state: { app: experience.id, returnTo, email } })
          }
          onSignUp={(phoneNumber) => {
            // A phone may be carried only in memory. React Router history.state
            // can persist across reloads and must not hold sensitive contact.
            prepareSignupPhone(phoneNumber);
            navigate('/signup', { state: { app: experience.id, returnTo } });
          }}
          onForgotPassword={() =>
            navigate('/forgot-password', { state: { app: experience.id, returnTo } })
          }
          banner={justRegistered ? 'Your account is ready. Sign in to continue.' : undefined}
        />
      )}
    </AuthConfigurationGate>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SIGN-UP PAGE  /signup
// Credentials (step 1+2) are submitted to /v1/auth/register which returns
// an OTP challenge; step 3 (inside SignUpScreen) verifies that OTP against
// /v1/auth/verify-otp and — on success — the session cookies are issued.
// ─────────────────────────────────────────────────────────────────────────────
export function SignUpPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { register: doRegister, verifyOtp, resendOtp, user } = useAuth();
  const state = location.state as {
    app?: 'seeker' | 'provider' | 'admin';
    returnTo?: string;
  } | null;

  const [signupPhone] = useState(peekSignupPhone);
  useEffect(() => clearSignupPhone(), []);
  const returnTo = sanitizeAuthReturnTo(state?.returnTo);
  const experience = useAuthExperience({ explicit: state?.app, returnTo });

  return (
    <AuthConfigurationGate experience={experience}>
      {(channel, whatsappAvailable, configuration) => (
        <AsyncBoundary>
          <SignUpScreen
            configuration={configuration}
            channel={channel}
            whatsappAvailable={whatsappAvailable}
            experience={experience}
            initialPhoneNumber={signupPhone}
            onRecoverVerification={(email) =>
              navigate('/check-email', { state: { app: experience.id, returnTo, email } })
            }
            onBack={() => navigate('/login', { state: { app: experience.id, returnTo } })}
            onCredentialsSubmit={async (data) => {
              const [firstName, ...rest] = data.name.trim().split(' ');
              const lastName = rest.join(' ') || firstName;
              const challenge = await doRegister({
                ...(data.phoneNumber ? { phoneNumber: data.phoneNumber } : { email: data.email }),
                password: data.password,
                firstName,
                lastName,
                legalAcceptance: data.legalAcceptance,
              });
              return challenge;
            }}
            onOtpVerify={async (challengeId: string, code: string) => {
              await verifyOtp(challengeId, code);
              // Registration OTP success issues the session and lands the
              // new user in the authed area. The destination resolver picks
              // the strongest signal:
              //   returnTo > intent > experienceId > role inference > /home.
              // experienceId is the load-bearing fallback for the original
              // patch-2 regression: a brand-new customer-only user signing
              // up from a Provider-themed flow must land on /provider, not
              // /home.
              //
              // Sprint 7.x — DO NOT call clearIntendedApp() here. The intent
              // is per-tab sessionStorage; the canonical consumption point
              // is `useAuth().logout`. Clearing it in-flight introduced a
              // render race where GuestOnly re-rendered after /me populated
              // but before navigate landed, found intent already null, fell
              // through to customer role inference, and sent the user to
              // /home instead of the intended /provider.
              const dest = resolvePostAuthDestination({
                returnTo,
                intentApp: getIntendedApp(),
                experienceId: experience.id,
                userRoles: user?.roles ?? null,
              });
              navigate(dest, { replace: true });
            }}
            onOtpResend={resendOtp}
          />
        </AsyncBoundary>
      )}
    </AuthConfigurationGate>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// FORGOT-PASSWORD PAGE  /forgot-password
// Wires the form to POST /v1/auth/forgot-password for real. Backend always
// returns 202 (anti-enumeration); the UI shows the "check inbox" state on
// any 2xx and a generic error on network / 5xx.
// ─────────────────────────────────────────────────────────────────────────────
export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as {
    app?: 'seeker' | 'provider' | 'admin';
    returnTo?: string;
  } | null;
  const returnTo = sanitizeAuthReturnTo(state?.returnTo);
  const experience = useAuthExperience({ explicit: state?.app, returnTo });
  return (
    <AuthConfigurationGate experience={experience} requireConfirmation>
      {(channel) =>
        channel === 'whatsapp' ? (
          <Navigate to="/login" replace state={{ app: experience.id, returnTo }} />
        ) : (
          <AsyncBoundary>
            <ForgotPasswordScreen
              experience={experience}
              onBack={() => navigate('/login', { state: { app: experience.id, returnTo } })}
              onSubmit={async (email) => {
                await authApi.forgotPassword(email);
              }}
            />
          </AsyncBoundary>
        )
      }
    </AuthConfigurationGate>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Keep the verification recovery form out of the sign-in entry point.
export function CheckEmailPage() {
  return (
    <AsyncBoundary>
      <CheckEmailRoute />
    </AsyncBoundary>
  );
}

// Token-link verification loads only when its route is opened.
export function VerifyEmailPage() {
  return (
    <AsyncBoundary>
      <VerifyEmailRoute />
    </AsyncBoundary>
  );
}
