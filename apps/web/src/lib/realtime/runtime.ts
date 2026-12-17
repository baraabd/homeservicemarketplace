import type {
  RealtimeDomain,
  RealtimeRevisions,
  RealtimeRuntime,
} from '@homeservicemarketplace/contracts';
import { api } from '../api';
import { applyRealtimePolicy, getRealtimePolicy } from './policy';

export async function readRealtimeRuntime(signal: AbortSignal) {
  const { data } = await api.get<RealtimeRuntime>('/v1/me/realtime-policy', {
    signal,
    timeout: 5000,
  });
  return data;
}

const domains: RealtimeDomain[] = ['jobs', 'notifications', 'chat', 'capabilities'];

function valid(value: RealtimeRevisions | null | undefined): value is RealtimeRevisions {
  return (
    !!value &&
    typeof value.epoch === 'string' &&
    value.epoch.length > 0 &&
    domains.every((domain) => typeof value[domain] === 'string')
  );
}

/** Bound to one authenticated mount. Advance the baseline only after the
 * associated authorized reads finish, so interrupted repairs can be retried. */
export function createRuntimeSync(load: typeof readRealtimeRuntime, isCurrent: () => boolean) {
  const controller = new AbortController();
  let baseline: RealtimeRevisions | null = null;
  let flight: Promise<RealtimeRevisions | null> | null = null;
  let checkedAt = -Infinity;
  function read() {
    if (!flight) {
      checkedAt = Date.now();
      flight = load(controller.signal)
        .then((result) => {
          if (!isCurrent() || !result) return null;
          applyRealtimePolicy(result.policy);
          return valid(result.revisions) ? result.revisions : null;
        })
        .catch(() => null)
        .finally(() => {
          flight = null;
        });
    }
    return flight;
  }

  return {
    abort: () => controller.abort(),
    // A disconnected tab cannot receive a policy push. Piggyback on occasional
    // session checks rather than scheduling an independent polling loop.
    refresh: () => {
      if (Date.now() - checkedAt >= 60_000) void read();
    },
    async prepare() {
      const current = await read();
      const prior = baseline;
      const selective =
        getRealtimePolicy().resync.mode === 'affected' &&
        valid(prior) &&
        current &&
        prior.epoch === current.epoch;
      const affected = selective
        ? new Set(domains.filter((domain) => current[domain] !== prior[domain]))
        : undefined;
      return {
        affected,
        commit: () => {
          if (isCurrent()) baseline = current;
        },
      };
    },
  };
}
