import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startupSeconds } from './startup-policy';
import { prepareSplash } from './startup-splash';

describe('public startup policy', () => {
  const request = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    vi.stubGlobal('fetch', request.mockReset());
    sessionStorage.clear();
    document.body.innerHTML = '<div id="root"><main><div id="startup-loading"></div></main></div>';
  });
  afterEach(() => {
    document.body.replaceChildren();
    history.replaceState(null, '', '/');
    sessionStorage.clear();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    [0, 0],
    [1, 1],
    [10, 10],
    [-1, 3],
    [11, 3],
    [0.1, 3],
    ['4', 3],
    [null, 3],
    [false, 3],
  ])('checks the public value %j before starting a timer', async (seconds, expected) => {
    request.mockResolvedValue(Response.json({ splashDurationSeconds: seconds }));
    expect(await startupSeconds()).toBe(expected);
    const [url, options] = request.mock.calls[0];
    expect(url.href).toBe('https://api.example.test/v1/app/startup');
    expect(options).toMatchObject({
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  });

  it('abandons a stalled policy read and counts the wait towards the default', async () => {
    request.mockImplementation(
      (_url, { signal }: RequestInit) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('timeout'))),
        ),
    );
    const launch = prepareSplash(false)!;
    launch.hold();
    await vi.advanceTimersByTimeAsync(1500);
    launch.ready();
    await vi.advanceTimersByTimeAsync(1499);
    expect(document.getElementById('root')?.inert).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(document.getElementById('startup-loading')).toBeNull();
    expect(document.getElementById('root')?.inert).toBe(false);
  });

  it('respects long launch times without covering an already revealed public article', async () => {
    const root = document.getElementById('root')!;
    const splash = document.getElementById('startup-loading')!;
    root.prepend(document.createElement('article'));
    request.mockResolvedValue(Response.json({ splashDurationSeconds: 6 }));
    const launch = prepareSplash(false)!;
    await vi.advanceTimersByTimeAsync(100);
    expect(splash.style.animationDelay).toBe('6s');
    // Simulate the static uncover animation completing before a slow bootstrap.
    splash.style.visibility = 'hidden';
    launch.hold();
    expect(root.contains(splash)).toBe(true);
    expect(root.classList.contains('startup-pending')).toBe(false);
  });

  it.each(['/home', '/admin', '/provider', '/requests/123', '/cities/aleppo'])(
    'never blocks work or keyboard focus when opening %s directly',
    (path) => {
      history.replaceState(null, '', path);
      const root = document.getElementById('root')!;
      const action = document.createElement('button');
      root.append(action);
      action.focus();
      expect(prepareSplash(false)).toBeUndefined();
      expect(request).not.toHaveBeenCalled();
      expect(root.classList.contains('startup-pending')).toBe(false);
      expect(document.activeElement).toBe(action);
    },
  );

  it('releases a failed native launch for retry', async () => {
    history.replaceState(null, '', '/requests/123');
    request.mockResolvedValue(Response.json({ splashDurationSeconds: 10 }));
    const launch = prepareSplash(true)!;
    launch.hold();
    launch.ready();
    launch.cancel();
    await vi.advanceTimersByTimeAsync(10000);
    expect(document.getElementById('root')?.inert).toBe(false);
    expect(document.getElementById('startup-loading')).not.toBeNull();
    expect(prepareSplash(true)).toBeDefined();
  });
});
