import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { ModulesContainer, MetadataScanner } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { sanitizeIncidentRoute } from '../../src/modules/technical-monitor/technical-incident-policy';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { initAccessReferences, type PrismaClient } from '@homeservicemarketplace/database';
import { DEFAULT_REALTIME_POLICY } from '@homeservicemarketplace/contracts';
import type {
  RealtimeMonitorSnapshot,
  RealtimeRuntime,
  TechnicalAccountSummary,
  TechnicalIncidentDetail,
  TechnicalIncidentReportResponse,
  TechnicalIncidentStats,
} from '@homeservicemarketplace/contracts';
import { REALTIME_POLICY_KEY } from '../../src/infrastructure/persistence/settings/platform-setting.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { SessionService } from '../../src/modules/iam/authentication/services/session.service';
import { PasswordService } from '../../src/modules/iam/authentication/services/password.service';
import { TechnicalIncidentsService } from '../../src/modules/technical-monitor/technical-incidents.service';
import { RequestIntakeService } from '../../src/modules/request-intake/request-intake.service';
import { STORAGE_PORT, StoragePort } from '../../src/infrastructure/storage/storage.port';
import { StorageFaultError } from '../../src/infrastructure/storage/storage-diagnostics';
import { privateApiCacheControl } from '../../src/infrastructure/http/cache-control';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const run =
  process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1'
    ? describe
    : describe.skip;
