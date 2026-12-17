import type { TechnicalApplication } from '../technical-monitor';

export type RealtimeDomain = 'jobs' | 'notifications' | 'chat' | 'capabilities';
export type RealtimeMode = 'events' | 'hybrid' | 'polling';
export interface RealtimeDomainRule {
  mode: RealtimeMode;
  intervalSeconds: number;
}

/** Runtime scheduling only. Cannot grant access, lengthen tokens or enable transports. */
export interface RealtimePolicy {
  version: number;
  jobs: RealtimeDomainRule;
  notifications: RealtimeDomainRule;
  chat: RealtimeDomainRule;
  capabilities: { events: boolean; intervalSeconds: number };
  session: { proactive: boolean; leadSeconds: number; verifySeconds: number };
  resync: { mode: 'affected' | 'all'; debounceMs: number };
  offline: { initialSeconds: number; maxSeconds: number; retrySeconds: number };
  background: { mode: 'pause' | 'essential'; resumeDelayMs: number };
}

export const DEFAULT_REALTIME_POLICY: RealtimePolicy = {
  version: 0,
  jobs: { mode: 'events', intervalSeconds: 120 },
  notifications: { mode: 'events', intervalSeconds: 120 },
  chat: { mode: 'events', intervalSeconds: 15 },
  capabilities: { events: true, intervalSeconds: 30 },
  session: { proactive: true, leadSeconds: 60, verifySeconds: 120 },
  resync: { mode: 'affected', debounceMs: 100 },
  offline: { initialSeconds: 10, maxSeconds: 120, retrySeconds: 2 },
  background: { mode: 'pause', resumeDelayMs: 100 },
};

export const REALTIME_POLICY_LIMITS = {
  jobs: [10, 900],
  notifications: [10, 900],
  chat: [4, 25],
  capabilities: [15, 90],
  leadSeconds: [15, 120],
  verifySeconds: [30, 180],
  debounceMs: [50, 3000],
  initialSeconds: [5, 60],
  maxSeconds: [15, 300],
  retrySeconds: [1, 15],
  resumeDelayMs: [0, 5000],
} as const;

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.prototype.hasOwnProperty.call(value, field))
  );
}

function integer(value: unknown, [min, max]: readonly [number, number]) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function domain(value: unknown, bounds: readonly [number, number]) {
  return (
    exact(value, ['mode', 'intervalSeconds']) &&
    (value.mode === 'events' || value.mode === 'hybrid' || value.mode === 'polling') &&
    integer(value.intervalSeconds, bounds)
  );
}

export function isRealtimePolicy(value: unknown): value is RealtimePolicy {
  if (!exact(value, Object.keys(DEFAULT_REALTIME_POLICY))) return false;
  const { version, jobs, notifications, chat, capabilities, session, resync, offline, background } =
    value;
  const bounds = REALTIME_POLICY_LIMITS;
  return (
    integer(version, [0, 2147483647]) &&
    domain(jobs, bounds.jobs) &&
    domain(notifications, bounds.notifications) &&
    domain(chat, bounds.chat) &&
    exact(capabilities, ['events', 'intervalSeconds']) &&
    typeof capabilities.events === 'boolean' &&
    integer(capabilities.intervalSeconds, bounds.capabilities) &&
    exact(session, ['proactive', 'leadSeconds', 'verifySeconds']) &&
    typeof session.proactive === 'boolean' &&
    integer(session.leadSeconds, bounds.leadSeconds) &&
    integer(session.verifySeconds, bounds.verifySeconds) &&
    exact(resync, ['mode', 'debounceMs']) &&
    (resync.mode === 'affected' || resync.mode === 'all') &&
    integer(resync.debounceMs, bounds.debounceMs) &&
    exact(offline, ['initialSeconds', 'maxSeconds', 'retrySeconds']) &&
    integer(offline.initialSeconds, bounds.initialSeconds) &&
    integer(offline.maxSeconds, bounds.maxSeconds) &&
    Number(offline.maxSeconds) >= Number(offline.initialSeconds) &&
    integer(offline.retrySeconds, bounds.retrySeconds) &&
    exact(background, ['mode', 'resumeDelayMs']) &&
    (background.mode === 'pause' || background.mode === 'essential') &&
    integer(background.resumeDelayMs, bounds.resumeDelayMs)
  );
}

export interface RealtimeMetrics {
  status: 'ready' | 'disabled' | 'unavailable';
  sampledAt: string;
  scope: 'cluster' | 'instance';
  instances: number;
  windowSeconds: number;
  applications: Record<
    TechnicalApplication,
    {
      active: number;
      disconnects: number;
      reconnectAttempts: number;
      httpRequests: number;
    }
  >;
}

export interface RealtimeMonitorSnapshot {
  policy: RealtimePolicy;
  metrics: RealtimeMetrics;
  history: Array<{
    version: number;
    changedAt: string;
    changedBy: string | null;
    reason: string | null;
  }>;
}

/** Opaque change markers for one authorized account, never domain content. */
export type RealtimeRevisions = Record<RealtimeDomain | 'epoch', string>;
export interface RealtimeRuntime {
  policy: RealtimePolicy;
  revisions: RealtimeRevisions | null;
}
