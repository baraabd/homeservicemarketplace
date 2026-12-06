import type { OutboxEvent, PrismaTx } from '@homeservicemarketplace/database';
import type { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import type { RealtimeEventsPublisher } from '../realtime/realtime-events.publisher';
import { SupportRealtimeOutbox, SupportTicketUpdatedHandler } from './support-realtime.outbox';

describe('Support ticket durable updates', () => {
  const payload = {
    schemaVersion: 1,
    ticketId: 'ticket-1',
    requesterUserId: 'owner',
    actorUserId: 'staff',
    revision: 3,
  };
  const event = { payload } as unknown as OutboxEvent;
  function fixture() {
    const realtime = { publishFor: jest.fn(), publishToRoom: jest.fn() };
    const findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'ticket-1', requesterUserId: 'owner', revision: 3 });
    const tx = { supportTicket: { findUnique } } as unknown as PrismaTx;
    const handler = new SupportTicketUpdatedHandler(realtime as unknown as RealtimeEventsPublisher);
    return { realtime, findUnique, tx, handler };
  }

  it('enqueues an immutable revision hint in the caller transaction, without message text', async () => {
    const enqueue = jest.fn().mockResolvedValue({});
    const producer = new SupportRealtimeOutbox({ enqueue } as unknown as OutboxRepository);
    const tx = {} as PrismaTx;
    await producer.enqueue(tx, {
      ticketId: 'ticket-1',
      requesterUserId: 'owner',
      actorUserId: 'staff',
      revision: 3,
    });
    expect(enqueue).toHaveBeenCalledWith(
      {
        aggregateType: 'SupportTicket',
        aggregateId: 'ticket-1',
        eventType: 'support.ticket.updated.v1',
        dedupeKey: 'support.ticket.updated:ticket-1:3',
        payload,
      },
      tx,
    );
  });

  it('announces only after commit to the owner and authorized support room with no private content', async () => {
    const f = fixture();
    const result = await f.handler.handle(event, f.tx);
    expect(f.realtime.publishFor).not.toHaveBeenCalled();
    expect(f.realtime.publishToRoom).not.toHaveBeenCalled();
    await result?.afterCommit?.();
    expect(f.realtime.publishFor).toHaveBeenCalledWith(
      'owner',
      'support.ticket.updated',
      { ticketId: 'ticket-1', revision: 3 },
      { actorUserId: 'staff' },
    );
    expect(f.realtime.publishToRoom).toHaveBeenCalledWith(
      'support:staff',
      'support.ticket.updated',
      { ticketId: 'ticket-1', revision: 3 },
      { actorUserId: 'staff' },
    );
  });

  it('drops deleted tickets and refuses a forged owner or nonpersisted revision', async () => {
    const f = fixture();
    f.findUnique.mockResolvedValue(null);
    expect(await f.handler.handle(event, f.tx)).toBeUndefined();
    f.findUnique.mockResolvedValue({
      id: 'ticket-1',
      requesterUserId: 'someone-else',
      revision: 3,
    });
    await expect(f.handler.handle(event, f.tx)).rejects.toThrow('persisted authority');
    f.findUnique.mockResolvedValue({ id: 'ticket-1', requesterUserId: 'owner', revision: 2 });
    await expect(f.handler.handle(event, f.tx)).rejects.toThrow('persisted authority');
    expect(f.realtime.publishToRoom).not.toHaveBeenCalled();
  });
});
