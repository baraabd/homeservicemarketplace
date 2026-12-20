import type { PrismaTx } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../config/app-config.service';
import type { PrismaService } from '../infrastructure/prisma/prisma.service';
import { SecurityEventsBus } from '../shared/security-events/security-events.bus';
import { promoteQueuedJobs } from './bookings/job-capacity';
import { NotificationsService } from './notifications/notifications.service';
import type { RealtimeEventsPublisher } from './realtime/realtime-events.publisher';
import { CertifiedDirectoryService } from './requests/certified-directory.service';
import { ResourceChangeService } from './resource-change.service';

function setup(enabled = true) {
  const security = new SecurityEventsBus();
  const publishFor = jest.fn();
  const query = jest.fn().mockResolvedValue([]);
  const findFirst = jest.fn().mockResolvedValue(null);
  const history = jest.fn().mockResolvedValue(null);
  const service = new ResourceChangeService(
    { publishFor } as unknown as RealtimeEventsPublisher,
    {
      client: {
        $queryRaw: query,
        serviceRequest: { findFirst },
        serviceRequestEvent: { findFirst: history },
      },
    } as unknown as PrismaService,
    security,
    { get: () => enabled } as unknown as AppConfigService,
  );
  service.onModuleInit();
  return { service, security, publishFor, query, findFirst, history };
}

