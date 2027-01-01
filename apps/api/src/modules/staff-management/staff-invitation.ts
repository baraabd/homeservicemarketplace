import { validStaffRoles } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { BadRequestException } from '@nestjs/common';
import { requireStaff } from './require-staff';

export const TEAM_AUDIT_SCOPE = 'staff.team.v1';

/** Issue, resend, and consumption use the same eligibility check under the IAM lock.
 * A null result means an ordinary account. An expired invitation is not a new signup. */
export async function staffLoginEligible(
  tx: PrismaTx,
  userId: string,
  verified: boolean,
): Promise<boolean | null> {
  const invitation = await tx.staffAccount.findUnique({
    where: { userId },
    select: {
      invitationExpiresAt: true,
      acceptedAt: true,
      expiresAt: true,
      user: {
        select: { userRoles: { select: { role: { select: { name: true, deletedAt: true } } } } },
      },
    },
  });
  if (!invitation) return null;
  const roles = invitation.user.userRoles.map(({ role }) => (role.deletedAt ? '' : role.name));
  if (!validStaffRoles(roles)) return false;
  const now = new Date();
  if (invitation.expiresAt && invitation.expiresAt <= now) return false;
  return invitation.acceptedAt ? verified : !verified && invitation.invitationExpiresAt > now;
}

/** Called only after the first OTP proof on the selected channel, in the same transaction as issuing the session. */
export async function acceptStaffInvitation(tx: PrismaTx, userId: string) {
  const now = new Date();
  const { count } = await tx.staffAccount.updateMany({
    where: {
      userId,
      acceptedAt: null,
      invitationExpiresAt: { gt: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    data: { acceptedAt: now, version: { increment: 1 } },
  });
  if (count !== 1) throw new BadRequestException({ code: 'AUTH_OTP_INVALID' });
  await tx.auditEvent.create({
    data: {
      userId,
      type: 'STAFF_REQUEST',
      metadata: {
        scope: TEAM_AUDIT_SCOPE,
        action: 'accept_invite',
        targetId: userId,
      },
    },
  });
  await requireStaff(tx, userId);
}
