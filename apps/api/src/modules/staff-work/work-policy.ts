import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import {
  STAFF_AREAS,
  type StaffArea,
  type StaffAction,
  type StaffWorkItem,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { requireStaff } from '../staff-management/require-staff';

export const reads: Record<StaffArea, string> = {
  support: 'support:read',
  content: 'editorial:read',
  verification: 'staff:verification:queue',
  operations: 'staff:bookings:read',
  analytics: 'staff:metrics:read',
  audit: 'staff:audit:read',
  finance: 'staff:finance:read',
  campaigns: 'staff:campaigns:read',
  security: 'staff:security:read',
  catalog: 'staff:catalog:read',
  roster: 'staff:roster:read',
  disputes: 'dispute:read:any',
};
export const writes: Record<StaffAction, string> = {
  claim: 'support:respond',
  close: 'support:respond',
  escalate: 'support:respond',
  flag_event: 'staff:security:flag',
  release: 'support:respond',
  reply: 'support:respond',
  availability: 'support:respond',
  ticket_context: 'staff:ticket:context',
  save_draft: 'editorial:write',
  submit_draft: 'editorial:submit',
  request_correction: 'staff:verification:review',
  settle: 'staff:finance:settle',
  approve: 'staff:finance:approve',
  inspect: 'staff:finance:inspect',
  create_link: 'staff:campaigns:write',
};
export function visibleAreas(permissions: readonly string[]) {
  return STAFF_AREAS.filter((area) => permissions.includes(reads[area]));
}
export function demand(permissions: readonly string[], key: string) {
  if (!permissions.includes(key)) throw new ForbiddenException({ code: 'FORBIDDEN' });
}
export async function activeWorker(tx: PrismaTx, actor: AuthenticatedUser, permission?: string) {
  const membership = await requireStaff(tx, actor.id, permission);
  const session = await tx.session.findFirst({
    where: {
      id: actor.sessionId,
      userId: actor.id,
      currentJti: actor.jti,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  if (
    !session ||
    (actor.accessExpiresAtSeconds !== undefined &&
      actor.accessExpiresAtSeconds * 1000 <= Date.now())
  )
    throw new UnauthorizedException();
  return membership;
}

/** Execute inside the domain transaction. Never store messages, receipts or draft content here. */
export async function authorizeAction(
  tx: PrismaTx,
  actor: AuthenticatedUser,
  action: StaffAction,
  target?: string,
  reason?: string,
) {
  await activeWorker(tx, actor, writes[action]);
  await tx.auditEvent.create({
    data: {
      type: 'STAFF_WORK_ACTION',
      userId: actor.id,
      metadata: { action, targetId: target ?? null, reason: reason ?? null },
    },
  });
}
export function fields(
  data: Record<string, string | number | Date | null | undefined>,
): StaffWorkItem['fields'] {
  return Object.entries(data).flatMap(([label, v]) =>
    v == null ? [] : [{ label, value: v instanceof Date ? v.toISOString() : String(v) }],
  );
}
export function item(
  id: string,
  title: string,
  subtitle: string,
  status: string,
  at: Date,
  values: StaffWorkItem['fields'] = [],
  actions: StaffAction[] = [],
  version = at.toISOString(),
): StaffWorkItem {
  return {
    id,
    title,
    subtitle,
    status,
    updatedAt: at.toISOString(),
    fields: values,
    actions,
    version,
  };
}
