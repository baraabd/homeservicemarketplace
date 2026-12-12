import { Injectable } from '@nestjs/common';
import type { OutboxEvent, PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';
import type { OutboxHandler } from '../../../infrastructure/outbox/outbox.handler';
import { OutboxPermanentError } from '../../../infrastructure/outbox/outbox.errors';
import {
  reconciliationId,
  RECONCILIATION_RECHECK_REQUESTED,
} from './reconciliation-exception.service';
import { ReconciliationService } from './reconciliation.service';

@Injectable()
export class ReconciliationOutboxHandler implements OutboxHandler {
  readonly name = 'money.reconciliation.recheck.v1';
  readonly eventTypes = [RECONCILIATION_RECHECK_REQUESTED];
  constructor(private readonly reconciliation: ReconciliationService) {}
  async handle(event: OutboxEvent, tx: PrismaTx): Promise<void> {
    const parsed = z.object({ decisionId: reconciliationId }).strict().safeParse(event.payload);
    if (event.eventType !== RECONCILIATION_RECHECK_REQUESTED || !parsed.success)
      throw new OutboxPermanentError('RECONCILIATION_RECHECK_INVALID');
    // Only durable DB scheduling happens here. The fenced worker reads Stripe
    // later, outside this transaction and the outbox delivery deadline.
    await this.reconciliation.recheck(tx, parsed.data.decisionId);
  }
}
