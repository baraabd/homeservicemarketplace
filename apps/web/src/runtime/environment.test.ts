import { onlineManager } from '@tanstack/react-query';
import { it, expect, vi, afterEach } from 'vitest';
import { detectRuntime } from './environment';
import { watchTechnicianPosition } from './location';
import { isOffline, observeConnectivity, startConnectivity } from './connectivity';
import { messagePayload } from '../lib/chat/payload';

afterEach(() => vi.unstubAllGlobals());
it('uses launch context regardless of browser device identity', () => {
  expect(detectRuntime()).toBe('web');
  expect(detectRuntime({ getPlatform: () => 'ios', isNativePlatform: () => false })).toBe('web');
  for (const [name, env] of [
    ['ios', 'mobile-ios'],
    ['android', 'mobile-android'],
    ['custom', 'native'],
  ])
    expect(detectRuntime({ getPlatform: () => name, isNativePlatform: () => true })).toBe(env);
});
it('stops a browser watch exactly once and ignores callbacks after cleanup', () => {
  const watchPosition = vi.fn().mockReturnValue(7);
  const clearWatch = vi.fn();
  vi.stubGlobal('navigator', { geolocation: { watchPosition, clearWatch } });
  const report = vi.fn();
  const stop = watchTechnicianPosition(report, vi.fn());
  expect(watchPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
  stop();
  stop();
  watchPosition.mock.calls[0][0]({ coords: {} });
  expect(report).not.toHaveBeenCalled();
  expect(clearWatch).toHaveBeenCalledExactlyOnceWith(7);
});
it('observes an offline startup and removes handlers on shutdown', () => {
  vi.stubGlobal('navigator', { onLine: false });
  const callback = vi.fn();
  const unsubscribe = observeConnectivity(callback);
  const stop = startConnectivity();
  expect(isOffline()).toBe(true);
  expect(onlineManager.isOnline()).toBe(false);
  window.dispatchEvent(new Event('online'));
  expect(isOffline()).toBe(false);
  expect(onlineManager.isOnline()).toBe(true);
  stop();
  window.dispatchEvent(new Event('offline'));
  expect(isOffline()).toBe(false);
  expect(callback).toHaveBeenCalledTimes(2);
  unsubscribe();
});
it('keeps JSON sends intact and includes the same logical key in multipart sends', () => {
  const draft = { body: 'Test', idempotencyKey: '1234567890123456' };
  expect(messagePayload(draft)).toBe(draft);
  const payload = messagePayload({
    ...draft,
    photo: new File(['test'], 'private.jpg'),
  }) as FormData;
  expect(payload.get('idempotencyKey')).toBe(draft.idempotencyKey);
  expect(payload.get('body')).toBe(draft.body);
  expect((payload.get('photo') as File).name).toBe('photo');
});