describe('post-commit resource hints', () => {
  it('coalesces repeated or unlinked recipients and sends no domain data', () => {
    const { service, publishFor } = setup();
    service.notify('chat', null, 'recipient', 'recipient', undefined);
    expect(publishFor.mock.calls).toEqual([['recipient', 'resource.changed', { domain: 'chat' }]]);
  });

  it('does not refresh conversation peers on ordinary logout or session renewal', () => {
    const { security, publishFor, query } = setup();
    security.emitAllSessionsRevoked({ userId: 'owner', reason: 'logout-all' });
    security.emitSessionRevoked({ userId: 'owner', sessionId: 'device' });
    expect(query).not.toHaveBeenCalled();
    expect(publishFor).not.toHaveBeenCalled();
  });

  it('does not run audience queries on an instance without Socket.IO', () => {
    const { service, security, query } = setup(false);
    security.emitProviderStatusChanged({
      userId: 'owner',
      providerProfileId: 'p',
      status: 'ACTIVE',
    });
    service.requestChanged('request');
    expect(query).not.toHaveBeenCalled();
  });

  it('pages marketplace recipients and omits the already notified winner', async () => {
    const { service, publishFor, query } = setup();
    query
      .mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => ({ userId: `provider-${i}` })))
      .mockResolvedValueOnce([{ userId: 'tail' }]);
    service.requestChanged('request', ['provider-0']);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(query).toHaveBeenCalledTimes(2);
    expect(publishFor).toHaveBeenCalledTimes(100);
    expect(publishFor).not.toHaveBeenCalledWith('provider-0', expect.anything(), expect.anything());
    expect(publishFor).toHaveBeenCalledWith('tail', 'resource.changed', { domain: 'jobs' });
  });

  it('rematches edited jobs using current audience permissions and skips linked recipients', async () => {
    const { service, query, findFirst, publishFor } = setup();
    const live = {
      categoryId: 'updated-category',
      seekerUserId: 'owner',
      locationLat: null,
      locationLng: null,
      locationCityKey: 'riyadh',
      countryCode: 'SA',
    };
    findFirst.mockResolvedValue(live);
    query.mockResolvedValue([{ userId: 'original' }]);
    const page = [{ userId: 'original' }, { userId: 'new' }, { userId: 'restricted' }];
    const matcher = {
      candidates: jest.fn().mockResolvedValue(page),
      decide: jest.fn().mockResolvedValue(page.slice(0, 2)),
    };
    service.requestChanged('request', ['owner'], matcher);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const location = { lat: null, lng: null, cityKey: 'riyadh', countryCode: 'SA' };
    expect(matcher.candidates).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: live.categoryId,
        excludeSeekerUserId: 'owner',
        location,
      }),
      expect.anything(),
    );
    expect(matcher.decide).toHaveBeenCalledWith(
      page,
      location,
      'owner',
      expect.anything(),
      live,
      false,
    );
    expect(publishFor.mock.calls).toEqual([
      ['original', 'resource.changed', { domain: 'jobs' }],
      ['new', 'resource.changed', { domain: 'jobs' }],
    ]);
  });

  it.each([true, false])(
    'revisits prior scope on closure only after a matching edit (%s)',
    async (edited) => {
      const { service, history, publishFor } = setup();
      history.mockResolvedValue(edited ? { id: 'edit' } : null);
      const page = [{ id: 'p', userId: 'previous' }];
      const matcher = {
        candidates: jest.fn().mockResolvedValue(page),
        decide: jest.fn().mockResolvedValue(page),
      };
      const scope = {
        categoryId: 'old',
        targetProviderId: null,
        seekerUserId: 'owner',
        locationLat: null,
        locationLng: null,
        locationCityKey: 'riyadh',
        countryCode: 'SA',
        createdAt: new Date(),
        scheduledAt: null,
        addressSnapshot: {},
      };
      service.requestChanged('request', ['owner'], undefined, { scope, matcher });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(matcher.candidates).toHaveBeenCalledTimes(edited ? 1 : 0);
      expect(publishFor.mock.calls).toEqual(
        edited ? [['previous', 'resource.changed', { domain: 'jobs' }]] : [],
      );
    },
  );

  it('refreshes both scopes on another move and deduplicates providers serving both', async () => {
    const { service, history, findFirst, publishFor } = setup();
    history.mockResolvedValue({ id: 'prior-edit' });
    const scope = {
      categoryId: 'old',
      targetProviderId: null,
      seekerUserId: 'owner',
      locationLat: null,
      locationLng: null,
      locationCityKey: 'riyadh',
      countryCode: 'SA',
      createdAt: new Date(),
      scheduledAt: null,
      addressSnapshot: {},
    };
    findFirst.mockResolvedValue({ ...scope, categoryId: 'new' });
    const overlap = { id: 'both', userId: 'both' };
    const matcher = {
      candidates: jest
        .fn()
        .mockResolvedValueOnce([overlap, { userId: 'new' }])
        .mockResolvedValueOnce([overlap, { userId: 'old' }])
        .mockResolvedValueOnce([overlap]),
      decide: jest.fn().mockImplementation(async (page) => page),
    };
    service.requestChanged('request', ['owner'], matcher, { scope, matcher, eventId: 'edit' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(history).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: { not: 'edit' } }) }),
    );
    expect(publishFor.mock.calls.map(([id]) => id)).toEqual(['both', 'new', 'old']);
  });

  it('excludes private and closed requests and avoids matching without a live public job', async () => {
    const { service, findFirst, publishFor } = setup();
    const matcher = { candidates: jest.fn(), decide: jest.fn() };
    service.requestChanged('request', ['owner'], matcher);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'request', status: 'OPEN_FOR_BIDS', targetProviderId: null, deletedAt: null },
      }),
    );
    expect(matcher.candidates).not.toHaveBeenCalled();
    expect(publishFor).not.toHaveBeenCalled();
  });

  it('announces notification changes only when owned records were actually changed', async () => {
    const { service, publishFor } = setup();
    const repository = {
      markAllReadOwned: jest
        .fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 2 }),
      softDeleteOwned: jest
        .fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 }),
    };
    const notifications = new NotificationsService(
      repository as never,
      {} as never,
      {} as never,
      service,
    );
    await notifications.markAllRead('owner', ['already-read']);
    await expect(notifications.delete('owner', 'foreign')).rejects.toMatchObject({ status: 404 });
    expect(publishFor).not.toHaveBeenCalled();
    await notifications.markAllRead('owner', ['a', 'b']);
    await notifications.delete('owner', 'a');
    expect(publishFor.mock.calls).toEqual([
      ['owner', 'resource.changed', { domain: 'notifications' }],
      ['owner', 'resource.changed', { domain: 'notifications' }],
    ]);
  });

  it('keeps a private invitation decline scoped to its two parties after commit', async () => {
    const { service, publishFor } = setup();
    const db = {
      $queryRaw: jest.fn().mockResolvedValue([{ seekerUserId: 'owner' }]),
      serviceRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      serviceRequestEvent: { create: jest.fn() },
    };
    const run = async (work: (tx: typeof db) => Promise<string>) => {
      const result = await work(db);
      expect(publishFor).not.toHaveBeenCalled();
      return result;
    };
    const directory = new CertifiedDirectoryService(
      {} as never,
      { canInTransaction: jest.fn().mockResolvedValue(true) } as never,
      { run } as never,
      { create: jest.fn() } as never,
      service,
    );
    await directory.decline('provider', 'request');
    expect(publishFor.mock.calls).toEqual([
      ['provider', 'resource.changed', { domain: 'jobs' }],
      ['owner', 'resource.changed', { domain: 'jobs' }],
      ['owner', 'resource.changed', { domain: 'notifications' }],
    ]);
  });

  it('collects promoted booking owners once, without sending inside the transaction', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'p', active: 0, queued: 2 }]),
      booking: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', seekerUserId: 's' },
          { id: 'b', seekerUserId: 's' },
        ]),
      },
      jobExecution: { updateMany: jest.fn() },
      bookingEvent: { createMany: jest.fn() },
    };
    const owners = new Set<string>();
    const plan = {
      maxConcurrentActiveJobs: 2,
      maxScheduledJobs: 2,
      allowScheduledQueueWhenBusy: true,
    };
    await promoteQueuedJobs(tx as unknown as PrismaTx, 'p', plan, owners);
    expect([...owners]).toEqual(['s']);
    expect(tx.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: { id: true, seekerUserId: true } }),
    );
  });
});
