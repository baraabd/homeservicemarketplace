import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  TechnicalAccountCreateRequest,
  TechnicalAccountSummary,
  TechnicalAccountUpdateRequest,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx, User } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { lockAuthAccount } from '../../infrastructure/persistence/iam/auth-account-lock';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { SecurityEventsBus } from '../../shared/security-events/security-events.bus';
import { AuditService } from '../iam/audit/audit.service';
import { isInGoodStanding } from '../iam/authentication/helpers/account-standing';
import { SessionService } from '../iam/authentication/services/session.service';
import { assertPrimaryAdmin } from '../iam/authorization/primary-admin';
import {
  ensureTechnicalRole,
  isDedicatedTechnicalAccount,
} from '../iam/authorization/technical-role';

export const TECHNICAL_ACCOUNT_PERMISSIONS = ['user:write:any'] as const;
export const TECHNICAL_CREATION_PERMISSIONS = [
  ...TECHNICAL_ACCOUNT_PERMISSIONS,
  'role:write',
] as const;

@Injectable()
export class TechnicalAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: TransactionRunner,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly securityEvents: SecurityEventsBus,
  ) {}

  async listAccounts(): Promise<{ items: TechnicalAccountSummary[] }> {
    const users = await this.prisma.client.user.findMany({
      where: {
        deletedAt: null,
        // Dual administrators use OTP and manage access in the user directory.
        // List only accounts whose access this endpoint manages.
        userRoles: {
          some: { role: { name: 'technical', deletedAt: null } },
          none: { role: { name: { not: 'technical' }, deletedAt: null } },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return { items: users.map(accountSummary) };
  }

  async createAccount(
    input: TechnicalAccountCreateRequest,
    adminId: string,
  ): Promise<TechnicalAccountSummary> {
    return this.transactions.run(async (tx) => {
      await this.assertProvisioner(tx, adminId);
      const email = input.email.trim().toLowerCase();
      if (await tx.user.findUnique({ where: { email } }))
        throw new ConflictException({ code: 'ACCOUNT_ALREADY_EXISTS' });
      const role = await ensureTechnicalRole(tx);
      const user = await tx.user.create({
        data: {
          email,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          status: 'ACTIVE',
          isActive: true,
          emailVerifiedAt: null,
          userRoles: { create: { roleId: role.id } },
        },
      });
      await this.audit.record(
        {
          type: 'ROLE_ASSIGNED',
          userId: user.id,
          metadata: { roleName: 'technical', reviewerUserId: adminId },
        },
        tx,
      );
      return accountSummary(user);
    });
  }

  async updateAccount(
    id: string,
    input: TechnicalAccountUpdateRequest,
    adminId: string,
  ): Promise<TechnicalAccountSummary> {
    if (input.active === undefined) throw new BadRequestException({ code: 'VALIDATION_ERROR' });
    const user = await this.transactions.run(async (tx) => {
      await this.assertProvisioner(tx, adminId, id);
      const existing = await tx.user.findFirst({
        where: { id, deletedAt: null },
        include: { userRoles: { include: { role: true } } },
      });
      const roles = existing?.userRoles
        .filter((row) => row.role.deletedAt === null)
        .map((row) => row.role.name);
      if (!existing || !roles || !isDedicatedTechnicalAccount(roles))
        throw new NotFoundException({ code: 'NOT_FOUND' });
      const updated = await tx.user.update({
        where: { id },
        data: {
          ...(input.active === undefined
            ? {}
            : { isActive: input.active, status: input.active ? 'ACTIVE' : 'SUSPENDED' }),
        },
      });
      await this.sessions.revokeAllForUser(id, tx);
      await this.audit.record(
        {
          type: input.active ? 'ADMIN_USER_RESTORED' : 'ADMIN_USER_SUSPENDED',
          userId: id,
          metadata: { roleName: 'technical', reviewerUserId: adminId },
        },
        tx,
      );
      return updated;
    });
    this.securityEvents.emitAllSessionsRevoked({ userId: id, reason: 'roles-changed' });
    return accountSummary(user);
  }

  private async assertProvisioner(tx: PrismaTx, adminId: string, targetId?: string): Promise<void> {
    // Use the same lock order as role changes before checking both identities.
    const accounts = targetId === undefined ? [adminId] : [adminId, targetId].sort();
    for (const id of accounts) await lockAuthAccount(tx, id);
    await assertPrimaryAdmin(adminId, tx, this.config);
    const required =
      targetId === undefined ? TECHNICAL_CREATION_PERMISSIONS : TECHNICAL_ACCOUNT_PERMISSIONS;
    const member = await tx.userRole.findFirst({
      where: {
        userId: adminId,
        user: { isActive: true, status: 'ACTIVE', deletedAt: null },
        role: {
          name: 'admin',
          deletedAt: null,
          AND: required.map((key) => ({ rolePermissions: { some: { permission: { key } } } })),
        },
      },
      select: { roleId: true },
    });
    if (!member) throw new ForbiddenException({ code: 'FORBIDDEN' });
  }
}

function accountSummary(user: User): TechnicalAccountSummary {
  return {
    id: user.id,
    email: user.email ?? '',
    displayName: `${user.firstName} ${user.lastName}`.trim(),
    active: isInGoodStanding(user),
    createdAt: user.createdAt.toISOString(),
  };
}
