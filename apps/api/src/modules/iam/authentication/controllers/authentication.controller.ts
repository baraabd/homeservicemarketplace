import { mailLocale } from '../../../../infrastructure/mail/mail-locale';
import { primaryAdminSession } from '../../authorization/primary-admin';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type {
  AuthResponse,
  MeResponse,
  SessionStatusResponse,
  OtpChallengeResponse,
  RoleName,
} from '@homeservicemarketplace/contracts';

import { contactIdentity } from '../helpers/contact-identity';
import { OTP_TTL_MINUTES } from '../services/otp.service';
import { AppError } from '../../../../shared/errors/app-error';
import { PhoneEnrollmentDto, EmailEnrollmentDto } from '../dto/phone-auth.dto';
import { AppConfigService } from '../../../../config/app-config.service';
import {
  RegistrationThrottleService,
  RegistrationThrottledError,
} from '../../../../infrastructure/throttle/registration-throttle.service';
import { UserRepository } from '../../../../infrastructure/persistence/iam/user.repository';
import { CurrentUser } from '../decorators/current-user.decorator';
import { Public } from '../decorators/public.decorator';
import { StaffAccess } from '../decorators/staff-access.decorator';
import { TechnicalAccess } from '../decorators/technical-access.decorator';
import { LoginDto } from '../dto/login.dto';
import { RegisterDto } from '../dto/register.dto';
import { ResendOtpDto } from '../dto/resend-otp.dto';
import { VerifyOtpDto, VerifyLoginOtpDto } from '../dto/verify-otp.dto';
import { CsrfGuard } from '../guards/csrf.guard';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { OptionalSessionAuthGuard } from '../guards/optional-session-auth.guard';
import {
  authCookieNames,
  accessCookieOptions,
  clearAuthCookies,
  csrfCookieOptions,
  refreshCookieOptions,
} from '../helpers/cookies';
import {
  AuthenticationService,
  type ClientContext,
  type LoginResult,
  type OtpChallengeIssuance,
} from '../services/authentication.service';
import type { AuthenticatedUser } from '../types/authenticated-user';
import type { ClientKind } from '@homeservicemarketplace/database';
import { randomBytes } from 'node:crypto';
import { validatedEnv } from '../../../../config/env.validation';

const MOBILE_REFRESH_HEADER = 'x-refresh-token';
const CLIENT_KIND_HEADER = 'x-client-kind';
const INVALID_REFRESH = new Set(['AUTH_REFRESH_INVALID']);
const NEUTRAL_VERIFY_ERRORS = new Set(['AUTH_OTP_INVALID', 'AUTH_OTP_EXPIRED', 'AUTH_OTP_LOCKED']);
const NEUTRAL_RESEND_ERRORS = new Set([
  ...NEUTRAL_VERIFY_ERRORS,
  'AUTH_OTP_RESEND_EXCEEDED',
  'RATE_LIMITED',
  'DEPENDENCY_UNAVAILABLE',
]);

@Controller({ path: 'auth', version: '1' })
export class AuthenticationController {
  constructor(
    private readonly auth: AuthenticationService,
    private readonly users: UserRepository,
    private readonly config: AppConfigService,
    private readonly registrationThrottle: RegistrationThrottleService,
  ) {}

