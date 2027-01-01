import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { StaffDirectory, StaffMember, StaffRole } from '@homeservicemarketplace/contracts';
import { retryPublicCodeCollision, type PrismaTx } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { AuthChannelService } from '../../infrastructure/auth-channel/auth-channel.service';
import { lockAuthAccount } from '../../infrastructure/persistence/iam/auth-account-lock';
import { VerificationTokenRepository } from '../../infrastructure/persistence/iam/verification-token.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { duplicateContact } from '../../shared/identity/duplicate-contact';
import { SecurityEventsBus } from '../../shared/security-events/security-events.bus';
import { AdminAuditService } from '../admin/admin-audit.service';
import { ROLE_EDITOR_PERMISSIONS } from '../admin/users/admin-user-role.policy';
import { ensureDisputeRole, isDisputeRole } from '../admin/users/dispute-roles';
import { SessionService } from '../iam/authentication/services/session.service';
import { assertPrimaryAdmin, isPrimaryAdminId } from '../iam/authorization/primary-admin';
import { canonicalStaffRole, staffRoleSelect } from './require-staff';
import { directory, memberSelect, projectMember } from './staff-directory';
import { TEAM_AUDIT_SCOPE } from './staff-invitation';
import { accessEnd, changeSchema, invitationEnd, inviteSchema, parseInput } from './staff-policy';

export const TEAM_ADMIN_PERMISSIONS = [
  ...ROLE_EDITOR_PERMISSIONS,
  'admin:access:grant',
  'permission:write',
] as const;
const stale = () => new ConflictException({ code: 'STAFF_ACCOUNT_CHANGED' });
// Map only identity collisions, including a signup racing the invitation.
function contactConflict(error: unknown): never {
  const field = duplicateContact(error);
  if (!field) throw error;
  throw new ConflictException({
    code: field === 'email' ? 'STAFF_EMAIL_IN_USE' : 'STAFF_PHONE_IN_USE',
  });
}

@Injectable()
export class StaffManagementService {
  constructor(
    private readonly tx: TransactionRunner,
    private readonly config: AppConfigService,
    private readonly sessions: SessionService,
    private readonly tokens: VerificationTokenRepository,
    private readonly security: SecurityEventsBus,
    private readonly audit: AdminAuditService,
    private readonly channels: AuthChannelService,
  ) {}

  list(actor: string): Promise<StaffDirectory> {
    return this.tx.run(async (tx) => {
      await this.authorize(tx, actor);
      const { otpChannel } = await this.channels.getPublicConfig(tx);
      return directory(tx, otpChannel);
    });
  }

  async invite(actor: string, raw: unknown): Promise<{ member: StaffMember }> {
    const input = parseInput(inviteSchema, raw);
    return retryPublicCodeCollision(
      () =>
        this.tx.run(async (tx) => {
          await this.authorize(tx, actor);
          const { otpChannel } = await this.channels.getPublicConfig(tx);
          if (input.expectedChannel && otpChannel !== input.expectedChannel)
            throw new ConflictException({ code: 'AUTH_CHANNEL_CHANGED' });
          if (otpChannel === 'whatsapp' && !input.phoneNumber)
            throw new BadRequestException({ code: 'STAFF_PHONE_REQUIRED' });
          // Never attach privileges to another identity, even a pending signup.
          const matches = await tx.user.findMany({
            where: {
              OR: [
                { email: input.email },
                ...(input.phoneNumber ? [{ phoneNumber: input.phoneNumber }] : []),
              ],
            },
            select: { email: true },
          });
          if (matches.length)
            throw new ConflictException({
              code: matches.some(({ email }) => email === input.email)
                ? 'STAFF_EMAIL_IN_USE'
                : 'STAFF_PHONE_IN_USE',
            });
          const now = new Date();
          const expiresAt = accessEnd(input.expiresAt, null, now);
          const user = await tx.user
            .create({
              data: {
                email: input.email,
                phoneNumber: input.phoneNumber ?? null,
                firstName: input.firstName,
                lastName: input.lastName,
                status: 'ACTIVE',
                isActive: true,
                emailVerifiedAt: null,
                phoneVerifiedAt: null,
                customerRoleRevokedAt: now,
                providerRoleRevokedAt: now,
                staffAccount: {
                  create: {
                    invitedById: actor,
                    expiresAt,
                    invitationExpiresAt: invitationEnd(now, expiresAt),
                  },
                },
              },
              select: { id: true },
            })
            .catch(contactConflict);
          await this.setRoles(tx, user.id, input.roles);
          return this.record(tx, actor, user.id, 'invite', input.reason, null, 0);
        }),
      'User',
    );
  }

