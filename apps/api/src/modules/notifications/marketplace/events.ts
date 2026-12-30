import type { PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';

export const MARKETPLACE_EVENT = 'marketplace.notification.v1';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const marketplacePayload = z.discriminatedUnion('event', [
  z
    .object({
      event: z.literal('registered'),
      userId: id,
      registeredAs: z.enum(['customer', 'provider', 'admin']),
    })
    .strict(),
  z.object({ event: z.literal('published'), requestId: id }).strict(),
  z.object({ event: z.literal('bidReceived'), bidId: id }).strict(),
  z.object({ event: z.literal('bidAccepted'), bookingId: id }).strict(),
]);

export type MarketplacePayload = z.infer<typeof marketplacePayload>;

export function isMarketplacePayload(value: unknown): value is MarketplacePayload {
  return marketplacePayload.safeParse(value).success;
}

// Publication already commits a request.available event with the request.
// Only the remaining transitions need a separate event.
type NewEvent = Exclude<MarketplacePayload, { event: 'published' }>;

function aggregate(payload: NewEvent) {
  switch (payload.event) {
    case 'registered':
      return { aggregateType: 'User', aggregateId: payload.userId };
    case 'bidReceived':
      return { aggregateType: 'Bid', aggregateId: payload.bidId };
    case 'bidAccepted':
      return { aggregateType: 'Booking', aggregateId: payload.bookingId };
  }
}

/** Record only identifiers. The worker resolves contacts and access after commit. */
export async function enqueueMarketplaceEvent(tx: PrismaTx, payload: NewEvent): Promise<void> {
  const { aggregateType, aggregateId } = aggregate(payload);
  const transition =
    payload.event === 'registered' ? `registered:${payload.registeredAs}` : payload.event;
  // All public signups start as customers. Give immediate provider enrolment
  // a chance to commit before the worker chooses the appropriate welcome.
  const deferCustomer = payload.event === 'registered' && payload.registeredAs === 'customer';
  await tx.outboxEvent.createMany({
    data: {
      eventType: MARKETPLACE_EVENT,
      aggregateType,
      aggregateId,
      dedupeKey: `${MARKETPLACE_EVENT}:${transition}:${aggregateId}`,
      payload,
      ...(deferCustomer ? { availableAt: new Date(Date.now() + 30_000) } : {}),
    },
    // ON CONFLICT DO NOTHING keeps the outer transaction usable on replay.
    skipDuplicates: true,
  });
}