  // All challenge issuers share the same Redis budget, including /login for
  // a new identity. Charge only validated inputs and never reveal which
  // dimension (client IP or normalized contact) was exhausted.
  private async charge(ctx: ClientContext, destination: string, res: Response): Promise<void> {
    try {
      await this.registrationThrottle.assertWithinBudget({
        ipAddress: ctx.device.ipAddress,
        email: destination,
      });
    } catch (error) {
      if (error instanceof RegistrationThrottledError)
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  async register(
    @Body() body: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OtpChallengeResponse> {
    const ctx = buildContext(req);
    await this.charge(ctx, contactIdentity(body).destination, res);
    return publicChallenge(await this.auth.register(body, ctx));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60 * 1000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OtpChallengeResponse> {
    const ctx = buildContext(req);
    await this.charge(ctx, contactIdentity(body).destination, res);
    return publicChallenge(await this.auth.login(body, ctx));
  }

  // --- Verify OTP + issue session ---------------------------------------
  @Public()
  // The budget is 20 per rolling minute in production and is configured rather
  // than written here, so a disposable test environment can widen it without
  // anyone editing this file — and so production cannot, because
  // `env.validation.ts` refuses to boot a hardened environment above the
  // ceiling. Resolved per request: the decorator is evaluated at import time,
  // before ConfigModule has read anything.
  @Throttle({
    default: {
      limit: () => validatedEnv().AUTH_OTP_VERIFY_THROTTLE_LIMIT,
      ttl: () => validatedEnv().AUTH_OTP_VERIFY_THROTTLE_TTL_SECONDS * 1000,
    },
  })
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body() body: VerifyLoginOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const startedAt = Date.now();
    try {
      const ctx = buildContext(req);
      const result = body.signup
        ? await this.auth.verifyOtp(body.challengeId, body.code, ctx, body.signup)
        : await this.auth.verifyOtp(body.challengeId, body.code, ctx);
      return this.shapeAuthResponse(req, res, result);
    } catch (error) {
      if (hasAuthErrorCode(error, NEUTRAL_VERIFY_ERRORS))
        throw new BadRequestException({ code: 'AUTH_OTP_INVALID' });
      throw error;
    } finally {
      const remaining = this.config.get('AUTH_ANTI_ENUM_DELAY_MS') - (Date.now() - startedAt);
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    }
  }

  // --- Resend OTP (same challengeId, new code) --------------------------
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60 * 60 * 1000 } })
  @Post('resend-otp')
  @HttpCode(HttpStatus.ACCEPTED)
  async resendOtp(
    @Body() body: ResendOtpDto,
    @Req() req: Request,
  ): Promise<{ success: true; expiresInSeconds: number }> {
    try {
      const { expiresInSeconds } = await this.auth.resendOtp(body.challengeId, buildContext(req));
      return { success: true, expiresInSeconds };
    } catch (error) {
      if (hasAuthErrorCode(error, NEUTRAL_RESEND_ERRORS))
        return { success: true, expiresInSeconds: OTP_TTL_MINUTES * 60 };
      throw error;
    }
  }

