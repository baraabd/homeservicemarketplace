import { act, cleanup, renderHook } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { setVoiceBusy } from './auth-access-window';
import { recordLocalLogout, recordVerifiedLogin } from './auth-session-boundary';
import { useSessionRenewal } from './use-session-renewal';
import { applyRealtimePolicy, getRealtimePolicy, resetRealtimePolicy } from './realtime/policy';

function configure(proactive: boolean, leadSeconds: number, mode: 'pause' | 'essential' = 'pause') {
  const policy = getRealtimePolicy();
  act(() => {
    expect(
      applyRealtimePolicy({
        ...policy,
        version: policy.version + 1,
        session: { ...policy.session, proactive, leadSeconds },
        background: { ...policy.background, mode },
      }),
    ).toBe(true);
  });
}

const session = '/v1/auth/session';
const refresh = '/v1/auth/refresh';
const renewed = vi.fn();
const refused = vi.fn();
const postMessage = vi.fn();
let mock: MockAdapter;
let hidden = false;
let online = true;
let receive: ((message: { data: string }) => void) | null;
const csrf = (value: string) => {
  document.cookie = 'hsm_csrf=' + value + '; Path=/';
};
const headers = (ttl: number) => ({ 'x-access-ttl-seconds': String(ttl) });
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const start = () => renderHook(() => useSessionRenewal('user'));

async function bootstrap(ttl = 600) {
  mock.onGet(session).reply(200, { id: 'user' }, headers(ttl));
  await api.get(session);
}

beforeEach(() => {
  vi.useFakeTimers();
  recordVerifiedLogin();
  csrf('session-a');
  online = true;
  hidden = false;
  receive = null;
  resetRealtimePolicy();
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage = postMessage;
      set onmessage(value: typeof receive) {
        receive = value;
      }
      close() {
        receive = null;
      }
    },
  );
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    hidden ? 'hidden' : 'visible',
  );
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  window.addEventListener('auth:session-renewed', renewed);
  window.addEventListener('auth:session-expired', refused);
  mock = new MockAdapter(api);
  mock.onPost(refresh).reply(() => {
    csrf('rotated-' + mock.history.post.length);
    return [200, { tokens: null }, headers(600)];
  });
});

