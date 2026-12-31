import { Injectable, Optional } from '@nestjs/common';
import { ResourceChangeService } from '../resource-change.service';
import type {
  ListNotificationsQuery,
  MarkAllNotificationsReadResponse,
  MarkNotificationReadResponse,
  NotificationListResponse,
  NotificationResourceType as ContractResourceType,
  NotificationSummary,
  NotificationType as ContractNotificationType,
  NotificationUnreadCountResponse,
} from '@homeservicemarketplace/contracts';
import type { Notification } from '@homeservicemarketplace/database';

import type { MailLocale } from '../../infrastructure/mail/mail-locale';
import { OutboxRepository } from '../../infrastructure/outbox/outbox.repository';
import { NotificationRepository } from '../../infrastructure/persistence/notifications/notification.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../shared/errors/app-error';
import { NotificationWriter } from './notification-writer';

export type { CreateNotificationForUserInput } from './notification-writer';

const DEFAULT_PAGE_SIZE = 50;

@Injectable()
export class NotificationsService extends NotificationWriter {
  constructor(
    notifications: NotificationRepository,
    outbox: OutboxRepository,
    tx: TransactionRunner,
    @Optional() private readonly changes?: ResourceChangeService,
  ) {
    super(notifications, outbox, tx);
  }

  setMailLocale(userId: string, locale: MailLocale): Promise<void> {
    return this.notifications.setMailLocale(userId, locale);
  }

  // ─── list ──────────────────────────────────────────────────────────────────
  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationListResponse> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const rows = await this.notifications.listForUser({
      userId,
      unread: query.unread,
      deepLinkPrefix: experienceToDeepLinkPrefix(query.experience),
      take: take + 1,
      cursor: query.cursor,
    });
    const items = rows.slice(0, take).map(toNotificationSummary);
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  // ─── unreadCount ───────────────────────────────────────────────────────────
  async unreadCount(
    userId: string,
    experience?: ListNotificationsQuery['experience'],
  ): Promise<NotificationUnreadCountResponse> {
    const count = await this.notifications.countUnread(
      userId,
      experienceToDeepLinkPrefix(experience),
    );
    return { count };
  }

  // ─── markRead ──────────────────────────────────────────────────────────────
  // Idempotent: a re-mark on an already-read row is NOT an error — the
  // repository's conditional update returns count: 0, and we re-read the
  // (already-read) row and return it unchanged. That matches the
  // user-visible expectation: "tap; it's read" regardless of state.
  async markRead(userId: string, notificationId: string): Promise<MarkNotificationReadResponse> {
    const existing = await this.notifications.findOwned(notificationId, userId);
    if (!existing) {
      // Cross-user / soft-deleted / never-existed all surface as 404 —
      // identical response so a probing attacker cannot distinguish
      // them.
      throw new AppError('NOT_FOUND', 'Notification not found.', 404);
    }
    if (!existing.readAt) {
      const result = await this.notifications.markReadOwned(notificationId, userId);
      // result.count: 0 means a concurrent writer marked it between our
      // findOwned and updateMany; harmless — we re-read below.
      if (result.count) this.changes?.notify('notifications', userId);
    }
    const reloaded = await this.notifications.findOwned(notificationId, userId);
    if (!reloaded) {
      // Should be unreachable — we just verified ownership — but
      // defend against a concurrent soft-delete.
      throw new AppError('NOT_FOUND', 'Notification not found.', 404);
    }
    return { notification: toNotificationSummary(reloaded) };
  }

  // ─── markAllRead ───────────────────────────────────────────────────────────
  // R17-B — read-all marks the notifications the reader was shown, named by
  // id, never "whatever is unread when the request lands": a notification
  // that arrived after the list was read, or whose transaction committed
  // after it, stays unread. Ids outside the caller's own, live, in-scope
  // rows are ignored; `updatedCount` is the number of rows this call flipped.
  // Sprint 5.5: the experience filter still applies, so the provider drawer
  // cannot silence the seeker's badge even when sent a seeker row's id.
  async markAllRead(
    userId: string,
    ids: readonly string[],
    experience?: ListNotificationsQuery['experience'],
  ): Promise<MarkAllNotificationsReadResponse> {
    const result = await this.notifications.markAllReadOwned(
      userId,
      ids,
      experienceToDeepLinkPrefix(experience),
    );
    if (result.count) this.changes?.notify('notifications', userId);
    return { updatedCount: result.count };
  }

  // ─── delete ────────────────────────────────────────────────────────────────
  // Soft delete. Idempotent for the same reason as markRead — a foreign
  // / already-deleted id is mapped to NOT_FOUND so an attacker cannot
  // probe the existence surface.
  async delete(userId: string, notificationId: string): Promise<void> {
    const result = await this.notifications.softDeleteOwned(notificationId, userId);
    if (result.count === 0) {
      throw new AppError('NOT_FOUND', 'Notification not found.', 404);
    }
    this.changes?.notify('notifications', userId);
  }
}

// ─── helpers ──────────────────────────────────────────────────────────────
// Sprint 5.5: map the wire `experience` query value to the
// deepLink prefix that scopes a notification to that user-
// experience. Every notification creator across the codebase
// already encodes the target experience in its deepLink — the
// seeker side uses `/home/...`, the provider side `/provider/...`,
// the admin side `/admin/...` — so we filter by `startsWith` and
// avoid a schema column.
function experienceToDeepLinkPrefix(
  experience: ListNotificationsQuery['experience'],
): string | undefined {
  if (experience === 'seeker') return '/home/';
  if (experience === 'provider') return '/provider/';
  if (experience === 'admin') return '/admin/';
  if (experience === 'marketplace') return 'marketplace';
  return undefined;
}

// ─── DTO mapper ──────────────────────────────────────────────────────────────
// Persistence row → wire DTO. Drops infra-only fields (userId, deletedAt)
// and serialises the timestamps to ISO-8601 strings so the wire payload
// is JSON-portable.
export function toNotificationSummary(row: Notification): NotificationSummary {
  return {
    id: row.id,
    type: row.type as ContractNotificationType,
    title: row.title,
    body: row.body,
    resourceType: (row.resourceType as ContractResourceType | null) ?? null,
    resourceId: row.resourceId,
    deepLink: row.deepLink,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}