  // --- Refresh ------------------------------------------------------------
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60 * 1000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body('intent') intent?: unknown,
  ): Promise<AuthResponse | void> {
    const names = authCookieNames(this.config);
    const mobile = detectClientKind(req) === 'MOBILE';
    if (
      (mobile && readRefreshCookie(req, names.refresh)) ||
      (!mobile && req.header(MOBILE_REFRESH_HEADER) !== undefined)
    )
      throw new BadRequestException({ code: 'AUTH_AMBIGUOUS_TRANSPORT' });
    const presented = extractRefreshToken(req, names.refresh);
    // Only the anonymous browser bootstrap can opt into a no-session result.
    // Explicit refresh and protected retries still require valid credentials.
    const restoring =
      intent === 'restore-session' &&
      isBrowserCookieRequest(req) &&
      !Object.hasOwn(req.cookies ?? {}, names.access);

    if (restoring || readRefreshCookie(req, names.refresh)) assertCookieCsrf(req, names.csrf);

    const ctx = buildContext(req);
    let result: Awaited<ReturnType<AuthenticationService['refresh']>>;
    try {
      if (!presented) throw new UnauthorizedException({ code: 'AUTH_REFRESH_INVALID' });
      result = await this.auth.refresh({
        refreshTokenRaw: presented,
        device: ctx.device,
        requestId: ctx.requestId,
      });
    } catch (error) {
      // The service still performs replay detection and family revocation.
      // Never downgrade CSRF, rate limits, or dependency failures to a guest.
      if (
        !restoring ||
        !(error instanceof UnauthorizedException) ||
        !hasAuthErrorCode(error, INVALID_REFRESH)
      )
        throw error;
      clearAuthCookies(res, this.config);
      res.status(HttpStatus.NO_CONTENT);
      return;
    }
    return this.shapeAuthResponse(req, res, {
      user: { id: result.userId } as LoginResult['user'],
      roles: result.roles,
      issued: result.issued,
    });
  }

  // --- Logout -------------------------------------------------------------
  // Mobile sign-out can revoke the device family even after its access JWT expires.
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60 * 1000 } })
  @Post('mobile/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutMobile(@Req() req: Request): Promise<void> {
    const raw = req.header(MOBILE_REFRESH_HEADER);
    if (
      !raw ||
      detectClientKind(req) !== 'MOBILE' ||
      req.header('authorization') ||
      Object.values(authCookieNames(this.config)).some((name) => readCookie(req, name))
    ) {
      throw new BadRequestException({ code: 'AUTH_AMBIGUOUS_TRANSPORT' });
    }
    await this.auth.logoutMobile(raw, buildContext(req));
  }

  // The browser sends the refresh cookie only beneath /v1/auth/refresh.
  // This route can end the device session after the access cookie expires
  // without rotating credentials or widening the refresh cookie's scope.
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60 * 1000 } })
  @Post('refresh/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutBrowser(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (!isBrowserCookieRequest(req)) {
      throw new BadRequestException({ code: 'AUTH_AMBIGUOUS_TRANSPORT' });
    }

    const names = authCookieNames(this.config);
    // A repeat with no auth cookies must never write cookies without CSRF proof.
    if (!Object.values(names).some((name) => Object.hasOwn(req.cookies ?? {}, name))) return;
    assertCookieCsrf(req, names.csrf);
    await this.auth.logoutBrowser(
      { access: readCookie(req, names.access), refresh: readCookie(req, names.refresh) },
      buildContext(req),
    );
    clearAuthCookies(res, this.config);
  }

  // CsrfGuard runs after JwtAuthGuard. JwtStrategy's extractor sets
  // req.authTransport; CsrfGuard only enforces the double-submit when the
  // transport was a cookie. Mobile / Bearer flows pass through.
  @UseGuards(JwtAuthGuard, CsrfGuard)
  @TechnicalAccess()
  @StaffAccess()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    // D-2: userId is passed so the revoke + LOGOUT audit row commit together
    // and the post-commit socket teardown knows whose sockets to evict.
    await this.auth.logout(user.id, user.sessionId, buildContext(req));
    clearAuthCookies(res, this.config);
  }

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @TechnicalAccess()
  @StaffAccess()
  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutAll(user.id, buildContext(req));
    clearAuthCookies(res, this.config);
  }

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60 * 60 * 1000 } })
  @Post('phone/challenge')
  @HttpCode(HttpStatus.ACCEPTED)
  async phoneChallenge(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: PhoneEnrollmentDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OtpChallengeResponse> {
    const ctx = buildContext(req);
    await this.charge(ctx, contactIdentity(body).destination, res);
    return publicChallenge(
      await this.auth.requestPhoneEnrollment(user.id, body.phoneNumber, user.sessionId, ctx),
    );
  }

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Throttle({ default: { limit: 10, ttl: 60 * 60 * 1000 } })
  @Post('phone/verify')
  @HttpCode(HttpStatus.OK)
  async phoneVerify(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: VerifyOtpDto,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    await this.auth.verifyPhoneEnrollment(
      user.id,
      body.challengeId,
      body.code,
      user.sessionId,
      buildContext(req),
    );
    return { success: true };
  }

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60 * 60 * 1000 } })
  @Post('email/challenge')
  @HttpCode(HttpStatus.ACCEPTED)
  async emailChallenge(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: EmailEnrollmentDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OtpChallengeResponse> {
    const ctx = buildContext(req);
    await this.charge(ctx, contactIdentity(body).destination, res);
    return publicChallenge(
      await this.auth.requestEmailEnrollment(user.id, body.email, user.sessionId, ctx),
    );
  }

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Throttle({ default: { limit: 10, ttl: 60 * 60 * 1000 } })
  @Post('email/verify')
  @HttpCode(HttpStatus.OK)
  async emailVerify(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: VerifyOtpDto,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    await this.auth.verifyEmailEnrollment(
      user.id,
      body.challengeId,
      body.code,
      user.sessionId,
      buildContext(req),
    );
    return { success: true };
  }

  // --- Me -----------------------------------------------------------------
  @Public()
  @UseGuards(OptionalSessionAuthGuard)
  @Get('session')
  async session(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Res() response: Response,
  ): Promise<SessionStatusResponse> {
    const body = user ? await this.me(user) : null;
    if (user?.accessExpiresAtSeconds !== undefined) {
      response.setHeader(
        'X-Access-TTL-Seconds',
        Math.max(0, user.accessExpiresAtSeconds - Math.floor(Date.now() / 1000)),
      );
    }
    // Nest's default adapter sends an empty body for null; keep the explicit
    // JSON-null contract so the browser can distinguish a guest from bad data.
    response.json(body);
    return body;
  }

  @UseGuards(JwtAuthGuard)
  @TechnicalAccess()
  @StaffAccess()
  @Get('me')
  async me(@CurrentUser() user: AuthenticatedUser): Promise<MeResponse> {
    const row = await this.users.findById(user.id);
    if (!row) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    const roleRows = await this.users.listRoles(row.id);
    const roles = roleRows.map((r) => r.role.name as RoleName);
    return {
      id: row.id,
      publicCode: row.publicCode,
      email: row.email,
      phoneNumber: row.phoneNumber,
      phoneVerifiedAt: row.phoneVerifiedAt?.toISOString() ?? null,
      firstName: row.firstName,
      lastName: row.lastName,
      status: row.status,
      emailVerifiedAt: row.emailVerifiedAt ? row.emailVerifiedAt.toISOString() : null,
      mfaEnabled: row.mfaEnabled,
      roles,
      ...primaryAdminSession(row, roles, this.config),
      ...(row.customerRoleRevokedAt ? { customerRoleRevoked: true } : {}),
    };
  }

  // ------------------------------------------------------------------------

  private shapeAuthResponse(req: Request, res: Response, result: LoginResult): AuthResponse {
    const kind = detectClientKind(req);
    const roles = result.roles as RoleName[];
    const body: AuthResponse = {
      userId: result.user.id,
      roles,
      mfaRequired: false,
      tokens: null,
    };

    if (kind === 'WEB') {
      const names = authCookieNames(this.config);
      res.setHeader('X-Access-TTL-Seconds', result.issued.access.ttlSeconds);
      res.cookie(
        names.access,
        result.issued.access.token,
        accessCookieOptions(this.config, result.issued.access.ttlSeconds),
      );
      res.cookie(
        names.refresh,
        result.issued.refresh.raw,
        refreshCookieOptions(this.config, result.issued.refresh.expiresAt),
      );
      res.cookie(
        names.csrf,
        randomBytes(24).toString('base64url'),
        csrfCookieOptions(this.config, result.issued.refresh.expiresAt),
      );
      return body;
    }

    // Mobile: tokens in body, no cookies.
    body.tokens = {
      accessToken: result.issued.access.token,
      refreshToken: result.issued.refresh.raw,
      expiresIn: result.issued.access.ttlSeconds,
    };
    return body;
  }
}

