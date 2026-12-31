import type { ActivityAccessOpen } from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { hasCurrentAdminMembership } from '../../iam/authorization/current-admin';
import {
  accessInput,
  accessPermissions,
  forbidden,
  parseAccess,
  reviewScope,
} from './access.policy';

const WINDOW_MS = 10 * 60_000;
type Target = { targetType: 'CHAT' | 'DRAFT'; targetId: string };
type Scope = { parties: string[]; bookingId: string | null };

export async function checkReference(
  tx: PrismaTx,
  actorId: string,
  scope: Scope,
  input: ActivityAccessOpen,
) {
  if (input.reason === 'DISPUTE') {
    if (
      !scope.bookingId ||
      !(await hasCurrentAdminMembership(tx, actorId, accessPermissions.review))
    )
      forbidden();
    const dispute = await reviewScope(tx, actorId, input.reference);
    if (dispute.bookingId !== scope.bookingId) forbidden();
  } else if (input.reason === 'SUPPORT') {
    const number = /^[1-9]\d{0,9}$/.test(input.reference) ? Number(input.reference) : null;
    const ticket = await tx.supportTicket.findFirst({
      where: {
        ...(number && number <= 2147483647 ? { ticketNumber: number } : { id: input.reference }),
        requesterUserId: { in: scope.parties },
        closedAt: null,
        status: { not: 'CLOSED' },
      },
      select: { id: true },
    });
    if (!ticket) forbidden();
  }
  // SAFETY carries a restricted, opaque external incident code. It never grants
  // extra privileges and cannot be used to attach evidence to a dispute.
}

export async function issueGrant(
  tx: PrismaTx,
  actor: AuthenticatedUser,
  target: Target,
  input: ActivityAccessOpen,
) {
  const now = new Date();
  await tx.adminActivityGrant.deleteMany({
    where: { sessionId: actor.sessionId, expiresAt: { lte: now } },
  });
  return tx.adminActivityGrant.create({
    data: {
      ...target,
      sessionId: actor.sessionId,
      reason: input.reason,
      reference: input.reference,
      expiresAt: new Date(now.getTime() + WINDOW_MS),
    },
  });
}

export async function currentGrant(
  tx: PrismaTx,
  actor: AuthenticatedUser,
  grantId: string,
  target?: Target,
) {
  // Serialise continuation with close. The session was re-authorized in this transaction.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "AdminActivityGrant"
    WHERE id=${grantId} AND "sessionId"=${actor.sessionId} FOR UPDATE`);
  const grant = await tx.adminActivityGrant.findFirst({
    where: {
      id: grantId,
      sessionId: actor.sessionId,
      session: { userId: actor.id },
      expiresAt: { gt: new Date() },
      ...target,
    },
  });
  if (!grant || grant.expiresAt.getTime() <= Date.now()) forbidden();
  if (grant.targetType !== 'CHAT' && grant.targetType !== 'DRAFT') forbidden();
  const context = parseAccess(accessInput.open, {
    reason: grant.reason,
    reference: grant.reference,
  });
  return { ...grant, ...context, targetType: grant.targetType as Target['targetType'] };
}
