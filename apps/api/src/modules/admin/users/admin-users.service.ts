import { Injectable } from '@nestjs/common';
import type {
  AdminUserMutationResponse,
  AdminUserSummary,
  ListAdminRolesResponse,
  ListAdminUsersQuery,
  ListAdminUsersResponse,
  UpdateUserStatusRequest,
} from '@homeservicemarketplace/contracts';
import type {
  AccountStatus,
  AuditEventType,
  PrismaTx,
  User,
} from '@homeservicemarketplace/database';

import { AdminAccessRequestRepository } from '../../../infrastructure/persistence/iam/admin-access-request.repository';
import { RoleRepository } from '../../../infrastructure/persistence/iam/role.repository';
import { SessionRepository } from '../../../infrastructure/persistence/iam/session.repository';
import { UserRepository } from '../../../infrastructure/persistence/iam/user.repository';
import { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import { SecurityEventsBus } from '../../../shared/security-events/security-events.bus';
import { AppError } from '../../../shared/errors/app-error';
import { AdminAuditService } from '../admin-audit.service';

const DEFAULT_PAGE_SIZE = 50;

function restoredAccountStatus(
  user: Pick<User, 'emailVerifiedAt' | 'phoneVerifiedAt'>,
): AccountStatus {
  return user.emailVerifiedAt || user.phoneVerifiedAt ? 'ACTIVE' : 'PENDING_VERIFICATION';
}

// Sprint 6.1 — admin user control. List / search / suspend / restore.
// Soft-delete is intentionally NOT exposed here (admin should not be
// able to nuke a user account from the UI; that path is reserved for
// the user themselves via the deactivate-my-account flow). Suspending
// blocks login (isActive=false + status=SUSPENDED); restoring enables access
// while preserving any outstanding contact verification requirement.
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly users: UserRepository,
    private readonly roles: RoleRepository,
    private readonly audit: AdminAuditService,
    private readonly tx: TransactionRunner,
    private readonly sessions: SessionRepository,
    // Phase 4 — axis 3. Read alongside status and roles so the dashboard
    // renders three columns instead of inferring admin standing from one.
    private readonly adminAccessRequests: AdminAccessRequestRepository,
    // D-2/D-4: the per-request session check reads Postgres directly, so no
    // cache needs busting after a status flip — the in-transaction session
    // revoke below is immediately authoritative on every instance. What the
    // bus is still needed for is tearing down live WebSockets, which have no
    // per-message re-auth.
    private readonly securityEvents: SecurityEventsBus,
  ) {}

  async list(query: ListAdminUsersQuery): Promise<ListAdminUsersResponse> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    // `query` (Sprint 6.1 canonical) wins when both are set; falls
    // back to the legacy `q` so existing callers keep working.
    const searchTerm = (query.query ?? query.q)?.trim() || undefined;
    const rows = await this.users.searchForAdmin({
      q: searchTerm,
      status: query.status,
      roleName: query.role,
      take: take + 1,
      cursor: query.cursor,
    });
    const page = rows.slice(0, take);
    if (page.length === 0) return { items: [], nextCursor: null };
    const ids = page.map((user) => user.id);
    const [memberships, latestRequests] = await Promise.all([
      this.users.listRoleNamesForUsers(ids),
      this.adminAccessRequests.findLatestStatusesByUserIds(ids),
    ]);
    const rolesByUser = new Map<string, string[]>();
    for (const membership of memberships) {
      const names = rolesByUser.get(membership.userId) ?? [];
      names.push(membership.role.name);
      rolesByUser.set(membership.userId, names);
    }
    const statusByUser = new Map(latestRequests.map((row) => [row.userId, row.status]));
    const items = page.map((user) =>
      this.summary(user, rolesByUser.get(user.id) ?? [], statusByUser.get(user.id) ?? null),
    );
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  async listRoles(): Promise<ListAdminRolesResponse> {
    const roleRows = await this.roles.listAll();
    return {
      items: roleRows.map((r) => ({ id: r.id, name: r.name, description: r.description })),
    };
  }

  async detail(userId: string): Promise<AdminUserSummary> {
    const u = await this.users.findById(userId);
    if (!u) throw new AppError('NOT_FOUND', 'User not found.', 404);
    return this.toSummary(u);
  }

  // Sprint 6.1 canonical PATCH path. Unified replacement for the
  // suspend / restore POST pair. `status` is one of ACTIVE,
  // SUSPENDED, LOCKED — the wire DTO refuses PENDING_VERIFICATION
  // and DELETED. Self-protection: an admin cannot flip themselves
  // to anything other than ACTIVE (i.e., they can't lock themselves
  // out of the dashboard mid-session).
  async setStatus(
    adminUserId: string,
    targetUserId: string,
    body: UpdateUserStatusRequest,
  ): Promise<AdminUserMutationResponse> {
    const requestedStatus = body.status as AccountStatus;
    if (adminUserId === targetUserId && requestedStatus !== 'ACTIVE') {
      throw new AppError('VALIDATION_ERROR', 'Admins cannot disable their own account.', 400);
    }
    const isActive = requestedStatus === 'ACTIVE';
    const updated = await this.tx.run(async (tx) => {
      // A legacy ACTIVE account without contact proof may become pending on
      // restoration, so every status change takes the same floor → row locks.
      await this.lockAdminFloor(tx);
      await this.lockUser(targetUserId, tx);
      const existing = await this.users.findById(targetUserId, tx);
      if (!existing) throw new AppError('NOT_FOUND', 'User not found.', 404);
      // Restoring account access cannot prove possession of a contact. Leaving
      // an unverified phone account ACTIVE also prevents expired registration
      // recovery, which deliberately accepts PENDING_VERIFICATION accounts only.
      const nextStatus = isActive ? restoredAccountStatus(existing) : requestedStatus;
      if (adminUserId === targetUserId && nextStatus !== 'ACTIVE') {
        throw new AppError('VALIDATION_ERROR', 'Admins cannot disable their own account.', 400);
      }
      if (nextStatus !== 'ACTIVE') await this.assertNotLastActiveAdmin(targetUserId, tx);
      // Idempotent: if the target already has the requested status,
      // skip the write but still emit an audit row so the operator's
      // intent is captured. This stops an accidental double-click
      // from creating two state-flip rows for one action.
      if (existing.status !== nextStatus || existing.isActive !== isActive) {
        await this.users.update(targetUserId, { isActive }, tx);
        await tx?.user.update({
          where: { id: targetUserId, deletedAt: null },
          data: { status: nextStatus },
        });
      }
      // Sprint 01 hardening: locking someone out must also kill their
      // live access. Flipping the status alone left every issued refresh
      // token AND every unexpired access token usable. Revoke every
      // session inside THIS transaction so the account flip and the
      // session kill commit atomically — an admin can never observe a
      // half-applied suspension where the row says SUSPENDED but a
      // session survives. Runs whenever the target lands in a locked-out
      // state (SUSPENDED / LOCKED), including a re-suspend, so stale
      // sessions from a prior partial state are cleaned up too.
      let revokedSessionCount: number | undefined;
      if (nextStatus !== 'ACTIVE') {
        const { count } = await this.sessions.revokeAllForUser(targetUserId, tx);
        revokedSessionCount = count;
      }
      // Reuse the existing audit types so dashboards / queries that
      // group by event type don't have to learn a new one. We pick
      // RESTORED when enabling access and SUSPENDED otherwise; the
      // metadata.targetStatus carries the precise new status for the
      // less common LOCKED case.
      const auditType: AuditEventType = isActive
        ? ('ADMIN_USER_RESTORED' as AuditEventType)
        : ('ADMIN_USER_SUSPENDED' as AuditEventType);
      await this.audit.record(
        {
          adminUserId,
          type: auditType,
          metadata: {
            targetUserId,
            targetStatus: nextStatus,
            previousStatus: existing.status,
            previousIsActive: existing.isActive,
            ...(revokedSessionCount !== undefined ? { revokedSessionCount } : {}),
            // R17-D: no approved reason model exists, and audit metadata
            // carries identifiers, not free text. Record only that one was given.
            ...(body.reason ? { reasonLength: body.reason.length } : {}),
          },
        },
        tx,
      );
      return { ...existing, isActive, status: nextStatus };
    });
    // D-2/D-4 — post-commit. REST-side revocation is already durable: the
    // status flip AND the session revoke committed together above, and
    // SessionValidationService reads the Session row on every request, so no
    // already-issued access token survives the suspension anywhere.
    // What still needs doing is evicting sockets that completed their
    // handshake before this ran.
    if (updated.status !== 'ACTIVE') {
      this.securityEvents.emitAllSessionsRevoked({
        userId: targetUserId,
        reason: 'account-suspended',
      });
    }
    return { user: await this.toSummary(updated) };
  }

  async suspend(adminUserId: string, targetUserId: string): Promise<AdminUserMutationResponse> {
    if (adminUserId === targetUserId) {
      // Suspending your own account would lock you out; refuse explicitly.
      throw new AppError('VALIDATION_ERROR', 'Admins cannot suspend themselves.', 400);
    }
    const updated = await this.tx.run(async (tx) => {
      await this.lockAdminFloor(tx);
      await this.lockUser(targetUserId, tx);
      const existing = await this.users.findById(targetUserId, tx);
      if (!existing) throw new AppError('NOT_FOUND', 'User not found.', 404);
      await this.assertNotLastActiveAdmin(targetUserId, tx);
      const next = await this.users.update(targetUserId, { isActive: false }, tx);
      // status flip via raw update — `status` isn't on UpdateUserInput.
      await tx?.user.update({
        where: { id: targetUserId, deletedAt: null },
        data: { status: 'SUSPENDED' as AccountStatus },
      });
      // Sprint 01 hardening: revoke every session in the same transaction
      // so the suspension and the session kill are atomic (see setStatus).
      const { count: revokedSessionCount } = await this.sessions.revokeAllForUser(targetUserId, tx);
      await this.audit.record(
        {
          adminUserId,
          type: 'ADMIN_USER_SUSPENDED' as AuditEventType,
          metadata: {
            targetUserId,
            previousStatus: existing.status,
            previousIsActive: existing.isActive,
            revokedSessionCount,
          },
        },
        tx,
      );
      return { ...next, status: 'SUSPENDED' as AccountStatus };
    });
    // Post-commit socket teardown; see setStatus for why REST needs nothing.
    this.securityEvents.emitAllSessionsRevoked({
      userId: targetUserId,
      reason: 'account-suspended',
    });
    return { user: await this.toSummary(updated) };
  }

  async restore(adminUserId: string, targetUserId: string): Promise<AdminUserMutationResponse> {
    const updated = await this.tx.run(async (tx) => {
      await this.lockAdminFloor(tx);
      await this.lockUser(targetUserId, tx);
      const existing = await this.users.findById(targetUserId, tx);
      if (!existing) throw new AppError('NOT_FOUND', 'User not found.', 404);
      const nextStatus = restoredAccountStatus(existing);
      if (adminUserId === targetUserId && nextStatus !== 'ACTIVE') {
        throw new AppError('VALIDATION_ERROR', 'Admins cannot disable their own account.', 400);
      }
      if (nextStatus !== 'ACTIVE') await this.assertNotLastActiveAdmin(targetUserId, tx);
      const next = await this.users.update(targetUserId, { isActive: true }, tx);
      await tx?.user.update({
        where: { id: targetUserId, deletedAt: null },
        data: { status: nextStatus },
      });
      if (nextStatus !== 'ACTIVE') await this.sessions.revokeAllForUser(targetUserId, tx);
      await this.audit.record(
        {
          adminUserId,
          type: 'ADMIN_USER_RESTORED' as AuditEventType,
          metadata: {
            targetUserId,
            targetStatus: nextStatus,
            previousStatus: existing.status,
            previousIsActive: existing.isActive,
          },
        },
        tx,
      );
      return { ...next, status: nextStatus };
    });
    // Restore never resurrects sessions. An unverified account must complete
    // verification before signing in, including on already-connected sockets.
    if (updated.status !== 'ACTIVE') {
      this.securityEvents.emitAllSessionsRevoked({
        userId: targetUserId,
        reason: 'account-suspended',
      });
    }
    return { user: await this.toSummary(updated) };
  }

  /**
   * R17-D (D-4): status changes on one user run one at a time, so each sees
   * the state the previous one left and its audit row's previousStatus is
   * true. Sessions and audit rows are written under the same lock.
   */
  private async lockUser(userId: string, tx: PrismaTx): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  }

  /**
   * R18 (D-8 safety floor) — every change that takes an account out of good
   * standing runs one at a time across the platform, so two admins suspending
   * each other cannot both see the other as the remaining admin. Taken before
   * the target row lock on every such path, so the lock order is always the
   * same. A restore can correct a legacy unverified ACTIVE account to pending,
   * so it takes the lock too and checks the floor for a non-ACTIVE result.
   */
  private async lockAdminFloor(tx: PrismaTx): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin_users:active_admin_floor'))`;
  }

  /**
   * Refuses to take the last active administrator out of good standing.
   * "Active" is the same standing the fresh permission read requires
   * (ACTIVE status, isActive, not deleted) on a live `admin` role. This is a
   * floor of one, not the owner's minimum or break-glass policy (D-8), which
   * remain open decisions.
   */
  private async assertNotLastActiveAdmin(targetUserId: string, tx: PrismaTx): Promise<void> {
    const [row] = await tx.$queryRaw<Array<{ target: boolean; others: number }>>`
      SELECT
        EXISTS (
          SELECT 1 FROM "User" u
          JOIN "UserRole" ur ON ur."userId" = u."id"
          JOIN "Role" r ON r."id" = ur."roleId"
          WHERE u."id" = ${targetUserId} AND r."name" = 'admin' AND r."deletedAt" IS NULL
            AND u."deletedAt" IS NULL AND u."isActive" = true AND u."status" = 'ACTIVE'
        ) AS "target",
        (
          SELECT count(DISTINCT u."id")::int FROM "User" u
          JOIN "UserRole" ur ON ur."userId" = u."id"
          JOIN "Role" r ON r."id" = ur."roleId"
          WHERE u."id" <> ${targetUserId} AND r."name" = 'admin' AND r."deletedAt" IS NULL
            AND u."deletedAt" IS NULL AND u."isActive" = true AND u."status" = 'ACTIVE'
        ) AS "others"`;
    if (row?.target && row.others < 1) {
      throw new AppError(
        'CONFLICT',
        'This is the last active administrator. Restore or approve another administrator first.',
        409,
      );
    }
  }

  private async toSummary(u: User): Promise<AdminUserSummary> {
    const [userRoles, latestAccessRequest] = await Promise.all([
      this.users.listRoles(u.id),
      this.adminAccessRequests.findLatestByUserId(u.id),
    ]);
    return this.summary(
      u,
      userRoles.map((r) => r.role.name),
      latestAccessRequest?.status ?? null,
    );
  }

  private summary(
    u: User,
    roleNames: string[],
    accessStatus: AdminUserSummary['adminAccessRequestStatus'],
  ): AdminUserSummary {
    return {
      id: u.id,
      email: u.email,
      phoneNumber: u.phoneNumber,
      phoneVerifiedAt: u.phoneVerifiedAt?.toISOString() ?? null,
      firstName: u.firstName,
      lastName: u.lastName,
      status: u.status as AdminUserSummary['status'],
      isActive: u.isActive,
      emailVerifiedAt: u.emailVerifiedAt ? u.emailVerifiedAt.toISOString() : null,
      mfaEnabled: u.mfaEnabled,
      roles: roleNames,
      // Axis 3, reported independently of the two above. Null means the user
      // has never asked for admin access — which is NOT the same as having
      // been refused, and the dashboard renders the two differently.
      adminAccessRequestStatus: accessStatus,
      createdAt: u.createdAt.toISOString(),
      updatedAt: u.updatedAt.toISOString(),
    };
  }
}
