import {
  TRACKING_BATCH_LIMIT,
  type TrackingClientEvent,
  type TrackingRole,
  type TrackingSessionInput,
  type TrackingSignal,
} from '@homeservicemarketplace/contracts';
import { api, postTracking } from '../api';
import { getChoice, sessionHeader } from './consent';
import { currentSession, forgetSession, touchTab } from './session';

const FLUSH_MS = 300;
const RETRY_MS = 1000;
let identified: string | undefined;
let pending: TrackingClientEvent[] = [];
let snapshot: TrackingSessionInput | undefined;
let scheduled: ReturnType<typeof setTimeout> | undefined;

function current(payload: TrackingSessionInput) {
  const consent = getChoice();
  return (
    consent.analytics &&
    consent.recovery === payload.recovery_consent &&
    consent.marketing === payload.marketing_consent &&
    sessionHeader() === payload.session_id + '.' + payload.session_token
  );
}

// Only bounded, memory-only retries. A replay uses the same identifiers, and
// cannot outlive an account change or consent withdrawal.
export async function deliver(
  route: 'events/batch' | 'leads/progress' | 'leads/feedback',
  payload: TrackingSessionInput,
) {
  if (!current(payload)) return false;
  const status = await postTracking(route, payload);
  if (status >= 200 && status < 300) return true;
  if ((status > 0 && status < 500) || !current(payload)) return false;
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  if (!current(payload)) return false;
  const retry = await postTracking(route, payload);
  return retry >= 200 && retry < 300;
}

export function flush() {
  clearTimeout(scheduled);
  scheduled = undefined;
  if (snapshot && pending.length) {
    const payload = { ...snapshot, events: pending };
    void deliver('events/batch', payload);
  }
  snapshot = undefined;
  pending = [];
}

export function resetJourney(withdraw: boolean) {
  clearTimeout(scheduled);
  scheduled = undefined;
  snapshot = undefined;
  pending = [];
  identified = undefined;
  const previous = forgetSession();
  if (previous && withdraw) void postTracking('withdraw', previous);
}

export function enqueue(
  session: TrackingSessionInput | undefined,
  signal: TrackingSignal,
  eventId?: string,
) {
  if (!session || !current(session)) return;
  if (snapshot !== session) flush();
  snapshot = session;
  const uuid = eventId ?? crypto.randomUUID();
  pending.push({
    ...signal,
    event_id: uuid,
    idempotency_key: uuid,
    schema_version: '1.0.0',
    occurred_at: new Date().toISOString(),
  });
  touchTab();
  if (pending.length >= TRACKING_BATCH_LIMIT) flush();
  else scheduled ??= setTimeout(flush, FLUSH_MS);
}

export async function identify(role: TrackingRole) {
  const session = currentSession(role);
  if (!session || identified === session.session_id) return;
  identified = session.session_id;
  flush();
  const config = { timeout: 3500, _passiveIncident: true };
  try {
    await api.post('/v1/tracking/identify', session, config);
  } catch {
    // A new route can retry, without triggering session refresh or sign-out.
    if (identified === session.session_id) identified = undefined;
  }
}
