// Route-level e2e for the /v1/auth surface. Boots a minimal Nest app with
// only the AuthenticationController; AuthenticationService, TokenService,
// and UserRepository are substituted with in-test fakes. This gives us a
// real HTTP layer (real cookie-parser, real ValidationPipe, real exception
// filter) without booting Prisma/Mongo/Redis.
//
// What these tests pin:
//  - hybrid transport: web response sets cookies; mobile response carries tokens in body
//  - cookie flags: HttpOnly, Secure, SameSite, Path on refresh
//  - CSRF double-submit on /refresh cookie flows
//  - ambiguous transport (cookie + bearer) → 400
//  - anti-enumeration: register/forgot-password/resend-verification return 202 generic
//  - /me requires auth
//  - exception filter: no stack traces leak on internal errors (prod path)
//  - validation failures are normalized through the existing filter

import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  Module,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';

import { AppConfigService } from '../../src/config/app-config.service';
import { AllExceptionsFilter } from '../../src/infrastructure/http/all-exceptions.filter';
import { UserRepository } from '../../src/infrastructure/persistence/iam/user.repository';
import { AuthenticationController } from '../../src/modules/iam/authentication/controllers/authentication.controller';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import {
  RegistrationThrottleService,
  RegistrationThrottledError,
} from '../../src/infrastructure/throttle/registration-throttle.service';
import { AuthenticationService } from '../../src/modules/iam/authentication/services/authentication.service';
import { TokenService } from '../../src/modules/iam/authentication/services/token.service';
import { currentLegalAcceptance } from '../support/legal-acceptance';
import { AppError } from '../../src/shared/errors/app-error';

jest.setTimeout(30_000);

function makeConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    FRONTEND_URL: 'http://localhost:5173',
    COOKIE_SECURE: false, // supertest runs over plain HTTP
    COOKIE_SAMESITE: 'lax',
    COOKIE_DOMAIN: undefined,
    JWT_ACCESS_TTL_SECONDS: 600,
    AUTH_ANTI_ENUM_DELAY_MS: 0,
    isProduction: false,
  };
  const merged = { ...values, ...overrides };
  return {
    get: (k: string) => merged[k],
    get isProduction() {
      return merged.isProduction === true;
    },
  } as unknown as AppConfigService;
}

// Controllable doubles. Each test sets its own behavior.
const authService = {
  register: jest.fn(),
  resendVerification: jest.fn(),
  verifyEmail: jest.fn(),
  login: jest.fn(),
  refresh: jest.fn(),
  logoutBrowser: jest.fn(),
  logout: jest.fn(),
  logoutAll: jest.fn(),
  forgotPassword: jest.fn(),
  resetPassword: jest.fn(),
  forgotPasswordOtp: jest.fn(),
  resetPasswordOtp: jest.fn(),
  // Added in the email-otp phase.
  verifyOtp: jest.fn(),
  resendOtp: jest.fn(),
};

const userRepo = { findById: jest.fn(), listRoles: jest.fn() };

// D-1 registration limiter double. Default behaviour is "within budget" so the
// pre-existing register assertions are unchanged; the dedicated D-1 suite
// (registration-throttle.*.spec.ts) exercises the real limiter, and the
// throttled-response test below makes this double reject.
const registrationThrottle = { assertWithinBudget: jest.fn() };

// Minimal JwtAuthGuard double: honors a test-controlled toggle.
let fakeAuthedUser: { id: string; sessionId: string; jti: string; roles: string[] } | null = null;
class FakeJwtAuthGuard {
  canActivate(ctx: ExecutionContext): boolean {
    if (!fakeAuthedUser) {
      // Throw the same normalized 401 the real guard emits.
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    }
    const req = ctx.switchToHttp().getRequest();
    req.user = fakeAuthedUser;
    return true;
  }
}

async function bootApp(configOverrides: Record<string, unknown> = {}): Promise<INestApplication> {
  const config = makeConfig(configOverrides);

  @Module({
    controllers: [AuthenticationController],
    providers: [
      { provide: AuthenticationService, useValue: authService },
      { provide: TokenService, useValue: {} },
      { provide: UserRepository, useValue: userRepo },
      { provide: RegistrationThrottleService, useValue: registrationThrottle },
      { provide: AppConfigService, useValue: config },
      { provide: JwtAuthGuard, useClass: FakeJwtAuthGuard },
      { provide: APP_FILTER, useFactory: () => new AllExceptionsFilter(config) },
    ],
  })
  class TestModule {}

  const moduleRef = await Test.createTestingModule({ imports: [TestModule] })
    .overrideGuard(JwtAuthGuard)
    .useClass(FakeJwtAuthGuard)
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.use(cookieParser());
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  return app;
}

