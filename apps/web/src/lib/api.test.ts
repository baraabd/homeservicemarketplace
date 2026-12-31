import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { api, _NO_RETRY_PATHS } from './api';
import { invalidateAuthRequests } from './auth-session-boundary';

let mock: MockAdapter;

function setCsrfCookie(value: string) {
  // Match the server cookie's scope for writes, rotation and deletion. Happy
  // DOM keeps an omitted Path distinct from Path=/, which can otherwise leave
  // a same-name Max-Age=0 cookie visible until its clock advances.
  document.cookie = `hsm_csrf=${value}; Path=/`;
}

beforeEach(() => {
  mock = new MockAdapter(api);
  // Each refresh scenario owns its session precondition; tests modelling a
  // fresh guest override the cookie getter explicitly below.
  setCsrfCookie('synthetic-csrf');
});

afterEach(() => {
  mock.restore();
  document.cookie = 'hsm_csrf=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('transactional language', () => {
  it('uses the app language for authentication, preserving explicit overrides', async () => {
    const before = document.documentElement.lang;
    try {
      document.documentElement.lang = 'ar';
      mock.onPost('/v1/auth/login').reply(202, {});
      await api.post('/v1/auth/login', {});
      await api.post('/v1/auth/login', {}, { headers: { 'Accept-Language': 'en' } });
      expect(mock.history.post[0]!.headers!['Accept-Language']).toBe('ar');
      expect(mock.history.post[1]!.headers!['Accept-Language']).toBe('en');
    } finally {
      document.documentElement.lang = before;
    }
  });
});

describe('CSRF request interceptor', () => {
  it('sends X-CSRF-Token from hsm_csrf cookie on POST requests', async () => {
    setCsrfCookie('test-csrf-value');
    mock.onPost('/v1/test').reply(200, {});
    await api.post('/v1/test', {});
    const req = mock.history.post[0]!;
    expect(req.headers!['X-CSRF-Token']).toBe('test-csrf-value');
  });

  it('does NOT send X-CSRF-Token on GET requests', async () => {
    setCsrfCookie('test-csrf-value');
    mock.onGet('/v1/test').reply(200, {});
    await api.get('/v1/test');
    const req = mock.history.get[0]!;
    expect(req.headers!['X-CSRF-Token']).toBeUndefined();
  });
});

