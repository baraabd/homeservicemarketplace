import { useSyncExternalStore } from 'react';

// This display preference never changes the approved work area or feed query.
export const JOB_CLUSTER_RADII_KM = [0.25, 0.5, 1, 2, 5] as const;
const DEFAULT_RADIUS_KM = 1;
const CHANGE_EVENT = 'hsm:job-cluster-radius';
const memoryOnly = new Map<string, number>();

function readRadius(key: string | null) {
  if (!key) return DEFAULT_RADIUS_KM;
  const temporary = memoryOnly.get(key);
  if (temporary !== undefined) return temporary;
  try {
    const saved = window.localStorage.getItem(key);
    return JOB_CLUSTER_RADII_KM.find((km) => String(km) === saved) ?? DEFAULT_RADIUS_KM;
  } catch {
    return DEFAULT_RADIUS_KM;
  }
}

function subscribe(onChange: () => void) {
  // Native storage events reach other tabs only.
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useJobClusterRadius(providerId: string | undefined) {
  const key = providerId ? `hsm.provider.job-cluster-km.v1.${providerId}` : null;
  const radiusKm = useSyncExternalStore(
    subscribe,
    () => readRadius(key),
    () => DEFAULT_RADIUS_KM,
  );

  function setRadiusKm(next: number) {
    if (!key || !JOB_CLUSTER_RADII_KM.some((km) => km === next)) return;
    try {
      window.localStorage.setItem(key, String(next));
      memoryOnly.delete(key);
    } catch {
      // Keep settings and the map in sync for this tab even on quota denial.
      memoryOnly.set(key, next);
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }

  return { radiusKm, setRadiusKm, disabled: !key };
}
