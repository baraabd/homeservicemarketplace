/** The sole necessary preference. No session or attribution storage is touched
 * before opt-in. Signals that opt out of tracking override a saved grant. */
export interface TrackingChoice {
  analytics: boolean;
  marketing: boolean;
  recovery: boolean;
}
export const ESSENTIAL_ONLY: TrackingChoice = {
  analytics: false,
  marketing: false,
  recovery: false,
};
const KEY = 'bm.privacy.v1';
export function privacySignal() {
  return (
    typeof navigator === 'undefined' ||
    navigator.doNotTrack === '1' ||
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
  );
}

function readChoice(): TrackingChoice {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!saved || typeof saved !== 'object' || !('analytics' in saved) || saved.analytics !== true)
      return ESSENTIAL_ONLY;
    return {
      analytics: true,
      marketing: 'marketing' in saved && saved.marketing === true,
      recovery: 'recovery' in saved && saved.recovery === true,
    };
  } catch {
    return ESSENTIAL_ONLY;
  }
}

let choice: TrackingChoice | undefined;
export function getChoice(): TrackingChoice {
  if (privacySignal()) return ESSENTIAL_ONLY;
  return (choice ??= readChoice());
}

const observers = new Set<() => void>();
function notify() {
  for (const observer of observers) observer();
}
function changed(event: StorageEvent) {
  if (event.key !== KEY && event.key !== null) return;
  choice = readChoice();
  notify();
}
export function observeChoice(observer: () => void) {
  if (!observers.size) window.addEventListener('storage', changed);
  observers.add(observer);
  return () => {
    observers.delete(observer);
    if (!observers.size) window.removeEventListener('storage', changed);
  };
}

export function saveChoice(next: TrackingChoice) {
  choice = next.analytics && !privacySignal() ? { ...next } : ESSENTIAL_ONLY;
  try {
    localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    // A blocked storage API leaves consent scoped to the current document.
  }
  notify();
}

// A capability is held in memory only while the SDK has an active session.
// This module has no imports from the transport or its auth interceptors.
let capability: string | undefined;
export function exposeSession(value?: string) {
  capability = value;
}
export function sessionHeader() {
  return getChoice().analytics ? capability : undefined;
}
