import { Suspense, lazy, useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { identify, resetJourney } from '../../../lib/tracking/transport';
import { observePage } from '../../../lib/tracking/engagement';
import { getChoice, observeChoice, type TrackingChoice } from '../../../lib/tracking/consent';
import { currentTechnicalApplication } from '../../../lib/technical/technical-application';
import { AUTH_BOUNDARY_KEY } from '../../../lib/auth-session-boundary';

const ExitSurvey = lazy(() => import('./ExitSurvey'));

function surface(path: string) {
  const app = currentTechnicalApplication(path);
  if (app === 'ADMIN' || app === 'TECHNICAL') return null;
  if (app === 'PROVIDER' || path === '/explore/pro') return 'provider';
  if (app === 'SEEKER' || path.startsWith('/explore')) return 'customer';
  return 'visitor';
}

export default function TrackingBridge({
  account,
  choice,
}: {
  account?: string;
  choice: TrackingChoice;
}): React.ReactElement | null {
  const { pathname, key } = useLocation();
  const previous = useRef(account);

  useEffect(() => {
    const onConsent = () => {
      const next = getChoice();
      if (
        !next.analytics ||
        next.marketing !== choice.marketing ||
        next.recovery !== choice.recovery
      )
        resetJourney(true);
    };
    const clear = () => resetJourney(false);
    const onStorage = (event: StorageEvent) => {
      if (event.key === AUTH_BOUNDARY_KEY) clear();
    };
    const unsubscribe = observeChoice(onConsent);
    window.addEventListener('storage', onStorage);
    window.addEventListener('auth:credentials-reset', clear);
    window.addEventListener('auth:session-expired', clear);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('auth:credentials-reset', clear);
      window.removeEventListener('auth:session-expired', clear);
    };
  }, [choice]);

  useEffect(() => {
    const prior = previous.current;
    previous.current = account;
    const role = surface(pathname);
    if (prior && prior !== account) resetJourney(false);
    if (account && role) void identify(role);
    if (role) return observePage(role);
  }, [account, choice, key, pathname]);
  return (
    <Suspense fallback={null}>
      <ExitSurvey />
    </Suspense>
  );
}
