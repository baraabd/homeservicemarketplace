import type { Position } from '@capacitor/geolocation';
import { nativeRuntime } from './environment';

const trackingOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 };
export function supportsLocation() {
  return nativeRuntime || !!globalThis.navigator?.geolocation;
}

export async function locationPermission() {
  if (!nativeRuntime) return (await navigator.permissions.query({ name: 'geolocation' })).state;
  const { Geolocation } = await import('@capacitor/geolocation');
  return (await Geolocation.checkPermissions()).location;
}

async function nativeLocation(precise: boolean) {
  const { Geolocation } = await import('@capacitor/geolocation');
  let status = await Geolocation.checkPermissions();
  if (status.location !== 'granted' && (precise || status.coarseLocation !== 'granted')) {
    status = await Geolocation.requestPermissions({
      permissions: [precise ? 'location' : 'coarseLocation'],
    });
  }
  if (status.location !== 'granted' && (precise || status.coarseLocation !== 'granted'))
    throw Object.assign(new Error('Location permission denied'), { code: 1 });
  return Geolocation;
}

function fromDevice(position: Position): GeolocationPosition {
  const coords = {
    ...position.coords,
    altitudeAccuracy: position.coords.altitudeAccuracy ?? null,
    toJSON: () => position.coords,
  };
  return { coords, timestamp: position.timestamp, toJSON: () => position };
}

export function locate(
  success: PositionCallback,
  failure: (error: { code: number }) => void,
  options: PositionOptions = {},
) {
  if (!nativeRuntime) return navigator.geolocation.getCurrentPosition(success, failure, options);
  // Device requests include the time waiting for the OS permission dialogue.
  let settled = false;
  const timeout = options.timeout ?? 10_000;
  const timer = setTimeout(() => {
    settled = true;
    failure({ code: 3 });
  }, timeout);
  void nativeLocation(options.enableHighAccuracy ?? true)
    .then(async (plugin) => {
      if (settled) return;
      const value = await plugin.getCurrentPosition({
        enableHighAccuracy: true,
        maximumAge: 0,
        ...options,
        timeout,
      });
      if (!settled) success(fromDevice(value));
    })
    .catch((error: unknown) => {
      const code = (error as { code?: unknown })?.code;
      if (!settled)
        failure({
          code:
            code === 1 || code === 'OS-PLUG-GLOC-0003' ? 1 : code === 'OS-PLUG-GLOC-0010' ? 3 : 2,
        });
    })
    .finally(() => clearTimeout(timer));
}

export function watchTechnicianPosition(
  onPosition: (position: GeolocationPosition) => void,
  onError: (error: Error) => void,
): () => void {
  let stopped = false;
  let release: (() => void) | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    release?.();
  };
  const failed = () => {
    if (stopped) return;
    stop();
    onError(new Error('Location tracking unavailable'));
  };
  if (nativeRuntime) {
    void nativeLocation(true)
      .then(async (plugin) => {
        if (stopped) return;
        const id = await plugin.watchPosition(
          { ...trackingOptions, minimumUpdateInterval: 5000, interval: 8000 },
          (position, error) => {
            if (stopped) return;
            if (!position || error) failed();
            else onPosition(fromDevice(position));
          },
        );
        release = () => void plugin.clearWatch({ id }).catch(() => undefined);
        if (stopped) release();
      })
      .catch(failed);
  } else {
    try {
      const gps = navigator.geolocation;
      const id = gps.watchPosition(
        (position) => {
          if (!stopped) onPosition(position);
        },
        failed,
        trackingOptions,
      );
      release = () => gps.clearWatch(id);
      if (stopped) release();
    } catch {
      failed();
    }
  }
  return stop;
}
