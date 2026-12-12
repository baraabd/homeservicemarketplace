import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { AUTH_BOUNDARY_KEY, invalidateAuthRequests } from './auth-session-boundary';

const gate = vi.hoisted(() => ({ wait: vi.fn(), dispose: vi.fn() }));
vi.mock('./document-read-gate', () => ({ createDocumentReadGate: () => gate }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let transport: MockAdapter;
beforeEach(() => {
  gate.wait.mockReset().mockReturnValue(undefined);
  localStorage.removeItem(AUTH_BOUNDARY_KEY);
  window.history.replaceState(null, '', '/home');
  document.cookie = 'hsm_csrf=synthetic-csrf; Path=/';
  transport = new MockAdapter(api);
  transport.onPost('/v1/write-barrier').reply(200, {});
});
afterEach(() => {
  transport.restore();
  window.history.replaceState(null, '', '/');
  document.cookie = 'hsm_csrf=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('document departure at the API boundary', () => {
  it('holds a new read before transport, while an authorized write still completes', async () => {
    const ready = deferred<void>();
    gate.wait.mockReturnValueOnce(ready.promise);
    transport.onGet('/v1/read').reply(200, { current: true });

    const read = api.get('/v1/read');
    // Both calls have entered the same interceptor chain; a real write is the
    // progress barrier, rather than a timer or an assumption about microtasks.
    await api.post('/v1/write-barrier', { value: 'synthetic' });
    expect(transport.history.get).toHaveLength(0);
    expect(transport.history.post).toHaveLength(1);
    expect(transport.history.post[0].headers?.['X-CSRF-Token']).toBe('synthetic-csrf');

    ready.resolve();
    await expect(read).resolves.toMatchObject({ data: { current: true } });
    expect(transport.history.get).toHaveLength(1);
  });

  it('preserves the originating application while a read waits across navigation', async () => {
    const ready = deferred<void>();
    gate.wait.mockReturnValueOnce(ready.promise);
    transport.onGet('/v1/me/request-intakes').reply(200, {});

    const read = api.get('/v1/me/request-intakes');
    await api.post('/v1/write-barrier');
    window.history.replaceState(null, '', '/admin');
    ready.resolve();
    await read;

    expect(transport.history.get).toHaveLength(1);
    expect(transport.history.get[0].headers?.['X-HSM-Application']).toBe('SEEKER');
    await api.post('/v1/write-barrier');
    expect(transport.history.post[1].headers?.['X-HSM-Application']).toBe('ADMIN');
  });

  it('keeps the original identity scope while waiting and rejects a later account', async () => {
    const ready = deferred<void>();
    gate.wait.mockReturnValueOnce(ready.promise);
    transport.onGet('/v1/private').reply(200, { private: true });

    const read = api.get('/v1/private');
    await api.post('/v1/write-barrier');
    invalidateAuthRequests();
    ready.resolve();

    await expect(read).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(transport.history.get).toHaveLength(0);
    expect(transport.history.post.map((request) => request.url)).toEqual(['/v1/write-barrier']);
  });

  it('rechecks departure if the page starts leaving again before a resumed read continues', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    gate.wait.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    transport.onGet('/v1/read').reply(200, { current: true });
    const read = api.get('/v1/read');
    try {
      await api.post('/v1/write-barrier');
      first.resolve();
      // Another departure can start synchronously from a pageshow handler,
      // before the resumed request's promise continuation gets its turn.
      await api.post('/v1/write-barrier');
      expect(transport.history.get).toHaveLength(0);
      expect(gate.wait).toHaveBeenCalledTimes(2);
    } finally {
      second.resolve();
      await read;
    }
    expect(transport.history.get).toHaveLength(1);
  });

  it('preserves the caller signal and never dispatches an aborted waiting read', async () => {
    const ready = deferred<void>();
    const caller = new AbortController();
    gate.wait.mockReturnValueOnce(ready.promise);
    transport.onGet('/v1/read').reply(200, {});

    const read = api.get('/v1/read', { signal: caller.signal });
    await api.post('/v1/write-barrier');
    expect(gate.wait).toHaveBeenCalledWith(caller.signal);
    caller.abort();
    ready.resolve();

    await expect(read).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(transport.history.get).toHaveLength(0);
  });

  it('leaves mutation dispatch, credentials and CSRF intact during departure', async () => {
    gate.wait.mockImplementation(() => new Promise(() => {}));
    transport.onAny().reply(200, {});

    await Promise.all([
      api.post('/v1/auth/refresh'),
      api.put('/v1/write', { value: 1 }),
      api.patch('/v1/write', { value: 2 }),
      api.delete('/v1/write'),
    ]);

    expect(gate.wait).not.toHaveBeenCalled();
    const writes = [
      ...transport.history.post,
      ...transport.history.put,
      ...transport.history.patch,
      ...transport.history.delete,
    ];
    expect(writes).toHaveLength(4);
    for (const request of writes) {
      expect(request.withCredentials).toBe(true);
      expect(request.headers?.['X-CSRF-Token']).toBe('synthetic-csrf');
    }
  });

  it('does not abort a read already admitted to the transport', async () => {
    const response = deferred<[number, unknown]>();
    transport.onGet('/v1/read').reply(() => response.promise);
    const read = api.get('/v1/read');
    await api.post('/v1/write-barrier');
    expect(transport.history.get).toHaveLength(1);

    gate.wait.mockImplementation(() => new Promise(() => {}));
    response.resolve([200, { completed: true }]);
    await expect(read).resolves.toMatchObject({ data: { completed: true } });
    expect(gate.wait).toHaveBeenCalledTimes(1);
  });

  it('takes the dispatch cookie snapshot after resuming and preserves one-time refresh', async () => {
    const ready = deferred<void>();
    gate.wait.mockReturnValueOnce(ready.promise);
    transport.onGet('/v1/read').replyOnce(401);
    transport.onGet('/v1/read').reply(200, { verified: true });
    transport.onPost('/v1/auth/refresh').reply(200, {});

    const read = api.get('/v1/read');
    await api.post('/v1/write-barrier');
    document.cookie = 'hsm_csrf=rotated-synthetic-csrf; Path=/';
    ready.resolve();

    await expect(read).resolves.toMatchObject({ data: { verified: true } });
    const refresh = transport.history.post.filter((request) => request.url === '/v1/auth/refresh');
    expect(refresh).toHaveLength(1);
    expect(refresh[0].headers?.['X-CSRF-Token']).toBe('rotated-synthetic-csrf');
    expect(transport.history.get).toHaveLength(2);
  });

  it('keeps real service failures observable after the gate opens', async () => {
    const ready = deferred<void>();
    gate.wait.mockReturnValueOnce(ready.promise);
    transport.onGet('/v1/read').reply(503, { error: { code: 'DEPENDENCY_UNAVAILABLE' } });
    const read = api.get('/v1/read');
    await api.post('/v1/write-barrier');
    ready.resolve();

    await expect(read).rejects.toMatchObject({ response: { status: 503 } });
    expect(transport.history.get).toHaveLength(1);
  });

  it('treats a closed or full gate as cancellation without a request or session expiry', async () => {
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    gate.wait.mockRejectedValueOnce(new axios.CanceledError('Document departure'));
    try {
      await expect(api.get('/v1/read')).rejects.toMatchObject({ code: 'ERR_CANCELED' });
      expect(transport.history.get).toHaveLength(0);
      expect(transport.history.post).toHaveLength(0);
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });
});