run('Technical monitor through real AppModule, JWT cookies, PostgreSQL and Redis', () => {
  jest.setTimeout(180_000);
  let isolated: IsolatedDatabase;
  let db: PrismaClient;
  let app: NestExpressApplication;
  let url: string;
  let root: string;
  let previous: NodeJS.ProcessEnv;
  const adminId = randomUUID();
  let dualId: string;
  let providerId: string;
  let adminToken: string;
  let dualToken: string;
  let providerToken: string;
  let customerToken: string;
  let technical: TechnicalAccountSummary;
  const password = randomBytes(24).toString('base64url');
  const cookies = new Map<string, string>();
  let incidentId: string;

  async function send<T = Record<string, unknown>>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      token?: string;
      cookie?: boolean;
      csrf?: boolean;
      headers?: Partial<Record<'X-HSM-Application' | 'X-HSM-Page' | 'X-Request-Id', string>>;
    } = {},
  ) {
    const headers: Record<string, string> = {};
    for (const name of ['X-HSM-Application', 'X-HSM-Page', 'X-Request-Id'] as const) {
      const value = options.headers?.[name];
      if (value !== undefined) headers[name] = value;
    }
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.cookie) {
      headers.cookie = [...cookies].map(([key, value]) => `${key}=${value}`).join('; ');
      if (options.csrf !== false && cookies.has('hsm_csrf'))
        headers['x-csrf-token'] = decodeURIComponent(cookies.get('hsm_csrf')!);
    }
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(url + path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      const split = pair.indexOf('=');
      cookies.set(pair.slice(0, split), pair.slice(split + 1));
    }
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: (text ? JSON.parse(text) : null) as T,
    };
  }

  beforeAll(async () => {
    isolated = await createIsolatedDatabase('technical_http');
    db = isolated.prisma;
    await initAccessReferences(db, { apply: true });
    root = await mkdtemp(join(tmpdir(), 'hsm-technical-http-'));
    previous = { ...process.env };
    const redis = new URL(
      process.env.REDIS_URL ??
        `redis://${process.env.REDIS_HOST ?? '127.0.0.1'}:${process.env.REDIS_PORT ?? '6379'}/0`,
    );
    Object.assign(process.env, {
      NODE_ENV: 'test',
      PRIMARY_ADMIN_USER_ID: adminId,
      REDIS_HOST: redis.hostname,
      REDIS_PORT: redis.port || '6379',
      REDIS_DB: '12',
      COOKIE_SECURE: 'false',
      COOKIE_SAMESITE: 'lax',
      REALTIME_SOCKET_IO: 'false',
      OUTBOX_WORKER_ENABLED: 'false',
      EVIDENCE_SCAN_WORKER_ENABLED: 'false',
      VERIFICATION_EXPIRY_WORKER_ENABLED: 'false',
      PUBLIC_MEDIA_CLEANUP_WORKER_ENABLED: 'false',
      MONGODB_ENABLED: 'false',
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: root,
      RESTRICTED_STORAGE_DIR: root,
      EVIDENCE_SCANNER_DRIVER: 'test',
      DISPUTE_PRIVATE_ACTIVE_KEY: 'ci',
      DISPUTE_PRIVATE_KEYS_JSON: JSON.stringify({ ci: randomBytes(32).toString('base64') }),
      LOG_LEVEL: 'error',
      GLOBAL_THROTTLE_LIMIT: '1000',
    });
    delete process.env.SMTP_HOST;
    const { AppModule } = await import('../../src/app.module');
    // Isolate only the database target; all domain services, guards and transports are real.
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        client: db,
        isReady: () => true,
        ping: async () => {
          await db.$queryRaw`SELECT 1`;
          return true;
        },
      })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] });
    app.use(cookieParser());
    app.use(privateApiCacheControl);
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    const hash = await app.get(PasswordService).hash(password);
    const roleIds = await db.role.findMany();
    await db.user.create({
      data: {
        id: adminId,
        email: 'technical-http-admin@example.test',
        passwordHash: hash,
        firstName: 'HTTP',
        lastName: 'Admin',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        userRoles: { create: { roleId: roleIds.find((role) => role.name === 'admin')!.id } },
      },
    });
    const provider = await db.user.create({
      data: {
        email: 'technical-http-provider@example.test',
        passwordHash: hash,
        firstName: 'HTTP',
        lastName: 'Provider',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        userRoles: { create: { roleId: roleIds.find((role) => role.name === 'provider')!.id } },
      },
    });
    const dual = await db.user.create({
      data: {
        email: 'technical-http-dual@example.test',
        passwordHash: hash,
        firstName: 'HTTP',
        lastName: 'Dual responder',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        userRoles: {
          create: ['admin', 'technical'].map((name) => ({
            roleId: roleIds.find((role) => role.name === name)!.id,
          })),
        },
      },
    });
    const customer = await db.user.create({
      data: {
        email: 'technical-http-customer@example.test',
        passwordHash: hash,
        firstName: 'HTTP',
        lastName: 'Customer',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        userRoles: { create: { roleId: roleIds.find((role) => role.name === 'customer')!.id } },
      },
    });
    dualId = dual.id;
    providerId = provider.id;
    const sessions = app.get(SessionService);
    const device = {
      ipAddress: '127.0.0.1',
      userAgent: 'synthetic-http-test',
      clientKind: 'WEB' as const,
    };
    adminToken = (
      await sessions.createForLogin({ userId: adminId, roles: ['admin'], device, requestId: null })
    ).access.token;
    providerToken = (
      await sessions.createForLogin({
        userId: providerId,
        roles: ['provider'],
        device,
        requestId: null,
      })
    ).access.token;
    dualToken = (
      await sessions.createForLogin({
        userId: dualId,
        roles: ['admin', 'technical'],
        device,
        requestId: null,
      })
    ).access.token;
    customerToken = (
      await sessions.createForLogin({
        userId: customer.id,
        roles: ['customer'],
        device,
        requestId: null,
      })
    ).access.token;
  });
  afterAll(async () => {
    await app?.close();
    await isolated?.dispose();
    if (root) await rm(root, { force: true, recursive: true });
    if (previous) {
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
      Object.assign(process.env, previous);
    }
  });

  it('retains the static words of every registered business endpoint after redaction', () => {
    const scanner = new MetadataScanner();
    const routes = new Set<string>();
    for (const module of app.get(ModulesContainer).values()) {
      for (const { metatype } of module.controllers.values()) {
        if (!metatype) continue;
        const root = Reflect.getMetadata(PATH_METADATA, metatype) as string;
        if (!root || !module.metatype || !root.match(/^[a-z]/u)) continue;
        for (const name of scanner.getAllMethodNames(metatype.prototype)) {
          const method = metatype.prototype[name];
          if (!Reflect.hasMetadata(METHOD_METADATA, method)) continue;
          for (const path of [Reflect.getMetadata(PATH_METADATA, method)].flat()) {
            const parts = [root, path].join('/').split('/').filter(Boolean);
            routes.add(
              '/v1/' +
                parts.map((part) => (/^[a-z][a-z0-9-]*$/u.test(part) ? part : ':id')).join('/'),
            );
          }
        }
      }
    }
    expect(routes.size).toBeGreaterThan(100);
    expect([...routes].filter((route) => sanitizeIncidentRoute(route) !== route)).toEqual([]);
  });

  it('requires primary administrator provisioning and initializes only a missing technical role', async () => {
    // Simulate an existing local installation that ran Prisma migrations without
    // running access:init again. The dual fixture's membership cascades here.
    await db.role.delete({ where: { name: 'technical' } });
    const input = {
      email: 'technical-http-staff@example.test',
      password,
      firstName: 'HTTP',
      lastName: 'Responder',
    };
    expect((await send('/v1/technical/accounts', { method: 'POST', body: input })).status).toBe(
      401,
    );
    expect(
      (await send('/v1/technical/accounts', { method: 'POST', token: providerToken, body: input }))
        .status,
    ).toBe(403);
    expect(
      (await send('/v1/technical/accounts', { method: 'POST', token: dualToken, body: input }))
        .status,
    ).toBe(403);
    expect(
      (
        await send('/v1/technical/accounts', {
          method: 'POST',
          token: adminToken,
          body: { ...input, role: 'admin' },
        })
      ).status,
    ).toBe(400);
    expect(await db.role.findUnique({ where: { name: 'technical' } })).toBeNull();
    const created = await send<TechnicalAccountSummary>('/v1/technical/accounts', {
      method: 'POST',
      token: adminToken,
      body: input,
    });
    expect(created.status).toBe(201);
    technical = created.body;
    expect(technical).toMatchObject({ email: input.email, active: true });
    expect(JSON.stringify(created.body)).not.toContain(password);
    const role = await db.role.findUniqueOrThrow({
      where: { name: 'technical' },
      include: { rolePermissions: true, userRoles: true },
    });
    expect(role).toMatchObject({
      isSystem: true,
      deletedAt: null,
      rolePermissions: [],
      userRoles: [{ userId: technical.id }],
    });
    await db.userRole.create({ data: { userId: dualId, roleId: role.id } });
    const accounts = await send<{ items: TechnicalAccountSummary[] }>('/v1/technical/accounts', {
      token: adminToken,
    });
    expect(accounts.body.items.map((row) => row.id)).toEqual([technical.id]);
  });

  it('denies team administration to a second administrator even with technical access', async () => {
    const path = '/v1/technical/accounts';
    expect((await send(path, { token: dualToken })).status).toBe(403);
    const before = await db.user.findUniqueOrThrow({ where: { id: technical.id } });
    for (const body of [{ active: false }, { password: randomBytes(24).toString('base64url') }]) {
      expect(
        (await send(`${path}/${technical.id}`, { method: 'PATCH', token: dualToken, body })).status,
      ).toBe(403);
    }
    expect(await db.user.findUnique({ where: { id: technical.id } })).toEqual(before);
  });

  it('denies access to a stale primary session if its admin membership disappears', async () => {
    const membership = await db.userRole.findFirstOrThrow({
      where: { userId: adminId, role: { name: 'admin' } },
      select: { userId: true, roleId: true },
    });
    await db.userRole.delete({ where: { userId_roleId: membership } });
    try {
      expect((await send('/v1/technical/accounts', { token: adminToken })).status).toBe(403);
    } finally {
      await db.userRole.create({ data: membership });
    }
    expect((await send('/v1/technical/accounts', { token: adminToken })).status).toBe(200);
  });

  it('guides a verified technical password to its own portal without issuing a general session or OTP', async () => {
    await db.platformSetting.upsert({
      where: { key: 'auth.otpChannel' },
      create: { key: 'auth.otpChannel', value: 'email' },
      update: { value: 'email' },
    });
    const signIn = (candidate: string) =>
      send('/v1/auth/login', {
        method: 'POST',
        body: { email: technical.email, password: candidate },
      });
    const wrong = await signIn(randomBytes(24).toString('base64url'));
    expect(wrong.status).toBe(401);
    expect(wrong.body).toMatchObject({ error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    const correct = await signIn(password);
    expect(correct.status).toBe(403);
    expect(correct.body).toMatchObject({ error: { code: 'AUTH_TECHNICAL_LOGIN_REQUIRED' } });
    expect(correct.headers.getSetCookie()).toEqual([]);
  });

  it('uses password proof only for technical staff and returns protected session cookies', async () => {
    for (const email of [
      'technical-http-admin@example.test',
      'technical-http-dual@example.test',
      'technical-http-provider@example.test',
      'absent@example.test',
    ]) {
      expect(
        (await send('/v1/technical/auth/login', { method: 'POST', body: { email, password } }))
          .status,
      ).toBe(401);
    }
    const login = await send('/v1/technical/auth/login', {
      method: 'POST',
      body: { email: technical.email, password },
    });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ roles: ['technical'], tokens: null });
    const setCookies = login.headers.getSetCookie();
    expect(setCookies.find((value) => value.startsWith('hsm_at='))).toContain('HttpOnly');
    expect(setCookies.find((value) => value.startsWith('hsm_rt='))).toContain('HttpOnly');
    expect(login.headers.get('cache-control')).toContain('no-store');
    expect((await send('/v1/auth/me', { cookie: true })).body).toMatchObject({
      id: technical.id,
      roles: ['technical'],
    });
  });

  it('limits technical sessions to the technical console and session lifecycle', async () => {
    for (const path of [
      '/v1/admin/users',
      '/v1/me/support/tickets',
      '/v1/me/request-intakes',
      '/v1/me/provider/onboarding/draft',
      '/v1/technical/accounts',
      '/v1/me/events',
      '/v1/me/realtime-policy',
    ]) {
      expect((await send(path, { cookie: true })).status).toBe(403);
    }
    expect((await send('/v1/technical/incidents', { cookie: true })).status).toBe(200);
    expect((await send('/v1/technical/incidents', { token: providerToken })).status).toBe(403);
    expect((await send('/v1/technical/incidents', { token: customerToken })).status).toBe(403);
    expect((await send('/v1/me/request-intakes', { token: customerToken })).status).toBe(200);
    expect((await send('/v1/technical/incidents')).status).toBe(401);
    expect((await send('/v1/auth/refresh', { method: 'POST', cookie: true })).status).toBe(200);
    expect((await send('/v1/technical/incidents', { cookie: true })).status).toBe(200);
  });

  it('denies administrator-only monitor access while admitting technical and combined-role responders', async () => {
    for (const path of [
      '/v1/technical/incidents',
      '/v1/technical/incidents/stats',
      '/v1/technical/incidents/assignees',
      '/v1/technical/realtime',
    ]) {
      expect((await send(path, { token: adminToken })).status).toBe(403);
      expect(
        (await send(path, { token: adminToken, headers: { 'X-HSM-Application': 'TECHNICAL' } }))
          .status,
      ).toBe(403);
      expect((await send(path, { token: dualToken })).status).toBe(200);
      expect((await send(path, { cookie: true })).status).toBe(200);
    }
    expect((await send('/v1/technical/accounts', { token: adminToken })).status).toBe(200);
    expect((await send('/v1/technical/accounts', { token: dualToken })).status).toBe(403);
    expect((await send('/v1/admin/users', { token: dualToken })).status).toBe(200);
    const assignees = await send<{ items: Array<{ id: string }> }>(
      '/v1/technical/incidents/assignees',
      { token: dualToken },
    );
    expect(assignees.body.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([technical.id, dualId]),
    );
    expect(assignees.body.items.map((item) => item.id)).not.toContain(adminId);
  });

  it('isolates runtime state and serializes audited technical changes across sessions', async () => {
    const monitor = '/v1/technical/realtime';
    const runtime = '/v1/me/realtime-policy';
    const path = monitor + '/policy';
    const body = {
      policy: { ...DEFAULT_REALTIME_POLICY, jobs: { mode: 'hybrid', intervalSeconds: 240 } },
      reason: 'Observe scheduling on active devices',
    };
    expect((await send(runtime)).status).toBe(401);
    expect((await send(monitor)).status).toBe(401);
    expect((await send(path, { method: 'PUT', body })).status).toBe(401);
    const epochs = new Set<string>();
    for (const token of [adminToken, providerToken, customerToken]) {
      const session = await send<RealtimeRuntime>(runtime, { token });
      expect(session.status).toBe(200);
      expect(session.body.policy).toEqual(DEFAULT_REALTIME_POLICY);
      expect(session.body.revisions?.epoch).toEqual(expect.any(String));
      epochs.add(session.body.revisions!.epoch);
      expect(Object.keys(session.body).sort()).toEqual(['policy', 'revisions']);
      expect((await send(monitor, { token })).status).toBe(403);
      expect((await send(path, { method: 'PUT', body, token })).status).toBe(403);
    }
    expect(epochs.size).toBe(3);
    const save = { method: 'PUT', body, cookie: true };
    expect((await send(path, { ...save, csrf: false })).status).toBe(403);
    for (const invalid of [
      { ...body, reason: '       ' },
      { ...body, actorId: adminId },
      { ...body, policy: { ...body.policy, tokenTtl: 9999 } },
      { ...body, policy: { ...body.policy, jobs: { mode: 'hybrid', intervalSeconds: 0 } } },
    ])
      expect((await send(path, { ...save, body: invalid })).status).toBe(400);

    const contender = { ...body, reason: 'Lower polling frequency for this area' };
    const responses = await Promise.all([
      send(path, save),
      send(path, { method: 'PUT', body: contender, token: dualToken }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const winner = responses[0].status === 200;
    const updated = { ...body.policy, version: 1 };
    const actor = winner ? technical.id : dualId;
    const operatorReason = winner ? body.reason : contender.reason;
    expect(responses.find((response) => response.status === 200)?.body).toEqual(updated);
    const dashboard = await send<RealtimeMonitorSnapshot>(monitor, { cookie: true });
    expect(dashboard.status).toBe(200);
    expect(dashboard.headers.get('cache-control')).toContain('no-store');
    expect(dashboard.body.metrics.status).toBe('disabled');
    expect(dashboard.body.policy).toEqual(updated);
    expect(dashboard.body.history).toEqual([
      { changedBy: actor, changedAt: expect.any(String), version: 1, reason: operatorReason },
    ]);
    const visible = await send(runtime, { token: customerToken });
    expect(visible.headers.get('cache-control')).toContain('no-store');
    expect(visible.body.policy).toEqual(updated);
    expect(Object.keys(visible.body).sort()).toEqual(['policy', 'revisions']);
    const stored = await db.platformSettingHistory.findMany({
      where: { key: REALTIME_POLICY_KEY },
    });
    expect(stored).toMatchObject([{ previousValue: DEFAULT_REALTIME_POLICY, newValue: updated }]);
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { type: 'ADMIN_SETTING_UPDATED', userId: actor },
    });
    expect(audit.metadata).toMatchObject({ reason: REALTIME_POLICY_KEY, policyVersion: 1 });
    expect(JSON.stringify(audit.metadata)).not.toContain(operatorReason);
    for (const suffix of ['', '/history']) {
      const legacy = '/v1/admin/settings/' + REALTIME_POLICY_KEY + suffix;
      expect((await send(legacy, { token: adminToken })).status).toBe(404);
    }
  });

  it('re-reads staff membership instead of trusting an old technical token', async () => {
    const membership = await db.userRole.findFirstOrThrow({ where: { userId: technical.id } });
    await db.userRole.delete({
      where: { userId_roleId: { userId: membership.userId, roleId: membership.roleId } },
    });
    try {
      expect((await send('/v1/technical/incidents/stats', { cookie: true })).status).toBe(403);
      expect((await send('/v1/technical/realtime', { cookie: true })).status).toBe(403);
      expect(
        (
          await send('/v1/technical/realtime/policy', {
            method: 'PUT',
            cookie: true,
            body: { policy: DEFAULT_REALTIME_POLICY, reason: 'Reset active defaults' },
          })
        ).status,
      ).toBe(403);
    } finally {
      await db.userRole.create({ data: { userId: membership.userId, roleId: membership.roleId } });
    }
    expect((await send('/v1/technical/incidents/stats', { cookie: true })).status).toBe(200);
  });

  it('denies a combined-role token after technical removal and retains ordinary admin access', async () => {
    const membership = await db.userRole.findFirstOrThrow({
      where: { userId: dualId, role: { name: 'technical' } },
    });
    await db.userRole.delete({
      where: { userId_roleId: { userId: membership.userId, roleId: membership.roleId } },
    });
    try {
      expect((await send('/v1/technical/incidents/stats', { token: dualToken })).status).toBe(403);
      expect((await send('/v1/technical/accounts', { token: dualToken })).status).toBe(403);
      expect((await send('/v1/admin/users', { token: dualToken })).status).toBe(200);
    } finally {
      await db.userRole.create({ data: { userId: membership.userId, roleId: membership.roleId } });
    }
    expect((await send('/v1/technical/incidents/stats', { token: dualToken })).status).toBe(200);
  });

  it('confines a stale combined-role token after its admin membership is removed', async () => {
    const membership = await db.userRole.findFirstOrThrow({
      where: { userId: dualId, role: { name: 'admin' } },
    });
    await db.userRole.delete({
      where: { userId_roleId: { userId: membership.userId, roleId: membership.roleId } },
    });
    try {
      expect((await send('/v1/technical/incidents/stats', { token: dualToken })).status).toBe(200);
      expect((await send('/v1/technical/accounts', { token: dualToken })).status).toBe(403);
      expect((await send('/v1/me/request-intakes', { token: dualToken })).status).toBe(403);
    } finally {
      await db.userRole.create({ data: { userId: membership.userId, roleId: membership.roleId } });
    }
    expect((await send('/v1/technical/accounts', { token: dualToken })).status).toBe(403);
    expect((await send('/v1/admin/users', { token: dualToken })).status).toBe(200);
  });

  it('records a dependency outage and notifies only active technical responders using their own workspace links', async () => {
    const storage = app.get<StoragePort>(STORAGE_PORT);
    const failure = jest
      .spyOn(storage, 'presignUpload')
      .mockRejectedValueOnce(new StorageFaultError('unavailable'));
    try {
      const response = await send('/v1/media/presigned-url', {
        method: 'POST',
        token: providerToken,
        headers: {
          'X-HSM-Application': 'PROVIDER',
          'X-HSM-Page': '/provider/onboarding/portfolio?token=private-value',
        },
        body: { purpose: 'portfolio', items: [{ contentType: 'image/jpeg', sizeBytes: 1024 }] },
      });
      expect(response.status).toBe(503);
      for (let attempt = 0; attempt < 20; attempt++) {
        const row = await db.technicalIncident.findFirst({
          where: { route: '/v1/media/presigned-url' },
        });
        if (row && row.occurrenceCount > 0) {
          incidentId = row.id;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(incidentId).toBeDefined();
      const detail = await send<TechnicalIncidentDetail>(`/v1/technical/incidents/${incidentId}`, {
        cookie: true,
      });
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({ priority: 'CRITICAL', occurrenceCount: 1 });
      expect(detail.body.occurrences[0]).toMatchObject({
        source: 'SERVER',
        application: 'PROVIDER',
        operation: 'portfolio_upload',
        diagnostics: {
          method: 'POST',
          durationMs: expect.any(Number),
          page: '/provider/onboarding/portfolio',
        },
        statusCode: 503,
        onboardingStep: 'PORTFOLIO',
      });
      expect(
        await db.notification.count({
          where: { userId: adminId, deepLink: `/admin/technical-errors/${detail.body.publicCode}` },
        }),
      ).toBe(0);
      expect(
        await db.notification.count({
          where: { userId: dualId, deepLink: `/admin/technical-errors/${detail.body.publicCode}` },
        }),
      ).toBe(1);
      expect(
        await db.notification.count({
          where: {
            userId: technical.id,
            deepLink: `/technical/incidents/${detail.body.publicCode}`,
          },
        }),
      ).toBe(1);
      expect(
        (await send(`/v1/technical/incidents/${incidentId}`, { token: adminToken })).status,
      ).toBe(403);
      expect(
        (await send(`/v1/technical/incidents/${incidentId}`, { token: dualToken })).status,
      ).toBe(200);
      expect(
        (await send<TechnicalIncidentStats>('/v1/technical/incidents/stats', { cookie: true }))
          .body,
      ).toMatchObject({ active: 1, critical: 1 });
    } finally {
      failure.mockRestore();
    }
  });

  it('captures an actual intake PATCH outage with fixed origin and title without private route or body data', async () => {
    const requestId = `intake-origin-${randomUUID()}`;
    const privateId = 'SYNTH_PRIVATE_DRAFT_ID';
    const privateQuery = 'SYNTH_PRIVATE_QUERY_TOKEN';
    const privateDescription = 'SYNTH_PRIVATE_DESCRIPTION';
    const failure = jest
      .spyOn(app.get(RequestIntakeService), 'update')
      .mockRejectedValueOnce(new Error('Synthetic intake service failure'));
    try {
      const response = await send(`/v1/me/request-intakes/${privateId}?token=${privateQuery}`, {
        method: 'PATCH',
        token: customerToken,
        headers: {
          'X-HSM-Application': 'SEEKER',
          'X-HSM-Page': `/home/requests/${privateId}#${privateQuery}`,
          'X-Request-Id': requestId,
        },
        body: { expectedRevision: 1, description: privateDescription },
      });
      expect(response.status).toBe(500);
      expect(failure).toHaveBeenCalledTimes(1);
      let captured: { incidentId: string } | null = null;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        captured = await db.technicalIncidentOccurrence.findFirst({
          where: { requestId },
          select: { incidentId: true },
        });
        if (captured) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(captured).not.toBeNull();
      const detail = await send<TechnicalIncidentDetail>(
        `/v1/technical/incidents/${captured!.incidentId}`,
        { token: dualToken },
      );
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({
        route: '/v1/me/request-intakes/:id',
        title: 'تعذر حفظ وصف الطلب · INTERNAL_ERROR',
        code: 'INTERNAL_ERROR',
        occurrenceCount: 1,
      });
      expect(detail.body.occurrences).toEqual([
        expect.objectContaining({
          source: 'SERVER',
          application: 'SEEKER',
          operation: 'request_intake_save',
          diagnostics: {
            method: 'PATCH',
            page: '/home/requests/:id',
            durationMs: expect.any(Number),
          },
          statusCode: 500,
          requestId,
        }),
      ]);
      const diagnostic = JSON.stringify(detail.body);
      for (const privateValue of [privateId, privateQuery, privateDescription])
        expect(diagnostic).not.toContain(privateValue);
    } finally {
      failure.mockRestore();
    }
  });

  it('only accepts typed browser metadata and keeps diagnostic snapshots out of the list', async () => {
    const report = { source: 'FRONTEND', code: 'CLIENT_RUNTIME_ERROR', route: '/home/requests' };
    const submit = (diagnostics: unknown) =>
      send<TechnicalIncidentReportResponse>('/v1/technical/incidents/report', {
        method: 'POST',
        token: customerToken,
        body: { ...report, diagnostics },
      });
    for (const bad of [
      null,
      [],
      { stack: 'private' },
      { script: 'secret.js' },
      { durationMs: 600001 },
      { line: -1 },
      { method: 'CONNECT' },
      { page: '/home?token=secret' },
      { errorType: 'untrusted' },
      { online: 'false' },
      { column: null },
    ]) {
      expect((await submit(bad)).status).toBe(400);
    }
    const diagnostics = {
      errorType: 'TypeError',
      script: 'bundle.js',
      line: 7,
      column: 3,
      online: false,
    };
    const result = await submit({ ...diagnostics, page: '/home/requests/customer-123' });
    expect(result.status).toBe(202);
    const detail = await send<TechnicalIncidentDetail>(
      `/v1/technical/incidents/${result.body.incidentId}`,
      { cookie: true },
    );
    expect(detail.body.occurrences[0]).toMatchObject({
      application: 'SEEKER',
      diagnostics: { ...diagnostics, page: '/home/requests/:id' },
    });
    const list = await send(
      '/v1/technical/incidents?scope=unassigned&search=CLIENT_RUNTIME_ERROR',
      { cookie: true },
    );
    expect(list.body).toMatchObject({
      total: 1,
      items: [{ id: result.body.incidentId, application: 'SEEKER' }],
    });
    expect(JSON.stringify(list.body)).not.toContain('diagnostics');
    expect((await send('/v1/technical/incidents?scope=other', { cookie: true })).status).toBe(400);
  });

  it('rejects forged telemetry and cookie mutations without CSRF, and applies versioned staff decisions', async () => {
    const report = {
      source: 'FRONTEND',
      code: 'NETWORK_ERROR',
      route: '/v1/media/presigned-url',
      onboardingStep: 'PORTFOLIO',
      requestId: randomUUID(),
    };
    expect(
      (
        await send('/v1/technical/incidents/report', {
          method: 'POST',
          token: providerToken,
          body: { ...report, source: 'SERVER', actorUserId: adminId },
        })
      ).status,
    ).toBe(400);
    const reported = await send<TechnicalIncidentReportResponse>('/v1/technical/incidents/report', {
      method: 'POST',
      token: providerToken,
      body: report,
    });
    expect(reported.status).toBe(202);
    const detail = await send<TechnicalIncidentDetail>(`/v1/technical/incidents/${incidentId}`, {
      cookie: true,
    });
    const change = {
      expectedVersion: detail.body.version,
      status: 'IN_PROGRESS',
      assigneeId: technical.id,
    };
    expect(
      (
        await send(`/v1/technical/incidents/${incidentId}`, {
          method: 'PATCH',
          cookie: true,
          csrf: false,
          body: change,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await send(`/v1/technical/incidents/${incidentId}`, {
          method: 'PATCH',
          cookie: true,
          body: change,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await send(`/v1/technical/incidents/${incidentId}`, {
          method: 'PATCH',
          cookie: true,
          body: change,
        })
      ).status,
    ).toBe(409);
    const newest = await app.get(TechnicalIncidentsService).detail(incidentId);
    expect(newest.assignee?.id).toBe(technical.id);
    expect(newest.timeline[0].actor?.id).toBe(technical.id);
  });

  it('revokes sessions immediately after an administrator disables the technical account', async () => {
    for (const body of [{ active: null }, { password: null }]) {
      expect(
        (
          await send(`/v1/technical/accounts/${technical.id}`, {
            method: 'PATCH',
            token: adminToken,
            body,
          })
        ).status,
      ).toBe(400);
    }
    expect((await send('/v1/technical/incidents', { cookie: true })).status).toBe(200);
    expect(
      (
        await send(`/v1/technical/accounts/${technical.id}`, {
          method: 'PATCH',
          token: adminToken,
          body: { active: false },
        })
      ).status,
    ).toBe(200);
    expect((await send('/v1/technical/incidents', { cookie: true })).status).toBe(401);
    expect((await send('/v1/auth/refresh', { method: 'POST', cookie: true })).status).toBe(401);
  });

  it('allows only one normalized identity across concurrent primary administrator requests', async () => {
    const email = 'technical-race@example.test';
    const attempts = await Promise.all(
      [email, ` ${email.toUpperCase()} `].map((candidate) =>
        send('/v1/technical/accounts', {
          method: 'POST',
          token: adminToken,
          body: {
            email: candidate,
            password,
            firstName: 'Parallel',
            lastName: 'Responder',
          },
        }),
      ),
    );
    expect(attempts.map(({ status }) => status).sort()).toEqual([201, 409]);
    const created = await db.user.findMany({ where: { email } });
    expect(created).toHaveLength(1);
    expect(
      await db.auditEvent.count({ where: { userId: created[0].id, type: 'ROLE_ASSIGNED' } }),
    ).toBe(1);
    for (const { body } of attempts) expect(JSON.stringify(body)).not.toContain(password);
  });

  it('enforces the actual Redis-backed report budget and excludes reporting errors from recursion', async () => {
    let limited = false;
    for (let index = 0; index < 35; index++) {
      const response = await send('/v1/technical/incidents/report', {
        method: 'POST',
        token: providerToken,
        body: {
          source: 'FRONTEND',
          code: 'NETWORK_ERROR',
          route: '/v1/media/presigned-url',
          requestId: randomUUID(),
        },
      });
      if (response.status === 429) {
        limited = true;
        break;
      }
      expect(response.status).toBe(202);
    }
    expect(limited).toBe(true);
    expect(
      await db.technicalIncident.count({ where: { route: { startsWith: '/v1/technical/' } } }),
    ).toBe(0);
  });

  it('enforces the shared HTTP login budget without exposing credential details', async () => {
    let limited = false;
    for (let index = 0; index < 11; index++) {
      const response = await send('/v1/technical/auth/login', {
        method: 'POST',
        body: { email: `absent-${index}@example.test`, password },
      });
      if (response.status === 429) {
        limited = true;
        break;
      }
      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    }
    expect(limited).toBe(true);
  });
});