function hasAuthErrorCode(error: unknown, allowedCodes: ReadonlySet<string>): boolean {
  if (error instanceof AppError) return allowedCodes.has(error.code);
  if (!(error instanceof HttpException)) return false;
  const response = error.getResponse();
  return (
    typeof response === 'object' &&
    response !== null &&
    'code' in response &&
    typeof response.code === 'string' &&
    allowedCodes.has(response.code)
  );
}

function buildContext(req: Request): ClientContext {
  const tracking = req.header('x-tracking-session');
  // Express negotiates language variants and quality weights. Missing or
  // wildcard-only headers must not overwrite an existing account choice.
  const locale = req.header('accept-language')
    ? req
        .acceptsLanguages()
        .map((tag) => mailLocale(tag.split('-')[0].toLowerCase()))
        .find(Boolean)
    : undefined;
  return {
    ...(tracking ? { tracking } : {}),
    ...(locale ? { locale } : {}),
    device: {
      ipAddress: req.ip ?? 'unknown',
      userAgent: req.header('user-agent') ?? 'unknown',
      clientKind: detectClientKind(req),
    },
    requestId: (req as Request & { id?: string }).id ?? req.header('x-request-id') ?? null,
  };
}

function detectClientKind(req: Request): ClientKind {
  const raw = req.header(CLIENT_KIND_HEADER)?.toLowerCase();
  if (raw === undefined || raw === 'web') return 'WEB';
  if (raw === 'mobile') return 'MOBILE';
  throw new BadRequestException({ code: 'AUTH_AMBIGUOUS_TRANSPORT' });
}

function isBrowserCookieRequest(req: Request): boolean {
  return (
    detectClientKind(req) === 'WEB' &&
    req.header(MOBILE_REFRESH_HEADER) === undefined &&
    req.header('authorization') === undefined
  );
}

function assertCookieCsrf(req: Request, name: string): void {
  const token = readCookie(req, name);
  if (!token || token !== req.header('x-csrf-token')) {
    throw new BadRequestException({ code: 'AUTH_CSRF_FAILED' });
  }
}

function extractRefreshToken(req: Request, cookieName: string): string | null {
  const cookie = readRefreshCookie(req, cookieName);
  const header = req.header(MOBILE_REFRESH_HEADER);
  if (cookie && header) {
    throw new BadRequestException({ code: 'AUTH_AMBIGUOUS_TRANSPORT' });
  }
  return cookie ?? header ?? null;
}

function readRefreshCookie(req: Request, cookieName: string): string | null {
  return readCookie(req, cookieName);
}

function readCookie(req: Request, name: string): string | null {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const v = cookies?.[name];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

// Explicit allowlist prevents accidental serialization of a delivery ticket,
// OTP material, or a full account when a service result gains fields.
function publicChallenge(challenge: OtpChallengeIssuance): OtpChallengeResponse {
  return {
    otpRequired: true,
    challengeId: challenge.challengeId,
    expiresInSeconds: challenge.expiresInSeconds,
    codeLength: challenge.codeLength,
    channel: challenge.channel,
    maskedDestination: challenge.maskedDestination,
  };
}
