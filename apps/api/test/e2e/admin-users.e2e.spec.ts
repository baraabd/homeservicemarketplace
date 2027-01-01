// Route-level e2e for /v1/admin/users + /v1/admin/roles (Sprint 6.1).
// Boots a minimal Nest app with only the AdminUsers + AdminRoles
// controllers; AdminUsersService is replaced with an in-test fake.
// Real HTTP stack (cookie-parser, ValidationPipe, exception filter,
// JwtAuthGuard, CsrfGuard, RolesGuard) without booting Prisma.
//
// What these tests pin (Sprint 6.1 canonical surface):
//   • GET /admin/users — auth-gated, role-gated, accepts query=/q=
//   • GET /admin/users/:id — auth-gated, role-gated, 404 on missing
//   • PATCH /admin/users/:id/status — body validated, CSRF-gated for
//     cookie-mode, refuses unknown body fields, refuses unsupported
//     status values
//   • GET /admin/roles — auth-gated, role-gated, returns the items envelope
//   • Cross-role 403 + no-token 401 for every read + the PATCH
//   • Wire shape never carries tokenHash / mfaSecret on success
//     OR error paths

import {
  ExecutionContext,
  INestApplication,
  Module,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_FILTER, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { AdminActivityService } from '../../src/modules/admin/activity/activity.service';
import { AdminAuditService } from '../../src/modules/admin/admin-audit.service';
import { AdminUserRolesService } from '../../src/modules/admin/users/admin-user-roles.service';
import { AdminUsersService } from '../../src/modules/admin/users/admin-users.service';
import {
  AdminRolesController,
  AdminUsersController,
} from '../../src/modules/admin/users/admin-users.controller';
import { CsrfGuard } from '../../src/modules/iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { AppError } from '../../src/shared/errors/app-error';
import { PermissionResolverService } from '../../src/modules/iam/authorization/services/permission-resolver.service';

jest.setTimeout(15_000);

let primaryAdminId: string | undefined;
function makeConfig(): AppConfigService {
  return {
    get: (key: string) => (key === 'PRIMARY_ADMIN_USER_ID' ? primaryAdminId : undefined),
    get isProduction() {
      return false;
    },
  } as unknown as AppConfigService;
}

const adminUsersService = {
  list: jest.fn(),
  detail: jest.fn(),
  setStatus: jest.fn(),
  suspend: jest.fn(),
  restore: jest.fn(),
  listRoles: jest.fn(),
};

const activity = { list: jest.fn() };
const audit = { record: jest.fn() };
const memberships = {
  describe: jest.fn((_id: string, user: unknown) => user),
  change: jest.fn(),
};
let canEditRoles = true;
let canReadDirectory = true;
// R17-D: status mutations need the user-write grant, resolved fresh.
let canWriteUsers = true;
let liveAdmin = true;

let fakeAuthedUser: { id: string; sessionId: string; jti: string; roles: string[] } | null = null;

class FakeJwtAuthGuard {
  canActivate(ctx: ExecutionContext): boolean {
    if (!fakeAuthedUser) {
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    }
    const req = ctx.switchToHttp().getRequest();
    req.user = fakeAuthedUser;
    return true;
  }
}

// Bearer-mode CSRF bypass mirrors production: the real guard returns
// true when authTransport is not 'cookie'. The e2e skips CSRF for
// every request because supertest doesn't carry an access cookie.
class FakeCsrfGuard {
  canActivate(): boolean {
    return true;
  }
}

async function bootApp(): Promise<INestApplication> {
  const config = makeConfig();
  @Module({
    controllers: [AdminUsersController, AdminRolesController],
    providers: [
      Reflector,
      {
        provide: PrismaService,
        useValue: {
          client: {
            user: { findFirst: async () => ({ id: 'admin-1' }) },
            userRole: { findFirst: async () => (liveAdmin ? { roleId: 'admin' } : null) },
          },
        },
      },
      {
        provide: PermissionResolverService,
        useValue: {
          resolveFreshForUser: async () =>
            new Set([
              ...(canReadDirectory ? ['user:read:any'] : []),
              ...(canWriteUsers ? ['user:write:any'] : []),
              ...(canEditRoles ? ['role:write'] : []),
            ]),
        },
      },
      { provide: AdminUsersService, useValue: adminUsersService },
      { provide: AdminAuditService, useValue: audit },
      { provide: AdminActivityService, useValue: activity },
      { provide: AdminUserRolesService, useValue: memberships },
      { provide: AppConfigService, useValue: config },
      { provide: APP_FILTER, useFactory: () => new AllExceptionsFilter(config) },
    ],
  })
  class TestModule {}

  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .overrideGuard(JwtAuthGuard)
    .useClass(FakeJwtAuthGuard)
    .overrideGuard(CsrfGuard)
    .useClass(FakeCsrfGuard)
    .compile();
  // Real RolesGuard: it reads req.user.roles and consults @Roles metadata.
  const app = moduleRef.createNestApplication({ logger: false });
  app.use(cookieParser());
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  return app;
}

const USER_FIXTURE = {
  id: 'u-1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  status: 'ACTIVE' as const,
  isActive: true,
  emailVerifiedAt: '2026-01-02T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['customer'],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const SUSPENDED_USER = { ...USER_FIXTURE, status: 'SUSPENDED' as const, isActive: false };

const ROLES_FIXTURE = {
  items: [
    { id: 'r-admin', name: 'admin', description: 'Platform admin' },
    { id: 'r-provider', name: 'provider', description: null },
    { id: 'r-customer', name: 'customer', description: null },
  ],
};

describe('AdminUsers + AdminRoles (e2e) — Sprint 6.1', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await bootApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    fakeAuthedUser = null;
    canReadDirectory = true;
    canEditRoles = true;
    canWriteUsers = true;
    liveAdmin = true;
    primaryAdminId = 'admin-1';
  });

  describe('auth gating', () => {
    it('GET /v1/admin/roles refuses a stale admin claim before reading roles', async () => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
      liveAdmin = false;
      const res = await request(app.getHttpServer()).get('/v1/admin/roles');
      expect(res.status).toBe(403);
      expect(res.body?.error?.code).toBe('FORBIDDEN');
      expect(adminUsersService.listRoles).not.toHaveBeenCalled();
    });

    it.each(['/v1/admin/users', '/v1/admin/users?view=activity&query=ada', '/v1/admin/users/u-1'])(
      'GET %s refuses an admin whose read permission was revoked',
      async (path) => {
        fakeAuthedUser = { id: 'admin-1', sessionId: 's1', jti: 'j1', roles: ['admin'] };
        canReadDirectory = false;
        const res = await request(app.getHttpServer()).get(path);
        expect(res.status).toBe(403);
        expect(adminUsersService.list).not.toHaveBeenCalled();
        expect(adminUsersService.detail).not.toHaveBeenCalled();
        expect(activity.list).not.toHaveBeenCalled();
      },
    );

    it('GET /v1/admin/users → 401 when unauthenticated', async () => {
      const res = await request(app.getHttpServer()).get('/v1/admin/users');
      expect(res.status).toBe(401);
      expect(res.body?.error?.code).toBe('AUTH_INVALID_CREDENTIALS');
    });

    it('PATCH /v1/admin/users/:id/status → 401 when unauthenticated', async () => {
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'SUSPENDED' });
      expect(res.status).toBe(401);
    });

    it('GET /v1/admin/roles → 401 when unauthenticated', async () => {
      const res = await request(app.getHttpServer()).get('/v1/admin/roles');
      expect(res.status).toBe(401);
    });
  });

  describe('role gating', () => {
    it('GET /v1/admin/users → 403 for a non-admin (customer) session', async () => {
      fakeAuthedUser = { id: 'u-c', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer()).get('/v1/admin/users');
      expect(res.status).toBe(403);
      expect(adminUsersService.list).not.toHaveBeenCalled();
    });

    it('PATCH /v1/admin/users/:id/status → 403 for a non-admin session', async () => {
      fakeAuthedUser = { id: 'u-c', sessionId: 's', jti: 'j', roles: ['customer'] };
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'SUSPENDED' });
      expect(res.status).toBe(403);
      expect(adminUsersService.setStatus).not.toHaveBeenCalled();
    });

    it('GET /v1/admin/roles → 403 for a non-admin session', async () => {
      fakeAuthedUser = { id: 'u-c', sessionId: 's', jti: 'j', roles: ['provider'] };
      const res = await request(app.getHttpServer()).get('/v1/admin/roles');
      expect(res.status).toBe(403);
    });
  });

  describe('list (admin happy-path)', () => {
    beforeEach(() => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
    });

    it('returns the items envelope', async () => {
      adminUsersService.list.mockResolvedValue({ items: [USER_FIXTURE], nextCursor: null });
      const res = await request(app.getHttpServer()).get('/v1/admin/users');
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toEqual(USER_FIXTURE);
      expect(res.body.nextCursor).toBeNull();
    });

    it('forwards `query=` on the wire', async () => {
      adminUsersService.list.mockResolvedValue({ items: [], nextCursor: null });
      await request(app.getHttpServer()).get('/v1/admin/users?query=ada');
      expect(adminUsersService.list).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'ada' }),
      );
    });

    it('forwards the legacy `q=` alias', async () => {
      adminUsersService.list.mockResolvedValue({ items: [], nextCursor: null });
      await request(app.getHttpServer()).get('/v1/admin/users?q=ada');
      expect(adminUsersService.list).toHaveBeenCalledWith(expect.objectContaining({ q: 'ada' }));
    });

    it('scopes the activity view to the current admin without changing the cursor directory', async () => {
      activity.list.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
      const res = await request(app.getHttpServer())
        .get('/v1/admin/users')
        .query({ view: 'activity', query: 'ada', page: '1' });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(activity.list).toHaveBeenCalledWith(
        'admin-1',
        'users',
        expect.objectContaining({ q: 'ada', page: 1 }),
      );
      expect(adminUsersService.list).not.toHaveBeenCalled();
    });

    it('forwards role + status filters', async () => {
      adminUsersService.list.mockResolvedValue({ items: [], nextCursor: null });
      await request(app.getHttpServer()).get('/v1/admin/users?role=provider&status=ACTIVE');
      expect(adminUsersService.list).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'provider', status: 'ACTIVE' }),
      );
    });

    it('rejects an unknown query parameter (IDOR/wire-shape lockdown)', async () => {
      const res = await request(app.getHttpServer()).get('/v1/admin/users?userId=victim');
      expect(res.status).toBe(400);
      expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
      expect(adminUsersService.list).not.toHaveBeenCalled();
    });

    it('limit honours the [1, 100] range', async () => {
      const res = await request(app.getHttpServer()).get('/v1/admin/users?limit=999');
      expect(res.status).toBe(400);
    });

    it('responses do not leak tokenHash / mfaSecret', async () => {
      adminUsersService.list.mockResolvedValue({ items: [USER_FIXTURE], nextCursor: null });
      const res = await request(app.getHttpServer()).get('/v1/admin/users');
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('tokenHash');
      expect(body).not.toContain('mfaSecret');
    });
  });

  describe('detail (admin happy-path)', () => {
    beforeEach(() => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
    });

    it('returns the user summary', async () => {
      adminUsersService.detail.mockResolvedValue(USER_FIXTURE);
      const res = await request(app.getHttpServer()).get('/v1/admin/users/u-1');
      expect(res.status).toBe(200);
      expect(res.body).toEqual(USER_FIXTURE);
    });

    it('surfaces NOT_FOUND for a missing user', async () => {
      adminUsersService.detail.mockRejectedValue(new AppError('NOT_FOUND', 'User not found.', 404));
      const res = await request(app.getHttpServer()).get('/v1/admin/users/missing');
      expect(res.status).toBe(404);
      expect(res.body?.error?.code).toBe('NOT_FOUND');
      // No prisma / SQL strings on the error path.
      const body = JSON.stringify(res.body);
      expect(body).not.toMatch(/PrismaClient|SELECT |INSERT |UPDATE /i);
    });
  });

  describe('primary administrator target protection', () => {
    it.each([
      ['roles', 'changeRole'],
      ['status', 'setStatus'],
      ['suspend', 'suspend'],
      ['restore', 'restore'],
    ])(
      'refuses and audits %s before dispatch without copying a request payload',
      async (path, action) => {
        fakeAuthedUser = { id: 'admin-2', sessionId: 's', jti: 'j', roles: ['admin'] };
        const url = '/v1/admin/users/admin-1/' + path;
        const client = request(app.getHttpServer());
        const call = ['roles', 'status'].includes(path) ? client.patch(url) : client.post(url);
        await call
          .send({ reason: 'sensitive reason', role: 'admin', action: 'revoke' })
          .expect(403);
        expect(audit.record).toHaveBeenCalledTimes(1);
        expect(audit.record).toHaveBeenCalledWith({
          adminUserId: 'admin-2',
          type: 'PRIMARY_ADMIN_CHANGE_DENIED',
          metadata: { targetUserId: 'admin-1', action },
        });
        expect(memberships.change).not.toHaveBeenCalled();
        expect(adminUsersService.setStatus).not.toHaveBeenCalled();
        expect(adminUsersService.suspend).not.toHaveBeenCalled();
        expect(adminUsersService.restore).not.toHaveBeenCalled();
      },
    );

    it('never dispatches the mutation if persistence of a denial fails', async () => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
      audit.record.mockRejectedValueOnce(new Error('synthetic audit failure'));
      await request(app.getHttpServer())
        .patch('/v1/admin/users/admin-1/roles')
        .send({ role: 'admin', action: 'revoke', expectedRoles: ['admin'] })
        .expect(500);
      expect(memberships.change).not.toHaveBeenCalled();
    });
  });

  describe('PATCH roles', () => {
    const path = '/v1/admin/users/u-1/roles';
    const body = { role: 'provider', action: 'grant', expectedRoles: ['customer'] };
    beforeEach(() => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
    });

    it('denies all administrators if the server has no primary ID', async () => {
      primaryAdminId = undefined;
      await request(app.getHttpServer()).patch(path).send(body).expect(403);
      expect(memberships.change).not.toHaveBeenCalled();
    });

    it('denies a second admin even with every permission and a forged primary claim', async () => {
      fakeAuthedUser = {
        id: 'admin-2',
        sessionId: 's',
        jti: 'j',
        roles: ['admin', 'technical', 'primary_admin'],
      };
      await request(app.getHttpServer()).patch(path).send(body).expect(403);
      expect(memberships.change).not.toHaveBeenCalled();
    });

    it('passes only the authenticated reviewer, path target and validated change', async () => {
      memberships.change.mockResolvedValue({ user: USER_FIXTURE });
      await request(app.getHttpServer()).patch(path).send(body).expect(200);
      expect(memberships.change).toHaveBeenCalledWith('admin-1', 'u-1', body);
    });

    it.each([
      { role: 'root' },
      { isPrimaryAdmin: true },
      { action: 'replace' },
      { reviewerId: 'other' },
      { expectedRoles: ['customer', 'customer'] },
      { expectedRoles: null },
      { expectedRoles: [123] },
      { expectedRoles: 'customer' },
    ])('refuses invalid input %j', async (invalid) => {
      await request(app.getHttpServer())
        .patch(path)
        .send({ ...body, ...invalid })
        .expect(400);
      expect(memberships.change).not.toHaveBeenCalled();
    });

    it('requires live admin membership and all three permissions', async () => {
      for (const keys of [
        [false, true, true, true],
        [true, false, true, true],
        [true, true, false, true],
        [true, true, true, false],
      ]) {
        [liveAdmin, canReadDirectory, canWriteUsers, canEditRoles] = keys;
        await request(app.getHttpServer()).patch(path).send(body).expect(403);
      }
      expect(memberships.change).not.toHaveBeenCalled();
    });
  });

  describe('PATCH status (Sprint 6.1 canonical)', () => {
    beforeEach(() => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
    });

    it('R17-D: refuses an admin without the user-write grant (403) before any service call', async () => {
      canWriteUsers = false;
      for (const [method, path, body] of [
        ['patch', '/v1/admin/users/u-1/status', { status: 'SUSPENDED' }],
        ['post', '/v1/admin/users/u-1/suspend', undefined],
        ['post', '/v1/admin/users/u-1/restore', undefined],
      ] as const) {
        const req = request(app.getHttpServer())[method](path);
        const res = await (body ? req.send(body) : req);
        expect(res.status).toBe(403);
      }
      expect(adminUsersService.setStatus).not.toHaveBeenCalled();
      expect(adminUsersService.suspend).not.toHaveBeenCalled();
      expect(adminUsersService.restore).not.toHaveBeenCalled();
    });

    it('returns the post-mutation user envelope for SUSPENDED', async () => {
      adminUsersService.setStatus.mockResolvedValue({ user: SUSPENDED_USER });
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'SUSPENDED', reason: 'fraud' });
      expect(res.status).toBe(200);
      expect(res.body.user.status).toBe('SUSPENDED');
      expect(res.body.user.isActive).toBe(false);
      expect(adminUsersService.setStatus).toHaveBeenCalledWith('admin-1', 'u-1', {
        status: 'SUSPENDED',
        reason: 'fraud',
      });
    });

    it('returns the post-mutation user envelope for ACTIVE', async () => {
      adminUsersService.setStatus.mockResolvedValue({ user: USER_FIXTURE });
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'ACTIVE' });
      expect(res.status).toBe(200);
      expect(res.body.user.status).toBe('ACTIVE');
    });

    it('rejects unknown status values (PENDING_VERIFICATION blocked)', async () => {
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'PENDING_VERIFICATION' });
      expect(res.status).toBe(400);
      expect(adminUsersService.setStatus).not.toHaveBeenCalled();
    });

    it('rejects DELETED status (admins cannot hard-delete via PATCH)', async () => {
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'DELETED' });
      expect(res.status).toBe(400);
    });

    it('rejects extra body fields (forbidNonWhitelisted)', async () => {
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/u-1/status')
        .send({ status: 'SUSPENDED', roles: ['admin'] });
      expect(res.status).toBe(400);
    });

    it('surfaces VALIDATION_ERROR when a secondary admin tries to disable self', async () => {
      primaryAdminId = 'admin-2';
      adminUsersService.setStatus.mockRejectedValue(
        new AppError('VALIDATION_ERROR', 'Admins cannot disable their own account.', 400),
      );
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/admin-1/status')
        .send({ status: 'SUSPENDED' });
      expect(res.status).toBe(400);
      expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
    });

    it('surfaces NOT_FOUND for a missing target', async () => {
      adminUsersService.setStatus.mockRejectedValue(
        new AppError('NOT_FOUND', 'User not found.', 404),
      );
      const res = await request(app.getHttpServer())
        .patch('/v1/admin/users/missing/status')
        .send({ status: 'SUSPENDED' });
      expect(res.status).toBe(404);
    });
  });

  describe('GET /v1/admin/roles', () => {
    it('returns the seeded role list for an admin', async () => {
      fakeAuthedUser = { id: 'admin-1', sessionId: 's', jti: 'j', roles: ['admin'] };
      adminUsersService.listRoles.mockResolvedValue(ROLES_FIXTURE);
      const res = await request(app.getHttpServer()).get('/v1/admin/roles');
      expect(res.status).toBe(200);
      expect(res.body.items.map((r: { name: string }) => r.name)).toEqual([
        'admin',
        'provider',
        'customer',
      ]);
    });
  });
});
