import { expect, it, vi } from 'vitest';
import { subscribeToLinks } from './links';

const stub = vi.hoisted(() => ({
  url: vi.fn(),
  action: vi.fn(),
  remove: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_: string, fn: (event: { url: string }) => void) => {
      stub.url.mockImplementation(fn);
      return { remove: stub.remove };
    },
    getLaunchUrl: async () => ({ url: 'https://bamrak.example/home/bookings/initial' }),
  },
}));

vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    addListener: async (_: string, fn: (event: unknown) => void) => {
      stub.action.mockImplementation(fn);
      return { remove: stub.remove };
    },
  },
}));

it('routes native taps through guards, ignores dismissals and detaches both listeners', async () => {
  vi.stubEnv('VITE_APP_SURFACE', 'seeker');
  const open = vi.fn();
  const dispose = subscribeToLinks(open);
  await vi.waitFor(() => expect(stub.action.getMockImplementation()).toBeDefined());
  await vi.waitFor(() => expect(stub.url.getMockImplementation()).toBeDefined());
  const action = (path: string, actionId = 'tap') =>
    stub.action({ actionId, notification: { data: { path } } });
  action('/home/bookings/a', 'dismiss');
  action('/provider/messages/not-this-app');
  action('/home/messages/room');
  action('/home/bookings/a');
  expect(open.mock.calls).toEqual([['/home/messages/room'], ['/home/bookings/a']]);
  dispose();
  action('/home/bookings/replayed');
  expect(open).toHaveBeenCalledTimes(2);
  expect(stub.remove).toHaveBeenCalledTimes(2);
  vi.unstubAllEnvs();
});

it('consumes a buffered link once when the launch URL repeats it', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_APP_SURFACE', 'seeker');
  vi.stubEnv('VITE_CANONICAL_WEB_ORIGIN', 'https://bamrak.example');
  const { App } = await import('@capacitor/app');
  const buffered = vi.spyOn(App, 'addListener').mockImplementationOnce(async (_name, listener) => {
    (listener as (event: { url: string }) => void)({
      url: 'https://bamrak.example/home/bookings/initial',
    });
    return { remove: stub.remove };
  });
  const open = vi.fn();
  const dispose = (await import('./links')).subscribeToLinks(open);
  try {
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('/home/bookings/initial'));
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    dispose();
    buffered.mockRestore();
    vi.unstubAllEnvs();
  }
});

it('handles taps and verified links for both roles through one listener set', async () => {
  vi.resetModules();
  stub.action.mockReset();
  stub.url.mockReset();
  vi.stubEnv('VITE_APP_SURFACE', 'unified');
  vi.stubEnv('VITE_CANONICAL_WEB_ORIGIN', 'https://bamrak.example');
  const open = vi.fn();
  const dispose = (await import('./links')).subscribeToLinks(open);
  try {
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('/home/bookings/initial'));
    await vi.waitFor(() => expect(stub.action.getMockImplementation()).toBeDefined());
    stub.url({ url: 'https://bamrak.example/r/provider/professionals' });
    stub.url({ url: 'https://bamrak.example/r/provider/invitation?ref=ABCDEF123456' });
    stub.url({ url: 'https://bamrak.example/admin/accounts' });
    for (const path of ['/provider/messages/abc', '/home/messages/xyz', '/admin/bookings/private'])
      stub.action({ actionId: 'tap', notification: { data: { path } } });
    expect(open.mock.calls).toEqual([
      ['/home/bookings/initial'],
      ['/r/provider/professionals'],
      ['/explore/pro?ref=ABCDEF123456'],
      ['/provider/messages/abc'],
      ['/home/messages/xyz'],
    ]);
  } finally {
    dispose();
    vi.unstubAllEnvs();
  }
});
