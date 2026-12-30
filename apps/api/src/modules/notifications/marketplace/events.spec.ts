import type { PrismaTx } from '@homeservicemarketplace/database';
import { enqueueMarketplaceEvent, isMarketplacePayload, MARKETPLACE_EVENT } from './events';

describe('marketplace outbox', () => {
  it('distinguishes every role transition but deduplicates replayed writes', async () => {
    const createMany = jest.fn();
    const tx = { outboxEvent: { createMany } } as unknown as PrismaTx;
    const before = Date.now();
    for (const registeredAs of ['customer', 'customer', 'provider', 'admin'] as const) {
      await enqueueMarketplaceEvent(tx, { event: 'registered', userId: 'account-1', registeredAs });
    }
    const writes = createMany.mock.calls.map(([args]) => args);
    expect(
      writes.every(
        ({ skipDuplicates, data }) =>
          skipDuplicates &&
          data.eventType === MARKETPLACE_EVENT &&
          isMarketplacePayload(data.payload),
      ),
    ).toBe(true);
    const [first, second, provider, admin] = writes.map(({ data }) => data);
    expect(first.dedupeKey).toBe(second.dedupeKey);
    expect(new Set([first.dedupeKey, provider.dedupeKey, admin.dedupeKey]).size).toBe(3);
    expect(first.availableAt.getTime()).toBeGreaterThanOrEqual(before + 30_000);
    expect(provider.availableAt).toBeUndefined();
    expect(admin.availableAt).toBeUndefined();
  });

  it('propagates persistence errors so the transaction cannot commit without the notification', async () => {
    const tx = {
      outboxEvent: { createMany: jest.fn().mockRejectedValue(new Error('offline')) },
    } as unknown as PrismaTx;
    await expect(
      enqueueMarketplaceEvent(tx, { event: 'bidAccepted', bookingId: 'b-1' }),
    ).rejects.toThrow('offline');
  });

  it.each([
    null,
    { event: 'registered', userId: 'u', registeredAs: 'owner' },
    { event: 'registered', userId: 'u', registeredAs: 'customer', phoneNumber: 'untrusted' },
    { event: 'published', requestId: '' },
    { event: 'bidReceived', bidId: '../unsafe' },
    { event: 'bidAccepted', bidId: 'bid' },
  ])('rejects a malformed payload %p', (value) => {
    expect(isMarketplacePayload(value)).toBe(false);
  });
});