  async change(actor: string, id: string, raw: unknown): Promise<{ member: StaffMember }> {
    const input = parseInput(changeSchema, raw);
    const result = await this.tx.run(async (tx) => {
      await this.authorize(tx, actor, id);
      const now = new Date();
      const existing = await tx.staffAccount.findFirst({
        where: { userId: id, user: { deletedAt: null } },
        select: memberSelect(now),
      });
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND' });
      if (existing.version !== input.expectedVersion) throw stale();
      const before = projectMember(existing, now);
      const suspend = input.action === 'suspend';
      const restore = input.action === 'restore';
      const renew = input.action === 'renew_invite';
      if (
        (suspend && before.status === 'SUSPENDED') ||
        (restore && existing.user.status !== 'SUSPENDED') ||
        (renew && (before.status === 'SUSPENDED' || existing.acceptedAt))
      )
        throw stale();
      if (input.action === 'add_phone') {
        // This is a one-time addition under the target account lock. A phone
        // change would be a different decision and must not silently replace it.
        if (existing.user.phoneNumber !== null) throw stale();
        const updated = await tx.user
          .updateMany({
            where: { id, phoneNumber: null },
            data: { phoneNumber: input.phoneNumber, phoneVerifiedAt: null },
          })
          .catch(contactConflict);
        if (updated.count !== 1) throw stale();
      }
      const expiresAt =
        input.action === 'roles' || renew || restore
          ? accessEnd(input.expiresAt, existing.expiresAt, now)
          : existing.expiresAt;
      if (input.action === 'roles') await this.setRoles(tx, id, input.roles);
      if (suspend || restore)
        await tx.user.update({
          where: { id },
          data: { isActive: restore, status: restore ? 'ACTIVE' : 'SUSPENDED' },
        });
      const { count } = await tx.staffAccount.updateMany({
        where: { userId: id, version: input.expectedVersion },
        data: {
          expiresAt,
          version: { increment: 1 },
          ...(renew
            ? { invitedById: actor, invitationExpiresAt: invitationEnd(now, expiresAt) }
            : {}),
        },
      });
      if (count !== 1) throw stale();
      await this.tokens.invalidateAllForUser(id, tx);
      const revoked = await this.sessions.revokeAllForUser(id, tx);
      return this.record(tx, actor, id, input.action, input.reason, before, revoked);
    });
    this.security.emitAllSessionsRevoked({ userId: id, reason: 'roles-changed' });
    if (input.action === 'roles') this.security.emitRolesChanged({ userId: id });
    return result;
  }

  private async authorize(tx: PrismaTx, actor: string, target?: string) {
    if (
      target !== undefined &&
      (!target || target === actor || isPrimaryAdminId(target, this.config))
    ) {
      throw new ForbiddenException({ code: 'FORBIDDEN' });
    }
    for (const id of target ? [actor, target].sort() : [actor]) await lockAuthAccount(tx, id);
    await assertPrimaryAdmin(actor, tx, this.config);
    const allowed = await tx.userRole.findFirst({
      where: {
        userId: actor,
        role: {
          name: 'admin',
          deletedAt: null,
          isSystem: true,
          AND: TEAM_ADMIN_PERMISSIONS.map((key) => ({
            rolePermissions: { some: { permission: { key } } },
          })),
        },
      },
      select: { roleId: true },
    });
    if (!allowed) throw new ForbiddenException({ code: 'FORBIDDEN' });
  }

  private async setRoles(tx: PrismaTx, id: string, roles: StaffRole[]) {
    for (const role of [...roles].sort())
      if (isDisputeRole(role)) await ensureDisputeRole(tx, role);
    const definitions = await tx.role.findMany({
      where: { name: { in: roles } },
      select: staffRoleSelect,
    });
    if (definitions.length !== roles.length || !definitions.every(canonicalStaffRole)) {
      throw new ConflictException({ code: 'STAFF_ROLE_UNAVAILABLE' });
    }
    const ids = definitions.map((r) => r.id);
    // Never edit a marketplace account or overwrite an existing role definition.
    await tx.userRole.deleteMany({ where: { userId: id, roleId: { notIn: ids } } });
    await tx.userRole.createMany({
      data: ids.map((roleId) => ({ userId: id, roleId })),
      skipDuplicates: true,
    });
  }

  private async record(
    tx: PrismaTx,
    actor: string,
    id: string,
    action: string,
    reason: string,
    before: StaffMember | null,
    revoked: number,
  ) {
    const now = new Date();
    const row = await tx.staffAccount.findUniqueOrThrow({
      where: { userId: id },
      select: memberSelect(now),
    });
    const member = projectMember(row, now);
    await this.audit.record(
      {
        adminUserId: actor,
        type: 'STAFF_REQUEST',
        metadata: {
          scope: TEAM_AUDIT_SCOPE,
          action,
          reason,
          targetId: id,
          revokedSessionCount: revoked,
          version: member.version,
          previousRoles: before?.roles ?? [],
          roles: member.roles,
          previousStatus: before?.status ?? null,
          status: member.status,
          previousExpiry: before?.expiresAt ?? null,
          expiresAt: member.expiresAt,
        },
      },
      tx,
    );
    return { member };
  }
}
