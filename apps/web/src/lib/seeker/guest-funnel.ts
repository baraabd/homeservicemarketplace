import {
  GUEST_FUNNEL_STEPS,
  type GuestFunnelStep,
  type GuestFunnelEvent,
} from '@homeservicemarketplace/contracts';
import { getChoice } from '../tracking/consent';
import { API_BASE_URL } from '../api';

/** Best-effort counts only. Avoid the authenticated client, cookies, navigation
 * paths, identifiers and retries. Analytics cannot delay a request or login. */
export function trackGuestStep(step: GuestFunnelStep): void {
  if (!getChoice().analytics) return;
  if (GUEST_FUNNEL_STEPS.includes(step)) void send({ step });
}

async function send(event: GuestFunnelEvent): Promise<void> {
  try {
    await fetch(`${API_BASE_URL.replace(/\/$/, '')}/v1/guest-funnel`, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Offline, blocked, or timed out. Never queue data or retry an event.
  }
}
