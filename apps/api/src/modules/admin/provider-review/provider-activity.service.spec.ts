import { activityBoundary, activitySections, isActivitySection } from './provider-activity.policy';
import { ProviderActivityService } from './provider-activity.service';

function fixture(...permissions: string[]) {
  const db = {
    providerProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'provider' }) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    message: { findMany: jest.fn().mockResolvedValue([]) },
    moneyPaymentIntent: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const rights = new Set(permissions);
  const resolver = { resolveFreshForUser: jest.fn().mockResolvedValue(rights) };
  const service = new ProviderActivityService({ client: db } as never, resolver as never);
  return { db, rights, service };
}

describe('Provider activity projection', () => {
  it('only advertises permitted sections and never interprets inherited keys', () => {
    expect(activitySections(new Set(['provider:messages:read']))).toEqual([]);
    expect(activitySections(new Set(['user:read:any']))).toEqual(['bookings', 'requests', 'bids']);
    expect(isActivitySection('toString')).toBe(false);
  });

  it.each(['messages', 'conversations', 'payments', 'subscriptions', 'reviews', '__proto__'])(
    'does not probe profile existence without authorization for %s',
    async (section) => {
      const { db, service } = fixture('user:read:any');
      await expect(service.list('actor', 'provider', section)).rejects.toThrow(
        'Activity unavailable',
      );
      expect(db.providerProfile.findFirst).not.toHaveBeenCalled();
    },
  );

  it('binds messages to a live provider-side thread and checks revocation for each page', async () => {
    const { db, rights, service } = fixture('user:read:any', 'provider:messages:read');
    await service.list('actor', 'provider', 'conversations', undefined, 'room');
    const { where, select } = db.message.findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      conversationId: 'room',
      deletedAt: null,
      conversation: {
        deletedAt: null,
        participants: { some: { role: 'PROVIDER', providerProfileId: 'provider' } },
      },
    });
    expect(select).toEqual({ id: true, createdAt: true, senderRole: true, body: true });
    rights.delete('provider:messages:read');
    await expect(
      service.list('actor', 'provider', 'conversations', undefined, 'room'),
    ).rejects.toThrow();
    expect(db.message.findMany).toHaveBeenCalledTimes(1);
  });

  it('uses a stable time and id boundary with the provider filter on every page', async () => {
    const { db, service } = fixture('user:read:any');
    const createdAt = new Date('2026-03-15T00:00:00Z');
    db.booking.findMany.mockResolvedValue(
      Array.from({ length: 21 }, (_, i) => ({
        id: String(100 - i),
        createdAt,
        request: { category: null },
        seekerUserId: 'private',
        priceAmount: 123,
        amountScale: null,
        currency: 'SAR',
      })),
    );
    const first = await service.list('actor', 'provider', 'bookings');
    expect(first.items).toHaveLength(20);
    expect(JSON.stringify(first)).not.toContain('private');
    expect(first.nextCursor).toBe('2026-03-15T00:00:00.000Z|81');
    await service.list('actor', 'provider', 'bookings', first.nextCursor!);
    expect(db.booking.findMany.mock.calls[1][0].where).toMatchObject({
      providerId: 'provider',
      deletedAt: null,
      OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: '81' } }],
    });
    expect(() => activityBoundary('invalid')).toThrow('Invalid activity cursor');
  });

  it('serializes stored minor units without exposing receipt details or rounding', async () => {
    const { db, service } = fixture('user:read:any', 'money:review:read');
    db.moneyPaymentIntent.findMany.mockResolvedValue([
      {
        id: 'payment',
        createdAt: new Date(),
        status: 'PROCESSING',
        planVersion: { planKey: 'annual' },
        totalMinor: 9007199254740993n,
        currency: 'USD',
        requestDigest: 'secret',
      },
    ]);
    const result = await service.list('actor', 'provider', 'payments');
    expect(result.items[0]).toMatchObject({
      total: { currency: 'USD', amountMinor: '9007199254740993' },
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});
