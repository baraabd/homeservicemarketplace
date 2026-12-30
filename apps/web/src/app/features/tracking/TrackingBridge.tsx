import { Suspense, lazy, useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { getChoice, observeChoice } from '../../../lib/tracking/consent';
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

export function TrackingBridge({ account }: { account?: string }) {
  const choice = useSyncExternalStore(observeChoice, getChoice);
  const { pathname, key } = useLocation();
  const previous = useRef(account);
  const enabled = choice.analytics;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let cleanup: (() => void) | undefined;
    void import('../../../lib/tracking/transport')
      .then(({ resetJourney }) => {
        if (!active) return;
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
        cleanup = () => {
          unsubscribe();
          window.removeEventListener('storage', onStorage);
          window.removeEventListener('auth:credentials-reset', clear);
          window.removeEventListener('auth:session-expired', clear);
        };
      })
      .catch(() => undefined);
    return () => {
      active = false;
      cleanup?.();
    };
  }, [choice, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const prior = previous.current;
    previous.current = account;
    const role = surface(pathname);
    let active = true;
    void import('../../../lib/tracking/transport')
      .then(({ identify, resetJourney }) => {
        if (!active) return;
        if (prior && prior !== account) resetJourney(false);
        if (account && role) void identify(role);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [account, choice, enabled, pathname]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let cleanup: (() => void) | undefined;
    void import('../../../lib/tracking/engagement')
      .then(({ observePage }) => {
        const role = surface(pathname);
        if (active && role) cleanup = observePage(role);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      cleanup?.();
    };
  }, [key, pathname, choice, enabled]);
  return enabled ? (
    <Suspense fallback={null}>
      <ExitSurvey />
    </Suspense>
  ) : null;
}
