import { useEffect } from 'react';
import { ACCESS_WINDOW_CHANGED, accessWindow, consumePeerRotation } from './auth-access-window';
import { authRequestScope, isLocallySignedOut } from './auth-session-boundary';
import { getCsrfToken, renewAccess } from './api';
import { useRealtimePolicy } from './realtime/policy';

/** One deadline, no polling. Never send a credential, user ID or session
 * identifier to other tabs. Each tab validates its own cookies. */
export function useSessionRenewal(userId: string | undefined) {
  const {
    session: { proactive, leadSeconds },
    background: { mode },
  } = useRealtimePolicy();

  useEffect(() => {
    if (!userId) return;
    const scope = authRequestScope();
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let channel: BroadcastChannel | undefined;
    let inFlight = false;
    let failures = 0;
    let retryAfter = 0;
    const current = () => active && scope === authRequestScope() && !isLocallySignedOut();

    const allowed = () =>
      current() &&
      navigator.onLine !== false &&
      (document.visibilityState !== 'hidden' || mode === 'essential');

    function schedule() {
      clearTimeout(timer);
      if (!allowed() || inFlight) return;
      const csrf = getCsrfToken();
      if (consumePeerRotation(csrf)) {
        window.dispatchEvent(new Event('auth:session-renewed'));
        return;
      }
      const deadline = accessWindow(csrf);
      if (!deadline || !proactive) return;
      const due = Math.max(
        retryAfter,
        deadline.earliestRenewal,
        deadline.expiresAt - leadSeconds * 1000,
      );
      const delay = Math.min(2_147_483_647, Math.max(0, due - Date.now()));
      timer = setTimeout(async () => {
        if (!allowed()) return;
        if (Date.now() < due) return schedule();
        inFlight = true;
        try {
          await renewAccess(() => {
            const next = accessWindow(getCsrfToken());
            return allowed() && !!next && Date.now() >= next.earliestRenewal;
          });
          failures = 0;
          // Even a malformed success with no new deadline cannot busy-loop.
          retryAfter = Date.now() + 10_000;
        } catch {
          // A refused session is purged by the shared interceptor. Network
          // failures back off instead of forcing logout or a zero-delay loop.
          retryAfter = Date.now() + Math.min(60_000, 5_000 * 2 ** Math.min(failures++, 4));
        } finally {
          inFlight = false;
          schedule();
        }
      }, delay);
    }

    try {
      channel = new BroadcastChannel('hsm:auth:rotation:v1');
      channel.onmessage = ({ data }) => {
        if (data === 'rotated') schedule();
      };
    } catch {
      // The Web Lock and CSRF check still serialize cooperative tabs.
    }
    const notify = () => {
      // A consumed peer hint clears this tab's deadline. Never echo it.
      if (current() && accessWindow(getCsrfToken())) channel?.postMessage('rotated');
    };
    window.addEventListener('auth:session-renewed', notify);
    window.addEventListener(ACCESS_WINDOW_CHANGED, schedule);
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('online', schedule);
    window.addEventListener('offline', schedule);
    window.addEventListener('pageshow', schedule);
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('auth:session-renewed', notify);
      window.removeEventListener(ACCESS_WINDOW_CHANGED, schedule);
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('online', schedule);
      window.removeEventListener('offline', schedule);
      window.removeEventListener('pageshow', schedule);
      channel?.close();
    };
  }, [userId, proactive, leadSeconds, mode]);
}
