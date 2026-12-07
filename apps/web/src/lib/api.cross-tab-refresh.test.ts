import { afterEach, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  document.cookie = 'hsm_csrf=; Max-Age=0; path=/';
});

it('coalesces two tabs behind the cookie lock without revoking the first tab replay', async () => {
  let tail = Promise.resolve<unknown>(undefined);
  vi.stubGlobal('navigator', {
    locks: {
      request: vi.fn((_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        const operation = tail.then(callback);
        tail = operation.catch(() => undefined);
        return operation;
      }),
    },
  });
  document.cookie = 'hsm_csrf=original-session';
  vi.resetModules();
  const { api: firstTab } = await import('./api');
  vi.resetModules();
  const { api: secondTab } = await import('./api');
  const first = new MockAdapter(firstTab);
  const second = new MockAdapter(secondTab);
  const expired = vi.fn();
  window.addEventListener('auth:session-expired', expired);
  let sessionVersion = 0;
  const rotate = () => {
    sessionVersion += 1;
    document.cookie = `hsm_csrf=rotation-${sessionVersion}`;
    return [200, {}] as [number, unknown];
  };
  let finishFirstReplay!: () => void;
  first.onGet('/v1/data').replyOnce(401);
  first.onGet('/v1/data').reply(() => {
    const dispatchedVersion = sessionVersion;
    return new Promise<[number, unknown]>((resolve) => {
      finishFirstReplay = () =>
        resolve(dispatchedVersion === sessionVersion ? [200, { owner: 'same-user' }] : [401, {}]);
    });
  });
  second.onPatch('/v1/me/request-intakes/draft-123').replyOnce(401);
  second.onPatch('/v1/me/request-intakes/draft-123').reply(200, { revision: 3 });
  first.onPost('/v1/auth/refresh').reply(rotate);
  second.onPost('/v1/auth/refresh').reply(rotate);
  try {
    const read = firstTab.get('/v1/data');
    const save = secondTab.patch('/v1/me/request-intakes/draft-123', { expectedRevision: 2 });
    await expect(save).resolves.toMatchObject({ data: { revision: 3 } });
    await vi.waitFor(() => expect(finishFirstReplay).toBeTypeOf('function'));
    finishFirstReplay();
    await expect(read).resolves.toMatchObject({ data: { owner: 'same-user' } });
    expect(first.history.post.length + second.history.post.length).toBe(1);
    expect(sessionVersion).toBe(1);
    expect(second.history.patch[1]!.headers!['X-CSRF-Token']).toBe('rotation-1');
    expect(expired).not.toHaveBeenCalled();
  } finally {
    first.restore();
    second.restore();
    window.removeEventListener('auth:session-expired', expired);
  }
});
