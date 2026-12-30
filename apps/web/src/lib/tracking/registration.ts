import type {
  TrackingSignal,
  TrackingReason,
  TrackingRole,
  TrackingStep,
} from '@homeservicemarketplace/contracts';
import { currentSession } from './session';
import { deliver, enqueue, flush } from './transport';
import { getChoice } from './consent';

type Role = Exclude<TrackingRole, 'visitor'>;
type ProgressStep = Exclude<TrackingStep, 'signup_completed'>;
type ErrorFields = Extract<TrackingSignal, { event_name: 'registration_error' }>['properties'];
type FrictionFields = Extract<TrackingSignal, { event_name: 'ux_friction_detected' }>['properties'];
const AUTH_BUDGET = 700;
const inProgress = new Map<string, Promise<boolean>>();
let journey: string | undefined;

export function progress(role: Role, step_name: ProgressStep, contact?: string) {
  const session = currentSession(role);
  if (!session) return Promise.resolve(false);
  flush();
  if (journey !== session.session_id) {
    journey = session.session_id;
    inProgress.clear();
  }
  const key = role + ':' + step_name;
  const existing = inProgress.get(key);
  if (existing && !contact) return existing;
  const payload = {
    ...session,
    step_name,
    idempotency_key: crypto.randomUUID(),
    ...(step_name === 'contact_entered' && contact ? { contact } : {}),
  };
  const send = deliver('leads/progress', payload);
  if (!contact) {
    inProgress.set(key, send);
    void send.then((ok) => {
      if (!ok && inProgress.get(key) === send) inProgress.delete(key);
    });
  }
  return send;
}

// The visitor explicitly continued with this contact. Never persist it in a
// browser queue. A slow collector must not block obtaining a challenge.
export async function beforeChallenge(role: Role, contact: string, previous?: Promise<boolean>) {
  if (!getChoice().analytics) return;
  await Promise.race([
    previous ?? progress(role, 'contact_entered', contact),
    new Promise((resolve) => setTimeout(resolve, AUTH_BUDGET)),
  ]);
}

export async function feedback(step_name: TrackingStep, reason?: TrackingReason) {
  const session = currentSession('provider');
  if (!session) return false;
  flush();
  const payload = { ...session, step_name, reason, idempotency_key: crypto.randomUUID() };
  return deliver('leads/feedback', payload);
}

function network() {
  const type = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection
    ?.effectiveType;
  return type && ['2g', '3g', '4g', 'slow-2g'].includes(type) ? type : undefined;
}

export function registrationError(role: Role, fields: ErrorFields, err?: unknown) {
  const session = currentSession(role);
  if (!session) return;
  const response = (
    err as { response?: { status?: number; headers?: Record<string, unknown> } } | null
  )?.response;
  const trace = response?.headers?.['x-request-id'];
  const id =
    typeof trace === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(trace)
      ? trace
      : undefined;
  const status = response?.status;
  const properties: ErrorFields = {
    ...fields,
    network_type: network(),
    trace_id: id,
    ...(status && status >= 400 && status <= 599 ? { http_status: status } : {}),
  };
  enqueue(session, { event_name: 'registration_error', event_category: 'error', properties }, id);
}

export function authFailure(role: Role, verify: boolean, err: unknown) {
  const failure = err as {
    response?: { status?: number; data?: { error?: { code?: string } } };
    code?: string;
  } | null;
  const status = failure?.response?.status;
  const code = failure?.response?.data?.error?.code;
  const timedOut = ['ETIMEDOUT', 'ECONNABORTED', 'ERR_NETWORK'].includes(failure?.code ?? '');
  if (!timedOut && !status) return;
  if (!timedOut && status && status < 500 && !code?.startsWith('AUTH_OTP_')) return;
  const error_code = timedOut
    ? 'api_timeout'
    : status && status >= 500 && !code?.startsWith('AUTH_OTP_')
      ? 'server_5xx'
      : verify
        ? 'otp_invalid_or_expired'
        : 'otp_delivery_failed';
  registrationError(
    role,
    {
      step_name: verify ? 'otp_verified' : 'otp_sent',
      error_code,
      error_category: timedOut ? 'network' : 'otp',
    },
    err,
  );
}

export function friction(properties: FrictionFields) {
  enqueue(currentSession('provider'), {
    event_name: 'ux_friction_detected',
    event_category: 'friction',
    properties,
  });
}

export function trackOnboardingFailure(step_name: TrackingStep, err: unknown) {
  const response = (err as { response?: { status?: number } } | null)?.response;
  if (!response || (response.status ?? 0) >= 500)
    registrationError(
      'provider',
      {
        step_name,
        error_code: response ? 'server_5xx' : 'api_timeout',
        error_category: response ? 'server' : 'network',
      },
      err,
    );
}
