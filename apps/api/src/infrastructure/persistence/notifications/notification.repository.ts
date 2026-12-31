import { Injectable } from '@nestjs/common';
import { Prisma } from '@homeservicemarketplace/database';
import type {
  Notification,
  NotificationResourceType,
  NotificationType,
  PrismaTx,
} from '@homeservicemarketplace/database';

import { saveMailLocale, type MailLocale } from '../../mail/mail-locale';
import { PrismaService } from '../../prisma/prisma.service';

export interface CreateNotificationInput {
  dedupeKey?: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  resourceType?: NotificationResourceType | null;
  resourceId?: string | null;
  deepLink?: string | null;
  metadata?: Prisma.InputJsonValue | null;
}

export interface ListNotificationsArgs {
  userId: string;
  unread?: boolean;
  // Sprint 5.5: deepLink-prefix filter that scopes the feed to one
  // user-experience. Pass `/home/`, `/provider/`, or `/admin/` as
  // appropriate. When omitted, no prefix filter is applied.
  deepLinkPrefix?: string;
  take: number;
  cursor?: string;
}

// Notification persistence. Reads always filter soft-deleted rows.
// Mutating call sites match on { id, userId, deletedAt: null } so a
// foreign id from one user can never touch another user's row.
@Injectable()
export class NotificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  setMailLocale(userId: string, locale: MailLocale): Promise<void> {
    return saveMailLocale(this.prisma.client, userId, locale);
  }

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  // Always written inside the same transaction as the underlying state
  // change (accept-bid / cancel-booking) so the notification can never
  // disagree with the action that produced it.
  create(input: CreateNotificationInput, tx?: PrismaTx): Promise<Notification> {
    const data = {
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      deepLink: input.deepLink ?? null,
      metadata: input.metadata ?? Prisma.JsonNull,
    };
    if (input.dedupeKey) {
      // The unique domain key survives outbox marker removal and handler replay.
      // Empty update preserves readAt/deletedAt and never resurrects a notice.
      return this.db(tx).notification.upsert({
        where: { dedupeKey: input.dedupeKey },
        create: { ...data, dedupeKey: input.dedupeKey },
        update: {},
      });
    }
    return this.db(tx).notification.create({ data });
  }

  // Sprint 6 — batched insert for outbox fan-out.
  //
  // The previous fan-out issued one INSERT per recipient, each in its own
  // transaction, inside the seeker's HTTP request. For a dense city that is
  // hundreds of round-trips on the critical path. This is one statement per
  // batch; the caller bounds the batch size (OUTBOX_FANOUT_BATCH_SIZE) so a
  // single transaction stays small regardless of how many providers match.
  //
  // Returns the number of rows written.
  async createMany(inputs: CreateNotificationInput[], tx?: PrismaTx): Promise<number> {
    if (inputs.length === 0) return 0;
    const result = await this.db(tx).notification.createMany({
      data: inputs.map((input) => ({
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        deepLink: input.deepLink ?? null,
        metadata: input.metadata ?? Prisma.JsonNull,
      })),
    });
    return result.count;
  }

  // Cursor-paginated list. Always filters soft-deleted rows. When
  // `unread` is true, only rows with `readAt: null` are returned.
  // Order: createdAt DESC + id DESC (deterministic tiebreak so cursor
  // pagination cannot skip / duplicate).
  listForUser(args: ListNotificationsArgs, tx?: PrismaTx): Promise<Notification[]> {
    const where: Prisma.NotificationWhereInput = {
      userId: args.userId,
      deletedAt: null,
      ...(args.unread === true ? { readAt: null } : {}),
      ...notificationScope(args.deepLinkPrefix),
    };
    return this.db(tx).notification.findMany({
      where,
      take: args.take,
      ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findOwned(notificationId: string, userId: string, tx?: PrismaTx): Promise<Notification | null> {
    return this.db(tx).notification.findFirst({
      where: { id: notificationId, userId, deletedAt: null },
    });
  }

  // Idempotent flip: only fires when the row is currently unread. A
  // re-mark returns count: 0, which the service handles by re-reading
  // the (already-read) row and returning it unchanged.
  markReadOwned(
    notificationId: string,
    userId: string,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).notification.updateMany({
      where: { id: notificationId, userId, deletedAt: null, readAt: null },
      data: { readAt: new Date() },
    });
  }

  // R17-B — flip the named rows only: the caller's own, live, still-unread
  // rows among `ids`, within the experience scope. Anything else in the list
  // (another user's id, a deleted or already-read row, another experience's
  // row) is ignored, and no row outside the list is touched, however new.
  // Returns the count of rows that actually flipped. The caller bounds `ids`.
  // Sprint 5.5: the provider drawer must NOT silence the seeker's badge.
  markAllReadOwned(
    userId: string,
    ids: readonly string[],
    deepLinkPrefix?: string,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).notification.updateMany({
      where: {
        id: { in: [...ids] },
        userId,
        deletedAt: null,
        readAt: null,
        ...notificationScope(deepLinkPrefix),
      },
      data: { readAt: new Date() },
    });
  }

  countUnread(userId: string, deepLinkPrefix?: string, tx?: PrismaTx): Promise<number> {
    return this.db(tx).notification.count({
      where: {
        userId,
        deletedAt: null,
        readAt: null,
        ...notificationScope(deepLinkPrefix),
      },
    });
  }

  // Soft delete. Idempotent at the row level — a re-delete returns
  // count: 0 which the service maps to NOT_FOUND for consistency with
  // the other "this row no longer exists for you" surfaces.
  softDeleteOwned(
    notificationId: string,
    userId: string,
    tx?: PrismaTx,
  ): Promise<Prisma.BatchPayload> {
    return this.db(tx).notification.updateMany({
      where: { id: notificationId, userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }
}

// A dispute belongs to its participants in whichever experience they open it
// from: `/disputes/*` is one shared, authenticated route, and the dispute API
// authorizes each read. So a dispute notice — typed DISPUTE, or the intake
// notice that links to `/disputes/…` without a type (R17-B, B-4) — appears in
// both participant experiences. It is still only ever the recipient's own row.
// The admin scope stays `/admin/` only.
function notificationScope(prefix?: string): Prisma.NotificationWhereInput {
  if (!prefix) return {};
  // Query both workspaces in one cursor order. A shared dispute is counted
  // once. Use live role state for all three operations (page, badge, read-all).
  if (prefix === 'marketplace') {
    const customer = { customerRoleRevokedAt: null };
    const professional = {
      providerRoleRevokedAt: null,
      providerProfile: { is: { deletedAt: null } },
      userRoles: { some: { role: { name: 'provider', deletedAt: null } } },
    };
    return {
      OR: [
        { deepLink: { startsWith: '/home/' }, user: customer },
        { deepLink: { startsWith: '/provider/' }, user: professional },
        {
          OR: [
            { deepLink: { startsWith: '/disputes/' } },
            { deepLink: null, resourceType: 'DISPUTE' },
          ],
          user: { OR: [customer, professional] },
        },
      ],
    };
  }
  return prefix === '/home/' || prefix === '/provider/'
    ? {
        OR: [
          { deepLink: { startsWith: prefix } },
          { resourceType: 'DISPUTE' },
          { deepLink: { startsWith: '/disputes/' } },
        ],
      }
    : { deepLink: { startsWith: prefix } };
}
