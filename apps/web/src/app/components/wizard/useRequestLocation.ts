import { useEffect, useRef, useState } from 'react';
import { locate, supportsLocation } from '@/runtime/location';
import { reverseGeocode } from '../../../lib/reverse-geocode';
import type { DraftForm } from '../../features/guest-request/draft';

type Location = Pick<DraftForm, 'address' | 'capturedCoords' | 'geocoded'>;
type Pin = NonNullable<Location['capturedCoords']>;
type Status = 'idle' | 'pending' | 'resolving' | 'manual' | 'denied' | 'unsupported' | 'failed';
const empty: Location = { address: '', capturedCoords: null, geocoded: null };
const GPS_TIMEOUT = 10_000;
const ADDRESS_TIMEOUT = 8_000;

export function useRequestLocation(
  initial: Location | undefined,
  open: boolean,
  defaultText: string,
) {
  const [selection, setLocation] = useState<Location | null>(() =>
    initial
      ? {
          address: initial.address,
          capturedCoords: initial.capturedCoords,
          geocoded: initial.geocoded,
        }
      : null,
  );
  const [status, setStatus] = useState<Status>('idle');
  const [centerRequestId, setCenterRequestId] = useState(0);
  const current = useRef<AbortController | null>(null);

  // Adopt a saved address only until the first explicit change. A late
  // profile response must not refill an address the customer cleared.
  const location = selection ?? { ...empty, address: defaultText };
  useEffect(() => () => current.current?.abort(), [open]);

  // A browser permission prompt need not obey getCurrentPosition's timeout.
  // Bound both stages and ignore callbacks from a previous pin or closed sheet.
  function begin(stage: 'pending' | 'resolving') {
    current.current?.abort();
    const operation = new AbortController();
    current.current = operation;
    setStatus(stage);
    const timer = window.setTimeout(
      () => {
        operation.abort();
        setStatus(stage === 'pending' ? 'failed' : 'manual');
      },
      stage === 'pending' ? GPS_TIMEOUT : ADDRESS_TIMEOUT,
    );
    operation.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
    return operation;
  }

  async function selectPin(pin: Pin) {
    const lookup = begin('resolving');
    // A previous address, even the saved default, never belongs to a new pin
    // until the lookup resolves or the customer supplies their own address.
    setLocation({ ...empty, capturedCoords: pin });
    const result = await reverseGeocode(pin.lat, pin.lng, lookup.signal);
    if (lookup.signal.aborted) return;
    lookup.abort();
    if (result.status !== 'ok') {
      // The service's fallback is a coordinate pair, not a city or street.
      setStatus('manual');
      return;
    }
    setLocation({
      address: result.formattedAddress,
      capturedCoords: pin,
      geocoded: result.city ? { city: result.city, country: result.country } : null,
    });
    setStatus('idle');
  }

  function requestLocation() {
    const gps = begin('pending');
    function fail(reason: 'failed' | 'denied' | 'unsupported') {
      if (gps.signal.aborted) return;
      gps.abort();
      setStatus(reason);
    }
    try {
      if (!supportsLocation()) return fail('unsupported');
      locate(
        ({ coords: { latitude: lat, longitude: lng } }) => {
          if (gps.signal.aborted) return;
          if (
            !Number.isFinite(lat) ||
            Math.abs(lat) > 90 ||
            !Number.isFinite(lng) ||
            Math.abs(lng) > 180
          )
            return fail('failed');
          setCenterRequestId((id) => id + 1);
          void selectPin({ lat, lng });
        },
        ({ code }) => fail(code === 1 ? 'denied' : 'failed'),
        { enableHighAccuracy: true, timeout: GPS_TIMEOUT, maximumAge: 0 },
      );
    } catch {
      fail('failed');
    }
  }

  function changeAddress(address: string) {
    current.current?.abort();
    setStatus('idle');
    setLocation({
      ...location,
      address,
      geocoded:
        location.geocoded && address.toLowerCase().includes(location.geocoded.city.toLowerCase())
          ? location.geocoded
          : null,
    });
  }

  function reset() {
    current.current?.abort();
    setLocation(null);
    setStatus('idle');
    setCenterRequestId(0);
  }

  return {
    ...location,
    status,
    busy: status === 'pending' || status === 'resolving',
    centerRequestId,
    selectPin,
    requestLocation,
    changeAddress,
    reset,
  };
}
