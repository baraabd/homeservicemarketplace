import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { MARKETPLACE_EVENT } from '../../src/modules/notifications/marketplace/events';
import { acquireAdvisoryLocks } from './db-isolation';

/** Enrolment now writes both provider state and a welcome event. Keep the
 * shared test database's global consumers out until the fixture is removed. */
export function lockProviderEnrolment() {
  return acquireAdvisoryLocks([
    { resource: 'providerLifecycle', mode: 'shared' },
    { resource: 'outbox', mode: 'shared' },
  ]);
}

export async function clearRegistrationEvents(db: PrismaTx, userId: string | Prisma.StringFilter) {
  await db.outboxEvent.deleteMany({
    where: { eventType: MARKETPLACE_EVENT, aggregateType: 'User', aggregateId: userId },
  });
}

/** Read generated identifiers before the fixture deletes the bids and bookings. */
export async function clearOfferEvents(db: PrismaTx, where: Prisma.ServiceRequestWhereInput) {
  const requests = await db.serviceRequest.findMany({
    where,
    select: { bids: { select: { id: true } }, bookings: { select: { id: true } } },
  });
  const ids = requests.flatMap(({ bids, bookings }) => [...bids, ...bookings].map(({ id }) => id));
  if (ids.length > 0) {
    await db.outboxEvent.deleteMany({
      where: {
        eventType: MARKETPLACE_EVENT,
        aggregateType: { in: ['Bid', 'Booking'] },
        aggregateId: { in: ids },
      },
    });
  }
}
