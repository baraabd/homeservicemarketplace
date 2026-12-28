import type { TechnicianLocation, TechnicianShare } from '@homeservicemarketplace/contracts';
import { watchTechnicianPosition } from '../runtime/location';
import { api } from './api';

const REQUEST_TIMEOUT_MS = 8_000;
const MIN_UPDATE_MS = 5_000;
const POLL_MS = 8_000;
// Stop before the server discards the share if the sensor ceases to report.
const GPS_SILENCE_MS = 40_000;

type LivePoint = TechnicianLocation['point'];
type Observer = { signal: AbortSignal; fail: () => void };

/** No offline replay. Request the device permission only after explicit consent.
 * A late permission result cannot publish after navigation or a manual stop. */
export function sharePosition(
  id: string,
  { signal, fail, shared }: Observer & { shared: () => void },
) {
  const path = `/v1/provider/bookings/${encodeURIComponent(id)}/location`;
  const options = { signal, timeout: REQUEST_TIMEOUT_MS };
  let share: TechnicianShare | undefined;
  let sending = false;
  let nextUpdate = 0;
  let silence = window.setTimeout(fail, GPS_SILENCE_MS);

  async function send({ coords, timestamp }: GeolocationPosition) {
    const now = Date.now();
    if (signal.aborted || sending || now < nextUpdate || now - timestamp > 15_000) return;
    sending = true;
    nextUpdate = now + MIN_UPDATE_MS;
    try {
      if (!share) {
        const { data } = await api.post<TechnicianShare>(path + '/start', {}, options);
        if (signal.aborted) return;
        share = data;
      }
      await api.post(
        path,
        {
          shareId: share.shareId,
          lat: coords.latitude,
          lng: coords.longitude,
          accuracyMeters: coords.accuracy,
        },
        options,
      );
      if (signal.aborted) return;
      window.clearTimeout(silence);
      silence = window.setTimeout(fail, GPS_SILENCE_MS);
      shared();
    } catch {
      if (!signal.aborted) fail();
    } finally {
      sending = false;
    }
  }

  const unwatch = watchTechnicianPosition((position) => void send(position), fail);
  const cleanup = () => {
    unwatch();
    window.clearTimeout(silence);
    // App suspension may prevent delivery. The server independently expires
    // the last point and rejects writes for a stopped or expired share.
    if (share)
      void api.post(path + '/stop', share, { timeout: REQUEST_TIMEOUT_MS }).catch(() => {});
  };
  if (signal.aborted) cleanup();
  else signal.addEventListener('abort', cleanup, { once: true });
}

/** Keep coordinates out of query caches and discard even the visible pin at
 * the server deadline. At most one read can be in flight per open map. */
export function observePosition(
  id: string,
  { signal, fail, show }: Observer & { show: (point: LivePoint) => void },
) {
  const path = `/v1/me/bookings/${encodeURIComponent(id)}/location`;
  let next: number | undefined;
  let expiry: number | undefined;

  async function read() {
    const started = performance.now();
    try {
      const { data } = await api.get<TechnicianLocation>(path, {
        signal,
        timeout: REQUEST_TIMEOUT_MS,
      });
      if (signal.aborted) return;
      window.clearTimeout(expiry);
      const remaining = data.remainingMs - (performance.now() - started);
      if (data.point && remaining > 0) {
        show(data.point);
        expiry = window.setTimeout(() => show(null), remaining);
      } else {
        show(null);
      }
      next = window.setTimeout(read, POLL_MS);
    } catch {
      if (!signal.aborted) fail();
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      window.clearTimeout(next);
      window.clearTimeout(expiry);
    },
    { once: true },
  );
  void read();
}