function issuedSession(overrides: Record<string, unknown> = {}) {
  return {
    user: { id: 'u-1' },
    roles: ['customer'],
    issued: {
      session: { id: 'sess-1' },
      access: { token: 'signed.jwt.token', jti: 'j-1', ttlSeconds: 600, expiresAt: new Date() },
      refresh: {
        raw: 'refresh-raw-value',
        hash: 'h',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    },
    ...overrides,
  };
}

describe('Authentication controller (e2e)', () => {
  let app: INestApplication;

  beforeEach(() => {
    Object.values(authService).forEach((m) => (m as jest.Mock).mockReset());
    userRepo.findById.mockReset();
    userRepo.listRoles.mockReset();
    fakeAuthedUser = null;
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  // --- Registration -------------------------------------------------------
  describe('POST /v1/auth/register', () => {
    const issuedChallenge = (overrides: Record<string, unknown> = {}) => ({
      challengeId: 'chal-reg-xyz',
      expiresInSeconds: 300,
      codeLength: 6,
      ...overrides,
    });

    it('returns 202 with an opaque OTP challenge envelope (no user id leaked)', async () => {
      app = await bootApp();
      authService.register.mockResolvedValueOnce(issuedChallenge());
      const res = await request(app.getHttpServer()).post('/v1/auth/register').send({
        legalAcceptance: currentLegalAcceptance(),
        email: 'ada@example.com',
        password: 'strong-password',
        firstName: 'Ada',
        lastName: 'Lovelace',
      });
      expect(res.status).toBe(202);
      expect(res.body).toEqual({
        otpRequired: true,
        challengeId: 'chal-reg-xyz',
        expiresInSeconds: 300,
        codeLength: 6,
      });
      // No session cookies issued by register.
      const setCookie = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(setCookie.join('\n')).not.toMatch(/hsm_at|hsm_rt|hsm_csrf/);
    });

    it('returns 400 via ValidationPipe when payload is invalid', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer()).post('/v1/auth/register').send({
        legalAcceptance: currentLegalAcceptance(),
        email: 'not-an-email',
        password: 'short',
        firstName: '',
        lastName: '',
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(authService.register).not.toHaveBeenCalled();
    });

    // Auth security audit: the register surface accepts only email +
    // password + firstName + lastName. Every other field — and especially
    // anything that could grant a privileged role — must be rejected by
    // the global ValidationPipe before the service is called. Pinning each
    // vector individually means a future DTO change that accidentally
    // whitelists one of them will fail loudly here.
    it.each([
      { isAdmin: true },
      { admin: true },
      { role: 'admin' },
      { roles: ['admin'] },
      { roleName: 'admin' },
      { status: 'ACTIVE' },
      { providerProfile: { status: 'ACTIVE' } },
      { permissions: ['user:write:any'] },
      { userId: 'someone-else' },
      { id: 'someone-else' },
    ])('rejects forbidden field on register: %p', async (extra) => {
      app = await bootApp();
      authService.register.mockResolvedValue({
        challengeId: 'chal-reg-xyz',
        expiresInSeconds: 300,
        codeLength: 6,
      });
      const res = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          legalAcceptance: currentLegalAcceptance(),
          email: 'ada@example.com',
          password: 'strong-password',
          firstName: 'Ada',
          lastName: 'Lovelace',
          ...extra,
        });
      expect(res.status).toBe(400);
      expect(res.body?.error?.code).toBe('VALIDATION_ERROR');
      // The service is never called — the rejection happens at the pipe
      // layer, so a bad payload cannot create even a partial user.
      expect(authService.register).not.toHaveBeenCalled();
    });

    it('rejects passwords below the policy minimum (12 chars), accepts at the boundary', async () => {
      app = await bootApp();
      authService.register.mockResolvedValue({
        challengeId: 'chal-reg-xyz',
        expiresInSeconds: 300,
        codeLength: 6,
      });
      // 11 characters → policy violation (DTO @Length(12, 128))
      const tooShort = await request(app.getHttpServer()).post('/v1/auth/register').send({
        legalAcceptance: currentLegalAcceptance(),
        email: 'ada@example.com',
        password: 'short-pass1',
        firstName: 'Ada',
        lastName: 'X',
      });
      expect(tooShort.status).toBe(400);
      expect(tooShort.body.error.code).toBe('VALIDATION_ERROR');
      expect(authService.register).not.toHaveBeenCalled();

      // 12 characters → accepted
      const atBoundary = await request(app.getHttpServer()).post('/v1/auth/register').send({
        legalAcceptance: currentLegalAcceptance(),
        email: 'ada@example.com',
        password: 'twelve-chars',
        firstName: 'Ada',
        lastName: 'X',
      });
      expect(atBoundary.status).toBe(202);
    });

    it('returns 400 on a malformed JSON body without leaking parser internals', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"email": "ada@example.com", "password":'); // truncated JSON
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(JSON.stringify(res.body)).not.toMatch(/at JSON\.parse|node_modules|body-parser/);
      expect(authService.register).not.toHaveBeenCalled();
    });

    // D-1 — over-budget submissions must be rejected at the wire with a
    // stable envelope and an actionable Retry-After, and must never reach the
    // service (so they cost nothing and cannot be used to probe for accounts).
    it('returns a stable 429 + Retry-After when the registration budget is exhausted', async () => {
      app = await bootApp();
      registrationThrottle.assertWithinBudget.mockRejectedValueOnce(
        new RegistrationThrottledError(1800),
      );

      const res = await request(app.getHttpServer()).post('/v1/auth/register').send({
        legalAcceptance: currentLegalAcceptance(),
        email: 'ada@example.com',
        password: 'Str0ng!Passw0rd',
        firstName: 'Ada',
        lastName: 'Lovelace',
      });

      expect(res.status).toBe(429);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('RATE_LIMITED');
      // Retry-After must be a positive integer number of seconds — a client
      // that reads 0 retries immediately and hammers the endpoint.
      expect(res.headers['retry-after']).toBe('1800');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      // No framework artefact ("ThrottlerException") on the wire.
      expect(JSON.stringify(res.body)).not.toMatch(/ThrottlerException|node_modules/);
      expect(authService.register).not.toHaveBeenCalled();
    });

    // Anti-enumeration: the limiter charges its buckets before the service
    // knows whether the address exists, so a known and an unknown address are
    // rejected identically once the budget is gone.
    it('throttles a known and an unknown email indistinguishably', async () => {
      app = await bootApp();
      const send = (email: string) =>
        request(app.getHttpServer()).post('/v1/auth/register').send({
          legalAcceptance: currentLegalAcceptance(),
          email,
          password: 'Str0ng!Passw0rd',
          firstName: 'Ada',
          lastName: 'Lovelace',
        });

      registrationThrottle.assertWithinBudget.mockRejectedValue(
        new RegistrationThrottledError(1800),
      );
      const known = await send('existing@example.com');
      const unknown = await send('nobody@example.com');

      expect(known.status).toBe(unknown.status);
      expect(known.body.error.code).toBe(unknown.body.error.code);
      expect(known.headers['retry-after']).toBe(unknown.headers['retry-after']);
    });
  });

  // --- Login: OTP challenge (no session yet) ----------------------------
  // Behavior changed in the email-otp phase: /login no longer issues a
  // session on success. It returns an OTP challenge and sets NO cookies
  // regardless of client kind. Session cookies/tokens are issued ONLY by
  // /verify-otp after the user proves possession of the emailed code.
  describe('POST /v1/auth/login — OTP challenge', () => {
    const issuedChallenge = (overrides: Record<string, unknown> = {}) => ({
      challengeId: 'chal-abc',
      expiresInSeconds: 300,
      codeLength: 6,
      ...overrides,
    });

    it.each([
      ['en-US;q=0.4, ar-SY;q=0.9', 'ar'],
      ['en-GB, ar;q=0', 'en'],
      ['sv, *;q=0.5', undefined],
    ])('selects a supported app language from %s for the challenge', async (language, locale) => {
      app = await bootApp();
      authService.login.mockResolvedValueOnce(issuedChallenge());
      await request(app.getHttpServer())
        .post('/v1/auth/login')
        .set('Accept-Language', language!)
        .send({ email: 'ada@example.com', password: 'pw' })
        .expect(200);
      expect(authService.login.mock.calls[0][1].locale).toBe(locale);
    });

    it('WEB client: returns { otpRequired, challengeId, ... } and sets NO auth cookies', async () => {
      app = await bootApp();
      authService.login.mockResolvedValueOnce(issuedChallenge());
      const res = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .set('X-Client-Kind', 'web')
        .send({ email: 'ada@example.com', password: 'pw' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        otpRequired: true,
        challengeId: 'chal-abc',
        expiresInSeconds: 300,
        codeLength: 6,
      });
      const setCookie = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(setCookie.join('\n')).not.toMatch(/hsm_at|hsm_rt|hsm_csrf/);
    });

    it('MOBILE client: identical response shape, no cookies, no tokens leaked yet', async () => {
      app = await bootApp();
      authService.login.mockResolvedValueOnce(issuedChallenge());
      const res = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .set('X-Client-Kind', 'mobile')
        .send({ email: 'ada@example.com', password: 'pw' });

      expect(res.status).toBe(200);
      expect(res.body.otpRequired).toBe(true);
      expect(res.body.challengeId).toBe('chal-abc');
      expect(res.body.tokens).toBeUndefined();
      const setCookie = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(setCookie.join('\n')).not.toMatch(/hsm_at|hsm_rt|hsm_csrf/);
    });

    it('accepts phone-only WhatsApp input and does not issue cookies or tokens', async () => {
      app = await bootApp();
      authService.login.mockResolvedValueOnce(
        issuedChallenge({ challengeId: `wa_login_${'a'.repeat(32)}`, channel: 'whatsapp' }),
      );
      const res = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ phoneNumber: '+966501234567' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ otpRequired: true, channel: 'whatsapp' });
      expect(res.body.tokens).toBeUndefined();
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(authService.login).toHaveBeenCalledWith(
        expect.objectContaining({ phoneNumber: '+966501234567' }),
        expect.any(Object),
      );
      expect(authService.login.mock.calls[0]![0].password).toBeUndefined();
    });

    it('still rejects an email login missing its password before the service', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'ada@example.com' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(authService.login).not.toHaveBeenCalled();
    });
  });

  // --- Verify OTP: THIS is where sessions are now issued -----------------
  describe('POST /v1/auth/verify-otp', () => {
    it('WEB client: sets hsm_at, hsm_rt, hsm_csrf cookies with correct flags; body contains NO tokens', async () => {
      app = await bootApp();
      authService.verifyOtp.mockResolvedValueOnce(issuedSession());
      const res = await request(app.getHttpServer())
        .post('/v1/auth/verify-otp')
        .set('X-Client-Kind', 'web')
        .send({ challengeId: 'chal-16-plus-chars', code: '123456' });

      expect(res.status).toBe(200);
      expect(res.body.tokens).toBeNull();
      expect(res.body.userId).toBe('u-1');
      expect(res.body.roles).toEqual(['customer']);

      const setCookie = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      const joined = setCookie.join('\n');
      expect(joined).toMatch(/hsm_at=.*HttpOnly/i);
      expect(joined).toMatch(/hsm_at=.*SameSite=Lax/i);
      expect(joined).toMatch(/hsm_rt=.*HttpOnly/i);
      expect(joined).toMatch(/hsm_rt=.*Path=\/v1\/auth\/refresh/i);
      expect(joined).toMatch(/hsm_rt=.*SameSite=Strict/i);
      expect(joined).toMatch(/hsm_csrf=/);
      expect(joined).not.toMatch(/hsm_csrf=.*HttpOnly/i);
      expect(joined).toMatch(/hsm_csrf=.*SameSite=Strict/i);
      const maxAge = (name: string) => {
        const cookie = setCookie.find((value) => value.startsWith(`${name}=`));
        return Number(cookie?.match(/Max-Age=(\d+)/i)?.[1]);
      };
      // The browser must retain CSRF after the access token expires so an
      // in-progress request draft can refresh rather than forcing sign-in.
      expect(maxAge('hsm_csrf')).toBeGreaterThan(maxAge('hsm_at'));
      expect(Number(res.headers['x-access-ttl-seconds'])).toBe(maxAge('hsm_at'));
      expect(Math.abs(maxAge('hsm_csrf') - maxAge('hsm_rt'))).toBeLessThanOrEqual(1);
    });

    it('MOBILE client: returns tokens in body and sets NO auth cookies', async () => {
      app = await bootApp();
      authService.verifyOtp.mockResolvedValueOnce(issuedSession());
      const res = await request(app.getHttpServer())
        .post('/v1/auth/verify-otp')
        .set('X-Client-Kind', 'mobile')
        .send({ challengeId: 'chal-16-plus-chars', code: '123456' });

      expect(res.status).toBe(200);
      expect(res.body.tokens).toEqual({
        accessToken: 'signed.jwt.token',
        refreshToken: 'refresh-raw-value',
        expiresIn: 600,
      });
      const setCookie = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(setCookie.join('\n')).not.toMatch(/hsm_at|hsm_rt|hsm_csrf/);
    });

    it('rejects malformed codes before calling the service (ValidationPipe)', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post('/v1/auth/verify-otp')
        .send({ challengeId: 'chal-16-plus-chars', code: 'abcde6' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(authService.verifyOtp).not.toHaveBeenCalled();
    });
  });

  describe.each(['wa_login_', 'wa_reset_'])('anonymous WhatsApp %s response boundary', (prefix) => {
    const challengeId = `${prefix}${'a'.repeat(32)}`;

    it.each(['AUTH_OTP_INVALID', 'AUTH_OTP_EXPIRED', 'AUTH_OTP_LOCKED'])(
      'normalizes marked verification %s to the same 400 without session cookies',
      async (code) => {
        app = await bootApp();
        authService.verifyOtp.mockRejectedValueOnce(
          code === 'AUTH_OTP_LOCKED'
            ? new ForbiddenException({ code })
            : new BadRequestException({ code }),
        );
        const res = await request(app.getHttpServer())
          .post('/v1/auth/verify-otp')
          .send({ challengeId, code: '123456' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('AUTH_OTP_INVALID');
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(res.body.tokens).toBeUndefined();
      },
    );

    it.each(['AUTH_OTP_INVALID', 'AUTH_OTP_EXPIRED', 'AUTH_OTP_LOCKED'])(
      'normalizes reset %s without revealing challenge state or creating session cookies',
      async (code) => {
        app = await bootApp();
        authService.resetPasswordOtp.mockRejectedValueOnce(
          code === 'AUTH_OTP_LOCKED'
            ? new ForbiddenException({ code })
            : new BadRequestException({ code }),
        );
        const res = await request(app.getHttpServer())
          .post('/v1/auth/reset-password-otp')
          .send({ challengeId, code: '123456', newPassword: 'New-valid-passphrase-2026!' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('AUTH_OTP_INVALID');
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(authService.resetPasswordOtp).toHaveBeenCalledWith(
          challengeId,
          '123456',
          'New-valid-passphrase-2026!',
          expect.any(Object),
        );
      },
    );

    it.each([
      'AUTH_OTP_INVALID',
      'AUTH_OTP_EXPIRED',
      'AUTH_OTP_LOCKED',
      'AUTH_OTP_RESEND_EXCEEDED',
      'RATE_LIMITED',
      'DEPENDENCY_UNAVAILABLE',
    ])('acknowledges marked resend %s neutrally while the service rejects it', async (code) => {
      app = await bootApp();
      authService.resendOtp.mockRejectedValueOnce(
        code === 'RATE_LIMITED' || code === 'DEPENDENCY_UNAVAILABLE'
          ? new AppError(code, 'Synthetic delivery rejection', 429)
          : new BadRequestException({ code }),
      );
      const res = await request(app.getHttpServer())
        .post('/v1/auth/resend-otp')
        .send({ challengeId });
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ success: true, expiresInSeconds: 300 });
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(authService.resendOtp).toHaveBeenCalledTimes(1);
    });

    it('acknowledges a live marked resend with the same envelope as a neutral rejection', async () => {
      app = await bootApp();
      authService.resendOtp.mockResolvedValueOnce({ expiresInSeconds: 300 });
      const res = await request(app.getHttpServer())
        .post('/v1/auth/resend-otp')
        .send({ challengeId });
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ success: true, expiresInSeconds: 300 });
    });

    it.each(['verify', 'resend'] as const)(
      'preserves the existing unmarked %s error contract for email and contact enrollment',
      async (method) => {
        app = await bootApp();
        const service = method === 'verify' ? authService.verifyOtp : authService.resendOtp;
        service.mockRejectedValueOnce(new ForbiddenException({ code: 'AUTH_OTP_LOCKED' }));
        const res = await request(app.getHttpServer())
          .post(`/v1/auth/${method}-otp`)
          .send({
            challengeId: 'original-challenge-1234',
            ...(method === 'verify' ? { code: '123456' } : {}),
          });
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('AUTH_OTP_LOCKED');
        expect(res.headers['set-cookie']).toBeUndefined();
      },
    );

    it('never strips a forged phone marker to authenticate an existing email challenge', async () => {
      app = await bootApp();
      const emailChallenge = 'b'.repeat(32);
      authService.verifyOtp.mockImplementation(async (id: string) => {
        if (id === emailChallenge) return issuedSession();
        throw new BadRequestException({ code: 'AUTH_OTP_INVALID' });
      });
      const forged = `${prefix}${emailChallenge}`;
      const res = await request(app.getHttpServer())
        .post('/v1/auth/verify-otp')
        .send({ challengeId: forged, code: '123456' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('AUTH_OTP_INVALID');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(authService.verifyOtp).toHaveBeenCalledWith(forged, '123456', expect.any(Object));
    });

    it.each(['verify', 'resend', 'reset-password'] as const)(
      'does not turn unexpected marked %s failures into a successful operation',
      async (method) => {
        app = await bootApp();
        const service =
          method === 'verify'
            ? authService.verifyOtp
            : method === 'resend'
              ? authService.resendOtp
              : authService.resetPasswordOtp;
        service.mockRejectedValueOnce(new Error('Synthetic database failure'));
        const res = await request(app.getHttpServer())
          .post(`/v1/auth/${method}-otp`)
          .send({
            challengeId,
            ...(method !== 'resend' ? { code: '123456' } : {}),
            ...(method === 'reset-password' ? { newPassword: 'New-valid-passphrase-2026!' } : {}),
          });
        expect(res.status).toBe(500);
        expect(res.headers['set-cookie']).toBeUndefined();
      },
    );
  });

  describe('staging cookie namespace', () => {
    it('issues namespaced cookies and preserves their security flags', async () => {
      app = await bootApp({ AUTH_COOKIE_PREFIX: 'hsm_staging' });
      authService.verifyOtp.mockResolvedValueOnce(issuedSession());
      const res = await request(app.getHttpServer())
        .post('/v1/auth/verify-otp')
        .set('X-Client-Kind', 'web')
        .send({ challengeId: 'chal-16-plus-chars', code: '123456' });
      expect(res.status).toBe(200);
      const cookies = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(cookies.map((cookie) => cookie.split('=')[0])).toEqual([
        'hsm_staging_at',
        'hsm_staging_rt',
        'hsm_staging_csrf',
      ]);
      expect(cookies[0]).toMatch(/HttpOnly/);
      expect(cookies[1]).toMatch(/Path=\/v1\/auth\/refresh/);
      expect(cookies[1]).toMatch(/SameSite=Strict/);
      expect(cookies[2]).not.toMatch(/HttpOnly/);
    });

    it('refreshes only the staging session when both environments send cookies', async () => {
      app = await bootApp({ AUTH_COOKIE_PREFIX: 'hsm_staging' });
      const issued = issuedSession();
      authService.refresh.mockResolvedValueOnce({
        issued: issued.issued,
        roles: issued.roles,
        userId: issued.user.id,
      });
      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('Cookie', [
          'hsm_rt=production-refresh',
          'hsm_csrf=production-csrf',
          'hsm_staging_rt=staging-refresh',
          'hsm_staging_csrf=staging-csrf',
        ])
        .set('X-CSRF-Token', 'staging-csrf');
      expect(res.status).toBe(200);
      expect(authService.refresh).toHaveBeenCalledWith(
        expect.objectContaining({ refreshTokenRaw: 'staging-refresh' }),
      );
      const cookies = (res.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(cookies.every((cookie) => cookie.startsWith('hsm_staging_'))).toBe(true);
    });

    it('does not fall back to production refresh or CSRF cookies', async () => {
      app = await bootApp({ AUTH_COOKIE_PREFIX: 'hsm_staging' });
      const missing = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('Cookie', ['hsm_rt=production-refresh', 'hsm_csrf=production-csrf'])
        .set('X-CSRF-Token', 'production-csrf');
      expect(missing.status).toBe(401);
      const mismatch = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('Cookie', ['hsm_staging_rt=staging-refresh', 'hsm_csrf=production-csrf'])
        .set('X-CSRF-Token', 'production-csrf');
      expect(mismatch.status).toBe(400);
      expect(mismatch.body.error.code).toBe('AUTH_CSRF_FAILED');
      expect(authService.refresh).not.toHaveBeenCalled();
    });
  });

  // --- Refresh: cookie XOR header, CSRF ----------------------------------
  describe('POST /v1/auth/refresh', () => {
    it('rejects when BOTH cookie and Authorization-style refresh header are present (ambiguous transport)', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('Cookie', ['hsm_rt=from-cookie', 'hsm_csrf=abc'])
        .set('X-CSRF-Token', 'abc')
        .set('X-Refresh-Token', 'from-header');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('AUTH_AMBIGUOUS_TRANSPORT');
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it('web cookie flow: requires X-CSRF-Token to match hsm_csrf cookie', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('Cookie', ['hsm_rt=the-refresh', 'hsm_csrf=secret'])
        .set('X-CSRF-Token', 'wrong');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('AUTH_CSRF_FAILED');
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'ends optional web discovery without issuing credentials when the refresh is unavailable (present: %s)',
      async (present) => {
        app = await bootApp();
        const cookies = ['hsm_csrf=marker'];
        if (present) {
          cookies.push('hsm_rt=revoked');
          authService.refresh.mockRejectedValueOnce(
            new UnauthorizedException({ code: 'AUTH_REFRESH_INVALID' }),
          );
        }
        const res = await request(app.getHttpServer())
          .post('/v1/auth/refresh')
          .set('Cookie', cookies)
          .set('X-CSRF-Token', 'marker')
          .send({ intent: 'restore-session' });
        expect(res.status).toBe(204);
        expect(res.text).toBe('');
        expect(authService.refresh).toHaveBeenCalledTimes(present ? 1 : 0);
        const cleared = res.headers['set-cookie'] as unknown as string[];
        expect(cleared).toHaveLength(3);
        expect(cleared.every((cookie) => /^hsm_(at|rt|csrf)=;/.test(cookie))).toBe(true);
      },
    );

    it('checks CSRF before changing stale cookies and never hides an unavailable service', async () => {
      app = await bootApp();
      const bootstrap = () =>
        request(app.getHttpServer())
          .post('/v1/auth/refresh')
          .set('Cookie', ['hsm_csrf=marker', 'hsm_rt=the-refresh'])
          .send({ intent: 'restore-session' });
      const mismatch = await bootstrap().set('X-CSRF-Token', 'wrong');
      expect(mismatch.status).toBe(400);
      expect(mismatch.headers['set-cookie']).toBeUndefined();
      expect(authService.refresh).not.toHaveBeenCalled();

      authService.refresh.mockRejectedValueOnce(
        new AppError('DEPENDENCY_UNAVAILABLE', 'Unavailable', 503),
      );
      const failed = await bootstrap().set('X-CSRF-Token', 'marker');
      expect(failed.status).toBe(503);
      expect(failed.headers['set-cookie']).toBeUndefined();
    });

    it.each(['hsm_at=present', 'hsm_at='])(
      'keeps strict refresh for an explicitly presented access cookie (%s)',
      async (cookie) => {
        app = await bootApp();
        const res = await request(app.getHttpServer())
          .post('/v1/auth/refresh')
          .set('Cookie', [cookie, 'hsm_csrf=marker'])
          .set('X-CSRF-Token', 'marker')
          .send({ intent: 'restore-session' });
        expect(res.status).toBe(401);
        expect(res.headers['set-cookie']).toBeUndefined();
      },
    );

    it('web cookie flow: proceeds when CSRF header matches cookie, re-sets cookies', async () => {
      app = await bootApp();
      authService.refresh.mockResolvedValueOnce({
        issued: {
          session: { id: 'new-sess' },
          access: { token: 'new.jwt', jti: 'j2', ttlSeconds: 600, expiresAt: new Date() },
          refresh: { raw: 'new-refresh', hash: 'h', expiresAt: new Date(Date.now() + 60_000) },
        },
        roles: ['customer'],
        userId: 'u-1',
      });
      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('X-Client-Kind', 'web')
        .set('Cookie', ['hsm_rt=the-refresh', 'hsm_csrf=secret'])
        .set('X-CSRF-Token', 'secret');
      expect(res.status).toBe(200);
      expect(res.body.tokens).toBeNull();
      expect(authService.refresh).toHaveBeenCalledWith(
        expect.objectContaining({ refreshTokenRaw: 'the-refresh' }),
      );
    });

    it('mobile header flow: no CSRF required; returns tokens in body', async () => {
      app = await bootApp();
      authService.refresh.mockResolvedValueOnce({
        issued: {
          session: { id: 'new-sess' },
          access: { token: 'new.jwt', jti: 'j2', ttlSeconds: 600, expiresAt: new Date() },
          refresh: { raw: 'new-refresh', hash: 'h', expiresAt: new Date(Date.now() + 60_000) },
        },
        roles: ['customer'],
        userId: 'u-1',
      });
      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('X-Client-Kind', 'mobile')
        .set('X-Refresh-Token', 'mobile-refresh');
      expect(res.status).toBe(200);
      expect(res.body.tokens.refreshToken).toBe('new-refresh');
    });

    it('rejects when no refresh token is presented at all', async () => {
      app = await bootApp();
      const res = await request(app.getHttpServer()).post('/v1/auth/refresh');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTH_REFRESH_INVALID');
    });

    it('normalizes a service UnauthorizedException (e.g., replay) into AUTH_REFRESH_INVALID', async () => {
      app = await bootApp();
      authService.refresh.mockRejectedValueOnce(
        new UnauthorizedException({ code: 'AUTH_REFRESH_INVALID' }),
      );
      const res = await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .set('X-Client-Kind', 'mobile')
        .set('X-Refresh-Token', 'bad');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTH_REFRESH_INVALID');
    });
  });

  describe('POST /v1/auth/refresh/logout', () => {
    const path = '/v1/auth/refresh/logout';

    it('receives the path-scoped cookies and makes a second logout a read-only no-op', async () => {
      app = await bootApp();
      const browser = request.agent(app.getHttpServer());
      authService.verifyOtp.mockResolvedValueOnce(issuedSession());
      const login = await browser
        .post('/v1/auth/verify-otp')
        .send({ challengeId: 'chal-16-plus-chars', code: '123456' })
        .expect(200);
      const cookies = login.headers['set-cookie'] as unknown as string[];
      const csrf = cookies
        .find((cookie) => cookie.startsWith('hsm_csrf='))
        ?.split(';')[0]
        .split('=')[1];
      if (!csrf) throw new Error('Missing CSRF cookie after OTP verification');
      const res = await browser.post(path).set('X-CSRF-Token', csrf).expect(204);
      expect(res.text).toBe('');
      expect(authService.logoutBrowser).toHaveBeenCalledWith(
        { access: 'signed.jwt.token', refresh: 'refresh-raw-value' },
        expect.objectContaining({ device: expect.objectContaining({ clientKind: 'WEB' }) }),
      );
      expect(authService.refresh).not.toHaveBeenCalled();
      const again = await browser.post(path).expect(204);
      expect(again.headers['set-cookie']).toBeUndefined();
      expect(authService.logoutBrowser).toHaveBeenCalledTimes(1);
    });

    it.each([
      { cookie: 'hsm_rt=refresh', access: null, refresh: 'refresh' },
      { cookie: 'hsm_at=access', access: 'access', refresh: null },
      { cookie: 'unrelated=value', access: null, refresh: null },
    ])('accepts $cookie with a matching CSRF token', async ({ cookie, access, refresh }) => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post(path)
        .set('Cookie', [cookie, 'hsm_csrf=marker'])
        .set('X-CSRF-Token', 'marker')
        .expect(204);
      expect(authService.logoutBrowser).toHaveBeenCalledWith(
        { access, refresh },
        expect.any(Object),
      );
      const cleared = res.headers['set-cookie'] as unknown as string[];
      expect(cleared).toHaveLength(3);
      expect(cleared.every((value) => /^hsm_(at|rt|csrf)=;/.test(value))).toBe(true);
    });

    it('reads and clears only the configured cookie namespace', async () => {
      app = await bootApp({ AUTH_COOKIE_PREFIX: 'hsm_staging' });
      const res = await request(app.getHttpServer())
        .post(path)
        .set('Cookie', [
          'hsm_at=production-access',
          'hsm_rt=production-refresh',
          'hsm_csrf=production-csrf',
          'hsm_staging_rt=staging-refresh',
          'hsm_staging_csrf=staging-csrf',
        ])
        .set('X-CSRF-Token', 'staging-csrf')
        .expect(204);
      expect(authService.logoutBrowser).toHaveBeenCalledWith(
        { access: null, refresh: 'staging-refresh' },
        expect.any(Object),
      );
      const cleared = res.headers['set-cookie'] as unknown as string[];
      expect(cleared.map((value) => value.split('=')[0])).toEqual([
        'hsm_staging_at',
        'hsm_staging_rt',
        'hsm_staging_csrf',
      ]);
    });

    it.each(['hsm_rt=refresh', 'hsm_at=access', 'hsm_csrf=marker', 'hsm_rt='])(
      'requires CSRF proof before acting on %s',
      async (cookie) => {
        app = await bootApp();
        const res = await request(app.getHttpServer())
          .post(path)
          .set('Cookie', cookie)
          .set('X-CSRF-Token', 'wrong')
          .expect(400);
        expect(res.body.error.code).toBe('AUTH_CSRF_FAILED');
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(authService.logoutBrowser).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['X-Client-Kind', 'mobile'],
      ['Authorization', 'Bearer token'],
      ['X-Refresh-Token', 'token'],
    ])('rejects %s even with valid CSRF proof', async (header, value) => {
      app = await bootApp();
      const res = await request(app.getHttpServer())
        .post(path)
        .set('Cookie', ['hsm_rt=refresh', 'hsm_csrf=marker'])
        .set('X-CSRF-Token', 'marker')
        .set(header, value)
        .expect(400);
      expect(res.body.error.code).toBe('AUTH_AMBIGUOUS_TRANSPORT');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(authService.logoutBrowser).not.toHaveBeenCalled();
    });

    it('preserves cookies for a retry when revocation fails', async () => {
      app = await bootApp();
      authService.logoutBrowser.mockRejectedValueOnce(
        new AppError('DEPENDENCY_UNAVAILABLE', 'Unavailable', 503),
      );
      const res = await request(app.getHttpServer())
        .post(path)
        .set('Cookie', ['hsm_rt=refresh', 'hsm_csrf=marker'])
        .set('X-CSRF-Token', 'marker')
        .expect(503);
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('keeps GET disabled and the original POST endpoints authenticated', async () => {
      app = await bootApp();
      const api = request(app.getHttpServer());
      await api.get(path).expect(404);
      for (const route of ['/v1/auth/logout', '/v1/auth/logout-all']) {
        await api.get(route).expect(404);
        await api.post(route).expect(401);
      }
      expect(authService.logoutBrowser).not.toHaveBeenCalled();
      expect(authService.logout).not.toHaveBeenCalled();
      expect(authService.logoutAll).not.toHaveBeenCalled();
    });
  });

  // --- Anti-enumeration ---------------------------------------------------
  describe('anti-enumeration', () => {
    it('resend-verification always returns 202 with {success:true}, regardless of email existence', async () => {
      app = await bootApp();
      authService.resendVerification.mockResolvedValueOnce(undefined);
      const a = await request(app.getHttpServer())
        .post('/v1/auth/resend-verification')
        .send({ email: 'real@example.com' });
      expect(a.status).toBe(202);
      expect(a.body).toEqual({ success: true });

      authService.resendVerification.mockResolvedValueOnce(undefined);
      const b = await request(app.getHttpServer())
        .post('/v1/auth/resend-verification')
        .send({ email: 'nobody@example.com' });
      expect(b.status).toBe(202);
      expect(b.body).toEqual(a.body);
    });

    it('forgot-password always returns 202 with {success:true}, even for unknown emails', async () => {
      app = await bootApp();
      authService.forgotPassword.mockResolvedValue(undefined);
      const res = await request(app.getHttpServer())
        .post('/v1/auth/forgot-password')
        .send({ email: 'nobody@example.com' });
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ success: true });
    });
  });

  // --- /me + logout -------------------------------------------------------
  describe('authenticated endpoints', () => {
    it('GET /v1/auth/me → 401 when no token (normalized error, no stack)', async () => {
      app = await bootApp();
      fakeAuthedUser = null;
      const res = await request(app.getHttpServer()).get('/v1/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(JSON.stringify(res.body)).not.toMatch(/stack|at Function|at Object/);
    });

    it.each([
      {
        identity: 'email',
        email: 'ada@example.com',
        emailVerifiedAt: new Date('2024-01-01T00:00:00Z'),
        phoneNumber: null,
        phoneVerifiedAt: null,
      },
      {
        identity: 'WhatsApp',
        email: null,
        emailVerifiedAt: null,
        phoneNumber: '+966501234567',
        phoneVerifiedAt: new Date('2026-11-18T00:00:00Z'),
      },
    ])('GET /v1/auth/me → 200 with safe shape for $identity identity', async (contact) => {
      app = await bootApp();
      fakeAuthedUser = { id: 'u-1', sessionId: 'sess-1', jti: 'j', roles: ['customer'] };
      userRepo.findById.mockResolvedValueOnce({
        id: 'u-1',
        email: contact.email,
        phoneNumber: contact.phoneNumber,
        passwordHash: '$argon2id$leaky',
        firstName: 'Ada',
        lastName: 'Lovelace',
        status: 'ACTIVE',
        emailVerifiedAt: contact.emailVerifiedAt,
        phoneVerifiedAt: contact.phoneVerifiedAt,
        mfaEnabled: false,
        mfaSecret: Buffer.from('secret-must-not-leak'),
      });
      userRepo.listRoles.mockResolvedValueOnce([{ role: { name: 'customer' } }]);

      const res = await request(app.getHttpServer()).get('/v1/auth/me');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: 'u-1',
        email: contact.email,
        phoneNumber: contact.phoneNumber,
        firstName: 'Ada',
        lastName: 'Lovelace',
        status: 'ACTIVE',
        emailVerifiedAt: contact.emailVerifiedAt?.toISOString() ?? null,
        phoneVerifiedAt: contact.phoneVerifiedAt?.toISOString() ?? null,
        mfaEnabled: false,
        roles: ['customer'],
      });
      expect(JSON.stringify(res.body)).not.toContain('argon2');
      expect(JSON.stringify(res.body)).not.toContain('secret-must-not-leak');
    });

    it('POST /v1/auth/logout clears auth cookies', async () => {
      app = await bootApp();
      fakeAuthedUser = { id: 'u-1', sessionId: 'sess-1', jti: 'j', roles: [] };
      authService.logout.mockResolvedValueOnce(undefined);
      const res = await request(app.getHttpServer()).post('/v1/auth/logout');
      expect(res.status).toBe(204);
      const setCookie = ((res.headers['set-cookie'] as unknown as string[]) ?? []).join('\n');
      // clearCookie emits cookies with Expires in the past / Max-Age=0
      expect(setCookie).toMatch(/hsm_at=;/);
      expect(setCookie).toMatch(/hsm_rt=;/);
      expect(setCookie).toMatch(/hsm_csrf=;/);
    });

    it('POST /v1/auth/logout-all revokes all sessions and clears cookies', async () => {
      app = await bootApp();
      fakeAuthedUser = { id: 'u-1', sessionId: 'sess-1', jti: 'j', roles: [] };
      authService.logoutAll.mockResolvedValueOnce(3);
      const res = await request(app.getHttpServer()).post('/v1/auth/logout-all');
      expect(res.status).toBe(204);
      expect(authService.logoutAll).toHaveBeenCalledWith('u-1', expect.anything());
    });
  });

  // --- Stack trace / PII leakage ------------------------------------------
  describe('error hygiene', () => {
    it('in production, internal service errors return generic 500 — no stack, no message leak', async () => {
      app = await bootApp({ isProduction: true });
      authService.login.mockRejectedValueOnce(new Error('internal: db secret 12345'));
      const res = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .set('X-Client-Kind', 'mobile')
        .send({ email: 'ada@example.com', password: 'pw' });
      expect(res.status).toBe(500);
      expect(res.body.error.message).toBe('Internal server error');
      expect(JSON.stringify(res.body)).not.toContain('db secret 12345');
      expect(JSON.stringify(res.body)).not.toMatch(/stack|at /);
    });
  });
});
