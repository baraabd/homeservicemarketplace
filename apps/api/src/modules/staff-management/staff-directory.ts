import {
  isStaffRole,
  type AuthOtpChannel,
  type StaffDirectory,
  type StaffMember,
} from '@homeservicemarketplace/contracts';
import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';
import { TEAM_AUDIT_SCOPE } from './staff-invitation';

export function memberSelect(now: Date) {
  return {
    userId: true,
    version: true,
    acceptedAt: true,
    expiresAt: true,
    invitationExpiresAt: true,
    user: {
      select: {
        firstName: true,
        lastName: true,
        email: true,
        phoneNumber: true,
        status: true,
        isActive: true,
        userRoles: { select: { role: { select: { name: true } } } },
        _count: { select: { sessions: { where: { revokedAt: null, expiresAt: { gt: now } } } } },
      },
    },
  } as const;
}

type MemberRow = Prisma.StaffAccountGetPayload<{ select: ReturnType<typeof memberSelect> }>;
export function projectMember(row: MemberRow, now: Date): StaffMember {
  const { user, acceptedAt, invitationExpiresAt, expiresAt } = row;
  const suspended = !user.isActive || user.status !== 'ACTIVE';
  const expired = (expiresAt && expiresAt <= now) || (!acceptedAt && invitationExpiresAt <= now);
  const status = suspended ? 'SUSPENDED' : expired ? 'EXPIRED' : acceptedAt ? 'ACTIVE' : 'INVITED';
  return {
    id: row.userId,
    email: user.email ?? '',
    phoneNumber: user.phoneNumber,
    firstName: user.firstName,
    lastName: user.lastName,
    roles: user.userRoles
      .map(({ role }) => role.name)
      .filter(isStaffRole)
      .sort(),
    version: row.version,
    status,
    acceptedAt: acceptedAt?.toISOString() ?? null,
    expiresAt: expiresAt?.toISOString() ?? null,
    invitationExpiresAt: invitationExpiresAt.toISOString(),
    activeSessions: status === 'ACTIVE' ? user._count.sessions : 0,
  };
}

export async function directory(tx: PrismaTx, otpChannel: AuthOtpChannel): Promise<StaffDirectory> {
  const now = new Date();
  const members = await tx.staffAccount.findMany({
    where: { user: { deletedAt: null } },
    select: memberSelect(now),
    orderBy: [{ createdAt: 'desc' }, { userId: 'asc' }],
  });
  const audit = await tx.auditEvent.findMany({
    where: { type: 'STAFF_REQUEST', metadata: { path: ['scope'], equals: TEAM_AUDIT_SCOPE } },
    select: { id: true, userId: true, createdAt: true, metadata: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
  });
  return {
    otpChannel,
    members: members.map((row) => projectMember(row, now)),
    audit: audit.map((row) => {
      const data = row.metadata as Prisma.JsonObject;
      return {
        id: row.id,
        actorId: row.userId,
        createdAt: row.createdAt.toISOString(),
        action: typeof data.action === 'string' ? data.action : 'unknown',
        targetId: typeof data.targetId === 'string' ? data.targetId : null,
        reason: typeof data.reason === 'string' ? data.reason : null,
      };
    }),
  };
}
