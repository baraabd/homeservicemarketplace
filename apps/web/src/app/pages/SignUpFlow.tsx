import { progress } from '../../lib/tracking/registration';
import type { ComponentProps } from 'react';
import { useNavigate } from 'react-router';
import { resolvePostAuthDestination, type AuthExperience } from '../../lib/auth-experience';
import { useAuth } from '../../lib/auth-provider';
import { getIntendedApp } from '../../lib/intended-app';
import { SignUpScreen } from '../components/auth/SignUpScreen';

type SignUpFlowProps = Pick<
  ComponentProps<typeof SignUpScreen>,
  'channel' | 'configuration' | 'whatsappAvailable' | 'initialPhoneNumber'
> & {
  checkout?: { onBack: () => void; onVerify: (id: string, code: string) => Promise<void> };
  experience: AuthExperience;
  returnTo: string | null;
};

export default function SignUpFlow({ checkout, returnTo, experience, ...form }: SignUpFlowProps) {
  const navigate = useNavigate();
  const { register: doRegister, verifyOtp, resendOtp, user } = useAuth();
  const channelChoice =
    form.configuration.status === 'ready' ? form.configuration.choice : undefined;
  return (
    <SignUpScreen
      {...form}
      experience={experience}
      onBack={
        checkout?.onBack ??
        (() => navigate('/login', { state: { app: experience.id, returnTo, channelChoice } }))
      }
      onCredentialsSubmit={async (data) => {
        const [firstName, ...rest] = data.name.trim().split(/\s+/u);
        const lastName = rest.join(' ') || firstName;
        const challenge = await doRegister({
          ...(data.phoneNumber !== undefined
            ? { phoneNumber: data.phoneNumber }
            : { email: data.email }),
          firstName,
          lastName,
          legalAcceptance: data.legalAcceptance,
        });
        if (checkout) void progress('customer', 'preferences_set');
        return challenge;
      }}
      onOtpVerify={async (challengeId: string, code: string) => {
        if (checkout) return checkout.onVerify(challengeId, code);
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
  );
}
