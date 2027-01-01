import type {
  ActivityAccessAuditItem,
  ActivityAccessAuditPage,
  ActivityAccessOpen,
} from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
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
  const page = rows.slice(0, activityPageSize);
  if (!page.length) return { items: [], nextCursor: null };
  // Resolve historical references in one batched read without persisting message
  // content or relying on a user-supplied reference being a public code.
  const refs = await tx.$queryRaw<
    { id: string; target: string | null; linked: string | null }[]
  >(Prisma.sql`
    SELECT e.id, COALESCE(c."publicCode",d."publicCode",n."publicCode") AS target,
      COALESCE(t."publicCode",dis."publicCode") AS linked
    FROM "AuditEvent" e
    LEFT JOIN "Conversation" c ON e.metadata->>'targetType'='CHAT' AND c.id=e.metadata->>'targetId'
    LEFT JOIN "RequestIntakeDraft" d ON e.metadata->>'targetType'='DRAFT' AND d.id=e.metadata->>'targetId'
    LEFT JOIN "Dispute" n ON e.metadata->>'targetType'='DISPUTE' AND n.id=e.metadata->>'targetId'
    LEFT JOIN "Dispute" dis ON e.metadata->>'reason'='DISPUTE' AND dis.id=e.metadata->>'reference'
    LEFT JOIN "SupportTicket" t ON e.metadata->>'reason' IN ('SUPPORT','SAFETY') AND
      (t.id=e.metadata->>'reference' OR t."ticketNumber"::text=e.metadata->>'reference' OR t."publicCode"=e.metadata->>'reference')
    WHERE e.id IN (${Prisma.join(page.map((event) => event.id))})
  `);
  const codes = new Map(refs.map((ref) => [ref.id, ref]));
  return {
    items: page.map((row) => {
      const entry = row.metadata as unknown as Entry;
      return {
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        actorName: authorName(row.user),
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        targetCode: codes.get(row.id)?.target ?? undefined,
        reason: entry.reason,
        reference: codes.get(row.id)?.linked ?? null,
        expiresAt: entry.expiresAt,
      };
    }),
    nextCursor: activityCursor(rows),
  };
}
