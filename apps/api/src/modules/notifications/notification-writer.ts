import { Injectable } from '@nestjs/common';
import type {
  Notification,
  NotificationResourceType,
  NotificationType,
  Prisma,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import { OutboxEventType } from '../../infrastructure/outbox/outbox.tokens';
import { NotificationRepository } from '../../infrastructure/persistence/notifications/notification.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';

export interface CreateNotificationForUserInput {
  /** Internal domain identity; never accepted by an HTTP create endpoint. */
  dedupeKey?: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  resourceType?: NotificationResourceType | null;
  resourceId?: string | null;
  deepLink?: string | null;
  metadata?: Prisma.InputJsonValue | null;
  // Sprint 7.6 — actor of the action that triggered this notification.
  // Threaded into the realtime envelope's `actorUserId` so the
  // recipient's client bridge can suppress UX feedback when actor ===
  // self (anti-echo). Persistence is unchanged — `actorUserId` is NOT
  // a Notification column; the audit trail lives in domain timeline
  // tables (BookingEvent, ServiceRequestEvent, BidEvent).
  actorUserId?: string | null;
}

/** Incident reporting can enqueue notifications even when the realtime
 * transport itself is failing. Keep this writer independent of the gateway. */
@Injectable()
export class NotificationWriter {
  constructor(
    protected readonly notifications: NotificationRepository,
    private readonly outbox: OutboxRepository,
    private readonly tx: TransactionRunner,
  ) {}

  // ─── createForUser (internal) ──────────────────────────────────────────────
  // Called from BidsService.accept and BookingsService.cancel inside their
  // existing $transactions. Accepting a Prisma tx makes the notification
  // write part of the atomic action — if the underlying state change rolls
  // back, the notification disappears with it.
  //
  // NOT exposed via HTTP — there is no "post a notification" endpoint.
  // Marketplace events are the only legitimate writers; a client-driven
  // create surface would let callers spoof system messages.
  //
  // R17-B — nothing leaves the process from here. The row and a
  // `notification.created` outbox event are written in the SAME transaction;
  // NotificationCreatedHandler announces it live only after commit. Inside a
  // caller's transaction the returned row is provisional until that caller
  // commits; a rollback removes the row and its announcement together.
  // Without a caller transaction, both are written in one local transaction.
  async createForUser(input: CreateNotificationForUserInput, tx?: PrismaTx): Promise<Notification> {
    if (!tx) return this.tx.run((own) => this.createForUser(input, own));
    if (input.dedupeKey) {
      const existing = await tx.notification.findUnique({ where: { dedupeKey: input.dedupeKey } });
      if (existing) return existing;
    }
    const created = await this.notifications.create(
      {
        ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        deepLink: input.deepLink ?? null,
        metadata: input.metadata ?? null,
      },
      tx,
    );
    // Sprint 7.6 — `actorUserId` rides on the event, not the row, so the
    // delayed announcement still carries it and the client can silence UX
    // feedback when actor === self. The notification itself is persisted
    // either way.
    if (
      input.dedupeKey &&
      (await tx.outboxEvent.findUnique({
        where: { dedupeKey: `notification.created:${created.id}` },
      }))
    )
      return created;
    await this.outbox.enqueue(
      {
        aggregateType: 'Notification',
        aggregateId: created.id,
        eventType: OutboxEventType.NOTIFICATION_CREATED,
        dedupeKey: `notification.created:${created.id}`,
        payload: {
          schemaVersion: 1,
          notificationId: created.id,
          actorUserId: input.actorUserId ?? null,
        },
      },
      tx,
    );
    return created;
  }
}
