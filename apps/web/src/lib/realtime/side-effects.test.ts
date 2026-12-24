import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RealtimeEvent } from '@homeservicemarketplace/contracts';

import { __resetSideEffectsForTests, dispatchRealtimeSideEffects } from './side-effects';
import { __resetRealtimeI18nForTests, setRealtimeLang } from './realtime-i18n';
import { __resetNotificationUXForTests } from './notification-ux';
import { __resetRealtimeNavigatorForTests, setRealtimeNavigator } from './realtime-navigator';
import {
  __resetNotificationTargetHandlerForTests,
  setNotificationTargetHandler,
} from './notification-target-handler';
import { __clearPresentationClaimsForTests } from './notification-baseline';

// Sprint 7.5.1 — side-effects bridge tests.
// Sprint 7.6 — anti-echo gate via envelope.actorUserId.
//
// We mock `sonner` so the toast surface is observable, and the
// `notification-ux` module so we can verify the dispatcher calls it
// without exercising Web Audio in jsdom. Each test resets the module-
// level dedupe map + cooldown timestamps + i18n lang so the tests are
// order-independent.

const toastSuccess = vi.fn();
const toastDefault = vi.fn();
vi.mock('sonner', () => {
  const fn = Object.assign((...args: unknown[]) => toastDefault(...args), {
    success: (...args: unknown[]) => toastSuccess(...args),
  });
  return { toast: fn };
});

const triggerSpy = vi.fn();
vi.mock('./notification-ux', async () => {
  const actual = await vi.importActual<typeof import('./notification-ux')>('./notification-ux');
  return {
    ...actual,
    triggerNotificationUX: (...args: unknown[]) => triggerSpy(...args),
  };
});

// Helper to build a realtime envelope. `actorUserId` is intentionally
// placed at the envelope level — Sprint 7.6's contract puts the field
// on the wire envelope (the payload may also carry it, but the
// envelope wins per the side-effects bridge's lookup order).
function event<T>(
  type: RealtimeEvent['type'],
  payload: T = {} as T,
  envelopeOver: Partial<Pick<RealtimeEvent, 'userId' | 'actorUserId'>> = {},
): RealtimeEvent<T> {
  return {
    v: 1,
    type,
    userId: envelopeOver.userId ?? 'u-recipient',
    actorUserId: envelopeOver.actorUserId ?? null,
    occurredAt: '2026-05-30T10:00:00Z',
    payload,
  };
}

beforeEach(() => {
  toastSuccess.mockClear();
  toastDefault.mockClear();
  triggerSpy.mockClear();
  __resetSideEffectsForTests();
  __resetRealtimeI18nForTests();
  __resetNotificationUXForTests();
  __resetRealtimeNavigatorForTests();
  __resetNotificationTargetHandlerForTests();
});

afterEach(() => {
  vi.useRealTimers();
  __clearPresentationClaimsForTests();
  vi.unstubAllGlobals();
});

