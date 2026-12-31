/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any --
 * R13 is DB-gated, so the generated Prisma client is loaded lazily only when
 * RUN_DB_INTEGRATION=1. The HTTP handles use supertest's dynamic shape.
 */
export {};

import { APP_FILTER, Reflector } from '@nestjs/core';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';
import { makeTestSecret } from '../support/test-secrets';

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

jest.setTimeout(180_000);

class StubJwtGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const named = req.headers['x-test-user'];
    if (typeof named !== 'string' || !named) throw new UnauthorizedException();
    req.user = { id: named };
    return true;
  }
}

class PassGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

d('R13 - durable help and support (real HTTP, real Postgres)', () => {
  let prisma: any;
  let app: INestApplication;
  let http: any;
  let locks: HeldLock | undefined;

  const P = fixturePrefix('r13support');
  const REQUESTER = `${P}requester`;
  const OTHER = `${P}other`;
  const ADMIN = `${P}admin`;
  const NO_ADMIN = `${P}no-admin`;
  const READER = `${P}reader`;
  const ROLE_ID = `${P}role`;
  const ROLE_NAME = `${P}support-operator`;
  const READ_ROLE_ID = `${P}read-role`;
  const READ_ROLE_NAME = `${P}support-reader`;
  const ROLES = [ROLE_ID, READ_ROLE_ID];
  const USERS = [REQUESTER, OTHER, ADMIN, NO_ADMIN, READER];

  const createKey = (suffix: string) => `r13_create_${suffix.padEnd(16, 'x')}`;
  const sendKey = (suffix: string) => `r13_send_${suffix.padEnd(16, 'y')}`;

  const as = (userId: string, method: 'get' | 'post', url: string) =>
    request(http)[method](url).set('x-test-user', userId);

  const createTicket = (
    userId: string,
    key: string,
    subject = 'Need platform help',
    message = 'Please help with my account.',
  ) =>
    as(userId, 'post', '/v1/me/support/tickets').send({
      subject,
      message,
      idempotencyKey: key,
    });

  const sendMessage = (userId: string, ticketId: string, key: string, body: string) =>
    as(userId, 'post', `/v1/me/support/tickets/${ticketId}/messages`).send({
      body,
      idempotencyKey: key,
    });

  // K06 - support notifications are rows plus their notification.created
  // outbox events; neither cascades from the ticket, so both are removed here.
  async function wipeNotifications() {
    const rows = await prisma.notification.findMany({
      where: { userId: { in: USERS } },
      select: { id: true },
    });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'Notification', aggregateId: { in: rows.map((r: any) => r.id) } },
    });
    await prisma.notification.deleteMany({ where: { userId: { in: USERS } } });
  }

  async function wipe() {
    await wipeNotifications();
    const tickets = await prisma.supportTicket.findMany({
      where: { requesterUserId: { in: USERS } },
      select: { id: true },
    });
    const events = await prisma.outboxEvent.findMany({
      where: {
        aggregateType: 'SupportTicket',
        aggregateId: { in: tickets.map((row: any) => row.id) },
      },
      select: { id: true },
    });
    await prisma.outboxHandlerRun.deleteMany({
      where: { eventId: { in: events.map((row: any) => row.id) } },
    });
    await prisma.outboxEvent.deleteMany({
      where: { id: { in: events.map((row: any) => row.id) } },
    });
    await prisma.supportAgentAvailability.deleteMany({ where: { userId: { in: USERS } } });
    await prisma.supportMessage.deleteMany({
      where: { ticket: { requesterUserId: { in: USERS } } },
    });
    await prisma.supportTicket.deleteMany({ where: { requesterUserId: { in: USERS } } });
    await prisma.auditEvent.deleteMany({ where: { userId: { in: USERS } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: USERS } } });
    await prisma.rolePermission.deleteMany({ where: { roleId: { in: ROLES } } });
    await prisma.role.deleteMany({ where: { id: { in: ROLES } } });
    await prisma.user.deleteMany({ where: { id: { in: USERS } } });
  }

  beforeAll(async () => {
    // Ticket changes enqueue realtime events. Keep the global outbox consumer
    // from claiming them while this suite owns the fixtures.
    locks = await acquireAdvisoryLocks([
      { resource: 'seed', mode: 'shared' },
      { resource: 'outbox', mode: 'shared' },
    ]);

    const db =
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    prisma = db.prisma;
    const prismaSvc = { client: prisma, isReady: () => true };

    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const {
      SupportRepository,
    } = require('../../src/infrastructure/persistence/support/support.repository');
    const { RoleRepository } = require('../../src/infrastructure/persistence/iam/role.repository');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const { DisputeActivation } = require('../../src/modules/disputes/dispute-activation');
    const {
      WorkspaceCipher,
    } = require('../../src/modules/disputes/workspace/workspace-cipher.service');
    const { SupportService } = require('../../src/modules/support/support.service');
    const { SupportRealtimeOutbox } = require('../../src/modules/support/support-realtime.outbox');
    const {
      NotificationsService,
    } = require('../../src/modules/notifications/notifications.service');
    const {
      NotificationRepository,
    } = require('../../src/infrastructure/persistence/notifications/notification.repository');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const {
      AdminSupportController,
      SupportController,
    } = require('../../src/modules/support/support.controller');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { RolesGuard } = require('../../src/modules/iam/authorization/guards/roles.guard');
    const {
      PermissionsGuard,
    } = require('../../src/modules/iam/authorization/guards/permissions.guard');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const { RedisService } = require('../../src/infrastructure/redis/redis.service');

    const flags: Record<string, unknown> = {
      JWT_ACCESS_SECRET: makeTestSecret('r13-support'),
      PERMISSION_CACHE_TTL_SECONDS: 300,
    };
    const config = { get: (key: string) => flags[key], isProduction: false };
    const noRedis = {
      getClient: () => {
        throw new Error('R13 support authority uses fresh database permissions');
      },
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [SupportController, AdminSupportController],
      providers: [
        WorkspaceCipher,
        DisputeActivation,
        SupportService,
        SupportRealtimeOutbox,
        SupportRepository,
        NotificationsService,
        NotificationRepository,
        OutboxRepository,
        RoleRepository,
        PermissionResolverService,
        AuditService,
        AuditEventRepository,
        TransactionRunner,
        Reflector,
        { provide: PrismaService, useValue: prismaSvc },
        { provide: AppConfigService, useValue: config },
        { provide: RedisService, useValue: noRedis },
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassGuard)
      .overrideGuard(RolesGuard)
      .useClass(PassGuard)
      .overrideGuard(PermissionsGuard)
      .useClass(PassGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    http = app.getHttpServer();

    await wipe();
    for (const id of USERS) {
      await prisma.user.create({
        data: {
          id,
          email: `${id}@r13-support.test`,
          firstName: 'R13',
          lastName: 'Fixture',
          emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
          status: 'ACTIVE',
        },
      });
    }

    const grant = (key: string) =>
      prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, description: 'R13 support acceptance permission' },
      });
    const read = await grant('support:read');
    const respond = await grant('support:respond');
    await prisma.role.create({
      data: {
        id: ROLE_ID,
        name: ROLE_NAME,
        description: 'R13 isolated support test role',
        isSystem: false,
      },
    });
    await prisma.role.create({
      data: {
        id: READ_ROLE_ID,
        name: READ_ROLE_NAME,
        description: 'R13 isolated read-only support test role',
        isSystem: false,
      },
    });
    await prisma.rolePermission.createMany({
      data: [
        { roleId: ROLE_ID, permissionId: read.id },
        { roleId: ROLE_ID, permissionId: respond.id },
        { roleId: READ_ROLE_ID, permissionId: read.id },
      ],
    });
    await prisma.userRole.create({ data: { userId: ADMIN, roleId: ROLE_ID } });
    await prisma.userRole.create({ data: { userId: READER, roleId: READ_ROLE_ID } });
  });

  afterAll(async () => {
    try {
      if (prisma) await wipe();
    } finally {
      try {
        await app?.close();
      } finally {
        await locks?.release();
      }
    }
  });

  beforeEach(async () => {
    await wipeNotifications();
    const tickets = await prisma.supportTicket.findMany({
      where: { requesterUserId: { in: USERS } },
      select: { id: true },
    });
    const events = await prisma.outboxEvent.findMany({
      where: {
        aggregateType: 'SupportTicket',
        aggregateId: { in: tickets.map((row: any) => row.id) },
      },
      select: { id: true },
    });
    await prisma.outboxHandlerRun.deleteMany({
      where: { eventId: { in: events.map((row: any) => row.id) } },
    });
    await prisma.outboxEvent.deleteMany({
      where: { id: { in: events.map((row: any) => row.id) } },
    });
    await prisma.supportMessage.deleteMany({
      where: { ticket: { requesterUserId: { in: USERS } } },
    });
    await prisma.supportTicket.deleteMany({ where: { requesterUserId: { in: USERS } } });
    await prisma.auditEvent.deleteMany({ where: { userId: { in: USERS } } });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: ADMIN, roleId: ROLE_ID } },
      update: {},
      create: { userId: ADMIN, roleId: ROLE_ID },
    });
  });

  it('creates one durable ticket and first message, then reloads them', async () => {
    const key = createKey('durable');
    const created = await createTicket(
      REQUESTER,
      key,
      'مشكلة في التطبيق',
      '<script>alert(1)</script> نص عربي stays text',
    );
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      replayed: false,
      ticket: {
        id: expect.any(String),
        subject: 'مشكلة في التطبيق',
        status: 'OPEN',
        messages: [
          {
            authorRole: 'REQUESTER',
            body: '<script>alert(1)</script> نص عربي stays text',
          },
        ],
      },
    });

    const ticketId = created.body.ticket.id;
    expect(
      await prisma.supportTicket.count({ where: { id: ticketId, requesterUserId: REQUESTER } }),
    ).toBe(1);
    expect(await prisma.supportMessage.count({ where: { ticketId } })).toBe(1);

    const list = await as(REQUESTER, 'get', '/v1/me/support/tickets');
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id: ticketId, subject: 'مشكلة في التطبيق', status: 'OPEN' }),
    ]);

    const detail = await as(REQUESTER, 'get', `/v1/me/support/tickets/${ticketId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toEqual({
      ...created.body.ticket,
      queue: { ...created.body.ticket.queue, calculatedAt: expect.any(String) },
    });

    const audit = await prisma.auditEvent.findFirst({
      where: { userId: REQUESTER, type: 'SUPPORT_TICKET_CREATED' },
    });
    expect(audit.metadata).toEqual({
      supportTicketId: ticketId,
      supportMessageId: created.body.ticket.messages[0].id,
    });
    expect(JSON.stringify(audit)).not.toContain('مشكلة');
    expect(JSON.stringify(audit)).not.toContain('script');
  });

  it('replays the same ticket-create key and rejects changed content', async () => {
    const key = createKey('replay');
    const first = await createTicket(REQUESTER, key);
    const replay = await createTicket(REQUESTER, key);
    expect([first.status, replay.status]).toEqual([201, 201]);
    expect(replay.body).toMatchObject({
      replayed: true,
      ticket: { id: first.body.ticket.id },
    });
    expect(await prisma.supportTicket.count({ where: { requesterUserId: REQUESTER } })).toBe(1);

    const changed = await createTicket(REQUESTER, key, 'Changed subject', 'Different content');
    expect(changed.status).toBe(409);
    expect(await prisma.supportTicket.count({ where: { requesterUserId: REQUESTER } })).toBe(1);
  });

  it('concurrent ticket retries create exactly one ticket', async () => {
    const key = createKey('race');
    const [a, b] = await Promise.all([
      createTicket(REQUESTER, key, 'One logical ticket', 'same message'),
      createTicket(REQUESTER, key, 'One logical ticket', 'same message'),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect(new Set([a.body.ticket.id, b.body.ticket.id]).size).toBe(1);
    expect(await prisma.supportTicket.count({ where: { requesterUserId: REQUESTER } })).toBe(1);
    expect(await prisma.supportMessage.count({ where: { ticketId: a.body.ticket.id } })).toBe(1);
  });

  it('enforces ownership and does not expose another user ticket', async () => {
    const created = await createTicket(REQUESTER, createKey('owner'));
    const ticketId = created.body.ticket.id;

    const peek = await as(OTHER, 'get', `/v1/me/support/tickets/${ticketId}`);
    expect(peek.status).toBe(404);

    const intrude = await sendMessage(OTHER, ticketId, sendKey('intrude'), 'not mine');
    expect(intrude.status).toBe(404);
    expect(await prisma.supportMessage.count({ where: { ticketId } })).toBe(1);

    const anonymous = await request(http).get(`/v1/me/support/tickets/${ticketId}`);
    expect(anonymous.status).toBe(401);
  });

  it('makes message retry idempotent but preserves two intentional equal messages', async () => {
    const created = await createTicket(REQUESTER, createKey('send'));
    const ticketId = created.body.ticket.id;
    const key = sendKey('same-logical');

    const first = await sendMessage(REQUESTER, ticketId, key, 'hello support');
    const replay = await sendMessage(REQUESTER, ticketId, key, 'hello support');
    expect([first.status, replay.status]).toEqual([201, 201]);
    expect(first.body.replayed).toBe(false);
    expect(replay.body).toMatchObject({ replayed: true, message: { id: first.body.message.id } });

    const changed = await sendMessage(REQUESTER, ticketId, key, 'changed');
    expect(changed.status).toBe(409);

    const intentional = await sendMessage(
      REQUESTER,
      ticketId,
      sendKey('second-intent'),
      'hello support',
    );
    expect(intentional.status).toBe(201);
    expect(intentional.body.message.id).not.toBe(first.body.message.id);
    expect(await prisma.supportMessage.count({ where: { ticketId } })).toBe(3);
  });

  it('serializes concurrent duplicate message sends to one stored message', async () => {
    const created = await createTicket(REQUESTER, createKey('send-race'));
    const ticketId = created.body.ticket.id;
    const key = sendKey('send-race');

    const [a, b] = await Promise.all([
      sendMessage(REQUESTER, ticketId, key, 'only once'),
      sendMessage(REQUESTER, ticketId, key, 'only once'),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect(new Set([a.body.message.id, b.body.message.id]).size).toBe(1);
    expect(await prisma.supportMessage.count({ where: { ticketId, body: 'only once' } })).toBe(1);
  });

  it('requires a fresh support permission for admin read/write and revocation is immediate', async () => {
    const created = await createTicket(REQUESTER, createKey('admin'));
    const ticketId = created.body.ticket.id;

    const denied = await as(NO_ADMIN, 'get', '/v1/admin/support/tickets');
    expect(denied.status).toBe(403);

    const list = await as(ADMIN, 'get', '/v1/admin/support/tickets');
    expect(list.status).toBe(200);
    // The admin queue is platform-wide. Scope the assertion to this suite's own
    // fixture users so tickets other suites or browser journeys left in a shared
    // database cannot fail it (K06 found this running both against one DB).
    expect(list.body.items.filter((item: any) => USERS.includes(item.requester.id))).toEqual([
      expect.objectContaining({
        id: ticketId,
        requester: expect.objectContaining({ id: REQUESTER }),
      }),
    ]);

    const reply = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/messages`).send({
      body: 'A persisted support reply',
      idempotencyKey: sendKey('admin-reply'),
    });
    expect(reply.status).toBe(201);

    const detail = await as(ADMIN, 'get', `/v1/admin/support/tickets/${ticketId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.messages.map((m: any) => m.authorRole)).toEqual(['REQUESTER', 'SUPPORT']);
    expect(detail.body.lastMessageAt).toBe(reply.body.message.createdAt);

    const audit = await prisma.auditEvent.findFirst({
      where: { userId: ADMIN, type: 'ADMIN_SUPPORT_REPLIED' },
    });
    expect(audit.metadata).toEqual({
      supportTicketId: ticketId,
      supportMessageId: reply.body.message.id,
    });
    expect(JSON.stringify(audit)).not.toContain('persisted support reply');

    await prisma.userRole.delete({
      where: { userId_roleId: { userId: ADMIN, roleId: ROLE_ID } },
    });
    const revoked = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/messages`).send({
      body: 'must fail',
      idempotencyKey: sendKey('revoked'),
    });
    expect(revoked.status).toBe(403);
    expect(await prisma.supportMessage.count({ where: { ticketId, body: 'must fail' } })).toBe(0);
  });

  it('lets a read-only support role read but never reply, close or reopen', async () => {
    const created = await createTicket(REQUESTER, createKey('reader'));
    const ticketId = created.body.ticket.id;

    const list = await as(READER, 'get', '/v1/admin/support/tickets');
    expect(list.status).toBe(200);
    const detail = await as(READER, 'get', `/v1/admin/support/tickets/${ticketId}`);
    expect(detail.status).toBe(200);

    const reply = await as(READER, 'post', `/v1/admin/support/tickets/${ticketId}/messages`).send({
      body: 'reader must not reply',
      idempotencyKey: sendKey('reader-reply'),
    });
    expect(reply.status).toBe(403);
    const close = await as(READER, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(close.status).toBe(403);

    const row = await prisma.supportTicket.findUnique({ where: { id: ticketId } });
    expect(row.status).toBe('OPEN');
    expect(await prisma.supportMessage.count({ where: { ticketId } })).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { userId: READER, type: { in: ['ADMIN_SUPPORT_REPLIED', 'ADMIN_SUPPORT_CLOSED'] } },
      }),
    ).toBe(0);
  });

  it('replays a send stored before the ticket closed instead of refusing the retry', async () => {
    const created = await createTicket(REQUESTER, createKey('late-retry'));
    const ticketId = created.body.ticket.id;
    const key = sendKey('late-retry');

    const first = await sendMessage(REQUESTER, ticketId, key, 'sent before close');
    expect(first.status).toBe(201);
    const closed = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(closed.status).toBe(200);

    const retry = await sendMessage(REQUESTER, ticketId, key, 'sent before close');
    expect(retry.status).toBe(201);
    expect(retry.body).toMatchObject({ replayed: true, message: { id: first.body.message.id } });

    const changed = await sendMessage(REQUESTER, ticketId, key, 'different after close');
    expect(changed.status).toBe(409);
    expect(await prisma.supportMessage.count({ where: { ticketId } })).toBe(2);
  });

  it('pages tickets deterministically by creation order even while they are updated', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const created = await createTicket(REQUESTER, createKey(`page-${i}`), `Ticket ${i}`);
      ids.push(created.body.ticket.id);
    }
    const first = await as(REQUESTER, 'get', '/v1/me/support/tickets?limit=2');
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(2);

    // Activity on an already-listed ticket must not move it into a later page.
    await sendMessage(REQUESTER, first.body.items[0].id, sendKey('page-touch'), 'activity');

    const seen = first.body.items.map((item: any) => item.id);
    let cursor = first.body.nextCursor;
    while (cursor) {
      const page = await as(REQUESTER, 'get', `/v1/me/support/tickets?limit=2&cursor=${cursor}`);
      expect(page.status).toBe(200);
      seen.push(...page.body.items.map((item: any) => item.id));
      cursor = page.body.nextCursor;
    }
    const expected = await prisma.supportTicket.findMany({
      where: { requesterUserId: REQUESTER },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    expect(seen).toEqual(expected.map((row: any) => row.id));
    expect(new Set(seen)).toEqual(new Set(ids));
  });

  it('closes and reopens atomically and a closed ticket refuses messages', async () => {
    const created = await createTicket(REQUESTER, createKey('close'));
    const ticketId = created.body.ticket.id;

    const closed = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ id: ticketId, status: 'CLOSED' });
    expect(closed.body.closedAt).toEqual(expect.any(String));

    const refused = await sendMessage(REQUESTER, ticketId, sendKey('while-closed'), 'hello?');
    expect(refused.status).toBe(409);
    expect(await prisma.supportMessage.count({ where: { ticketId, body: 'hello?' } })).toBe(0);

    const duplicateClose = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(duplicateClose.status).toBe(409);

    const reopened = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/reopen`);
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ id: ticketId, status: 'OPEN', closedAt: null });

    const sent = await sendMessage(REQUESTER, ticketId, sendKey('after-reopen'), 'back again');
    expect(sent.status).toBe(201);

    const events = await prisma.auditEvent.findMany({
      where: {
        userId: ADMIN,
        type: { in: ['ADMIN_SUPPORT_CLOSED', 'ADMIN_SUPPORT_REOPENED'] },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((event: any) => event.type)).toEqual([
      'ADMIN_SUPPORT_CLOSED',
      'ADMIN_SUPPORT_REOPENED',
    ]);
  });

  it('rejects malformed or oversized writes without storing them', async () => {
    const malformed = await as(REQUESTER, 'post', '/v1/me/support/tickets').send({
      subject: '',
      message: '',
      idempotencyKey: 'short',
      requesterUserId: OTHER,
    });
    expect(malformed.status).toBe(400);
    expect(await prisma.supportTicket.count({ where: { requesterUserId: REQUESTER } })).toBe(0);

    const tooLong = await createTicket(
      REQUESTER,
      createKey('long'),
      'x'.repeat(161),
      'y'.repeat(4001),
    );
    expect(tooLong.status).toBe(400);
    expect(await prisma.supportTicket.count({ where: { requesterUserId: REQUESTER } })).toBe(0);
  });

  // ── K06: requester notification delivery ─────────────────────────────────
  // R13 left support notifications out of scope, so a requester learned of a
  // reply or closure only by reopening the screen. The notification is written
  // in the same transaction as the support action, so a refused or rolled-back
  // action can never leave one behind.

  const notificationsFor = (userId: string) =>
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });

  const announcedIds = async (notificationIds: string[]) =>
    (
      await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'Notification',
          eventType: 'notification.created',
          aggregateId: { in: notificationIds },
        },
        select: { aggregateId: true },
      })
    ).map((row: any) => row.aggregateId);

  it('K06: stores where the ticket was opened from and rejects an unknown experience', async () => {
    const provider = await as(REQUESTER, 'post', '/v1/me/support/tickets').send({
      subject: 'Provider help',
      message: 'My work access is not active.',
      idempotencyKey: createKey('exp-provider'),
      experience: 'provider',
    });
    expect(provider.status).toBe(201);
    const row = await prisma.supportTicket.findUnique({ where: { id: provider.body.ticket.id } });
    expect(row.experience).toBe('PROVIDER');

    const legacy = await createTicket(REQUESTER, createKey('exp-none'));
    expect(legacy.status).toBe(201);
    const legacyRow = await prisma.supportTicket.findUnique({
      where: { id: legacy.body.ticket.id },
    });
    expect(legacyRow.experience).toBeNull();

    const bogus = await as(REQUESTER, 'post', '/v1/me/support/tickets').send({
      subject: 'Bogus',
      message: 'bogus',
      idempotencyKey: createKey('exp-bogus'),
      experience: 'admin',
    });
    expect(bogus.status).toBe(400);
    expect(await prisma.supportTicket.count({ where: { requesterUserId: REQUESTER } })).toBe(2);
  });

  it('K06: a support reply notifies the requester once, durably, without its content', async () => {
    const created = await as(REQUESTER, 'post', '/v1/me/support/tickets').send({
      subject: 'Provider help',
      message: 'Please check my application.',
      idempotencyKey: createKey('notify-reply'),
      experience: 'provider',
    });
    const ticketId = created.body.ticket.id;
    // The requester's own messages never notify the requester.
    expect(await notificationsFor(REQUESTER)).toHaveLength(0);

    const key = sendKey('notify-reply');
    const reply = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/messages`).send({
      body: 'Private reply text with details',
      idempotencyKey: key,
    });
    expect(reply.status).toBe(201);

    const rows = await notificationsFor(REQUESTER);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'SYSTEM',
      resourceType: null,
      deepLink: `/provider/support?ticket=${ticketId}`,
      metadata: { supportTicketId: ticketId, event: 'SUPPORT_REPLIED' },
      readAt: null,
    });
    expect(JSON.stringify(rows[0])).not.toContain('Private reply text');
    expect(await announcedIds([rows[0].id])).toEqual([rows[0].id]);
    // Operators are not notified about their own action.
    expect(await notificationsFor(ADMIN)).toHaveLength(0);

    // A retried reply replays the stored message and notifies nobody again.
    const replay = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/messages`).send({
      body: 'Private reply text with details',
      idempotencyKey: key,
    });
    expect(replay.status).toBe(201);
    expect(replay.body.replayed).toBe(true);
    expect(await notificationsFor(REQUESTER)).toHaveLength(1);

    const followUp = await sendMessage(REQUESTER, ticketId, sendKey('notify-follow'), 'thanks');
    expect(followUp.status).toBe(201);
    expect(await notificationsFor(REQUESTER)).toHaveLength(1);
  });

  it('K06: a ticket without a recorded experience links into the customer app', async () => {
    const created = await createTicket(REQUESTER, createKey('notify-legacy'));
    const ticketId = created.body.ticket.id;
    const reply = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/messages`).send({
      body: 'reply',
      idempotencyKey: sendKey('notify-legacy'),
    });
    expect(reply.status).toBe(201);
    const [row] = await notificationsFor(REQUESTER);
    expect(row.deepLink).toBe(`/home/support?ticket=${ticketId}`);
  });

  it('K06: close and reopen notify the requester; refused operations notify nobody', async () => {
    const created = await createTicket(REQUESTER, createKey('notify-status'));
    const ticketId = created.body.ticket.id;

    // Denied: a read-only role and a user without any support permission.
    const readerReply = await as(
      READER,
      'post',
      `/v1/admin/support/tickets/${ticketId}/messages`,
    ).send({ body: 'nope', idempotencyKey: sendKey('notify-reader') });
    expect(readerReply.status).toBe(403);
    expect((await as(READER, 'post', `/v1/admin/support/tickets/${ticketId}/close`)).status).toBe(
      403,
    );
    expect((await as(NO_ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`)).status).toBe(
      403,
    );
    expect(await notificationsFor(REQUESTER)).toHaveLength(0);

    const closed = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(closed.status).toBe(200);
    const duplicate = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(duplicate.status).toBe(409);
    // A reply to a closed ticket is refused and must not notify.
    const lateReply = await as(
      ADMIN,
      'post',
      `/v1/admin/support/tickets/${ticketId}/messages`,
    ).send({ body: 'late', idempotencyKey: sendKey('notify-late') });
    expect(lateReply.status).toBe(409);

    const reopened = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/reopen`);
    expect(reopened.status).toBe(200);

    const rows = await notificationsFor(REQUESTER);
    expect(rows.map((row: any) => row.metadata.event)).toEqual([
      'SUPPORT_CLOSED',
      'SUPPORT_REOPENED',
    ]);
    expect(await announcedIds(rows.map((row: any) => row.id))).toHaveLength(2);

    // Revocation is immediate for notifications too.
    await prisma.userRole.delete({ where: { userId_roleId: { userId: ADMIN, roleId: ROLE_ID } } });
    const revoked = await as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`);
    expect(revoked.status).toBe(403);
    expect(await notificationsFor(REQUESTER)).toHaveLength(2);
    expect((await prisma.supportTicket.findUnique({ where: { id: ticketId } })).status).toBe(
      'OPEN',
    );
  });

  it('K06: two operators racing to close notify the requester exactly once', async () => {
    const created = await createTicket(REQUESTER, createKey('notify-race'));
    const ticketId = created.body.ticket.id;
    const [a, b] = await Promise.all([
      as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`),
      as(ADMIN, 'post', `/v1/admin/support/tickets/${ticketId}/close`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const rows = await notificationsFor(REQUESTER);
    expect(rows.map((row: any) => row.metadata.event)).toEqual(['SUPPORT_CLOSED']);
  });
});
