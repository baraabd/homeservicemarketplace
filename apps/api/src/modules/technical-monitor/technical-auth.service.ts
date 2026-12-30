import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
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
import { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import { SecurityEventsBus } from '../../shared/security-events/security-events.bus';
import { AuditService } from '../iam/audit/audit.service';
import { isInGoodStanding } from '../iam/authentication/helpers/account-standing';
import type {
  ClientContext,
  LoginResult,
} from '../iam/authentication/services/authentication.service';
import { LoginAttemptService } from '../iam/authentication/services/login-attempt.service';
import { PasswordService } from '../iam/authentication/services/password.service';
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
    private readonly passwords: PasswordService,
    private readonly attempts: LoginAttemptService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimitStore,
    private readonly config: AppConfigService,
    private readonly securityEvents: SecurityEventsBus,
  ) {}

  async login(email: string, password: string, context: ClientContext): Promise<LoginResult> {
    const started = Date.now();
    const normalizedEmail = email.trim().toLowerCase();
    const identity = createHash('sha256').update(normalizedEmail).digest('hex');
    const budget = await this.limiter.consume({
      bucket: 'technical:login:identity',
      identity,
      limit: 10,
      windowMs: 900_000,
    });
    if (budget.isBlocked) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    try {
      const outcome = await this.transactions.run(async (tx) => {
        let user = await tx.user.findUnique({ where: { email: normalizedEmail } });
        if (user) {
          await lockAuthAccount(tx, user.id);
          user = await tx.user.findUnique({ where: { id: user.id } });
        }
        const valid = await this.passwords.verify(user?.passwordHash, password);
        const memberships = user
          ? await tx.userRole.findMany({ where: { userId: user.id }, include: { role: true } })
          : [];
        const roles = memberships
          .filter((row) => row.role.deletedAt === null)
          .map((row) => row.role.name);
        // This endpoint cannot become a password bypass for admin/customer OTP sign-in.
        if (!user || !isDedicatedTechnicalAccount(roles)) return null;
        if (!valid || !isInGoodStanding(user) || this.attempts.isLocked(user) || user.mfaEnabled) {
          if (!valid) await this.attempts.recordFailure(user.id, tx);
          await this.audit.record(
            {
              type: 'LOGIN_FAILED',
              userId: user.id,
              ...auditContext(context),
              metadata: { reason: 'technical-credentials' },
            },
            tx,
          );
          // Return failure, so counters/audit commit before the neutral response is thrown.
          return null;
        }
        await this.attempts.recordSuccess(user.id, tx);
        if (user.passwordHash && this.passwords.needsRehash(user.passwordHash))
          await tx.user.update({
            where: { id: user.id },
            data: { passwordHash: await this.passwords.hash(password) },
          });
        const issued = await this.sessions.createForLogin(
          { userId: user.id, roles, device: context.device, requestId: context.requestId },
          tx,
        );
        await this.audit.record(
          {
            type: 'LOGIN_SUCCESS',
            userId: user.id,
            ...auditContext(context),
            metadata: { reason: 'technical-password' },
          },
          tx,
        );
        return { user, roles, issued };
      });
      if (!outcome) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
      return outcome;
    } finally {
      const remaining = this.config.get('AUTH_ANTI_ENUM_DELAY_MS') - (Date.now() - started);
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    }
  }

  async listAccounts(): Promise<{ items: TechnicalAccountSummary[] }> {
    const users = await this.prisma.client.user.findMany({
      where: {
        deletedAt: null,
        // Dual administrators use OTP and manage access in the user directory.
        // List only accounts whose credentials this endpoint can actually change.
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
    const hash = await this.passwords.hash(input.password);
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
          passwordHash: hash,
          status: 'ACTIVE',
          isActive: true,
          emailVerifiedAt: null,
          passwordUpdatedAt: new Date(),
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
    if (input.active === undefined && input.password === undefined)
      throw new BadRequestException({ code: 'VALIDATION_ERROR' });
    const hash =
      input.password === undefined ? undefined : await this.passwords.hash(input.password);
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
          ...(hash === undefined
            ? {}
            : {
                passwordHash: hash,
                passwordUpdatedAt: new Date(),
                failedLoginCount: 0,
                lockedUntil: null,
              }),
        },
      });
      await this.sessions.revokeAllForUser(id, tx);
      await this.audit.record(
        {
          type:
            hash === undefined
              ? input.active
                ? 'ADMIN_USER_RESTORED'
                : 'ADMIN_USER_SUSPENDED'
              : 'PASSWORD_CHANGED',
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
function auditContext(context: ClientContext) {
  return {
    ipAddress: context.device.ipAddress,
    userAgent: context.device.userAgent,
    requestId: context.requestId,
  };
}