describe('G2 real notification summaries paired with booking socket events', () => {
  const transitions = [
    ['IN_PROGRESS', 'BOOKING_IN_PROGRESS'],
    ['COMPLETED', 'BOOKING_COMPLETED'],
    ['CANCELLED', 'BOOKING_CANCELLED'],
  ] as const;

  function coordinate() {
    let queue = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_key: string, _options: unknown, callback: () => void) => {
          queue = queue.then(callback);
          return queue;
        },
      },
    });
    return () => queue;
  }

  function booking(to: string, actorUserId = 'provider', bookingId = 'booking-1') {
    return event('booking.status_changed', { bookingId, to }, { actorUserId });
  }

  function summary(to: string, type: string, includeMetadata: boolean) {
    // The real REST contract deliberately has no actorUserId.
    return event('notification.created', {
      id: 'notification-1',
      type,
      resourceType: 'BOOKING',
      resourceId: 'booking-1',
      metadata: includeMetadata ? { to } : null,
    });
  }

  for (const [to, type] of transitions) {
    for (const order of ['socket-first', 'rest-first'] as const) {
      for (const includeMetadata of [true, false]) {
        it(`presents ${to} once across tabs (${order}, metadata=${includeMetadata}) and learns the durable id`, async () => {
          const flush = coordinate();
          const socket = booking(to);
          const rest = summary(to, type, includeMetadata);
          const pair = order === 'socket-first' ? [socket, rest] : [rest, socket];
          for (const candidate of pair) {
            // Separate documents have independent in-memory maps but share
            // origin storage and the browser's exclusive Web Lock.
            __resetSideEffectsForTests();
            dispatchRealtimeSideEffects(candidate, {
              currentUserId: 'seeker',
              coordinateTabs: true,
            });
          }
          await flush();
          expect(toastSuccess.mock.calls.length + toastDefault.mock.calls.length).toBe(1);
          expect(triggerSpy).toHaveBeenCalledTimes(1);

          __resetSideEffectsForTests();
          dispatchRealtimeSideEffects(
            { ...rest, actorUserId: 'provider' },
            { currentUserId: 'seeker', coordinateTabs: true },
          );
          await flush();
          expect(triggerSpy).toHaveBeenCalledTimes(1);
        });
      }
    }
  }

  it('preserves two known actors, different transitions and different bookings across tabs', async () => {
    const flush = coordinate();
    for (const candidate of [
      booking('IN_PROGRESS', 'provider-a'),
      booking('IN_PROGRESS', 'provider-b'),
      booking('COMPLETED', 'provider-a'),
      booking('IN_PROGRESS', 'provider-a', 'booking-2'),
    ]) {
      __resetSideEffectsForTests();
      dispatchRealtimeSideEffects(candidate, {
        currentUserId: 'seeker',
        coordinateTabs: true,
      });
    }
    await flush();
    expect(toastSuccess).toHaveBeenCalledTimes(4);
    expect(triggerSpy).toHaveBeenCalledTimes(4);
  });

  for (const order of ['rest-first', 'rest-between', 'rest-last'] as const) {
    it(`preserves two known actors when the missing-actor summary is ${order}`, async () => {
      const flush = coordinate();
      const first = booking('COMPLETED', 'provider-a');
      const second = booking('COMPLETED', 'provider-b');
      const rest = summary('COMPLETED', 'BOOKING_COMPLETED', true);
      const candidates =
        order === 'rest-first'
          ? [rest, first, rest, first, second]
          : order === 'rest-between'
            ? [first, rest, first, rest, second]
            : [first, second, rest];
      for (const candidate of candidates) {
        __resetSideEffectsForTests();
        dispatchRealtimeSideEffects(candidate, {
          currentUserId: 'seeker',
          coordinateTabs: true,
        });
      }
      await flush();
      expect(triggerSpy).toHaveBeenCalledTimes(2);
      // Replays must not recreate an already matched presentation marker.
      for (const candidate of [rest, first, second]) {
        __resetSideEffectsForTests();
        dispatchRealtimeSideEffects(candidate, {
          currentUserId: 'seeker',
          coordinateTabs: true,
        });
      }
      await flush();
      expect(triggerSpy).toHaveBeenCalledTimes(2);
    });
  }

  it('keeps missing-actor correlation isolated to the current recipient', async () => {
    const flush = coordinate();
    dispatchRealtimeSideEffects(booking('COMPLETED'), {
      currentUserId: 'seeker-a',
      coordinateTabs: true,
    });
    dispatchRealtimeSideEffects(summary('COMPLETED', 'BOOKING_COMPLETED', true), {
      currentUserId: 'seeker-b',
      coordinateTabs: true,
    });
    await flush();
    expect(triggerSpy).toHaveBeenCalledTimes(2);
  });

  it('retires the matching REST marker when the durable socket notification bridges its actor', async () => {
    const flush = coordinate();
    const rest = summary('COMPLETED', 'BOOKING_COMPLETED', true);
    const attributed = { ...rest, actorUserId: 'provider-a' };
    for (const candidate of [
      rest,
      attributed,
      booking('COMPLETED', 'provider-a'),
      rest,
      attributed,
      booking('COMPLETED', 'provider-b'),
    ]) {
      __resetSideEffectsForTests();
      dispatchRealtimeSideEffects(candidate, {
        currentUserId: 'seeker',
        coordinateTabs: true,
      });
    }
    await flush();
    expect(triggerSpy).toHaveBeenCalledTimes(2);
  });

  it('does not correlate an unrelated notification type with a booking transition', async () => {
    const flush = coordinate();
    dispatchRealtimeSideEffects(booking('COMPLETED'), {
      currentUserId: 'seeker',
      coordinateTabs: true,
    });
    __resetSideEffectsForTests();
    dispatchRealtimeSideEffects(summary('', 'UNRECOGNIZED', false), {
      currentUserId: 'seeker',
      coordinateTabs: true,
    });
    await flush();
    expect(triggerSpy).toHaveBeenCalledTimes(2);
  });
});

