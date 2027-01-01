import { randomBytes, randomUUID } from 'node:crypto';
import { initAccessReferences, type PrismaClient } from '@homeservicemarketplace/database';
import { TechnicalIncidentsService } from '../../src/modules/technical-monitor/technical-incidents.service';
import { TechnicalAuthService } from '../../src/modules/technical-monitor/technical-auth.service';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionRunner } from '../../src/infrastructure/prisma/transaction.runner';
import { NotificationWriter } from '../../src/modules/notifications/notification-writer';
import { NotificationRepository } from '../../src/infrastructure/persistence/notifications/notification.repository';
import { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository';
import { AuditEventRepository } from '../../src/infrastructure/persistence/iam/audit-event.repository';
import { SessionRepository } from '../../src/infrastructure/persistence/iam/session.repository';
import { AuditService } from '../../src/modules/iam/audit/audit.service';
import { PasswordService } from '../../src/modules/iam/authentication/services/password.service';
import { LoginAttemptService } from '../../src/modules/iam/authentication/services/login-attempt.service';
import { SessionService } from '../../src/modules/iam/authentication/services/session.service';
import { TokenService } from '../../src/modules/iam/authentication/services/token.service';
import { SessionValidationService } from '../../src/modules/iam/authentication/services/session-validation.service';
import { SecurityEventsBus } from '../../src/shared/security-events/security-events.bus';
import { JwtService } from '@nestjs/jwt';
import type { AppConfigService } from '../../src/config/app-config.service';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
run('Technical incidents and staff lifecycle in real PostgreSQL', () => {
  jest.setTimeout(120_000);
  let isolated: IsolatedDatabase;
  let db: PrismaClient;
  let incidents: TechnicalIncidentsService;
  let auth: TechnicalAuthService;
  let passwords: PasswordService;
  let validation: SessionValidationService;
  let sessions: SessionService;
  const adminId = randomUUID();
  let responderId: string;
  let technicalId: string;
  let inactiveTechnicalId: string;
  let providerId: string;
  const context = {
    device: {
      ipAddress: '127.0.0.1',
      userAgent: 'synthetic-integration',
      clientKind: 'WEB' as const,
    },
    requestId: 'technical-integration',
  };

  beforeAll(async () => {
    isolated = await createIsolatedDatabase('technical_monitor');
    db = isolated.prisma;
    await initAccessReferences(db, { apply: true });
    const database = { client: db } as PrismaService;
    const transactions = new TransactionRunner(database);
    const notifications = new NotificationWriter(
      new NotificationRepository(database),
      new OutboxRepository(database),
      transactions,
    );
    incidents = new TechnicalIncidentsService(database, transactions, notifications);
    const secret = randomBytes(48).toString('base64url');
    const values: Record<string, unknown> = {
      PRIMARY_ADMIN_USER_ID: adminId,
      JWT_ACCESS_SECRET: secret,
      JWT_ISSUER: 'technical-integration',
      JWT_AUDIENCE: 'technical-tests',
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_REFRESH_TTL_DAYS: 1,
      AUTH_ANTI_ENUM_DELAY_MS: 0,
      AUTH_LOCKOUT_THRESHOLD: 3,
      AUTH_LOCKOUT_MINUTES: 15,
    };
    const config = { get: (key: string) => values[key] } as AppConfigService;
    const audit = new AuditService(new AuditEventRepository(database));
    passwords = new PasswordService();
    await passwords.onModuleInit();
    const tokens = new TokenService(new JwtService({ secret }), config);
    const sessionRepository = new SessionRepository(database);
    validation = new SessionValidationService(sessionRepository);
    const events = new SecurityEventsBus();
    sessions = new SessionService(sessionRepository, tokens, transactions, audit, events);
    // This suite exercises PostgreSQL transactions, not the already-covered Redis limiter.
    const limiter = { consume: async () => ({ isBlocked: false }) };
    auth = new TechnicalAuthService(
      database,
      transactions,
      passwords,
      new LoginAttemptService(database, config),
      sessions,
      audit,
      limiter as never,
      config,
      events,
    );
    const [adminRole, providerRole, technicalRole] = await Promise.all(
      ['admin', 'provider', 'technical'].map((name) =>
        db.role.findUniqueOrThrow({ where: { name } }),
      ),
    );
    await db.user.create({
      data: {
        id: adminId,
        email: 'technical-admin@example.test',
        emailVerifiedAt: new Date(),
        firstName: 'Synthetic',
        lastName: 'Admin',
        status: 'ACTIVE',
        userRoles: { create: { roleId: adminRole.id } },
      },
    });
    const provider = await db.user.create({
      data: {
        email: 'technical-provider@example.test',
        firstName: 'Synthetic',
        lastName: 'Provider',
        status: 'ACTIVE',
        userRoles: { create: { roleId: providerRole.id } },
      },
    });
    providerId = provider.id;
    const responder = await db.user.create({
      data: {
        email: 'technical-dual@example.test',
        emailVerifiedAt: new Date(),
        firstName: 'Synthetic',
        lastName: 'Dual responder',
        status: 'ACTIVE',
        userRoles: { create: [{ roleId: adminRole.id }, { roleId: technicalRole.id }] },
      },
    });
    const technical = await db.user.create({
      data: {
        email: 'technical-responder@example.test',
        firstName: 'Synthetic',
        lastName: 'Responder',
        status: 'ACTIVE',
        userRoles: { create: { roleId: technicalRole.id } },
      },
    });
    const inactive = await db.user.create({
      data: {
        email: 'technical-inactive@example.test',
        firstName: 'Synthetic',
        lastName: 'Inactive responder',
        status: 'ACTIVE',
        isActive: false,
        userRoles: { create: { roleId: technicalRole.id } },
      },
    });
    responderId = responder.id;
    technicalId = technical.id;
    inactiveTechnicalId = inactive.id;
  });
  afterAll(async () => {
    await isolated?.dispose();
  });

  it('coalesces concurrent server/browser duplicates while retaining exact occurrence counts', async () => {
    const common = {
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/media/presigned-url',
      actorUserId: providerId,
      statusCode: 503,
      onboardingStep: 'PORTFOLIO',
      requestId: randomUUID(),
    };
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        incidents.record({ ...common, source: index % 2 ? 'FRONTEND' : 'SERVER' }),
      ),
    );
    expect(new Set(responses.map((row) => row.id)).size).toBe(1);
    const detail = await incidents.detail(responses[0].id);
    expect(detail).toMatchObject({ occurrenceCount: 1, priority: 'CRITICAL', status: 'OPEN' });
    expect(detail.publicCode).toMatch(/^E[0-9]{2}[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    const pasted = detail.publicCode!.toLowerCase().replace(/^(.{3})/, '$1 - ');
    await expect(incidents.detail(pasted)).resolves.toMatchObject({
      id: detail.id,
      publicCode: detail.publicCode,
    });
    expect(detail.occurrences).toHaveLength(1);
    expect(detail.occurrences[0].source).toBe('SERVER');
    expect(
      await db.notification.count({
        where: { userId: adminId, deepLink: `/admin/technical-errors/${detail.publicCode}` },
      }),
    ).toBe(0);
    expect(
      await db.notification.count({
        where: { userId: responderId, deepLink: `/admin/technical-errors/${detail.publicCode}` },
      }),
    ).toBe(1);
    expect(
      await db.notification.count({
        where: { userId: technicalId, deepLink: `/technical/incidents/${detail.publicCode}` },
      }),
    ).toBe(1);
    expect(await db.notification.count({ where: { userId: inactiveTechnicalId } })).toBe(0);
    const notification = await db.notification.findFirstOrThrow({
      where: { userId: responderId, deepLink: `/admin/technical-errors/${detail.publicCode}` },
    });
    expect(
      await db.outboxEvent.count({
        where: { aggregateType: 'Notification', aggregateId: notification.id },
      }),
    ).toBe(1);
    await Promise.all(
      Array.from({ length: 4 }, () =>
        incidents.record({ ...common, source: 'SERVER', requestId: randomUUID() }),
      ),
    );
    expect((await incidents.detail(detail.id)).occurrenceCount).toBe(5);
  });

  it('requires current active technical membership for assignees and critical notification recipients', async () => {
    expect((await incidents.assignees()).items.map((item) => item.id).sort()).toEqual(
      [responderId, technicalId].sort(),
    );
    const report = {
      source: 'SERVER' as const,
      code: 'INTERNAL_ERROR',
      route: '/v1/me/provider/onboarding/steps/WORKING_HOURS',
      actorUserId: providerId,
      statusCode: 500,
      onboardingStep: 'WORKING_HOURS',
      requestId: randomUUID(),
    };
    const membership = await db.userRole.findFirstOrThrow({
      where: { userId: technicalId, role: { name: 'technical' } },
    });
    await db.userRole.delete({
      where: { userId_roleId: { userId: membership.userId, roleId: membership.roleId } },
    });
    try {
      expect((await incidents.assignees()).items.map((item) => item.id)).toEqual([responderId]);
      const { id } = await incidents.record(report);
      const detail = await incidents.detail(id);
      for (const assigneeId of [adminId, providerId, technicalId, inactiveTechnicalId]) {
        await expect(
          incidents.update(id, { expectedVersion: detail.version, assigneeId }, responderId),
        ).rejects.toMatchObject({ status: 400 });
        expect(
          await db.notification.count({
            where: { userId: assigneeId, metadata: { path: ['incidentId'], equals: id } },
          }),
        ).toBe(0);
      }
      expect(
        await db.notification.count({
          where: { userId: responderId, deepLink: `/admin/technical-errors/${detail.publicCode}` },
        }),
      ).toBe(1);
      expect(
        (
          await incidents.update(
            id,
            { expectedVersion: detail.version, assigneeId: responderId },
            responderId,
          )
        ).assignee?.id,
      ).toBe(responderId);
    } finally {
      await db.userRole.create({ data: { userId: membership.userId, roleId: membership.roleId } });
    }
  });

  it('serializes competing operator changes and reopens only a fresh failure', async () => {
    const requestId = randomUUID();
    const input = {
      source: 'SERVER' as const,
      code: 'INTERNAL_ERROR',
      route: '/v1/me/provider/onboarding/steps/PROFILE',
      actorUserId: providerId,
      statusCode: 500,
      onboardingStep: 'PROFILE',
      requestId,
    };
    const reported = await incidents.record(input);
    const original = await incidents.detail(reported.id);
    const competing = await Promise.allSettled([
      incidents.update(
        original.id,
        { expectedVersion: original.version, status: 'ACKNOWLEDGED', assigneeId: responderId },
        responderId,
      ),
      incidents.update(
        original.id,
        { expectedVersion: original.version, status: 'IN_PROGRESS', assigneeId: responderId },
        responderId,
      ),
    ]);
    expect(competing.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(competing.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const current = await incidents.detail(original.id);
    await expect(
      incidents.update(
        current.id,
        { expectedVersion: current.version, status: 'RESOLVED' },
        adminId,
      ),
    ).rejects.toMatchObject({ status: 400 });
    const resolved = await incidents.update(
      current.id,
      {
        expectedVersion: current.version,
        status: 'RESOLVED',
        resolutionCode: 'FIX_DEPLOYED',
        note: 'Verified restoration.',
      },
      adminId,
    );
    expect(resolved.resolvedAt).not.toBeNull();
    await incidents.record(input);
    expect((await incidents.detail(current.id)).status).toBe('RESOLVED');
    await incidents.record({ ...input, requestId: randomUUID() });
    const reopened = await incidents.detail(current.id);
    expect(reopened).toMatchObject({ status: 'OPEN', resolvedAt: null, occurrenceCount: 2 });
    expect(reopened.timeline.map((event) => event.action)).toContain('REOPENED');
  });

  it('prevents a resolution from overtaking a reporter that already read the incident', async () => {
    const input = {
      source: 'SERVER' as const,
      code: 'INTERNAL_ERROR',
      route: '/v1/me/provider/onboarding/draft',
      actorUserId: providerId,
      statusCode: 500,
      requestId: randomUUID(),
    };
    const first = await incidents.record(input);
    const original = await incidents.detail(first.id);
    const identity = await db.technicalIncident.findUniqueOrThrow({ where: { id: first.id } });
    let sawSnapshot!: () => void;
    let releaseSnapshot!: () => void;
    const snapshotRead = new Promise<void>((resolve) => {
      sawSnapshot = resolve;
    });
    const snapshotHeld = new Promise<void>((resolve) => {
      releaseSnapshot = resolve;
    });
    // Both operations use actual PostgreSQL transactions. Delay only the return
    // from the reporter's real SELECT, precisely at the previously unsafe gap.
    const delayedClient = db.$extends({
      query: {
        technicalIncident: {
          async findUnique({ args, query }) {
            const row = await query(args);
            if (args.where.fingerprint === identity.fingerprint) {
              sawSnapshot();
              await snapshotHeld;
            }
            return row;
          },
        },
      },
    });
    const database = { client: delayedClient } as unknown as PrismaService;
    const transactions = new TransactionRunner(database);
    const reporter = new TechnicalIncidentsService(
      database,
      transactions,
      new NotificationWriter(
        new NotificationRepository(database),
        new OutboxRepository(database),
        transactions,
      ),
    );
    const report = reporter.record({ ...input, requestId: randomUUID() });
    await snapshotRead;
    let operatorSettled = false;
    const decision = incidents
      .update(
        first.id,
        {
          expectedVersion: original.version,
          status: 'RESOLVED',
          resolutionCode: 'FIX_DEPLOYED',
        },
        adminId,
      )
      .then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      )
      .then((result) => {
        operatorSettled = true;
        return result;
      });
    try {
      let waiting = false;
      const deadline = Date.now() + 2000;
      while (!operatorSettled && Date.now() < deadline) {
        const [locks] = await db.$queryRaw<Array<{ waiting: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
            WHERE l.locktype = 'advisory' AND NOT l.granted
              AND a.datname = current_database()
          ) AS waiting
        `;
        if (locks.waiting) {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      expect(operatorSettled).toBe(false);
    } finally {
      releaseSnapshot();
      await report;
    }
    expect(await decision).toMatchObject({ status: 'rejected', reason: { status: 409 } });
    const current = await incidents.detail(first.id);
    expect(current).toMatchObject({ status: 'OPEN', resolvedAt: null, occurrenceCount: 2 });
    expect(current.timeline.some((event) => event.status === 'RESOLVED')).toBe(false);
  });

  it('requires matching recent owned server evidence for mandatory-task deferral', async () => {
    const failed = await incidents.record({
      source: 'FRONTEND',
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/me/provider/onboarding/steps/AVAILABILITY',
      actorUserId: providerId,
      statusCode: 503,
      onboardingStep: 'AVAILABILITY',
      requestId: randomUUID(),
    });
    await expect(
      incidents.authorizeProviderDeferral(providerId, failed.id, 'WORKING_HOURS'),
    ).rejects.toMatchObject({ status: 400 });
    await incidents.record({
      source: 'SERVER',
      code: 'DEPENDENCY_UNAVAILABLE',
      route: '/v1/me/provider/onboarding/steps/AVAILABILITY',
      actorUserId: providerId,
      statusCode: 503,
      onboardingStep: 'AVAILABILITY',
      requestId: randomUUID(),
    });
    await expect(
      incidents.authorizeProviderDeferral(providerId, failed.id, 'WORKING_HOURS'),
    ).resolves.toBeUndefined();
    await expect(
      incidents.authorizeProviderDeferral(adminId, failed.id, 'WORKING_HOURS'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      incidents.authorizeProviderDeferral(providerId, failed.id, 'PUBLIC_PROFILE'),
    ).rejects.toMatchObject({ status: 400 });
    await db.technicalIncidentOccurrence.updateMany({
      where: { incidentId: failed.id },
      data: { createdAt: new Date(Date.now() - 90_000_000) },
    });
    await expect(
      incidents.authorizeProviderDeferral(providerId, failed.id, 'WORKING_HOURS'),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('projects no actor identity, private request content or signed URL to responders', async () => {
    const response = await incidents.record({
      source: 'SERVER',
      code: 'INTERNAL_ERROR',
      route: '/v1/provider/portfolio/private-owner/media?sig=private-value',
      actorUserId: providerId,
      statusCode: 500,
      requestId: randomUUID(),
    });
    const detail = JSON.stringify(await incidents.detail(response.id));
    expect(detail).not.toContain(providerId);
    expect(detail).not.toContain('private-owner');
    expect(detail).not.toContain('private-value');
    expect(detail).not.toContain('actorUserId');
    expect(detail).not.toContain('pendingData');
  });

  it('provisions restricted staff, preserves hashed credentials and durably revokes sessions on disable/reset', async () => {
    const password = randomBytes(24).toString('base64url');
    const account = await auth.createAccount(
      {
        email: 'TECHNICAL-STAFF@EXAMPLE.TEST',
        password,
        firstName: 'Technical',
        lastName: 'Responder',
      },
      adminId,
    );
    const stored = await db.user.findUniqueOrThrow({
      where: { id: account.id },
      include: { userRoles: { include: { role: true } } },
    });
    expect(stored.passwordHash).not.toBe(password);
    expect(await passwords.verify(stored.passwordHash, password)).toBe(true);
    expect(stored.userRoles.map((row) => row.role.name)).toEqual(['technical']);
    expect(await db.rolePermission.count({ where: { role: { name: 'technical' } } })).toBe(0);
    const login = await auth.login(account.email, password, context);
    expect(login.roles).toEqual(['technical']);
    await expect(
      validation.assertSessionActive({
        userId: account.id,
        sessionId: login.issued.session.id,
        jti: login.issued.access.jti,
      }),
    ).resolves.toBe(context.device.clientKind);
    await auth.updateAccount(account.id, { active: false }, adminId);
    await expect(
      validation.assertSessionActive({
        userId: account.id,
        sessionId: login.issued.session.id,
        jti: login.issued.access.jti,
      }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(auth.login(account.email, password, context)).rejects.toMatchObject({
      status: 401,
    });
    const replacement = randomBytes(24).toString('base64url');
    await auth.updateAccount(account.id, { active: true, password: replacement }, adminId);
    await expect(auth.login(account.email, password, context)).rejects.toMatchObject({
      status: 401,
    });
    const newSession = await auth.login(account.email, replacement, context);
    await auth.updateAccount(
      account.id,
      { password: randomBytes(24).toString('base64url') },
      adminId,
    );
    expect(
      (await db.session.findUniqueOrThrow({ where: { id: newSession.issued.session.id } }))
        .revokedAt,
    ).not.toBeNull();
  });

  it('refuses provider provisioning, duplicate identities and account collisions with admin roles', async () => {
    const input = {
      email: 'technical-admin@example.test',
      password: randomBytes(24).toString('base64url'),
      firstName: 'Technical',
      lastName: 'Staff',
    };
    await expect(
      auth.createAccount({ ...input, email: 'forged@example.test' }, providerId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(auth.createAccount(input, adminId)).rejects.toMatchObject({ status: 409 });
    await expect(auth.updateAccount(adminId, { active: false }, adminId)).rejects.toMatchObject({
      status: 404,
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: adminId } })).isActive).toBe(true);
  });

  it('rechecks the primary identity inside provisioning transactions without relying on HTTP guards', async () => {
    const email = 'forbidden-staff@example.test';
    const password = randomBytes(24).toString('base64url');
    const before = await db.user.findUniqueOrThrow({ where: { id: technicalId } });
    await expect(
      auth.createAccount(
        { email, password, firstName: 'Technical', lastName: 'Staff' },
        responderId,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      auth.updateAccount(technicalId, { active: false, password }, responderId),
    ).rejects.toMatchObject({ status: 403 });
    expect(await db.user.findUnique({ where: { email } })).toBeNull();
    expect(await db.user.findUnique({ where: { id: technicalId } })).toEqual(before);
  });

  it('refuses to create a technical membership after the primary loses role:write', async () => {
    const grant = await db.rolePermission.findFirstOrThrow({
      where: { role: { name: 'admin' }, permission: { key: 'role:write' } },
      select: { roleId: true, permissionId: true },
    });
    await db.rolePermission.delete({ where: { roleId_permissionId: grant } });
    try {
      const email = 'missing-role-write@example.test';
      await expect(
        auth.createAccount(
          {
            email,
            password: randomBytes(24).toString('base64url'),
            firstName: 'New',
            lastName: 'Staff',
          },
          adminId,
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(await db.user.findUnique({ where: { email } })).toBeNull();
    } finally {
      await db.rolePermission.create({ data: grant });
    }
  });

  it.each(['archived', 'custom', 'privileged'] as const)(
    'refuses a %s technical role without altering it or creating an account',
    async (kind) => {
      const email = 'technical-conflict@example.test';
      const role = await db.role.update({
        where: { name: 'technical' },
        data: {
          isSystem: kind !== 'custom',
          deletedAt: kind === 'archived' ? new Date() : null,
          ...(kind === 'privileged' && {
            rolePermissions: {
              create: { permission: { connect: { key: 'user:write:any' } } },
            },
          }),
        },
        include: { rolePermissions: true },
      });
      try {
        await expect(
          auth.createAccount(
            {
              email,
              password: randomBytes(24).toString('base64url'),
              firstName: 'New',
              lastName: 'Staff',
            },
            adminId,
          ),
        ).rejects.toMatchObject({ status: 409, response: { code: 'TECHNICAL_ROLE_UNAVAILABLE' } });
        expect(await db.user.findUnique({ where: { email } })).toBeNull();
        expect(
          await db.role.findUnique({
            where: { id: role.id },
            include: { rolePermissions: true },
          }),
        ).toEqual(role);
      } finally {
        await db.role.update({
          where: { id: role.id },
          data: { isSystem: true, deletedAt: null, rolePermissions: { deleteMany: {} } },
        });
      }
    },
  );

  it('commits technical credential lockout and refuses a correct password while locked', async () => {
    const password = randomBytes(24).toString('base64url');
    const account = await auth.createAccount(
      {
        email: 'technical-lockout@example.test',
        password,
        firstName: 'Technical',
        lastName: 'Lockout',
      },
      adminId,
    );
    for (let index = 0; index < 3; index++)
      await expect(
        auth.login(account.email, randomBytes(24).toString('base64url'), context),
      ).rejects.toMatchObject({ status: 401 });
    expect((await db.user.findUniqueOrThrow({ where: { id: account.id } })).failedLoginCount).toBe(
      3,
    );
    expect(await db.auditEvent.count({ where: { userId: account.id, type: 'LOGIN_FAILED' } })).toBe(
      3,
    );
    await expect(auth.login(account.email, password, context)).rejects.toMatchObject({
      status: 401,
    });
    expect(await db.session.count({ where: { userId: account.id } })).toBe(0);
  });
});
