import type {
  ActivityAccessAuditItem,
  ActivityAccessAuditPage,
  ActivityAccessOpen,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import type { AdminAuditService } from '../admin-audit.service';
import { activityBoundary } from '../provider-review/provider-activity.policy';

const SCOPE = 'admin.activity.v1';
export const activityPageSize = 50;
export const activityPage = {
  orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
  take: activityPageSize + 1,
};
export const authorFields = { firstName: true, lastName: true, deletedAt: true } as const;
export function authorName(
  actor: { firstName: string; lastName: string; deletedAt: Date | null } | null,
) {
  return actor && !actor.deletedAt ? [actor.firstName, actor.lastName].join(' ').trim() : '';
}
export function activityCursor(rows: { createdAt: Date; id: string }[]) {
  const last = rows[activityPageSize - 1];
  return rows.length > activityPageSize ? last.createdAt.toISOString() + '|' + last.id : null;
}
type Entry = Omit<ActivityAccessAuditItem, 'id' | 'createdAt' | 'actorName'>;

// Explicit projections only. Grants, actor sessions, messages, notes and search terms
// must never enter durable audit metadata, including on rejected requests.
export function recordAccess(
  audit: AdminAuditService,
  tx: PrismaTx,
  actorId: string,
  action: Entry['action'],
  target: { targetId: string; targetType: Entry['targetType'] | string },
  context?: ActivityAccessOpen & { expiresAt: Date },
  links?: { messageId: string; conversationId: string } | { noteId: string },
) {
  return audit.record(
    {
      adminUserId: actorId,
      type: 'STAFF_REQUEST',
      metadata: {
        scope: SCOPE,
        action,
        targetType: target.targetType,
        targetId: target.targetId,
        reason: context?.reason ?? null,
        reference: context?.reference ?? null,
        expiresAt: context?.expiresAt.toISOString() ?? null,
        ...links,
      },
    },
    tx,
  );
}

export async function auditPage(tx: PrismaTx, cursor?: string): Promise<ActivityAccessAuditPage> {
  const rows = await tx.auditEvent.findMany({
    ...activityPage,
    where: {
      type: 'STAFF_REQUEST',
      metadata: { path: ['scope'], equals: SCOPE },
      ...activityBoundary(cursor),
    },
    select: { id: true, createdAt: true, metadata: true, user: { select: authorFields } },
  });
  return {
    items: rows.slice(0, activityPageSize).map((row) => {
      const entry = row.metadata as unknown as Entry;
      return {
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        actorName: authorName(row.user),
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        reason: entry.reason,
        reference: entry.reference,
        expiresAt: entry.expiresAt,
      };
    }),
    nextCursor: activityCursor(rows),
  };
}
