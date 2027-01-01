import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import {
  assertPrimaryAdmin,
  hasPrimaryAdminAccess,
  isPrimaryAdminId,
} from '../../iam/authorization/primary-admin';
import { enqueueMarketplaceEvent } from '../../notifications/marketplace/events';
import { ensureDisputeRole, isDisputeRole } from './dispute-roles';
import { Injectable } from '@nestjs/common';
import type {
  AdminUserMutationResponse,
  AdminUserSummary,
  UpdateUserRoleRequest,
} from '@homeservicemarketplace/contracts';

import { AdminAccessRequestRepository } from '../../../infrastructure/persistence/iam/admin-access-request.repository';
import { lockAuthAccount } from '../../../infrastructure/persistence/iam/auth-account-lock';
import { RoleRepository } from '../../../infrastructure/persistence/iam/role.repository';
import { SessionRepository } from '../../../infrastructure/persistence/iam/session.repository';
import { UserRepository } from '../../../infrastructure/persistence/iam/user.repository';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../shared/errors/app-error';
import { SecurityEventsBus } from '../../../shared/security-events/security-events.bus';
import { ensureTechnicalRole } from '../../iam/authorization/technical-role';
import { providerDraft } from '../../provider/provider-draft';
import { AdminAuditService } from '../admin-audit.service';
import { assertNotLastActiveAdmin, lockAdminFloor } from './active-admin-floor';
import { allowedRoleChanges, canEditRoles } from './admin-user-role.policy';
import { AdminUsersService } from './admin-users.service';

@Injectable()
export class AdminUserRolesService {
  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly directory: AdminUsersService,
    private readonly users: UserRepository,
    private readonly roles: RoleRepository,
    private readonly requests: AdminAccessRequestRepository,
    private readonly sessions: SessionRepository,
    private readonly transactions: TransactionRunner,
    private readonly audit: AdminAuditService,
    private readonly events: SecurityEventsBus,
  ) {}

  async describe(reviewerId: string, user: AdminUserSummary): Promise<AdminUserSummary> {
    if (
      user.id === reviewerId ||
      isPrimaryAdminId(user.id, this.config) ||
      !(await hasPrimaryAdminAccess(reviewerId, this.prisma.client, this.config))
    ) {
      return { ...user, roleChanges: [] };
    }
    const permissions = new Set(
      await this.roles.listPermissionKeysForUser(reviewerId, undefined, 'admin'),
    );
    const pending =
      user.adminAccessRequestStatus === 'PENDING' &&
      permissions.has('admin:access:grant') &&
      permissions.has('role:write')
        ? await this.requests.findPendingByUserId(user.id)
        : null;
    return {
      ...user,
      roleChanges: allowedRoleChanges(reviewerId, permissions, user),
      ...(pending ? { pendingAdminAccessRequestId: pending.id } : {}),
    };
  }

  async change(
    reviewerId: string,
    targetUserId: string,
    body: UpdateUserRoleRequest,
  ): Promise<AdminUserMutationResponse> {
    const { role, action, expectedRoles } = body;
    if (reviewerId === targetUserId || (role === 'admin' && action === 'grant')) {
      throw new AppError('FORBIDDEN', 'This role change requires independent review.', 403);
    }

    await this.transactions.run(async (tx) => {
      // Only a demotion needs the platform-wide floor. Lock account rows in
      // deterministic order for concurrent edits and token issuance.
      if (role === 'admin') await lockAdminFloor(tx);
      for (const id of [reviewerId, targetUserId].sort()) await lockAuthAccount(tx, id);
      if (isPrimaryAdminId(targetUserId, this.config)) {
        throw new AppError('FORBIDDEN', 'The primary administrator is protected.', 403);
      }
      await assertPrimaryAdmin(reviewerId, tx, this.config);
      const permissions = new Set(
        await this.roles.listPermissionKeysForUser(reviewerId, tx, 'admin'),
      );
      if (
        !canEditRoles(permissions) ||
        (role === 'admin' && !permissions.has('admin:access:grant'))
      ) {
        throw new AppError('FORBIDDEN', 'Role administration is not authorized.', 403);
      }
      const user = await this.users.findById(targetUserId, tx);
      if (!user) throw new AppError('NOT_FOUND', 'User not found.', 404);
      const memberships = await this.users.listRoles(targetUserId, tx);
      const names = memberships.map((membership) => membership.role.name);
      const expected = new Set(expectedRoles);
      if (expected.size !== names.length || names.some((name) => !expected.has(name))) {
        throw new AppError(
          'CONFLICT',
          'Memberships changed. Refresh and review the current roles.',
          409,
        );
      }
      const changes = allowedRoleChanges(reviewerId, permissions, { ...user, roles: names });
      if (!changes.some((change) => change.role === role && change.action === action)) {
        throw new AppError(
          'CONFLICT',
          'This account is not eligible for the requested change.',
          409,
        );
      }

      if (action === 'grant') {
        const grant =
          role === 'technical'
            ? await ensureTechnicalRole(tx)
            : isDisputeRole(role)
              ? await ensureDisputeRole(tx, role)
              : await this.roles.findByName(role, tx);
        if (!grant) throw new AppError('CONFLICT', 'This role is unavailable.', 409);
        if (role === 'provider') {
          // A role never approves a profile, restores deleted data or changes
          // an existing provider's verification or standing.
          const profile = await tx.providerProfile.findUnique({
            where: { userId: targetUserId },
            select: { deletedAt: true },
          });
          if (profile?.deletedAt)
            throw new AppError('CONFLICT', 'Provider profile is archived.', 409);
          if (!profile) {
            await tx.providerProfile.create({ data: providerDraft(user) });
            await enqueueMarketplaceEvent(tx, {
              event: 'registered',
              userId: targetUserId,
              registeredAs: 'provider',
            });
          }
        }
        await this.users.assignRole(targetUserId, grant.id, tx);
      } else {
        if (role === 'admin') await assertNotLastActiveAdmin(targetUserId, tx);
        const membership = memberships.find((row) => row.role.name === role);
        if (!membership) throw new AppError('CONFLICT', 'Membership is unavailable.', 409);
        await this.users.removeRole(targetUserId, membership.roleId, tx);
      }

      if (role === 'provider' || role === 'customer') {
        // A missing membership alone is not a revocation. Keep shared legacy
        // access until withdrawn, preserving orders and verification history.
        const revokedAt = action === 'revoke' ? new Date() : null;
        await tx.user.update({
          where: { id: targetUserId },
          data:
            role === 'provider'
              ? { providerRoleRevokedAt: revokedAt }
              : { customerRoleRevokedAt: revokedAt },
        });
      }
      const { count } = await this.sessions.revokeAllForUser(targetUserId, tx);
      await this.audit.record(
        {
          adminUserId: reviewerId,
          type: action === 'grant' ? 'ROLE_ASSIGNED' : 'ROLE_REVOKED',
          metadata: { targetUserId, roleName: role, revokedSessionCount: count },
        },
        tx,
      );
    });
    this.events.emitAllSessionsRevoked({ userId: targetUserId, reason: 'roles-changed' });
    this.events.emitRolesChanged({ userId: targetUserId });
    const updated = await this.directory.detail(targetUserId);
    return { user: await this.describe(reviewerId, updated) };
  }
}