describe('dispatchRealtimeSideEffects', () => {
  it('booking.status_changed → success toast + triggers notification UX (non-actor recipient)', () => {
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'SCHEDULED',
          to: 'IN_PROGRESS',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      // Seeker is viewing; provider triggered the start.
      { currentUserId: 'user-seeker-1' },
    );
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    // Sprint 7.12 — `emitToast` now ALWAYS threads a className for
    // the experience-aware brand variant. Existing assertions on the
    // single-arg form expand to (title, { ...opts, className }).
    expect(toastSuccess).toHaveBeenCalledWith(
      'Booking started',
      expect.objectContaining({ className: expect.stringContaining('hsm-toast--seeker') }),
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('localises the toast to Arabic when the lang bridge is set to ar', () => {
    setRealtimeLang('ar');
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      { currentUserId: 'user-seeker-1' },
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      'تم إنجاز الحجز',
      expect.objectContaining({ className: expect.stringContaining('hsm-toast') }),
    );
  });

  it('falls back to the generic "Booking status updated" copy for unrecognised target status', () => {
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'SCHEDULED',
          // Cast through unknown so the test can exercise the default
          // branch without the contract widening.
          to: 'EXOTIC_STATE' as unknown as 'SCHEDULED',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      { currentUserId: 'user-seeker-1' },
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      'Booking status updated',
      expect.objectContaining({ className: expect.stringContaining('hsm-toast') }),
    );
  });

  // ─── Sprint 7.6 — anti-echo gate ────────────────────────────────

  it('SILENCES toast + UX when envelope.actorUserId === currentUserId', () => {
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-self',
          requestId: 'req-self',
          bidId: 'bid-self',
          from: 'SCHEDULED',
          to: 'IN_PROGRESS',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      // Provider is viewing their OWN action's echo.
      { currentUserId: 'user-prov-1' },
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastDefault).not.toHaveBeenCalled();
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it('SILENCES notification.created when envelope.actorUserId === currentUserId', () => {
    // Anti-echo for the "BID_ACCEPTED → seeker self-notification"
    // shape that Sprint 7.6 removed at the BACKEND. This test pins
    // the FRONTEND gate as defence in depth — if any path ever
    // emits a self-notification, the bridge still suppresses the
    // toast.
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        { id: 'notif-self', resourceType: 'BID', resourceId: 'bid-1' },
        { actorUserId: 'user-1' },
      ),
      { currentUserId: 'user-1' },
    );
    expect(toastDefault).not.toHaveBeenCalled();
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it('FIRES UX when actor !== current (non-actor recipient gets feedback)', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        { id: 'notif-other', resourceType: 'BID', resourceId: 'bid-9' },
        { actorUserId: 'user-actor' },
      ),
      { currentUserId: 'user-recipient' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('PROVIDER receives UX for SEEKER-generated events (provider != seeker actor)', () => {
    // The provider's socket receives `booking.created` after the
    // seeker accepts a bid. Anti-echo MUST NOT suppress this — the
    // provider is the non-actor recipient.
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-prov',
          resourceType: 'BOOKING',
          resourceId: 'bk-1',
          metadata: { to: '' },
        },
        { actorUserId: 'user-seeker' },
      ),
      { currentUserId: 'user-provider' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to payload.actorUserId when envelope.actorUserId is absent (backward compat)', () => {
    // Older publishers may not set the envelope-level field yet;
    // the bridge inspects the payload as a fallback before deciding
    // anti-echo. Pin the lookup-order contract.
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-fb',
          requestId: 'req-fb',
          bidId: 'bid-fb',
          from: 'SCHEDULED',
          to: 'IN_PROGRESS',
          actorUserId: 'user-prov-1', // payload-level only
          actorRole: 'PROVIDER',
        },
        // Envelope omits actorUserId — null.
        { actorUserId: null },
      ),
      { currentUserId: 'user-prov-1' },
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  // Critical dedupe guarantee. The backend writes a Notification +
  // publishes booking.status_changed for the same booking transition
  // (e.g. complete) inside the same mutation; the two events arrive
  // back-to-back. We MUST only beep + toast once.
  it('does NOT trigger duplicate UX when notification.created and booking.status_changed land for the same booking transition', () => {
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      { currentUserId: 'user-seeker-1' },
    );
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-1',
          resourceType: 'BOOKING',
          resourceId: 'bk-1',
          metadata: { to: 'COMPLETED' },
        },
        { actorUserId: 'user-prov-1' },
      ),
      { currentUserId: 'user-seeker-1' },
    );
    // Exactly ONE toast call total (the booking one); the paired
    // notification.created collapses under the dedupe key.
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastDefault).not.toHaveBeenCalled();
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('treats two DIFFERENT booking transitions on the same booking as distinct events', () => {
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'SCHEDULED',
          to: 'IN_PROGRESS',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      { currentUserId: 'user-seeker-1' },
    );
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          actorUserId: 'user-prov-1',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov-1' },
      ),
      { currentUserId: 'user-seeker-1' },
    );
    // Both surface — the dedupe key includes `to`, so a start AND a
    // complete on the same booking is two distinct UX events.
    expect(toastSuccess).toHaveBeenCalledTimes(2);
    expect(triggerSpy).toHaveBeenCalledTimes(2);
  });

  it('treats the same transition from TWO different actors as distinct events (actor in dedupe key)', () => {
    // Edge case: a single user has TWO devices, one of which is the
    // provider tab (would be silenced by anti-echo if it were the
    // actor). Different actors → different dedupe keys → both
    // surface.
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-shared',
          requestId: 'r',
          bidId: 'b',
          from: 'SCHEDULED',
          to: 'IN_PROGRESS',
          actorUserId: 'actor-A',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'actor-A' },
      ),
      { currentUserId: 'observer' },
    );
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-shared',
          requestId: 'r',
          bidId: 'b',
          from: 'SCHEDULED',
          to: 'IN_PROGRESS',
          actorUserId: 'actor-B',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'actor-B' },
      ),
      { currentUserId: 'observer' },
    );
    expect(toastSuccess).toHaveBeenCalledTimes(2);
  });

  it('notification.created without a booking resource falls back to a generic toast', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        { id: 'notif-bare', resourceType: null, resourceId: null },
        { actorUserId: 'someone-else' },
      ),
      { currentUserId: 'user-1' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    expect(toastDefault).toHaveBeenCalledWith(
      'New notification',
      expect.objectContaining({ className: expect.stringContaining('hsm-toast') }),
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('non-toastable event types (e.g. provider.status_changed) do not call toast or UX', () => {
    dispatchRealtimeSideEffects(event('provider.status_changed', { providerProfileId: 'pp-1' }), {
      currentUserId: 'user-1',
    });
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastDefault).not.toHaveBeenCalled();
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it('treats system-originated events (actorUserId null) as non-actor for every recipient', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        { id: 'notif-sys', resourceType: null, resourceId: null },
        { actorUserId: null },
      ),
      { currentUserId: 'user-1' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  // ─── Sprint 7.x — type-specific toast copy ──────────────────────

  it('BID_RECEIVED → status-specific title + body, not generic "New notification"', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-bid',
          type: 'BID_RECEIVED',
          resourceType: 'BID',
          resourceId: 'bid-1',
          metadata: { requestId: 'req-1' },
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    // Default-toast called with (title, { description: body }) so the
    // title arg is the first positional. Pin both fields explicitly.
    expect(toastDefault).toHaveBeenCalledTimes(1);
    const [title, opts] = toastDefault.mock.calls[0];
    expect(title).toBe('New bid received');
    expect((opts as { description?: string }).description).toBe(
      'A provider sent a bid for your request.',
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('BOOKING_COMPLETED → "Booking completed" + body', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-done',
          type: 'BOOKING_COMPLETED',
          resourceType: 'BOOKING',
          resourceId: 'bk-1',
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    const [title, opts] = toastDefault.mock.calls[0];
    expect(title).toBe('Booking completed');
    expect((opts as { description?: string }).description).toBe(
      'The service has been marked as completed.',
    );
  });

  it('BOOKING_CANCELLED with cancelledBy=seeker → seeker-specific body', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-cx-1',
          type: 'BOOKING_CANCELLED',
          resourceType: 'BOOKING',
          resourceId: 'bk-1',
          metadata: { cancelledBy: 'seeker' },
        },
        { actorUserId: 'user-seeker' },
      ),
      // Recipient is the provider (non-actor → UX fires).
      { currentUserId: 'user-provider' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    const [title, opts] = toastDefault.mock.calls[0];
    expect(title).toBe('Booking cancelled');
    expect((opts as { description?: string }).description).toBe(
      'The seeker cancelled the booking.',
    );
  });

  it('BOOKING_CANCELLED with cancelledBy=provider → provider-specific body', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-cx-2',
          type: 'BOOKING_CANCELLED',
          resourceType: 'BOOKING',
          resourceId: 'bk-2',
          metadata: { cancelledBy: 'provider' },
        },
        { actorUserId: 'user-provider' },
      ),
      { currentUserId: 'user-seeker' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    const [, opts] = toastDefault.mock.calls[0];
    expect((opts as { description?: string }).description).toBe(
      'The provider cancelled the booking.',
    );
  });

  it('REQUEST_AVAILABLE → "New request available" + body', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-avail',
          type: 'REQUEST_AVAILABLE',
          resourceType: 'REQUEST',
          resourceId: 'req-1',
        },
        { actorUserId: 'user-seeker' },
      ),
      { currentUserId: 'user-provider' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    const [title] = toastDefault.mock.calls[0];
    expect(title).toBe('New request available');
  });

  it('unknown notification type falls back to backend-supplied title / body', () => {
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-unknown',
          type: 'FUTURE_TYPE_NOT_IN_I18N' as unknown as 'SYSTEM',
          title: 'Backend title',
          body: 'Backend body',
          resourceType: null,
          resourceId: null,
        },
        { actorUserId: 'someone-else' },
      ),
      { currentUserId: 'user-1' },
    );
    expect(toastDefault).toHaveBeenCalledTimes(1);
    const [title, opts] = toastDefault.mock.calls[0];
    expect(title).toBe('Backend title');
    expect((opts as { description?: string }).description).toBe('Backend body');
  });

  // ─── Sprint 7.10 — bid.accepted toast ──────────────────────────────

  it('bid.accepted → success toast for the non-actor recipient (provider) with a deep link action', () => {
    const navSpy = vi.fn();
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'bid.accepted',
        {
          requestId: 'req-1',
          bid: { id: 'bid-1' },
          bookingId: 'bk-1',
          actorUserId: 'user-seeker',
          actorRole: 'SEEKER',
        },
        { actorUserId: 'user-seeker' },
      ),
      // Provider is the recipient (non-actor → UX fires).
      { currentUserId: 'user-prov' },
    );
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const [title, opts] = toastSuccess.mock.calls[0];
    expect(title).toBe('Your bid was accepted');
    // Action button is wired with a "View" label that fires the
    // navigator with the provider's booking deep link.
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    expect(action?.label).toBe('View');
    action?.onClick();
    expect(navSpy).toHaveBeenCalledWith('/provider/bookings/bk-1');
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it('bid.accepted → SILENCED for the actor (seeker)', () => {
    dispatchRealtimeSideEffects(
      event(
        'bid.accepted',
        {
          requestId: 'req-1',
          bid: { id: 'bid-1' },
          bookingId: 'bk-1',
          actorUserId: 'user-seeker',
          actorRole: 'SEEKER',
        },
        { actorUserId: 'user-seeker' },
      ),
      { currentUserId: 'user-seeker' },
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it('bid.accepted → falls back to /provider/requests/:id when bookingId is absent', () => {
    const navSpy = vi.fn();
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'bid.accepted',
        {
          requestId: 'req-fallback',
          bid: { id: 'bid-x' },
          actorUserId: 'user-seeker',
          actorRole: 'SEEKER',
        },
        { actorUserId: 'user-seeker' },
      ),
      { currentUserId: 'user-prov' },
    );
    const [, opts] = toastSuccess.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    expect(action).toBeDefined();
    action?.onClick();
    expect(navSpy).toHaveBeenCalledWith('/provider/requests/req-fallback');
  });

  it('bid.accepted + paired BID_ACCEPTED notification.created → exactly one toast (dedupe)', () => {
    dispatchRealtimeSideEffects(
      event(
        'bid.accepted',
        {
          requestId: 'req-1',
          bid: { id: 'bid-1' },
          bookingId: 'bk-1',
          actorUserId: 'user-seeker',
          actorRole: 'SEEKER',
        },
        { actorUserId: 'user-seeker' },
      ),
      { currentUserId: 'user-prov' },
    );
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-bid',
          type: 'BID_ACCEPTED',
          resourceType: 'BID',
          resourceId: 'bid-1',
        },
        { actorUserId: 'user-seeker' },
      ),
      { currentUserId: 'user-prov' },
    );
    // The dedupe key (bid:bid-1:accepted:user-seeker) collapses the
    // paired notification — exactly one toast fires.
    const totalToasts = toastSuccess.mock.calls.length + toastDefault.mock.calls.length;
    expect(totalToasts).toBe(1);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  // ─── Sprint 7.10 — toast click navigation ──────────────────────────

  it('booking.status_changed toast carries an action button when a navigator is registered', () => {
    const navSpy = vi.fn();
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-77',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          actorUserId: 'user-prov',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const [, opts] = toastSuccess.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    expect(action?.label).toBe('View');
    action?.onClick();
    expect(navSpy).toHaveBeenCalledWith('/home/bookings/bk-77');
  });

  it('toast OMITS the action button when no navigator is registered (pre-mount / logged-out)', () => {
    // beforeEach already reset the navigator to null; do NOT register
    // one here.
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-1',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          actorUserId: 'user-prov',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    // The toast still fires (sound + vibration too). The action
    // button is absent (no navigator registered) — Sprint 7.12 keeps
    // a className arg on every emit so the brand variant lands, so
    // we assert the 2-arg form WITHOUT `action`.
    const [, opts] = toastSuccess.mock.calls[0];
    expect(opts).toEqual(
      expect.objectContaining({ className: expect.stringContaining('hsm-toast') }),
    );
    expect((opts as { action?: unknown }).action).toBeUndefined();
  });

  it('navigator onClick failure does not throw out of the toast', () => {
    setRealtimeNavigator(() => {
      throw new Error('navigate boom');
    });
    dispatchRealtimeSideEffects(
      event(
        'booking.status_changed',
        {
          bookingId: 'bk-throw',
          requestId: 'req-1',
          bidId: 'bid-1',
          from: 'IN_PROGRESS',
          to: 'COMPLETED',
          actorUserId: 'user-prov',
          actorRole: 'PROVIDER',
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastSuccess.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    expect(() => action?.onClick()).not.toThrow();
  });

  // ─── Sprint 7.10 — BID notification.created click uses metadata.requestId ───

  it('BID notification.created → deep-link uses metadata.requestId (NOT resourceId aka bidId)', () => {
    const navSpy = vi.fn();
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-bid-received',
          type: 'BID_RECEIVED',
          resourceType: 'BID',
          resourceId: 'bid-9', // NOT a requestId; must not be used as one
          metadata: { requestId: 'req-correct' },
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastDefault.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    expect(action).toBeDefined();
    action?.onClick();
    // Sprint 7.12 — BID_RECEIVED now routes to the bids comparison
    // view for the parent request (the surface the seeker actually
    // wants to land on when they see "new bid received"). The
    // critical regression (never use bidId as requestId) still holds
    // — the routed path uses metadata.requestId, not resourceId.
    expect(navSpy).toHaveBeenCalledWith('/home/requests/req-correct/bids/bid-9');
  });

  // ─── Sprint 7.14 — toast View converges with the in-app overlay ───

  it('toast View → uses the in-app target handler (no URL navigation) when registered', () => {
    const handlerSpy = vi.fn().mockReturnValue(true);
    const navSpy = vi.fn();
    setNotificationTargetHandler(handlerSpy);
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        { id: 'n1', type: 'BOOKING_COMPLETED', resourceType: 'BOOKING', resourceId: 'bk-77' },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastDefault.mock.calls[0];
    const action = (opts as { action?: { onClick: () => void } }).action;
    action?.onClick();
    // The handler received the SAME resolved target the drawer uses; the
    // URL navigator (which would have hit the /select catch-all) is
    // never called.
    expect(handlerSpy).toHaveBeenCalledTimes(1);
    expect(handlerSpy.mock.calls[0][0]).toMatchObject({
      kind: 'seeker-booking-detail',
      bookingId: 'bk-77',
    });
    expect(navSpy).not.toHaveBeenCalled();
  });

  it('toast View → falls back to URL navigation when the in-app handler declines', () => {
    const handlerSpy = vi.fn().mockReturnValue(false);
    const navSpy = vi.fn();
    setNotificationTargetHandler(handlerSpy);
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        { id: 'n2', type: 'BOOKING_COMPLETED', resourceType: 'BOOKING', resourceId: 'bk-88' },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastDefault.mock.calls[0];
    const action = (opts as { action?: { onClick: () => void } }).action;
    action?.onClick();
    expect(handlerSpy).toHaveBeenCalledTimes(1);
    expect(navSpy).toHaveBeenCalledWith('/home/bookings/bk-88');
  });

  it('BID notification.created with NO metadata.requestId → no action button (safe fallback)', () => {
    setRealtimeNavigator(vi.fn());
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-orphan-bid',
          type: 'BID_RECEIVED',
          resourceType: 'BID',
          resourceId: 'bid-orphan',
          metadata: null,
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastDefault.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    // No action — better than navigating to the wrong resource.
    expect(action).toBeUndefined();
  });

  it('BOOKING notification.created → deep-link uses resourceId as bookingId', () => {
    const navSpy = vi.fn();
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-bk',
          type: 'BOOKING_COMPLETED',
          resourceType: 'BOOKING',
          resourceId: 'bk-99',
        },
        { actorUserId: 'user-prov' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastDefault.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    action?.onClick();
    expect(navSpy).toHaveBeenCalledWith('/home/bookings/bk-99');
  });

  it('payload.deepLink wins over resourceType-based fallback when present', () => {
    const navSpy = vi.fn();
    setRealtimeNavigator(navSpy);
    dispatchRealtimeSideEffects(
      event(
        'notification.created',
        {
          id: 'notif-deep',
          type: 'SYSTEM',
          resourceType: 'BOOKING',
          resourceId: 'bk-1',
          deepLink: '/home/some/special/path',
        },
        { actorUserId: 'user-sys' },
      ),
      { currentUserId: 'user-seeker' },
    );
    const [, opts] = toastDefault.mock.calls[0];
    const action = (opts as { action?: { label: string; onClick: () => void } }).action;
    action?.onClick();
    expect(navSpy).toHaveBeenCalledWith('/home/some/special/path');
  });
});
