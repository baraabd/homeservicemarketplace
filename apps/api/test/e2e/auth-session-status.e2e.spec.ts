import {
  Controller,
  Get,
  INestApplication,
  UnauthorizedException,
  UseGuards,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { randomBytes } from 'node:crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { privateApiCacheControl } from '../../src/infrastructure/http/cache-control';
import { UserRepository } from '../../src/infrastructure/persistence/iam/user.repository';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RegistrationThrottleService } from '../../src/infrastructure/throttle/registration-throttle.service';
import { AuthenticationController } from '../../src/modules/iam/authentication/controllers/authentication.controller';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { OptionalSessionAuthGuard } from '../../src/modules/iam/authentication/guards/optional-session-auth.guard';
import { AuthenticationService } from '../../src/modules/iam/authentication/services/authentication.service';
import { SessionValidationService } from '../../src/modules/iam/authentication/services/session-validation.service';
import { JwtStrategy } from '../../src/modules/iam/authentication/strategies/jwt.strategy';

@Controller({ path: 'session-boundary-test', version: '1' })
@UseGuards(JwtAuthGuard)
class ProtectedSessionProbe {
  @Get()
  read() {
    return { ok: true };
  }
}

describe('optional session discovery with the real JWT boundary', () => {
  let app: INestApplication;
  const secret = randomBytes(48).toString('base64url');
  const jwt = new JwtService({
    secret,
    signOptions: { issuer: 'session-test', audience: 'session-client' },
  });
  const sessionValidation = { assertSessionActive: jest.fn() };
  const row = {
    id: 'session-user',
    email: 'session@example.test',
    phoneNumber: null,
    phoneVerifiedAt: null,
    firstName: 'Session',
    lastName: 'Test',
    status: 'ACTIVE',
    emailVerifiedAt: null,
    mfaEnabled: false,
  };
  const users = { findById: jest.fn(), listRoles: jest.fn() };
  const memberships = { findFirst: jest.fn() };

  beforeAll(async () => {
    const settings: Record<string, unknown> = {
      JWT_ACCESS_SECRET: secret,
      JWT_ISSUER: 'session-test',
      JWT_AUDIENCE: 'session-client',
      AUTH_COOKIE_PREFIX: 'hsm',
      COOKIE_SECURE: false,
      COOKIE_SAMESITE: 'lax',
    };
    const config = {
      get: (name: string) => settings[name],
      isProduction: false,
    } as unknown as AppConfigService;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt', session: false })],
      controllers: [AuthenticationController, ProtectedSessionProbe],
      providers: [
        { provide: AppConfigService, useValue: config },
        { provide: UserRepository, useValue: users },
        { provide: AuthenticationService, useValue: {} },
        { provide: RegistrationThrottleService, useValue: {} },
        { provide: SessionValidationService, useValue: sessionValidation },
        { provide: PrismaService, useValue: { client: { userRole: memberships } } },
        JwtStrategy,
        JwtAuthGuard,
        OptionalSessionAuthGuard,
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    app.use(privateApiCacheControl);
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new AllExceptionsFilter(config));
    await app.init();
  });
  beforeEach(() => {
    sessionValidation.assertSessionActive.mockReset().mockResolvedValue(undefined);
    users.findById.mockReset().mockResolvedValue(row);
    users.listRoles.mockReset().mockResolvedValue([{ role: { name: 'customer' } }]);
    memberships.findFirst.mockReset().mockResolvedValue(null);
  });
  afterAll(async () => {
    await app?.close();
  });

  const token = (expiresIn = 60, roles = ['customer']) =>
    jwt.sign({ sub: row.id, sid: 'session-1', jti: 'jwt-1', roles }, { expiresIn });

  it('returns explicit JSON null with private no-store for a visitor without credentials', async () => {
    const response = await request(app.getHttpServer()).get('/v1/auth/session');
    expect(response.status).toBe(200);
    expect(response.text).toBe('null');
    expect(response.body).toBeNull();
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(users.findById).not.toHaveBeenCalled();
    expect(sessionValidation.assertSessionActive).not.toHaveBeenCalled();
  });

  it('never promotes a CSRF cookie or another environment cookie into identity', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/auth/session')
      .set('Cookie', ['hsm_csrf=non-credential', `hsm_staging_at=${token()}`]);
    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
    expect(users.findById).not.toHaveBeenCalled();
  });

  it('returns the same authenticated identity as protected me after JWT and session validation', async () => {
    const credential = token();
    const session = await request(app.getHttpServer())
      .get('/v1/auth/session')
      .set('Cookie', `hsm_at=${credential}`);
    const me = await request(app.getHttpServer())
      .get('/v1/auth/me')
      .set('Cookie', `hsm_at=${credential}`);
    expect(session.status).toBe(200);
    expect(session.body).toEqual({ ...row, roles: ['customer'] });
    expect(session.body).toEqual(me.body);
    expect(sessionValidation.assertSessionActive).toHaveBeenCalledWith({
      userId: row.id,
      sessionId: 'session-1',
      jti: 'jwt-1',
    });
  });

  it.each(['/v1/auth/session', '/v1/session-boundary-test'])(
    'requires exp before a session lookup on %s',
    async (url) => {
      const credential = jwt.sign({
        sub: row.id,
        sid: 'session-1',
        jti: 'jwt-1',
        roles: ['customer'],
      });
      const response = await request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${credential}`);
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(sessionValidation.assertSessionActive).not.toHaveBeenCalled();
    },
  );

  it.each(['invalid', 'expired', 'empty', 'wrong-scheme'])(
    'refuses presented %s credentials rather than declaring a guest',
    async (kind) => {
      const call = request(app.getHttpServer()).get('/v1/auth/session');
      if (kind === 'expired') call.set('Authorization', `Bearer ${token(-10)}`);
      else if (kind === 'empty') call.set('Cookie', 'hsm_at=');
      else if (kind === 'wrong-scheme') call.set('Authorization', 'Basic invalid');
      else call.set('Cookie', 'hsm_at=malformed-token');
      const response = await call;
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(users.findById).not.toHaveBeenCalled();
    },
  );

  it('refuses a revoked session even when its JWT is otherwise valid', async () => {
    sessionValidation.assertSessionActive.mockRejectedValueOnce(
      new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' }),
    );
    const response = await request(app.getHttpServer())
      .get('/v1/auth/session')
      .set('Authorization', `Bearer ${token()}`);
    expect(response.status).toBe(401);
    expect(users.findById).not.toHaveBeenCalled();
  });

  it('keeps the existing me resource protected when no credentials are supplied', async () => {
    const response = await request(app.getHttpServer()).get('/v1/auth/me');
    expect(response.status).toBe(401);
    expect(users.findById).not.toHaveBeenCalled();
  });

  it('confines a valid technical-only session to explicitly scoped resources', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/session-boundary-test')
      .set('Authorization', `Bearer ${token(60, ['technical'])}`);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(sessionValidation.assertSessionActive).toHaveBeenCalledTimes(1);
    expect(memberships.findFirst).not.toHaveBeenCalled();
  });

  it('rechecks current admin membership for each ordinary request using the same dual-role JWT', async () => {
    const credential = token(60, ['admin', 'technical']);
    memberships.findFirst.mockResolvedValueOnce({ roleId: 'current-admin-role' });
    const allowed = await request(app.getHttpServer())
      .get('/v1/session-boundary-test')
      .set('Authorization', `Bearer ${credential}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual({ ok: true });

    const revoked = await request(app.getHttpServer())
      .get('/v1/session-boundary-test')
      .set('Authorization', `Bearer ${credential}`);
    expect(revoked.status).toBe(403);
    expect(revoked.body.error.code).toBe('FORBIDDEN');
    expect(sessionValidation.assertSessionActive).toHaveBeenCalledTimes(2);
    expect(memberships.findFirst).toHaveBeenCalledTimes(2);
    expect(memberships.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        userId: row.id,
        user: { deletedAt: null, status: 'ACTIVE', isActive: true },
        role: { name: 'admin', deletedAt: null },
      },
      select: { roleId: true },
    });
  });

  it('still returns fresh session identity after a dual-role token loses its admin membership', async () => {
    const credential = token(60, ['admin', 'technical']);
    users.listRoles.mockResolvedValue([{ role: { name: 'technical' } }]);
    for (const path of ['/v1/auth/session', '/v1/auth/me']) {
      const response = await request(app.getHttpServer())
        .get(path)
        .set('Cookie', `hsm_at=${credential}`);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ ...row, roles: ['technical'] });
    }
    expect(sessionValidation.assertSessionActive).toHaveBeenCalledTimes(2);
    expect(memberships.findFirst).not.toHaveBeenCalled();
  });
});
