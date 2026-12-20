import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { attachTechnicalMonitoring } from '../technical/technical-monitoring';
import { recordVerifiedLogin } from '../auth-session-boundary';
import { TECHNICAL_FAILURE_EVENT, type TechnicalFailureEvent } from '../technical/technical-events';
import {
  closeRealtimeSocket,
  openRealtimeSocket,
  subscribeToConversation,
  subscribeToSupportTicket,
} from './socket-client';

vi.unmock('./socket-client');
const io = vi.hoisted(() => vi.fn());
vi.mock('socket.io-client', () => ({ io }));

const handlers = new Map<string, (...args: unknown[]) => void>();
const reports: TechnicalFailureEvent[] = [];
const record = (event: Event) => reports.push((event as CustomEvent<TechnicalFailureEvent>).detail);
const emit = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  recordVerifiedLogin();
  window.addEventListener(TECHNICAL_FAILURE_EVENT, record);
  io.mockReturnValue({
    connected: true,
    on: (name: string, handler: (...args: unknown[]) => void) => handlers.set(name, handler),
    connect: vi.fn(),
    removeAllListeners: () => handlers.clear(),
    disconnect: vi.fn(),
    timeout: () => ({ emit }),
  });
  openRealtimeSocket({ url: 'https://private.invalid', getToken: () => 'private-token' });
});

afterEach(() => {
  closeRealtimeSocket();
  window.removeEventListener(TECHNICAL_FAILURE_EVENT, record);
  reports.length = 0;
  emit.mockClear();
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
});

describe('Realtime monitoring', () => {
  it.each([
    ['/home', 'SEEKER'],
    ['/provider', 'PROVIDER'],
    ['/admin', 'ADMIN'],
  ])(
    'reports only fixed context on %s and ignores explicit disconnections',
    (page, application) => {
      window.history.replaceState(null, '', page + '/private-id?token=private');
      handlers.get('disconnect')!('io server disconnect');
      handlers.get('disconnect')!('io client disconnect');
      handlers.get('connect_error')!(new Error('private credentials'));
      expect(reports).toEqual([
        {
          source: 'FRONTEND',
          route: '/realtime/connection',
          operation: 'realtime_connection',
          code: 'NETWORK_ERROR',
          application,
          diagnostics: expect.objectContaining({ page: page + '/:id' }),
        },
      ]);
      expect(JSON.stringify(reports)).not.toContain('private');
    },
  );

  it('queues one sanitized incident for repeated failures during a reconnect burst', async () => {
    window.history.replaceState(null, '', '/admin/users/private-id');
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    const detach = attachTechnicalMonitoring();
    try {
      handlers.get('disconnect')!('transport close');
      handlers.get('connect_error')!(new Error('private data'));
      await vi.advanceTimersByTimeAsync(1);
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(
        '/v1/technical/incidents/report',
        expect.objectContaining({
          source: 'FRONTEND',
          application: 'ADMIN',
          route: '/realtime/connection',
          operation: 'realtime_connection',
          diagnostics: expect.objectContaining({ page: '/admin/users/:id' }),
        }),
        expect.anything(),
      );
      expect(JSON.stringify(post.mock.calls)).not.toContain('private');
    } finally {
      detach();
      post.mockRestore();
    }
  });

  it('does not label a background disconnect as an onboarding blocker', () => {
    window.history.replaceState(null, '', '/provider/onboarding/PORTFOLIO');
    handlers.get('disconnect')!('transport close');
    expect(reports[0]?.operation).toBe('realtime_connection');
    expect(reports[0]?.onboardingStep).toBeUndefined();
  });

  it('observes timeouts and malformed handshakes but ignores a previous identity', () => {
    handlers.get('connect')!();
    vi.advanceTimersByTime(5_000);
    handlers.get('connection.ack')!({ userId: 'private', joinedRooms: 'private' });
    handlers.get('disconnect')!('ping timeout');
    recordVerifiedLogin();
    handlers.get('disconnect')!('transport close');
    expect(reports.map((report) => report.code)).toEqual([
      'REQUEST_TIMEOUT',
      'NETWORK_ERROR',
      'REQUEST_TIMEOUT',
    ]);
    expect(JSON.stringify(reports)).not.toContain('private');
  });

  it('reports missing command acknowledgements without a ticket, room, or refusal payload', async () => {
    handlers.get('connection.ack')!({ userId: 'private', joinedRooms: [] });
    const conversation = subscribeToConversation('private-room');
    emit.mock.calls.at(-1)![2](new Error('private timeout'));
    await expect(conversation).resolves.toEqual({ ok: false, code: 'ACK_TIMEOUT' });
    const refused = subscribeToSupportTicket('private-ticket');
    emit.mock.calls.at(-1)![2](null, { ok: false, code: 'FORBIDDEN' });
    await expect(refused).resolves.toEqual({ ok: false, code: 'FORBIDDEN' });
    const pending = subscribeToSupportTicket('private-ticket');
    closeRealtimeSocket();
    emit.mock.calls.at(-1)![2](new Error('private timeout'));
    await pending;
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      route: '/realtime/delivery',
      operation: 'realtime_delivery',
      code: 'REQUEST_TIMEOUT',
    });
    expect(JSON.stringify(reports)).not.toContain('private');
  });
});
