import { ReconciliationOutboxHandler } from './reconciliation-outbox.handler';
import { RECONCILIATION_RECHECK_REQUESTED } from './reconciliation-exception.service';
import { OutboxPermanentError } from '../../../infrastructure/outbox/outbox.errors';
describe('R34 durable recheck scheduling', () => {
  it('schedules DB work in the existing delivery transaction without external after-commit work', async () => {
    const service = { recheck: jest.fn().mockResolvedValue(undefined) };
    const handler = new ReconciliationOutboxHandler(service as never);
    const tx = {};
    await expect(
      handler.handle(
        {
          eventType: RECONCILIATION_RECHECK_REQUESTED,
          payload: { decisionId: 'decision-1' },
        } as never,
        tx as never,
      ),
    ).resolves.toBeUndefined();
    expect(service.recheck).toHaveBeenCalledWith(tx, 'decision-1');
  });
  it.each([
    { decisionId: 'decision-1', rawStatement: 'forged' },
    {},
    { decisionId: ['decision-1'] },
  ])('dead-letters malformed authority %#', async (payload) => {
    const service = { recheck: jest.fn() };
    await expect(
      new ReconciliationOutboxHandler(service as never).handle(
        { eventType: RECONCILIATION_RECHECK_REQUESTED, payload } as never,
        {} as never,
      ),
    ).rejects.toBeInstanceOf(OutboxPermanentError);
    expect(service.recheck).not.toHaveBeenCalled();
  });
  it('leaves transient database errors to durable outbox retry', async () => {
    const service = { recheck: jest.fn().mockRejectedValue(new Error('database unavailable')) };
    await expect(
      new ReconciliationOutboxHandler(service as never).handle(
        {
          eventType: RECONCILIATION_RECHECK_REQUESTED,
          payload: { decisionId: 'decision-1' },
        } as never,
        {} as never,
      ),
    ).rejects.toThrow('database unavailable');
  });
});
