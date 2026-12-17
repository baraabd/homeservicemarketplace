import { useSyncExternalStore } from 'react';
import {
  DEFAULT_REALTIME_POLICY,
  isRealtimePolicy,
  type RealtimePolicy,
} from '@homeservicemarketplace/contracts';

let policy = DEFAULT_REALTIME_POLICY;
const listeners = new Set<() => void>();

export function getRealtimePolicy() {
  return policy;
}

export function subscribeRealtimePolicy(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRealtimePolicy(): RealtimePolicy {
  return useSyncExternalStore(subscribeRealtimePolicy, getRealtimePolicy, getRealtimePolicy);
}

function publish(next: RealtimePolicy) {
  policy = next;
  for (const listener of listeners) listener();
}

// A delayed HTTP read must not undo a more recent authorized socket update.
export function applyRealtimePolicy(value: unknown): boolean {
  if (!isRealtimePolicy(value) || value.version <= policy.version) return false;
  publish(value);
  return true;
}

export function resetRealtimePolicy() {
  if (policy !== DEFAULT_REALTIME_POLICY) publish(DEFAULT_REALTIME_POLICY);
}
