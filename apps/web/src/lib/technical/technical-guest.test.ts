import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  recordLocalLogout,
  recordSessionEnded,
  recordVerifiedLogin,
} from '../auth-session-boundary';
import {
  bindAuthApplication,
  captureTechnicalRenderFailure,
  captureTechnicalTransportFailure,
} from './technical-events';
import { watchClientAction } from './technical-handled';
import { attachGuestMonitoring } from './technical-guest';
import { sendStartupSignal } from './technical-startup';

describe('pre-session browser reporting', () => {
  const post = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  let detach: () => void;
  let unbind: () => void;
  const authNetwork = (url = '/v1/auth/login?token=private') =>
    captureTechnicalTransportFailure({ url, hasResponse: false, cancelled: false });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_API_URL', 'https://api.example.invalid');
    vi.stubGlobal('fetch', post.mockClear());
    window.history.replaceState(null, '', '/login?token=private#secret');
    unbind = bindAuthApplication('provider');
    detach = attachGuestMonitoring();
  });
  afterEach(() => {
    detach();
    unbind();
    window.history.replaceState(null, '', '/');
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends only closed labels, without credentials, referrer, payload, URL or rejection details', () => {
    for (let i = 0; i < 10; i++) {
      authNetwork();
      captureTechnicalRenderFailure(new Error('private data'));
    }
    vi.advanceTimersToNextFrame();
    expect(post).toHaveBeenCalledTimes(2);
    for (const [url, options] of post.mock.calls) {
      expect(url.href).toBe('https://api.example.invalid/v1/technical/incidents/startup');
      expect(options).toMatchObject({
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
    }
    expect(post.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { signal: 'AUTH_NETWORK', application: 'PROVIDER' },
      { signal: 'GUEST_RUNTIME', application: 'PROVIDER' },
    ]);
  });

  it('covers sign-up consent transport and caught application errors using only the guest classifications', () => {
    window.history.replaceState(null, '', '/signup');
    authNetwork('/v1/legal/documents');
    watchClientAction('query_load')(new Error('private data'));
    vi.advanceTimersToNextFrame();
    expect(post.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { signal: 'AUTH_NETWORK', application: 'PROVIDER' },
      { signal: 'GUEST_RUNTIME', application: 'PROVIDER' },
    ]);
  });

  it('observes only session bootstrap failures on protected deep links, excluding API responses and cancellations', () => {
    window.history.replaceState(null, '', '/admin/users/private');
    authNetwork();
    captureTechnicalRenderFailure(new Error('private data'));
    captureTechnicalTransportFailure({
      url: '/v1/auth/session',
      hasResponse: true,
      cancelled: false,
    });
    captureTechnicalTransportFailure({
      url: '/v1/auth/session',
      hasResponse: false,
      cancelled: true,
    });
    vi.advanceTimersToNextFrame();
    expect(post).not.toHaveBeenCalled();
    authNetwork('/v1/auth/session');
    vi.advanceTimersToNextFrame();
    expect(post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
      signal: 'AUTH_NETWORK',
      application: 'ADMIN',
    });
  });

  it('never replays pending guest events after login, page departure or detaching', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    authNetwork();
    recordVerifiedLogin();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersToNextFrame();
    expect(post).not.toHaveBeenCalled();
    authNetwork();
    window.dispatchEvent(new Event('pagehide'));
    vi.advanceTimersToNextFrame();
    expect(post).not.toHaveBeenCalled();
    detach();
    captureTechnicalRenderFailure(new Error());
    vi.advanceTimersToNextFrame();
    expect(post).not.toHaveBeenCalled();
  });

  it('records sign-in failures again after a confirmed logout even when the guest observer stays mounted', () => {
    recordLocalLogout();
    recordSessionEnded();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    authNetwork();
    vi.advanceTimersToNextFrame();
    expect(post).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersToNextFrame();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('does not throw or retry when even the anonymous endpoint is unavailable', async () => {
    post.mockRejectedValueOnce(new Error('offline'));
    await expect(sendStartupSignal('WEB_BOOT', 'UNKNOWN')).resolves.toBeUndefined();
    vi.advanceTimersByTime(60_000);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
