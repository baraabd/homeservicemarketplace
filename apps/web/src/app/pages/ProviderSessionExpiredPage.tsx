import { useLocation, useNavigate } from 'react-router';
import { selectAuthReturnTo } from '../../lib/auth-return-to';
import { useLang } from '../i18n/LanguageContext';
import { OnboardingSessionExpiredScreen } from '../features/provider-onboarding-v2/components/OnboardingSessionExpiredScreen';

function isOnboardingTarget(target: string): boolean {
  const origin = 'https://hsm.invalid';
  const pathname = new URL(target, origin).pathname;
  const decodedPathname = new URL(decodeURIComponent(pathname), origin).pathname;
  const inOnboarding = (path: string) => /^\/provider\/onboarding(?:\/|$)/u.test(path);
  return inOnboarding(pathname) && inOnboarding(decodedPathname);
}

/** Public recovery remains usable after private caches and providers unmount. */
export function ProviderSessionExpiredPage() {
  const { lang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const stateTarget = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const selected = selectAuthReturnTo(
    stateTarget,
    new URLSearchParams(location.search).get('returnTo'),
  );
  const returnTo = selected && isOnboardingTarget(selected) ? selected : '/provider/onboarding';
  return (
    <OnboardingSessionExpiredScreen
      lang={lang}
      onClose={() => navigate('/select', { replace: true })}
      onSignIn={() =>
        navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`, {
          replace: true,
          state: { returnTo, app: 'provider' },
        })
      }
    />
  );
}
