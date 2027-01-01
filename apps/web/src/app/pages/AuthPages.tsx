import { lazy, useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth-provider';
import type { OtpChannel } from '../../lib/auth-channel';
import {
  clearSignupPhone,
  peekSignupPhone,
  prepareSignupPhone,
} from '../../lib/auth-phone-handoff';
import { sanitizeAuthReturnTo, selectAuthReturnTo } from '../../lib/auth-return-to';
import { getIntendedApp } from '../../lib/intended-app';
import { useAuthExperience } from '../../lib/use-auth-experience';
import { resolvePostAuthDestination } from '../../lib/auth-experience';
import { LoginScreen } from '../components/auth/AuthScreens';
import { AuthConfigurationGate } from '../components/auth/AuthConfigurationGate';
import { AUTH_CONFIG_QUERY_KEY } from '../../lib/auth-policy-query';
import { AsyncBoundary } from '../AsyncBoundary';

// Fetch channel policy in parallel with the form. Registration callbacks
// travel with the form, so ordinary login does not load them.
const SignUpFlow = lazy(() => import('./SignUpFlow'));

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
  const { login, user, verifyOtp, resendOtp } = useAuth();
  const state = location.state as {
    channelChoice?: OtpChannel;
    registered?: boolean;
    returnTo?: string;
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

  // Theme decision happens at render time — explicit state.app wins,
  // then returnTo prefix, then sessionStorage intent, then default.
  const experience = useAuthExperience({
    explicit: state?.app,
    returnTo,
  });

  return (
    <AuthConfigurationGate initialChoice={state?.channelChoice}>
      {(channel, whatsappAvailable, configuration) => (
        <LoginScreen
          configuration={configuration}
          channel={channel}
          whatsappAvailable={whatsappAvailable}
          experience={experience}
          onLogin={async (identity, selectedChannel) => {
            return login(
              selectedChannel === 'whatsapp' ? { phoneNumber: identity } : { email: identity },
            );
          }}
          onOtpVerify={async (challengeId, code, signup) => {
            await verifyOtp(challengeId, code, signup);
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
          onSignUp={(phoneNumber) => {
            // A phone may be carried only in memory. React Router history.state
            // can persist across reloads and must not hold sensitive contact.
            prepareSignupPhone(phoneNumber);
            const channelChoice = phoneNumber
              ? 'whatsapp'
              : configuration.status === 'ready'
                ? configuration.choice
                : undefined;
            navigate('/signup', { state: { app: experience.id, returnTo, channelChoice } });
          }}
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
  const location = useLocation();
  const state = location.state as {
    channelChoice?: OtpChannel;
    app?: 'seeker' | 'provider' | 'admin';
    returnTo?: string;
  } | null;

  const [signupPhone] = useState(peekSignupPhone);
  useEffect(() => clearSignupPhone(), []);
  const returnTo = sanitizeAuthReturnTo(state?.returnTo);
  const experience = useAuthExperience({ explicit: state?.app, returnTo });

  return (
    <AuthConfigurationGate initialChoice={state?.channelChoice}>
      {(channel, whatsappAvailable, configuration) => (
        <AsyncBoundary>
          <SignUpFlow
            configuration={configuration}
            channel={channel}
            whatsappAvailable={whatsappAvailable}
            experience={experience}
            initialPhoneNumber={signupPhone}
            returnTo={returnTo}
          />
        </AsyncBoundary>
      )}
    </AuthConfigurationGate>
  );
}
