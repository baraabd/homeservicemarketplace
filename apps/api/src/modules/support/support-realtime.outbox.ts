import { Injectable } from '@nestjs/common';
import type { OutboxEvent, PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';

import type {
  OutboxHandler,
  OutboxHandlerResult,
} from '../../infrastructure/outbox/outbox.handler';
import { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import { SUPPORT_STAFF_ROOM } from '../realtime/support-participant.gate';

const EVENT_TYPE = 'support.ticket.updated.v1';
const payload = z
  .object({
    schemaVersion: z.literal(1),
    ticketId: z.string().min(1).max(128),
    requesterUserId: z.string().min(1).max(128),
    actorUserId: z.string().min(1).max(128),
    revision: z.number().int().nonnegative(),
  })
  .strict();

@Injectable()
export class SupportRealtimeOutbox {
  constructor(private readonly outbox: OutboxRepository) {}

  async enqueue(
    tx: PrismaTx,
    input: {
      ticketId: string;
      requesterUserId: string;
      actorUserId: string;
      revision: number;
    },
  ): Promise<void> {
    // Called only for a newly committed revision, never an idempotency replay.
    await this.outbox.enqueue(
      {
        aggregateType: 'SupportTicket',
        aggregateId: input.ticketId,
        eventType: EVENT_TYPE,
        dedupeKey: `support.ticket.updated:${input.ticketId}:${input.revision}`,
        payload: { schemaVersion: 1, ...input },
      },
      tx,
    );
  }
}

/** The durable ticket is the record; delivery only asks authorized clients
 * to reread it. A rolled-back transaction has no announcement. The existing
 * outbox marker makes successful processing idempotent, while REST recovery
 * handles a process loss between the marker commit and the live push. */
@Injectable()
export class SupportTicketUpdatedHandler implements OutboxHandler {
  readonly name = 'support.ticket.updated.publish.v1';
  readonly eventTypes = [EVENT_TYPE];

  constructor(private readonly realtime: RealtimeEventsPublisher) {}

  async handle(event: OutboxEvent, tx: PrismaTx): Promise<OutboxHandlerResult | void> {
    const parsed = payload.safeParse(event.payload);
    if (!parsed.success) throw new Error('Invalid support.ticket.updated event');
    const value = parsed.data;
    const ticket = await tx.supportTicket.findUnique({
      where: { id: value.ticketId },
      select: { id: true, requesterUserId: true, revision: true },
    });
    if (!ticket) return;
    if (ticket.requesterUserId !== value.requesterUserId || ticket.revision < value.revision)
      throw new Error('Support event does not match persisted authority');
    const hint = { ticketId: ticket.id, revision: ticket.revision };
    return {
      afterCommit: async () => {
        this.realtime.publishFor(ticket.requesterUserId, 'support.ticket.updated', hint, {
          actorUserId: value.actorUserId,
        });
        this.realtime.publishToRoom(SUPPORT_STAFF_ROOM, 'support.ticket.updated', hint, {
          actorUserId: value.actorUserId,
        });
      },
    };
  }
}
