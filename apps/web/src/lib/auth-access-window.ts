import { authRequestScope, isLocallySignedOut } from './auth-session-boundary';

interface AccessWindow {
  scope: string;
  csrf: string;
  expiresAt: number;
  protectAt: number;
  earliestRenewal: number;
}

// Memory only. The API exposes a relative lifetime, never the HttpOnly JWT.
// Scope and CSRF fence delayed responses from a different browser login.
let current: AccessWindow | undefined;
let voiceBusy = false;
export const ACCESS_WINDOW_CHANGED = 'auth:access-window-changed';

function changed() {
  window.dispatchEvent(new Event(ACCESS_WINDOW_CHANGED));
}

export function recordAccessWindow(csrf: string | undefined, ttl: number, issued: boolean) {
  const scope = authRequestScope();
  if (!csrf || !Number.isSafeInteger(ttl) || ttl < 0 || !Number.isSafeInteger(ttl * 1000)) {
    current = undefined;
  } else {
    const now = Date.now();
    const previous = current?.scope === scope && current.csrf === csrf && !issued ? current : null;
    // A delayed session read cannot extend an existing deadline. A newly
    // issued short-lived token must not immediately renew in a tight loop.
    const expiresAt = Math.min(now + ttl * 1000, previous?.expiresAt ?? Infinity);
    current = {
      scope,
      csrf,
      expiresAt,
      protectAt: previous?.protectAt ?? expiresAt - Math.min(15, Math.ceil(ttl / 10)) * 1000,
      earliestRenewal:
        previous?.earliestRenewal ?? (issued ? now + Math.max(10_000, ttl * 500) : now),
    };
  }
  changed();
}

export function setVoiceBusy(busy: boolean) {
  if (voiceBusy === busy) return;
  voiceBusy = busy;
  changed();
}

export function accessWindow(csrf: string | undefined) {
  if (!current || current.scope !== authRequestScope() || isLocallySignedOut()) return;
  if (csrf !== current.csrf) return;
  // Cookie rotation invalidates the signed socket. Avoid interrupting a call
  // early, without ever extending the server's signed expiry.
  const callLimit = voiceBusy ? current.expiresAt - 3_000 : 0;
  return {
    expiresAt: current.expiresAt,
    protectAt: Math.max(callLimit, current.protectAt),
    earliestRenewal: Math.max(callLimit, current.earliestRenewal),
  };
}

// A peer hint is untrusted. Only a change to the actual browser cookie
// within the same login can require a handshake with the rotated session.
export function consumePeerRotation(csrf: string | undefined) {
  if (
    !csrf ||
    !current ||
    current.scope !== authRequestScope() ||
    current.csrf === csrf ||
    isLocallySignedOut()
  )
    return false;
  current = undefined;
  return true;
}
