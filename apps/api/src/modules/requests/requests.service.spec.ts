import type {
  Address,
  ServiceCategory,
  ServiceRequest,
  ServiceRequestStatus,
} from '@homeservicemarketplace/database';

import type { AddressRepository } from '../../infrastructure/persistence/addresses/address.repository';
import type { ServiceCategoryRepository } from '../../infrastructure/persistence/services/service-category.repository';
import type {
  ServiceRequestRepository,
  ServiceRequestWithCategory,
} from '../../infrastructure/persistence/requests/service-request.repository';
import type { ServiceRequestEventRepository } from '../../infrastructure/persistence/requests/service-request-event.repository';
import type { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import type { RequestAvailableAudience } from './outbox/request-available.handler';
import type { ResourceChangeService } from '../resource-change.service';
import { RequestsService } from './requests.service';
import type { RequestMediaService } from '../media/request-media.service';
import { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { randomUUID } from 'node:crypto';

// R07 — a generated value, not a literal: a fixed placeholder key here was
// reported by the secret scanner as a generic API key.
const REPLAY_KEY = randomUUID();

// In-memory tx that just calls the supplied callback with `undefined`
// — no real Prisma transaction is required for these unit tests
// because every repository method is mocked.
// Sprint 6 — the runner hands the callback a SENTINEL rather than undefined,
// so a test can prove that a write was handed the transaction instead of
// merely that it was called. With `undefined` the two are indistinguishable,
// and "did the outbox enqueue join the creation transaction" is precisely the
// property that must not silently regress.
export const TX_SENTINEL = { __tx: 'creation' } as unknown as PrismaTx;

function makeTx(): TransactionRunner {
  return {
    run: <T>(fn: (tx: PrismaTx) => Promise<T>) => fn(TX_SENTINEL),
  } as unknown as TransactionRunner;
}

function makeCategory(overrides: Partial<ServiceCategory> = {}): ServiceCategory {
  return {
    id: 'cat-1',
    slug: 'plumbing',
    labelEn: 'Plumbing',
    labelAr: 'سباكة',
    icon: '🔧',
    sortOrder: 0,
    // Sprint 8 — flat categories are leaves at the root.
    parentId: null,
    isLeaf: true,
    isActive: true,
    createdAt: new Date('2026-04-26T00:00:00.000Z'),
    updatedAt: new Date('2026-04-26T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeAddress(overrides: Partial<Address> = {}): Address {
  return {
    id: 'addr-1',
    userId: 'user-1',
    label: 'Home',
    type: 'HOME',
    line1: '4 Main St',
    city: 'Riyadh',
    country: 'SA',
    lat: null,
    lng: null,
    isDefault: true,
    createdAt: new Date('2026-04-27T00:00:00.000Z'),
    updatedAt: new Date('2026-04-27T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeRequest(overrides: Partial<ServiceRequest> = {}): ServiceRequestWithCategory {
  const baseDate = new Date('2026-04-28T00:00:00.000Z');
  return {
    currency: null,
    countryCode: null,
    id: 'req-1',
    publicCode: 'R268K4M2P',
    targetProviderId: null,
    seekerUserId: 'user-1',
    categoryId: 'cat-1',
    customServiceText: null,
    description: null,
    idempotencyKey: null,
    mediaUrls: [],
    status: 'OPEN_FOR_BIDS' as ServiceRequestStatus,
    scheduleType: 'ASAP',
    scheduledAt: null,
    addressId: 'addr-1',
    locationCityKey: null,
    verifiedNeighborhoodId: null,
    locationLat: null,
    locationLng: null,
    addressSnapshot: {
      label: 'Home',
      line1: '4 Main St',
      city: 'Riyadh',
      country: 'SA',
      lat: null,
      lng: null,
    },
    createdAt: baseDate,
    updatedAt: baseDate,
    deletedAt: null,
    ...overrides,
    category: makeCategory(),
  };
}

interface Mocks {
  requests: {
    listForSeeker: jest.Mock;
    findOwned: jest.Mock;
    findByIdempotencyKey: jest.Mock;
    create: jest.Mock;
    updateOwned: jest.Mock;
    setStatusOwned: jest.Mock;
    lockOwnedForLifecycle: jest.Mock;
    lockPublicationAccess: jest.Mock;
  };
  events: { create: jest.Mock; listForRequest: jest.Mock };
  addresses: { findOwned: jest.Mock };
  categories: { findById: jest.Mock };
  // Sprint 6 — fan-out is an outbox enqueue inside the creation transaction.
  // The recipient resolution, notification writes, and realtime publishes
  // moved to RequestAvailable*Handler and are tested there.
  outbox: { enqueue: jest.Mock };
  // R06 — the attachment authority, called inside the creation transaction.
  requestMedia: { resolveClaimable: jest.Mock; claim: jest.Mock };
}

function makeMocks(over: Partial<Mocks> = {}): Mocks {
  return {
    requests: {
      listForSeeker: jest.fn().mockResolvedValue([]),
      findOwned: jest.fn().mockResolvedValue(null),
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(makeRequest()),
      updateOwned: jest.fn().mockResolvedValue({ count: 0 }),
      setStatusOwned: jest.fn().mockResolvedValue({ count: 0 }),
      lockOwnedForLifecycle: jest.fn().mockResolvedValue(true),
      lockPublicationAccess: jest.fn().mockResolvedValue(true),
      ...(over.requests ?? {}),
    },
    events: {
      create: jest.fn().mockResolvedValue({ id: 'evt-1' }),
      listForRequest: jest.fn().mockResolvedValue([]),
      ...(over.events ?? {}),
    },
    addresses: {
      findOwned: jest.fn().mockResolvedValue(makeAddress()),
      ...(over.addresses ?? {}),
    },
    categories: {
      findById: jest.fn().mockResolvedValue(makeCategory()),
      ...(over.categories ?? {}),
    },
    outbox: {
      enqueue: jest.fn().mockResolvedValue({ id: 'outbox-1' }),
      ...(over.outbox ?? {}),
    },
    requestMedia: {
      resolveClaimable: jest.fn().mockResolvedValue([]),
      claim: jest.fn().mockResolvedValue(undefined),
      ...(over.requestMedia ?? {}),
    },
  };
}

function makeService(
  m: Mocks,
  changes?: ResourceChangeService,
  audience?: RequestAvailableAudience,
) {
  return new RequestsService(
    m.requests as unknown as ServiceRequestRepository,
    m.events as unknown as ServiceRequestEventRepository,
    m.addresses as unknown as AddressRepository,
    m.categories as unknown as ServiceCategoryRepository,
    makeTx(),
    // Sprint 6 — the service enqueues an outbox event instead of resolving
    // recipients and writing notifications inline.
    m.outbox as unknown as OutboxRepository,
    m.requestMedia as unknown as RequestMediaService,
    undefined,
    undefined,
    changes,
    audience,
  );
}

describe('RequestsService', () => {
  describe('hosted service market', () => {
    beforeEach(() => {
      jest.replaceProperty(process, 'env', {
        ...process.env,
        NODE_ENV: 'production',
        APP_ENV: 'prod',
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(['SY', 'Syria', 'Syrian Arab Republic', 'سوريا', 'سورية', 'الجمهورية العربية السورية'])(
      'stores an explicit %s address in SYP',
      async (country) => {
        const m = makeMocks();
        await makeService(m).create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'ASAP',
          manualAddress: { line1: 'Main', city: 'Aleppo', country },
        });
        expect(m.requests.create).toHaveBeenCalledWith(
          expect.objectContaining({ countryCode: 'SY', currency: 'SYP' }),
          TX_SENTINEL,
        );
      },
    );

    it.each([
      { addressId: 'addr-1' },
      { manualAddress: { line1: 'Main', city: 'Toronto', country: 'CA' } },
      { manualAddress: { line1: 'Main', city: 'Aleppo' } },
    ])('refuses a saved or manual address without a Syrian market (%j)', async (address) => {
      const m = makeMocks();
      await expect(
        makeService(m).create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'ASAP',
          ...address,
        }),
      ).rejects.toMatchObject({ status: 400, details: { reason: 'REQUEST_COUNTRY_REQUIRED' } });
      expect(m.requests.create).not.toHaveBeenCalled();
      expect(m.outbox.enqueue).not.toHaveBeenCalled();
    });

    it('keeps old requests readable but never reopens them under the new terms', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(
        makeRequest({ status: 'CANCELLED', countryCode: 'SA', currency: 'SAR' }),
      );
      const service = makeService(m);
      await expect(service.detail('user-1', 'req-1')).resolves.toMatchObject({ currency: 'SAR' });
      await expect(service.reopen('user-1', 'req-1')).rejects.toMatchObject({
        status: 409,
        details: { reason: 'REQUEST_CURRENCY_MISMATCH' },
      });
      expect(m.requests.setStatusOwned).not.toHaveBeenCalled();
      expect(m.outbox.enqueue).not.toHaveBeenCalled();
    });
  });

  // ─── create ──────────────────────────────────────────────────────────
  describe('create', () => {
    it('creates a request from an owned addressId and snapshots from the DB row', async () => {
      const m = makeMocks();
      m.addresses.findOwned.mockResolvedValue(
        makeAddress({ label: 'Office', line1: 'King Fahd Rd', city: 'Riyadh' }),
      );
      const out = await makeService(m).create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
      });
      expect(out.status).toBe('OPEN_FOR_BIDS');
      // The snapshot stored on the request must come from the DB row,
      // NOT from any client-supplied fields.
      const passed = m.requests.create.mock.calls[0]?.[0];
      expect(passed.addressSnapshot).toEqual({
        label: 'Office',
        line1: 'King Fahd Rd',
        city: 'Riyadh',
        // Sprint 7.x — case-insensitive city filter. Snapshot
        // writers also persist a lowercase-trimmed `cityKey` so the
        // available-requests filter can match without losing display
        // casing on the wire.
        cityKey: 'riyadh',
        country: 'SA',
        lat: null,
        lng: null,
      });
      // userId comes from the session, not from the wire.
      expect(passed.seekerUserId).toBe('user-1');
      // A REQUEST_CREATED event is emitted in the same transaction.
      expect(m.events.create).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'REQUEST_CREATED', actorUserId: 'user-1' }),
        TX_SENTINEL,
      );
    });

    it('creates a request from a manualAddress when no addressId is supplied', async () => {
      const m = makeMocks();
      await makeService(m).create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        manualAddress: { line1: 'Main', city: 'Jeddah', country: 'SA' },
      });
      expect(m.addresses.findOwned).not.toHaveBeenCalled();
      const passed = m.requests.create.mock.calls[0]?.[0];
      expect(passed.addressId).toBeNull();
      expect(passed.addressSnapshot).toEqual({
        label: null,
        line1: 'Main',
        city: 'Jeddah',
        cityKey: 'jeddah',
        country: 'SA',
        lat: null,
        lng: null,
      });
    });

    it('rejects with VALIDATION_ERROR when neither categoryId nor customServiceText is present', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).create('user-1', {
          scheduleType: 'ASAP',
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(m.requests.create).not.toHaveBeenCalled();
    });

    it('rejects with VALIDATION_ERROR for an unknown categoryId', async () => {
      const m = makeMocks({ categories: { findById: jest.fn().mockResolvedValue(null) } });
      await expect(
        makeService(m).create('user-1', {
          categoryId: 'cat-bogus',
          scheduleType: 'ASAP',
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(m.requests.create).not.toHaveBeenCalled();
    });

    it('rejects with VALIDATION_ERROR for an inactive category', async () => {
      const m = makeMocks({
        categories: {
          findById: jest.fn().mockResolvedValue(makeCategory({ isActive: false })),
        },
      });
      await expect(
        makeService(m).create('user-1', {
          categoryId: 'cat-inactive',
          scheduleType: 'ASAP',
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('rejects with NOT_FOUND when the addressId belongs to another user', async () => {
      // findOwned returns null for a foreign address (its where clause
      // matches { id, userId, deletedAt: null }), so the service can't
      // distinguish "doesn't exist" from "owned by someone else" — and
      // shouldn't, since that would leak existence of another user's row.
      const m = makeMocks({ addresses: { findOwned: jest.fn().mockResolvedValue(null) } });
      await expect(
        makeService(m).create('user-attacker', {
          categoryId: 'cat-1',
          scheduleType: 'ASAP',
          addressId: 'addr-victim',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
      expect(m.requests.create).not.toHaveBeenCalled();
    });

    it('requires scheduledAt when scheduleType is LATER', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'LATER',
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('rejects a LATER request scheduled in the past', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'LATER',
          scheduledAt: new Date(Date.now() - 60_000).toISOString(),
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(m.requests.create).not.toHaveBeenCalled();
    });

    it('accepts a LATER request scheduled in the future', async () => {
      const m = makeMocks();
      await makeService(m).create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'LATER',
        scheduledAt: new Date(Date.now() + 60_000).toISOString(),
        addressId: 'addr-1',
      });
      expect(m.requests.create).toHaveBeenCalledTimes(1);
    });

    it('returns the existing request for a repeated idempotency key', async () => {
      const replay = makeRequest({ id: 'req-replayed', idempotencyKey: REPLAY_KEY });
      const m = makeMocks();
      m.requests.findByIdempotencyKey.mockResolvedValue(replay);

      const out = await makeService(m).create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
        idempotencyKey: REPLAY_KEY,
      });

      expect(out.id).toBe('req-replayed');
      expect(m.requests.create).not.toHaveBeenCalled();
      expect(m.events.create).not.toHaveBeenCalled();
      expect(m.outbox.enqueue).not.toHaveBeenCalled();
    });

    it('returns an existing LATER request even when its scheduled time has passed before retry', async () => {
      const scheduledAt = new Date(Date.now() - 60_000).toISOString();
      const replay = makeRequest({
        id: 'req-replayed-later',
        idempotencyKey: REPLAY_KEY,
        scheduleType: 'LATER',
        scheduledAt: new Date(scheduledAt),
      });
      const m = makeMocks();
      m.requests.findByIdempotencyKey.mockResolvedValue(replay);

      const out = await makeService(m).create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'LATER',
        scheduledAt,
        addressId: 'addr-1',
        idempotencyKey: REPLAY_KEY,
      });

      expect(out.id).toBe('req-replayed-later');
      expect(m.requests.create).not.toHaveBeenCalled();
      expect(m.events.create).not.toHaveBeenCalled();
      expect(m.outbox.enqueue).not.toHaveBeenCalled();
    });

    it('blocks new publications and reopening after withdrawal while preserving existing work', async () => {
      const m = makeMocks();
      m.requests.lockPublicationAccess.mockResolvedValue(false);
      const service = makeService(m);
      await expect(
        service.create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'ASAP',
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(service.reopen('user-1', 'req-1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(m.requests.lockPublicationAccess).toHaveBeenCalledWith('user-1', TX_SENTINEL);
      expect(m.requests.create).not.toHaveBeenCalled();
      expect(m.requests.setStatusOwned).not.toHaveBeenCalled();
      expect(m.outbox.enqueue).not.toHaveBeenCalled();
      m.requests.findOwned.mockResolvedValue(makeRequest());
      await expect(service.detail('user-1', 'req-1')).resolves.toMatchObject({ id: 'req-1' });
    });

    it('passes a new idempotency key into the request insert', async () => {
      const m = makeMocks();
      await makeService(m).create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
        idempotencyKey: REPLAY_KEY,
      });
      expect(m.requests.create).toHaveBeenCalledWith(
        expect.objectContaining({ idempotencyKey: REPLAY_KEY }),
        TX_SENTINEL,
      );
    });

    it('rejects scheduledAt when scheduleType is ASAP', async () => {
      const m = makeMocks();
      await expect(
        makeService(m).create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'ASAP',
          scheduledAt: '2026-05-01T10:00:00Z',
          addressId: 'addr-1',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('accepts customServiceText without a categoryId', async () => {
      const m = makeMocks();
      await makeService(m).create('user-1', {
        customServiceText: 'Need help moving a couch',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
      });
      expect(m.requests.create.mock.calls[0]?.[0].customServiceText).toBe(
        'Need help moving a couch',
      );
      expect(m.categories.findById).not.toHaveBeenCalled();
    });
  });

  // ─── list / detail ───────────────────────────────────────────────────
  describe('list / detail', () => {
    it('list scopes by seekerUserId and forwards status filter', async () => {
      const m = makeMocks();
      m.requests.listForSeeker.mockResolvedValue([makeRequest()]);
      const out = await makeService(m).list('user-1', { status: 'OPEN_FOR_BIDS' });
      expect(out.items).toHaveLength(1);
      expect(out.nextCursor).toBeNull();
      expect(m.requests.listForSeeker).toHaveBeenCalledWith(
        expect.objectContaining({ seekerUserId: 'user-1', status: 'OPEN_FOR_BIDS' }),
      );
    });

    it('list returns a nextCursor when there are more rows than the page size', async () => {
      const m = makeMocks();
      const rows = Array.from({ length: 11 }, (_, i) => makeRequest({ id: `req-${i}` }));
      m.requests.listForSeeker.mockResolvedValue(rows);
      const out = await makeService(m).list('user-1', { limit: 10 });
      expect(out.items).toHaveLength(10);
      expect(out.nextCursor).toBe('req-9');
    });

    it('detail returns the row when owned', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(makeRequest());
      const out = await makeService(m).detail('user-1', 'req-1');
      expect(out.id).toBe('req-1');
    });

    it('detail/list surface the persisted mediaUrls (always an array)', async () => {
      const m = makeMocks();
      const media = ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'];
      m.requests.findOwned.mockResolvedValue(makeRequest({ mediaUrls: media }));
      const detail = await makeService(m).detail('user-1', 'req-1');
      expect(detail.mediaUrls).toEqual(media);

      m.requests.listForSeeker.mockResolvedValue([makeRequest({ mediaUrls: [] })]);
      const list = await makeService(m).list('user-1', {});
      expect(list.items[0]!.mediaUrls).toEqual([]);
    });

    it('detail rejects with NOT_FOUND when the request is not owned', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(null);
      await expect(makeService(m).detail('user-attacker', 'req-victim')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });

    it('persistence-only fields (seekerUserId, createdAt, updatedAt, deletedAt) never escape the DTO', async () => {
      const m = makeMocks();
      m.requests.listForSeeker.mockResolvedValue([makeRequest()]);
      const out = await makeService(m).list('user-1', {});
      const dto = out.items[0];
      expect(dto).not.toHaveProperty('seekerUserId');
      expect(dto).not.toHaveProperty('deletedAt');
      // bidsCount is always 0 — bids slice not yet shipped.
      expect(dto.bidsCount).toBe(0);
    });
  });

  // ─── update ──────────────────────────────────────────────────────────
  describe('update', () => {
    it('patches an owned OPEN_FOR_BIDS request and emits REQUEST_UPDATED with changed fields', async () => {
      const m = makeMocks();
      m.requests.findOwned
        .mockResolvedValueOnce(makeRequest()) // ownership / preconditions check
        .mockResolvedValueOnce(makeRequest({ description: 'updated' })); // post-update reload
      m.requests.updateOwned.mockResolvedValue({ count: 1 });
      const out = await makeService(m).update('user-1', 'req-1', {
        description: 'updated',
      });
      expect(out.description).toBe('updated');
      expect(m.events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'REQUEST_UPDATED',
          metadata: { changed: ['description'] },
        }),
        TX_SENTINEL,
      );
    });

    it.each([
      { patch: { description: 'new' }, stored: { description: 'new' }, rematch: false },
      { patch: { addressId: 'addr-2' }, stored: { addressId: 'addr-2' }, rematch: false },
      { patch: { addressId: 'addr-2' }, stored: { locationCityKey: 'riyadh' }, rematch: true },
      { patch: { categoryId: 'cat-2' }, stored: { categoryId: 'cat-2' }, rematch: true },
    ])(
      'rechecks eligibility only on changed matching columns for $stored',
      async ({ patch, stored, rematch }) => {
        const m = makeMocks();
        m.categories.findById.mockResolvedValue(makeCategory({ id: 'cat-2' }));
        m.requests.findOwned
          .mockResolvedValueOnce(makeRequest())
          .mockResolvedValueOnce(makeRequest(stored));
        m.requests.updateOwned.mockResolvedValue({ count: 1 });
        const changes = { notify: jest.fn(), requestChanged: jest.fn() };
        const audience = {} as RequestAvailableAudience;
        await makeService(m, changes as unknown as ResourceChangeService, audience).update(
          'user-1',
          'req-1',
          patch,
        );
        expect(changes.requestChanged).toHaveBeenCalledWith(
          'req-1',
          ['user-1'],
          rematch ? audience : undefined,
          expect.objectContaining({ eventId: 'evt-1', matcher: audience }),
        );
        expect(m.outbox.enqueue).not.toHaveBeenCalled();
      },
    );

    it('rejects update when the request is not OPEN_FOR_BIDS (CANCELLED)', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(
        makeRequest({ status: 'CANCELLED' as ServiceRequestStatus }),
      );
      await expect(
        makeService(m).update('user-1', 'req-1', { description: 'sneaky' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(m.requests.updateOwned).not.toHaveBeenCalled();
    });

    it('rejects update across users (NOT_FOUND, not 200)', async () => {
      const m = makeMocks();
      // The owner-scoped lock finds no row for a foreign id.
      m.requests.lockOwnedForLifecycle.mockResolvedValue(false);
      m.requests.findOwned.mockResolvedValue(null);
      await expect(
        makeService(m).update('user-attacker', 'req-victim', { description: 'pwn' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(m.requests.lockOwnedForLifecycle).toHaveBeenCalledWith(
        'req-victim',
        'user-attacker',
        TX_SENTINEL,
      );
      expect(m.requests.findOwned).not.toHaveBeenCalled();
      expect(m.requests.updateOwned).not.toHaveBeenCalled();
    });

    // K04 — the audit race: the state checked must be the state written to.
    it('takes the lifecycle lock before reading the request it will edit', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(makeRequest());
      m.requests.updateOwned.mockResolvedValue({ count: 1 });
      await makeService(m).update('user-1', 'req-1', { description: 'updated' });
      expect(m.requests.lockOwnedForLifecycle).toHaveBeenCalledWith('req-1', 'user-1', TX_SENTINEL);
      expect(m.requests.lockOwnedForLifecycle.mock.invocationCallOrder[0]).toBeLessThan(
        m.requests.findOwned.mock.invocationCallOrder[0],
      );
    });

    it('writes only while the request is still OPEN_FOR_BIDS', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(makeRequest());
      m.requests.updateOwned.mockResolvedValue({ count: 1 });
      await makeService(m).update('user-1', 'req-1', { description: 'updated' });
      expect(m.requests.updateOwned).toHaveBeenCalledWith(
        'req-1',
        'user-1',
        expect.objectContaining({ description: 'updated' }),
        'OPEN_FOR_BIDS',
        TX_SENTINEL,
      );
    });

    it('reports a write that matched no open row as a conflict, with no audit event', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(makeRequest());
      m.requests.updateOwned.mockResolvedValue({ count: 0 });
      await expect(
        makeService(m).update('user-1', 'req-1', { description: 'updated' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(m.events.create).not.toHaveBeenCalled();
    });
  });

  // ─── cancel / reopen ─────────────────────────────────────────────────
  describe('cancel / reopen', () => {
    it('cancel: OPEN_FOR_BIDS → CANCELLED + REQUEST_CANCELLED event', async () => {
      const m = makeMocks();
      m.requests.findOwned
        .mockResolvedValueOnce(makeRequest()) // preconditions
        .mockResolvedValueOnce(makeRequest({ status: 'CANCELLED' as ServiceRequestStatus })); // reload
      m.requests.setStatusOwned.mockResolvedValue({ count: 1 });
      const out = await makeService(m).cancel('user-1', 'req-1');
      expect(out.status).toBe('CANCELLED');
      expect(m.requests.setStatusOwned).toHaveBeenCalledWith(
        'req-1',
        'user-1',
        ['OPEN_FOR_BIDS'],
        'CANCELLED',
        TX_SENTINEL,
      );
      expect(m.events.create).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'REQUEST_CANCELLED' }),
        TX_SENTINEL,
      );
    });

    it('cancel: rejects with CONFLICT when already CANCELLED', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(
        makeRequest({ status: 'CANCELLED' as ServiceRequestStatus }),
      );
      await expect(makeService(m).cancel('user-1', 'req-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(m.requests.setStatusOwned).not.toHaveBeenCalled();
    });

    it('cancel: cross-user attempt → NOT_FOUND (no existence leak)', async () => {
      const m = makeMocks();
      m.requests.lockOwnedForLifecycle.mockResolvedValue(false);
      m.requests.findOwned.mockResolvedValue(null);
      await expect(makeService(m).cancel('user-attacker', 'req-victim')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(m.requests.setStatusOwned).not.toHaveBeenCalled();
    });

    it.each(['cancel', 'reopen'] as const)(
      '%s takes the lifecycle lock before reading the request',
      async (command) => {
        const m = makeMocks();
        m.requests.findOwned.mockResolvedValue(
          makeRequest(command === 'reopen' ? { status: 'CANCELLED' as ServiceRequestStatus } : {}),
        );
        m.requests.setStatusOwned.mockResolvedValue({ count: 1 });
        await makeService(m)[command]('user-1', 'req-1');
        expect(m.requests.lockOwnedForLifecycle.mock.invocationCallOrder[0]).toBeLessThan(
          m.requests.findOwned.mock.invocationCallOrder[0],
        );
      },
    );

    it('reopen: CANCELLED → OPEN_FOR_BIDS + REQUEST_REOPENED event', async () => {
      const m = makeMocks();
      m.requests.findOwned
        .mockResolvedValueOnce(makeRequest({ status: 'CANCELLED' as ServiceRequestStatus }))
        .mockResolvedValueOnce(makeRequest());
      m.requests.setStatusOwned.mockResolvedValue({ count: 1 });
      const out = await makeService(m).reopen('user-1', 'req-1');
      expect(out.status).toBe('OPEN_FOR_BIDS');
      expect(m.requests.setStatusOwned).toHaveBeenCalledWith(
        'req-1',
        'user-1',
        ['CANCELLED'],
        'OPEN_FOR_BIDS',
        TX_SENTINEL,
      );
      expect(m.events.create).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'REQUEST_REOPENED' }),
        TX_SENTINEL,
      );
    });

    it('reopen: rejects with CONFLICT when the request is OPEN_FOR_BIDS (not cancelled)', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(makeRequest()); // status is OPEN_FOR_BIDS
      await expect(makeService(m).reopen('user-1', 'req-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });
  });

  // ─── timeline ────────────────────────────────────────────────────────
  describe('timeline', () => {
    it('returns the events for an owned request, oldest first', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(makeRequest());
      const events = [
        {
          id: 'e1',
          requestId: 'req-1',
          actorUserId: 'user-1',
          type: 'REQUEST_CREATED',
          metadata: null,
          createdAt: new Date('2026-04-28T00:00:00.000Z'),
        },
        {
          id: 'e2',
          requestId: 'req-1',
          actorUserId: 'user-1',
          type: 'REQUEST_CANCELLED',
          metadata: null,
          createdAt: new Date('2026-04-28T01:00:00.000Z'),
        },
      ];
      m.events.listForRequest.mockResolvedValue(events);
      const out = await makeService(m).timeline('user-1', 'req-1');
      expect(out.items.map((e) => e.type)).toEqual(['REQUEST_CREATED', 'REQUEST_CANCELLED']);
      // actorUserId is intentionally NOT in the wire event.
      for (const e of out.items) {
        expect(e).not.toHaveProperty('actorUserId');
      }
    });

    it('rejects with NOT_FOUND when the request is not owned', async () => {
      const m = makeMocks();
      m.requests.findOwned.mockResolvedValue(null);
      await expect(makeService(m).timeline('user-attacker', 'req-victim')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(m.events.listForRequest).not.toHaveBeenCalled();
    });
  });

  // ─── error contract ──────────────────────────────────────────────────
  it('throws AppError on every error path (no raw Prisma errors leak)', async () => {
    const m = makeMocks();
    m.requests.findOwned.mockResolvedValue(null);
    const svc = makeService(m);
    await Promise.all([
      expect(svc.detail('u', 'r')).rejects.toBeInstanceOf(AppError),
      expect(svc.update('u', 'r', { description: 'x' })).rejects.toBeInstanceOf(AppError),
      expect(svc.cancel('u', 'r')).rejects.toBeInstanceOf(AppError),
      expect(svc.reopen('u', 'r')).rejects.toBeInstanceOf(AppError),
      expect(svc.timeline('u', 'r')).rejects.toBeInstanceOf(AppError),
    ]);
  });

  // ─── address-snapshot immutability ───────────────────────────────────
  it('a later edit of the source Address row does not mutate the request snapshot', async () => {
    // Two scenarios using the same RequestsService instance:
    //   1) create at T1 → snapshot frozen with the address as-of T1
    //   2) the source address mutates at T2 → repository.create still
    //      receives the T1 snapshot we passed in
    const m = makeMocks();
    const t1Address = makeAddress({ label: 'Home', line1: 'Old', city: 'Riyadh' });
    m.addresses.findOwned.mockResolvedValueOnce(t1Address);
    await makeService(m).create('user-1', {
      categoryId: 'cat-1',
      scheduleType: 'ASAP',
      addressId: 'addr-1',
    });
    const passedAtT1 = m.requests.create.mock.calls[0]?.[0].addressSnapshot;
    // Simulate the source address being edited later.
    t1Address.label = 'Old Place';
    t1Address.line1 = 'New';
    expect(passedAtT1).toEqual({
      label: 'Home',
      line1: 'Old',
      city: 'Riyadh',
      cityKey: 'riyadh',
      country: 'SA',
      lat: null,
      lng: null,
    });
  });

  // ─── Sprint 6 — fan-out is enqueued, not performed ───────────────────
  //
  // The inline fan-out these tests used to cover is gone. What this service
  // owes now is narrower and stronger: record the obligation to announce, in
  // the same transaction as the request, and nothing else. Who receives it
  // and how is RequestAvailable*Handler's job and is tested there.
  describe('create (outbox fan-out)', () => {
    it('enqueues exactly one request.available event', async () => {
      const m = makeMocks();
      const svc = makeService(m);

      await svc.create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
      } as never);

      expect(m.outbox.enqueue).toHaveBeenCalledTimes(1);
      const [event] = m.outbox.enqueue.mock.calls[0];
      expect(event.eventType).toBe('request.available');
      expect(event.aggregateType).toBe('ServiceRequest');
      expect(event.aggregateId).toBe('req-1');
    });

    it('enqueues INSIDE the creation transaction', async () => {
      // The whole guarantee. Passing no tx would recreate the dual-write the
      // outbox exists to remove: the request could commit while the
      // announcement silently vanished.
      const m = makeMocks();
      const svc = makeService(m);

      await svc.create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
      } as never);

      const [, tx] = m.outbox.enqueue.mock.calls[0];
      // The SAME transaction object the runner handed the callback — not just
      // "some tx". Passing a different one, or none, would recreate the
      // dual-write the outbox exists to remove.
      expect(tx).toBe(TX_SENTINEL);
      // And the request row itself went through that same transaction.
      expect(m.requests.create).toHaveBeenCalledWith(expect.anything(), TX_SENTINEL);
    });

    it('carries a self-contained location snapshot in the payload', async () => {
      // The worker must never re-read the request row: by the time it runs,
      // the row may be cancelled or edited, and fanning out its CURRENT state
      // would announce something that never happened.
      const m = makeMocks();
      const svc = makeService(m);

      await svc.create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
      } as never);

      const [event] = m.outbox.enqueue.mock.calls[0];
      expect(event.payload).toEqual(
        expect.objectContaining({
          requestId: 'req-1',
          seekerUserId: 'user-1',
          categoryId: expect.anything(),
        }),
      );
      // cityKey must be present as a key even when null, so the handler can
      // distinguish "no city" from "field missing from an older payload".
      expect(Object.keys(event.payload)).toEqual(expect.arrayContaining(['cityKey', 'lat', 'lng']));
    });

    it('uses a dedupe key derived from the request id', async () => {
      const m = makeMocks();
      const svc = makeService(m);

      await svc.create('user-1', {
        categoryId: 'cat-1',
        scheduleType: 'ASAP',
        addressId: 'addr-1',
      } as never);

      const [event] = m.outbox.enqueue.mock.calls[0];
      expect(event.dedupeKey).toBe('request-available:req-1');
    });

    it('lets an enqueue failure fail the whole create', async () => {
      // Deliberate coupling. A request nobody is told about is not a request,
      // so the correct response to "cannot record the announcement" is to
      // refuse the write rather than to commit it silently unannounced —
      // which is exactly what the old best-effort loop did.
      const m = makeMocks();
      m.outbox.enqueue = jest.fn().mockRejectedValue(new Error('outbox down'));
      const svc = makeService(m);

      await expect(
        svc.create('user-1', {
          categoryId: 'cat-1',
          scheduleType: 'ASAP',
          addressId: 'addr-1',
        } as never),
      ).rejects.toThrow(/outbox down/);
    });
  });
});

describe('RequestsService — create with attachments (R06)', () => {
  const body = {
    categoryId: 'cat-1',
    scheduleType: 'ASAP' as const,
    addressId: 'addr-1',
  };

  it('derives mediaUrls from the claimed assets, never from the body', async () => {
    const m = makeMocks({
      requestMedia: {
        resolveClaimable: jest.fn().mockResolvedValue([
          { id: 'asset-b', fileUrl: 'https://media.test/requests/ref/b.jpg' },
          { id: 'asset-a', fileUrl: 'https://media.test/requests/ref/a.jpg' },
        ]),
        claim: jest.fn().mockResolvedValue(undefined),
      },
    });

    await makeService(m).create('user-1', { ...body, mediaAssetIds: ['asset-b', 'asset-a'] });

    expect(m.requestMedia.resolveClaimable).toHaveBeenCalledWith(TX_SENTINEL, 'user-1', [
      'asset-b',
      'asset-a',
    ]);
    expect(m.requests.create.mock.calls[0][0].mediaUrls).toEqual([
      'https://media.test/requests/ref/b.jpg',
      'https://media.test/requests/ref/a.jpg',
    ]);
  });

  it('claims with the seeker from the session and the new request id, in the same transaction', async () => {
    const m = makeMocks();
    await makeService(m).create('user-1', { ...body, mediaAssetIds: ['asset-a'] });

    expect(m.requestMedia.claim).toHaveBeenCalledWith(TX_SENTINEL, {
      userId: 'user-1',
      requestId: 'req-1',
      assetIds: ['asset-a'],
    });
    // Insert, then claim, then the event and the announcement.
    const order = [
      m.requests.create.mock.invocationCallOrder[0],
      m.requestMedia.claim.mock.invocationCallOrder[0],
      m.events.create.mock.invocationCallOrder[0],
      m.outbox.enqueue.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('creates nothing when an attachment cannot be resolved', async () => {
    const refusal = Object.assign(new Error('unavailable'), { code: 'CONFLICT', status: 409 });
    const m = makeMocks({
      requestMedia: { resolveClaimable: jest.fn().mockRejectedValue(refusal), claim: jest.fn() },
    });

    await expect(
      makeService(m).create('user-1', { ...body, mediaAssetIds: ['someone-elses'] }),
    ).rejects.toBe(refusal);
    expect(m.requests.create).not.toHaveBeenCalled();
    expect(m.outbox.enqueue).not.toHaveBeenCalled();
  });

  it('announces nothing when the claim loses a race', async () => {
    const refusal = Object.assign(new Error('lost'), { code: 'CONFLICT', status: 409 });
    const m = makeMocks({
      requestMedia: {
        resolveClaimable: jest.fn().mockResolvedValue([{ id: 'asset-a', fileUrl: 'u' }]),
        claim: jest.fn().mockRejectedValue(refusal),
      },
    });

    await expect(
      makeService(m).create('user-1', { ...body, mediaAssetIds: ['asset-a'] }),
    ).rejects.toBe(refusal);
    // The throw leaves the transaction callback, which is what rolls the insert
    // back. Real rollback is proved in the R06 integration suite.
    expect(m.events.create).not.toHaveBeenCalled();
    expect(m.outbox.enqueue).not.toHaveBeenCalled();
  });

  it('a request without media claims nothing and stores an empty list', async () => {
    const m = makeMocks();
    await makeService(m).create('user-1', body);
    expect(m.requestMedia.resolveClaimable).toHaveBeenCalledWith(TX_SENTINEL, 'user-1', []);
    expect(m.requests.create.mock.calls[0][0].mediaUrls).toEqual([]);
  });
});

describe('RequestsService — R07 past-schedule rule applies only where the time is set', () => {
  const base = { categoryId: 'cat-1', addressId: 'addr-1' };
  const later = (ms: number) => ({
    ...base,
    scheduleType: 'LATER' as const,
    scheduledAt: new Date(Date.now() + ms).toISOString(),
  });

  it('refuses a past schedule on create, with a machine-readable reason', async () => {
    const m = makeMocks();
    await expect(makeService(m).create('user-1', later(-3_600_000))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
      details: { reason: 'SCHEDULE_IN_PAST' },
    });
    expect(m.requests.create).not.toHaveBeenCalled();
  });

  it('accepts a future schedule', async () => {
    const m = makeMocks();
    await expect(makeService(m).create('user-1', later(3_600_000))).resolves.toBeDefined();
  });

  it('refuses an unparseable schedule', async () => {
    const m = makeMocks();
    await expect(
      makeService(m).create('user-1', { ...base, scheduleType: 'LATER', scheduledAt: 'soon' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('still allows an unrelated edit to a request whose time has passed', async () => {
    // The rule used to live in the shared type check, which update re-runs
    // against the merged row: every edit of such a request was refused.
    const stale = makeRequest({
      scheduleType: 'LATER',
      scheduledAt: new Date(Date.now() - 86_400_000),
    });
    const m = makeMocks();
    m.requests.findOwned.mockResolvedValue(stale);
    m.requests.updateOwned.mockResolvedValue({ count: 1 });

    await expect(
      makeService(m).update('user-1', 'req-1', { description: 'now with detail' }),
    ).resolves.toBeDefined();
    expect(m.requests.updateOwned).toHaveBeenCalled();
  });

  it('refuses moving a request to a past time', async () => {
    const m = makeMocks();
    m.requests.findOwned.mockResolvedValue(makeRequest());
    await expect(
      makeService(m).update('user-1', 'req-1', {
        scheduledAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
    ).rejects.toMatchObject({ details: { reason: 'SCHEDULE_IN_PAST' } });
    expect(m.requests.updateOwned).not.toHaveBeenCalled();
  });
});