describe('401 refresh interceptor', () => {
  it('retries the original request exactly once after a successful refresh', async () => {
    let callCount = 0;
    mock.onGet('/v1/data').reply(() => {
      callCount++;
      if (callCount === 1) return [401, {}];
      return [200, { ok: true }];
    });
    mock.onPost('/v1/auth/refresh').reply(200, {});

    const res = await api.get('/v1/data');
    expect(res.data).toEqual({ ok: true });
    expect(callCount).toBe(2);
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/refresh')).toHaveLength(1);
  });

  it.each([..._NO_RETRY_PATHS])('does NOT refresh or retry a refusal from %s', async (path) => {
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    setCsrfCookie('synthetic-csrf');
    mock.onAny(path).reply(401, { error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    if (path !== '/v1/auth/refresh') mock.onPost('/v1/auth/refresh').reply(200, {});

    try {
      await expect(api.post(path)).rejects.toMatchObject({ response: { status: 401 } });
      // Assert each endpoint before its history is discarded, including a direct
      // refresh request: only the original call may have reached the transport.
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.post[0]!.url).toBe(path);
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('fires auth:session-expired event when refresh itself fails', async () => {
    const handler = vi.fn();
    window.addEventListener('auth:session-expired', handler);

    mock.onGet('/v1/data').reply(401);
    mock.onPost('/v1/auth/refresh').reply(401);

    await api.get('/v1/data').catch(() => {});

    // The event is dispatched asynchronously by the interceptor
    await new Promise((r) => setTimeout(r, 10));
    expect(handler).toHaveBeenCalled();
    window.removeEventListener('auth:session-expired', handler);
  });

  it('coalesces concurrent 401s behind a single refresh call', async () => {
    let refreshCount = 0;
    let aCallCount = 0;
    let bCallCount = 0;

    mock.onGet('/v1/a').reply(() => {
      aCallCount++;
      if (aCallCount === 1) return [401, {}];
      return [200, { a: true }];
    });
    mock.onGet('/v1/b').reply(() => {
      bCallCount++;
      if (bCallCount === 1) return [401, {}];
      return [200, { b: true }];
    });
    mock.onPost('/v1/auth/refresh').reply(() => {
      refreshCount++;
      return [200, {}];
    });

    const [ra, rb] = await Promise.all([api.get('/v1/a'), api.get('/v1/b')]);
    expect(ra.data).toEqual({ a: true });
    expect(rb.data).toEqual({ b: true });
    expect(refreshCount).toBe(1);
  });

  it('replays a delayed draft 401 using the already refreshed session without rotating again', async () => {
    setCsrfCookie('before-refresh');
    let resolveDraft!: (response: [number, unknown]) => void;
    const delayedDraft = new Promise<[number, unknown]>((resolve) => {
      resolveDraft = resolve;
    });
    const draftPath = '/v1/me/request-intakes/draft-123';
    const draft = { expectedRevision: 4, answers: { quantity: 2 } };
    mock.onPatch(draftPath).replyOnce(() => delayedDraft);
    mock.onPatch(draftPath).reply(200, { revision: 5 });
    mock.onGet('/v1/data').replyOnce(401);
    mock.onGet('/v1/data').reply(200, { ok: true });
    mock.onPost('/v1/auth/refresh').reply(() => {
      setCsrfCookie('after-refresh');
      return [200, {}];
    });

    const save = api.patch(draftPath, draft);
    await vi.waitFor(() => expect(mock.history.patch).toHaveLength(1));
    await api.get('/v1/data');
    resolveDraft([401, {}]);

    await expect(save).resolves.toMatchObject({ data: { revision: 5 } });
    expect(mock.history.post.filter((r) => r.url === '/v1/auth/refresh')).toHaveLength(1);
    expect(mock.history.patch).toHaveLength(2);
    expect(JSON.parse(mock.history.patch[1]!.data)).toEqual(draft);
    expect(mock.history.patch[1]!.headers!['X-CSRF-Token']).toBe('after-refresh');
  });

  it('ends the session when the protected retry is still unauthorized, without another refresh', async () => {
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    setCsrfCookie('synthetic-csrf');
    mock.onGet('/v1/data').reply(401);
    mock.onPost('/v1/auth/refresh').reply(200, {});

    try {
      await expect(api.get('/v1/data')).rejects.toMatchObject({ response: { status: 401 } });
      expect(mock.history.get).toHaveLength(2);
      expect(mock.history.post.filter((r) => r.url === '/v1/auth/refresh')).toHaveLength(1);
      expect(expired).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it.each([403, 429, 500, 503])(
    'does not expire a session when the protected retry returns %s',
    async (status) => {
      const expired = vi.fn();
      window.addEventListener('auth:session-expired', expired);
      setCsrfCookie('synthetic-csrf');
      mock.onGet('/v1/data').replyOnce(401);
      mock.onGet('/v1/data').reply(status);
      mock.onPost('/v1/auth/refresh').reply(200, {});
      try {
        await expect(api.get('/v1/data')).rejects.toMatchObject({ response: { status } });
        expect(mock.history.get).toHaveLength(2);
        expect(mock.history.post).toHaveLength(1);
        expect(expired).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('auth:session-expired', expired);
      }
    },
  );

  it('does not expire a session when the protected retry has a network failure', async () => {
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    setCsrfCookie('synthetic-csrf');
    mock.onGet('/v1/data').replyOnce(401);
    mock.onGet('/v1/data').networkError();
    mock.onPost('/v1/auth/refresh').reply(200, {});
    try {
      await expect(api.get('/v1/data')).rejects.toThrow('Network Error');
      expect(mock.history.get).toHaveLength(2);
      expect(mock.history.post).toHaveLength(1);
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('a delayed retried 401 from an earlier identity cannot expire the current session', async () => {
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    setCsrfCookie('synthetic-csrf');
    let resolve!: (response: [number, unknown]) => void;
    const retryResponse = new Promise<[number, unknown]>((done) => {
      resolve = done;
    });
    mock.onGet('/v1/data').replyOnce(401);
    mock.onGet('/v1/data').reply(() => retryResponse);
    mock.onPost('/v1/auth/refresh').reply(200, {});
    try {
      const request = api.get('/v1/data').catch((error: unknown) => error);
      await vi.waitFor(() => expect(mock.history.get).toHaveLength(2));
      invalidateAuthRequests();
      resolve([401, {}]);

      await expect(request).resolves.toMatchObject({ code: 'ERR_CANCELED' });
      expect(mock.history.post).toHaveLength(1);
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('skips /refresh entirely when no hsm_csrf cookie is present (stale-session noise reduction)', async () => {
    // Stub document.cookie to '' for this test. happy-dom's cookie store
    // doesn't always honor expiry-based deletion across reruns, so the
    // safest way to model "no prior session" is to override the getter.
    const cookieDescriptor = Object.getOwnPropertyDescriptor(document, 'cookie');
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => '',
      set: () => {
        /* no-op */
      },
    });

    const sessionExpired = vi.fn();
    window.addEventListener('auth:session-expired', sessionExpired);

    try {
      mock.onGet('/v1/auth/me').reply(401);
      mock.onPost('/v1/auth/refresh').reply(200, {}); // would succeed if hit

      await api.get('/v1/auth/me').catch(() => {});

      // The refresh endpoint must NOT have been called — there's no
      // point attempting a refresh without a CSRF token; backend would
      // 401/400 and the right outcome is the same: drop auth state +
      // route to login.
      const refreshCalls = mock.history.post.filter((r) => r.url === '/v1/auth/refresh');
      expect(refreshCalls).toHaveLength(0);
      // The session-expired event fires so the auth provider clears
      // cached user data and the route guards send the user to /login.
      expect(sessionExpired).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('auth:session-expired', sessionExpired);
      // Restore the real cookie property so subsequent tests see normal
      // happy-dom semantics.
      if (cookieDescriptor) {
        Object.defineProperty(document, 'cookie', cookieDescriptor);
      } else Reflect.deleteProperty(document, 'cookie');
    }
  });
});

describe('anonymous session discovery and refreshable access expiry', () => {
  it('resolves a fresh guest without a failed me request or a pointless refresh', async () => {
    const cookieRead = vi.spyOn(document, 'cookie', 'get').mockReturnValue('');
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    mock.onGet('/v1/auth/session').reply(200, null);
    try {
      expect((await api.get('/v1/auth/session')).data).toBeNull();
      expect(mock.history.get).toHaveLength(1);
      expect(mock.history.post).toHaveLength(0);
      expect(expired).not.toHaveBeenCalled();
    } finally {
      cookieRead.mockRestore();
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('settles an orphan CSRF marker as a guest without another request or false expiry', async () => {
    setCsrfCookie('orphan');
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    mock.onGet('/v1/auth/session').reply(200, null);
    mock.onPost('/v1/auth/refresh').reply(204);
    try {
      expect((await api.get('/v1/auth/session')).data).toBeNull();
      expect(mock.history.get).toHaveLength(1);
      expect(mock.history.post).toHaveLength(1);
      expect(JSON.parse(mock.history.post[0]!.data)).toEqual({ intent: 'restore-session' });
      expect(mock.history.post[0]!.headers!['X-CSRF-Token']).toBe('orphan');
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('does not replay a protected mutation behind an anonymous bootstrap', async () => {
    setCsrfCookie('orphan');
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    let resolveRefresh!: () => void;
    mock.onGet('/v1/auth/session').reply(200, null);
    mock.onPatch('/v1/protected').reply(401);
    mock.onPost('/v1/auth/refresh').reply(
      () =>
        new Promise<[number, unknown]>((resolve) => {
          resolveRefresh = () => resolve([204, null]);
        }),
    );
    try {
      const session = api.get('/v1/auth/session');
      await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'));
      const save = api.patch('/v1/protected', {});
      await vi.waitFor(() => expect(mock.history.patch).toHaveLength(1));
      resolveRefresh();
      await expect(save).rejects.toMatchObject({ response: { status: 401 } });
      expect((await session).data).toBeNull();
      expect(mock.history.patch).toHaveLength(1);
      expect(mock.history.post).toHaveLength(1);
      expect(expired).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it('restores a session after the browser has removed an expired access cookie', async () => {
    setCsrfCookie('still-valid-refresh-session');
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    mock.onGet('/v1/auth/session').replyOnce(200, null);
    mock.onGet('/v1/auth/session').reply(200, { id: 'restored-user' });
    mock.onPost('/v1/auth/refresh').reply(() => {
      setCsrfCookie('rotated-refresh-session');
      return [200, {}];
    });
    try {
      expect((await api.get('/v1/auth/session')).data).toEqual({ id: 'restored-user' });
      expect(mock.history.get.map((request) => request.url)).toEqual([
        '/v1/auth/session',
        '/v1/auth/session',
      ]);
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.post[0]!.headers!['X-CSRF-Token']).toBe('still-valid-refresh-session');
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });

  it.each([true, false])(
    'does not trust a successful refresh when session is still anonymous (CSRF retained: %s)',
    async (keepCsrf) => {
      setCsrfCookie('old-marker');
      const expired = vi.fn();
      window.addEventListener('auth:session-expired', expired);
      mock.onGet('/v1/auth/session').reply(200, null);
      mock.onPost('/v1/auth/refresh').reply(() => {
        if (!keepCsrf) document.cookie = 'hsm_csrf=; Max-Age=0; path=/';
        return [200, {}];
      });
      try {
        expect((await api.get('/v1/auth/session')).data).toBeNull();
        expect(mock.history.get).toHaveLength(2);
        expect(mock.history.post).toHaveLength(1);
        expect(expired).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener('auth:session-expired', expired);
      }
    },
  );

  it('keeps transport failure distinct from an anonymous or revoked session', async () => {
    setCsrfCookie('still-valid');
    const expired = vi.fn();
    window.addEventListener('auth:session-expired', expired);
    mock.onGet('/v1/auth/session').reply(200, null);
    mock.onPost('/v1/auth/refresh').reply(503);
    try {
      await expect(api.get('/v1/auth/session')).rejects.toMatchObject({
        response: { status: 503 },
      });
      expect(expired).not.toHaveBeenCalled();
      expect(mock.history.get).toHaveLength(1);
    } finally {
      window.removeEventListener('auth:session-expired', expired);
    }
  });
});

describe('provider session while completing a long application', () => {
  const review = '/v1/me/provider/onboarding/review';
  const unread = '/v1/me/notifications/unread-count';
  const refresh = '/v1/auth/refresh';

  it('rotates once before consent review and notification reads and sends consent once with fresh CSRF', async () => {
    setCsrfCookie('near-expiry');
    const order: string[] = [];
    mock.onGet('/v1/auth/session').reply(200, { id: 'provider' }, { 'x-access-ttl-seconds': '1' });
    mock.onPost(refresh).reply(() => {
      order.push('refresh');
      setCsrfCookie('renewed');
      return [200, { tokens: null }, { 'x-access-ttl-seconds': '600' }];
    });
    mock.onGet(review).reply(() => {
      order.push('review');
      return [200, { draftVersion: 4 }];
    });
    mock.onGet(unread).reply(() => {
      order.push('notifications');
      return [200, { count: 0 }];
    });
    mock.onPatch('/v1/me/provider/onboarding/steps/CONSENT').reply(200, {});
    await api.get('/v1/auth/session');
    await Promise.all([api.get(review), api.get(unread)]);
    await api.patch('/v1/me/provider/onboarding/steps/CONSENT', { version: 4 });
    expect(order[0]).toBe('refresh');
    expect(order).toHaveLength(3);
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.patch).toHaveLength(1);
    expect(mock.history.patch[0]!.headers!['X-CSRF-Token']).toBe('renewed');
  });

  it('does not send a protected write after the session is refused', async () => {
    setCsrfCookie('ended-session');
    mock.onGet('/v1/auth/session').reply(200, { id: 'provider' }, { 'x-access-ttl-seconds': '0' });
    mock.onPost(refresh).reply(401, {});
    await api.get('/v1/auth/session');
    await expect(api.patch('/v1/me/provider/onboarding/steps/CONSENT', {})).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.patch).toHaveLength(0);
  });

  it('never applies an old deadline to another session or retries failed login', async () => {
    setCsrfCookie('previous-session');
    mock.onGet('/v1/auth/session').reply(200, { id: 'provider' }, { 'x-access-ttl-seconds': '0' });
    mock.onGet(review).reply(200, {});
    mock.onPost('/v1/auth/login').reply(401);
    await api.get('/v1/auth/session');
    await expect(api.post('/v1/auth/login')).rejects.toMatchObject({ response: { status: 401 } });
    setCsrfCookie('different-session');
    await api.get(review);
    expect(mock.history.post.map((request) => request.url)).toEqual(['/v1/auth/login']);
  });
});