afterEach(() => {
  cleanup();
  setVoiceBusy(false);
  window.removeEventListener('auth:session-renewed', renewed);
  window.removeEventListener('auth:session-expired', refused);
  mock.restore();
  localStorage.clear();
  csrf('');
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('proactive HttpOnly session renewal', () => {
  it('uses the server lifetime, starts one new deadline after rotation and sends no identity in peer hints', async () => {
    await bootstrap();
    start();
    await tick(539_999);
    expect(mock.history.post).toHaveLength(0);
    await tick(1);
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.post[0]!.headers?.['X-CSRF-Token']).toBe('session-a');
    expect(renewed).toHaveBeenCalledOnce();
    expect(postMessage.mock.calls).toEqual([['rotated']]);
    await tick(540_000);
    expect(mock.history.post).toHaveLength(2);
    expect(mock.history.post[1]!.headers?.['X-CSRF-Token']).toBe('rotated-1');
    expect(mock.history.get).toHaveLength(1);
  });

  it('reschedules a live policy change and preserves the actual expiry across later session reads', async () => {
    await bootstrap();
    configure(false, 60);
    start();
    await tick(541_000);
    expect(mock.history.post).toHaveLength(0);
    await bootstrap(60);
    configure(true, 20);
    await tick(38_999);
    expect(mock.history.post).toHaveLength(0);
    await tick(1);
    expect(mock.history.post).toHaveLength(1);
  });

  it('pauses timers offline and in the background, then allows essential-only renewal', async () => {
    await bootstrap();
    start();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await tick(550_000);
    expect(mock.history.post).toHaveLength(0);
    online = false;
    configure(true, 60, 'essential');
    await tick(1_000);
    expect(mock.history.post).toHaveLength(0);
    online = true;
    window.dispatchEvent(new Event('online'));
    await tick(1);
    expect(mock.history.post).toHaveLength(1);
  });

  it('postpones a rotation during voice, then renews immediately when the call finishes', async () => {
    await bootstrap();
    start();
    setVoiceBusy(true);
    await tick(590_000);
    mock.onGet('/v1/me/bookings').reply(200, []);
    await api.get('/v1/me/bookings');
    expect(mock.history.post).toHaveLength(0);
    setVoiceBusy(false);
    await tick(1);
    expect(mock.history.post).toHaveLength(1);
  });

  it('never extends the access deadline for an ongoing call', async () => {
    await bootstrap();
    start();
    setVoiceBusy(true);
    await tick(597_000);
    expect(mock.history.post).toHaveLength(1);
  });

  it('ignores forged peer messages, then rebinds once without rotating a sibling’s new cookies', async () => {
    await bootstrap();
    start();
    receive?.({ data: 'rotated' });
    expect(renewed).not.toHaveBeenCalled();
    csrf('another-rotation');
    receive?.({ data: 'rotated' });
    receive?.({ data: 'rotated' });
    await tick(600_000);
    expect(renewed).toHaveBeenCalledOnce();
    expect(postMessage).not.toHaveBeenCalled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('shares one rotation with a concurrent 401 and replays its protected request once', async () => {
    await bootstrap(60);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock.onPost(refresh).reply(async () => {
      await gate;
      csrf('new-csrf');
      return [200, { tokens: null }, headers(600)];
    });
    mock.onGet('/v1/private').replyOnce(401).onGet('/v1/private').reply(200, { ok: true });
    start();
    await tick(1);
    const pending = api.get('/v1/private');
    await tick(1);
    expect(mock.history.post).toHaveLength(1);
    release();
    await expect(pending).resolves.toMatchObject({ data: { ok: true } });
    expect(mock.history.post).toHaveLength(1);
    expect(renewed).toHaveBeenCalledOnce();
  });

  it('does not rotate after the policy was disabled while waiting for the cookie lock', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const request = vi.fn((_name: string, _options: unknown, run: () => void) => gate.then(run));
    vi.stubGlobal('navigator', { onLine: true, locks: { request } });
    await bootstrap(60);
    start();
    await tick(1);
    expect(request).toHaveBeenCalledOnce();
    configure(false, 60);
    release();
    await tick(1);
    expect(mock.history.post).toHaveLength(0);
    expect(renewed).not.toHaveBeenCalled();
  });

  it('cancels a late renewal result from the previously signed-in account', async () => {
    await bootstrap(60);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock.onPost(refresh).reply(async () => {
      await gate;
      return [200, { tokens: null }, headers(600)];
    });
    start();
    await tick(1);
    expect(mock.history.post).toHaveLength(1);
    recordLocalLogout();
    recordVerifiedLogin();
    csrf('changed-login');
    release();
    await tick(900_000);
    expect(mock.history.post).toHaveLength(1);
    expect(renewed).not.toHaveBeenCalled();
    expect(refused).not.toHaveBeenCalled();
  });

  it('backs off after an unavailable refresh without logging out', async () => {
    await bootstrap(60);
    mock.onPost(refresh).reply(503);
    start();
    await tick(4_999);
    expect(mock.history.post).toHaveLength(1);
    await tick(1);
    expect(mock.history.post).toHaveLength(2);
    expect(refused).not.toHaveBeenCalled();
    expect(renewed).not.toHaveBeenCalled();
  });

  it('routes a refused refresh through session expiry and never retries a signed-out session', async () => {
    await bootstrap(60);
    mock.onPost(refresh).reply(401);
    window.addEventListener('auth:session-expired', recordLocalLogout, { once: true });
    start();
    await tick(60_000);
    expect(mock.history.post).toHaveLength(1);
    expect(refused).toHaveBeenCalledOnce();
    expect(renewed).not.toHaveBeenCalled();
  });

  it('does not renew after logout, account replacement, or unmount', async () => {
    await bootstrap();
    const hook = start();
    recordLocalLogout();
    recordVerifiedLogin();
    await tick(600_000);
    hook.unmount();
    await bootstrap();
    start().unmount();
    await tick(600_000);
    expect(mock.history.post).toHaveLength(0);
  });

  it('does not schedule without the server lifetime and cannot tight-loop on short tokens', async () => {
    mock.onGet(session).reply(200, { id: 'user' });
    await api.get(session);
    start();
    await tick(650_000);
    expect(mock.history.post).toHaveLength(0);
    await bootstrap(1);
    mock.onPost(refresh).reply(200, { tokens: null }, headers(1));
    await tick(9_000);
    expect(mock.history.post).toHaveLength(1);
  });
});
