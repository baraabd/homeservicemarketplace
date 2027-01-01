import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { TECHNICAL_APPLICATION_HEADER } from '@homeservicemarketplace/contracts';

import { AllExceptionsFilter } from './all-exceptions.filter';
import { AppError } from '../../shared/errors/app-error';
import type { AppConfigService } from '../../config/app-config.service';
import type { TechnicalIncidentsService } from '../../modules/technical-monitor/technical-incidents.service';

function mkHost(
  req: Partial<{
    id: string;
    url: string;
    originalUrl: string;
    method: string;
    body: unknown;
    user: { id: string };
    header: (k: string) => string | undefined;
  }> = {},
  responseState: Partial<{
    headersSent: boolean;
    destroyed: boolean;
    writableEnded: boolean;
  }> = {},
) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const destroy = jest.fn();
  const res = { status, json, destroy, ...responseState };
  const request = {
    url: req.url ?? '/whatever',
    originalUrl: req.originalUrl,
    id: req.id,
    method: req.method ?? 'GET',
    body: req.body,
    user: req.user,
    header: req.header ?? (() => undefined),
  };
  const host: ArgumentsHost = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => res,
      getNext: () => undefined as never,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json, destroy };
}

function mkConfig(isProduction = false): AppConfigService {
  return { isProduction } as unknown as AppConfigService;
}

describe('AllExceptionsFilter', () => {
  describe('bounded technical incident capture', () => {
    let errorLog: jest.SpyInstance;
    beforeEach(() => {
      errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => errorLog.mockRestore());

    function reporter() {
      const captureBestEffort = jest.fn();
      const incidents = { captureBestEffort } as unknown as TechnicalIncidentsService;
      return { captureBestEffort, filter: new AllExceptionsFilter(mkConfig(true), incidents) };
    }

    it.each([
      ['PrismaClientKnownRequestError', 'P2022', 'DATABASE_SCHEMA_MISMATCH'],
      ['PrismaClientInitializationError', 'P1001', 'DATABASE_UNAVAILABLE'],
      ['Error', 'ETIMEDOUT', 'UPSTREAM_TIMEOUT'],
      ['Error', 'ECONNREFUSED', 'CONNECTION_REFUSED'],
      ['Error', 'P2022', undefined],
      ['Error', 'private-code', undefined],
    ])('maps only recognized infrastructure faults (%s, %s)', (name, code, diagnosticCode) => {
      const { filter, captureBestEffort } = reporter();
      const { host } = mkHost({
        url: '/v1/me/settings',
        header: (key) => (key === 'X-HSM-Page' ? '/admin/users/private-id?key=private' : undefined),
      });
      const cause = Object.assign(new Error('private data'), { name, code });
      filter.catch(new Error('private data', { cause }), host);
      expect(captureBestEffort.mock.calls[0][0]).toMatchObject({
        diagnosticCode,
        application: 'ADMIN',
        diagnostics: { page: '/admin/users/:id', method: 'GET' },
      });
      expect(JSON.stringify(captureBestEffort.mock.calls)).not.toContain('private');
    });

    it('captures an intake failure once with origin, safe route and correlation, never the description or exception text', () => {
      const { filter, captureBestEffort } = reporter();
      const { host } = mkHost({
        id: 'synthetic-request-1',
        method: 'PATCH',
        url: '/v1/me/request-intakes/private-person-id?token=private-token',
        body: { description: 'private-home-address', password: 'private-password' },
        user: { id: 'synthetic-actor' },
        header: (name) => (name === TECHNICAL_APPLICATION_HEADER ? 'SEEKER' : undefined),
      });
      filter.catch(new Error('private-database-path /private/file'), host);
      expect(captureBestEffort).toHaveBeenCalledTimes(1);
      expect(captureBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'SERVER',
          application: 'SEEKER',
          route: '/v1/me/request-intakes/:id',
          method: 'PATCH',
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          actorUserId: 'synthetic-actor',
          requestId: 'synthetic-request-1',
        }),
      );
      expect(JSON.stringify(captureBestEffort.mock.calls)).not.toContain('private');
    });

    it.each(['TECHNICAL, ADMIN', 'seeker', 'name@example.test', 'https://private.example/path'])(
      'does not forward an invalid application header %s',
      (application) => {
        const { filter, captureBestEffort } = reporter();
        const { host } = mkHost({
          url: '/v1/media/presigned-url',
          // GET is not the upload operation and cannot infer an upload purpose.
          method: 'GET',
          header: (name) => (name === TECHNICAL_APPLICATION_HEADER ? application : undefined),
        });
        filter.catch(new Error('Synthetic failure'), host);
        expect(captureBestEffort.mock.calls[0][0]).toMatchObject({ application: 'UNKNOWN' });
        expect(JSON.stringify(captureBestEffort.mock.calls)).not.toContain(application);
      },
    );

    it.each([
      [undefined, 'request', 'SEEKER'],
      ['request', 'request', 'SEEKER'],
      ['portfolio', 'portfolio', 'PROVIDER'],
      ['avatar', 'avatar', 'UNKNOWN'],
      ['private-purpose', undefined, 'UNKNOWN'],
    ])(
      'captures only a bounded presign purpose %s and a safe server diagnostic',
      (purpose, safePurpose, application) => {
        const { filter, captureBestEffort } = reporter();
        const { host } = mkHost({
          url: '/v1/media/presigned-url',
          method: 'POST',
          body: { purpose, items: [{ filename: 'private-photo.jpg' }] },
        });
        filter.catch(
          new AppError('DEPENDENCY_UNAVAILABLE', 'Upload is unavailable.', 503, {
            reason: 'MEDIA_STORAGE_UNAVAILABLE',
            privatePath: '/private/storage',
          }),
          host,
        );
        expect(captureBestEffort.mock.calls[0][0]).toMatchObject({
          application,
          mediaPurpose: safePurpose,
          diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE',
        });
        expect(JSON.stringify(captureBestEffort.mock.calls)).not.toContain('private');
      },
    );

    it('canonicalizes signed request upload failures and discards unknown diagnostic text', () => {
      const { filter, captureBestEffort } = reporter();
      const { host } = mkHost({
        method: 'PUT',
        url: '/v1/media/uploads/requests/private-owner/private-photo.jpg?sig=private-signature',
        body: Buffer.from('private-upload-content'),
      });
      filter.catch(
        new AppError('DEPENDENCY_UNAVAILABLE', 'Upload is unavailable.', 503, {
          reason: 'private-storage-error',
        }),
        host,
      );
      expect(captureBestEffort.mock.calls[0][0]).toMatchObject({
        application: 'SEEKER',
        route: '/v1/media/request-attachments/upload',
        method: 'PUT',
        diagnosticCode: undefined,
      });
      expect(JSON.stringify(captureBestEffort.mock.calls)).not.toContain('private');
    });

    it('does not report expected authentication failures as technical incidents', () => {
      const { filter, captureBestEffort } = reporter();
      const { host } = mkHost({ method: 'PATCH', url: '/v1/me/request-intakes/private-id' });
      filter.catch(new UnauthorizedException({ code: 'AUTH_ACCESS_EXPIRED' }), host);
      expect(captureBestEffort).not.toHaveBeenCalled();
    });
  });

  it.each([
    [400, 'SPECIALTY_LIMIT'],
    [400, 'FILE_MISSING'],
    [400, 'CONTENT_MISMATCH'],
    [403, 'INQUIRY_CLOSED'],
    [400, 'UNRECOGNISED_FORMAT'],
    [400, 'RECEIPT_LENGTH_MISMATCH'],
    [503, 'APPROVAL_THRESHOLD_EXCEEDED'],
    [503, 'NO_POLICY_IN_FORCE'],
  ] as const)('limits %i responses to the public %s enum', (status, reason) => {
    const { host, json } = mkHost({});
    const filter = new AllExceptionsFilter(mkConfig(true));
    const code = (
      { 400: 'VALIDATION_ERROR', 403: 'FORBIDDEN', 503: 'DEPENDENCY_UNAVAILABLE' } as const
    )[status];
    filter.catch(
      new AppError(code, 'private provider error', status, {
        reason,
        owner: 'private@example.test',
        stack: 'private',
        receipt: 'private',
      }),
      host,
    );
    expect(json.mock.calls[0][0].error.details).toEqual({ reason });
    expect(JSON.stringify(json.mock.calls)).not.toContain('private');
  });

  it('only exposes recognized public recovery hints and verified timezone names', () => {
    const { host, json } = mkHost({});
    const filter = new AllExceptionsFilter(mkConfig(false));
    filter.catch(
      new AppError('VALIDATION_ERROR', 'private', 400, {
        reason: 'TIMEZONE_NOT_IN_MARKET',
        allowed: ['Asia/Damascus', 'private@example.test', '093421'],
        sql: 'SELECT private',
        token: 'private',
      }),
      host,
    );
    expect(json.mock.calls[0][0].error.details).toEqual({
      reason: 'TIMEZONE_NOT_IN_MARKET',
      allowed: ['Asia/Damascus'],
    });
    expect(JSON.stringify(json.mock.calls)).not.toMatch(/private|093421|SELECT/u);
  });

  describe('committed and disconnected responses', () => {
    it.each([
      [{ headersSent: true }, true],
      [{ destroyed: true }, false],
      [{ writableEnded: true }, false],
      [{ headersSent: true, destroyed: true }, false],
    ] as const)(
      'logs only a safe failure code without a second response: %j',
      (state, terminate) => {
        const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        try {
          const { host, status, json, destroy } = mkHost({}, state);
          const failure = new Error('Original storage failure');
          expect(() => new AllExceptionsFilter(mkConfig(true)).catch(failure, host)).not.toThrow();
          expect(log).toHaveBeenCalledTimes(1);
          expect(log.mock.calls[0][0]).toMatchObject({
            status: 500,
            code: 'INTERNAL_ERROR',
          });
          expect(JSON.stringify(log.mock.calls)).not.toContain('Original storage failure');
          expect(status).not.toHaveBeenCalled();
          expect(json).not.toHaveBeenCalled();
          expect(destroy).toHaveBeenCalledTimes(terminate ? 1 : 0);
        } finally {
          log.mockRestore();
        }
      },
    );
  });

  describe.each([
    ['debug', () => new BadRequestException('Invalid request'), 400],
    ['error', () => new Error('Synthetic failure'), 500],
  ] as const)('private exception paths (%s)', (level, exception, statusCode) => {
    it.each([
      ['/v1/example?q=SYNTHsearchValue', undefined, '/v1/example'],
      [
        '/rewritten?q=SYNTHsearchValue',
        '/v1/example?q=SYNTHsearchValue#SYNTHfragment',
        '/v1/example',
      ],
      ['/v1/example#SYNTHfragment', undefined, '/v1/example'],
      ['/v1/example', undefined, '/v1/example'],
    ])('logs only the path for input %#', (url, originalUrl, expectedPath) => {
      const log = jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
      try {
        const { host, status } = mkHost({ url, originalUrl, id: 'correlation_123' });
        new AllExceptionsFilter(mkConfig(true)).catch(exception(), host);
        expect(status).toHaveBeenCalledWith(statusCode);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toMatchObject({
          path: expectedPath,
          requestId: 'correlation_123',
          status: statusCode,
        });
        expect(JSON.stringify(log.mock.calls)).not.toContain('SYNTHsearchValue');
        expect(JSON.stringify(log.mock.calls)).not.toContain('SYNTHfragment');
      } finally {
        log.mockRestore();
      }
    });
  });

  it('maps AppError through with its own status and code', () => {
    const filter = new AllExceptionsFilter(mkConfig());
    const { host, status, json } = mkHost();
    filter.catch(new AppError('NOT_FOUND', 'user gone', 404), host);
    expect(status).toHaveBeenCalledWith(404);
    expect(json.mock.calls[0][0]).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Resource not found.' },
    });
  });

  it('maps NestJS HttpException (400 BadRequest) to VALIDATION_ERROR', () => {
    const filter = new AllExceptionsFilter(mkConfig());
    const { host, status, json } = mkHost();
    filter.catch(new BadRequestException('bad body'), host);
    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].error.code).toBe('VALIDATION_ERROR');
  });

  it('maps NestJS NotFoundException to NOT_FOUND', () => {
    const filter = new AllExceptionsFilter(mkConfig());
    const { host, status, json } = mkHost();
    filter.catch(new NotFoundException(), host);
    expect(status).toHaveBeenCalledWith(404);
    expect(json.mock.calls[0][0].error.code).toBe('NOT_FOUND');
  });

  describe('Prisma known errors', () => {
    const cases: Array<[string, string, number]> = [
      ['P2002', 'CONFLICT', HttpStatus.CONFLICT],
      ['P2003', 'CONFLICT', HttpStatus.CONFLICT],
      ['P2014', 'CONFLICT', HttpStatus.CONFLICT],
      ['P2025', 'NOT_FOUND', HttpStatus.NOT_FOUND],
      ['P2034', 'CONFLICT', HttpStatus.CONFLICT],
    ];
    it.each(cases)('%s -> %s (%i)', (code, expectedCode, expectedStatus) => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, status, json } = mkHost();
      filter.catch({ code, message: 'driver detail' }, host);
      expect(status).toHaveBeenCalledWith(expectedStatus);
      expect(json.mock.calls[0][0].error.code).toBe(expectedCode);
      expect(json.mock.calls[0][0].error.message).not.toContain('driver detail');
    });
  });

  describe('Prisma catch-all (no raw leak in dev or prod)', () => {
    // Regression for the slice-2 outage: when the developer DB was out of
    // sync with the Prisma schema, a P2022 ("column addresses.type does
    // not exist") error fell through to the dev-mode `exception.message`
    // path and shipped the raw driver text — including table + column
    // names — straight to the browser. Anything that looks like a
    // PrismaClient* error must be collapsed to a stable 500 with a safe
    // message, regardless of NODE_ENV.

    function makePrismaError(ctorName: string, message: string, code?: string): Error {
      class FakeCtor extends Error {}
      Object.defineProperty(FakeCtor, 'name', { value: ctorName });
      const e = new FakeCtor(message);
      Object.defineProperty(e, 'name', { value: ctorName });
      if (code) (e as Error & { code?: string }).code = code;
      return e;
    }

    it('PrismaClientKnownRequestError P2022 (column missing) — never leaks the raw message in dev', () => {
      const filter = new AllExceptionsFilter(mkConfig(false));
      const { host, status, json } = mkHost();
      const raw =
        '\nInvalid `prisma.address.findMany()` invocation:\n\nThe column `addresses.type` does not exist in the current database.';
      filter.catch(makePrismaError('PrismaClientKnownRequestError', raw, 'P2022'), host);
      expect(status).toHaveBeenCalledWith(500);
      const body = json.mock.calls[0][0];
      expect(body.error.code).toBe('INTERNAL_ERROR');
      expect(body.error.message).toBe('Internal server error');
      // None of the leak markers may appear anywhere in the response.
      const blob = JSON.stringify(body);
      expect(blob).not.toMatch(/prisma/i);
      expect(blob).not.toMatch(/PrismaClient/);
      expect(blob).not.toMatch(/addresses\.type/);
      expect(blob).not.toMatch(/does not exist/i);
      expect(blob).not.toMatch(/invocation/i);
    });

    it('PrismaClientValidationError (no .code) — collapses to safe 500', () => {
      const filter = new AllExceptionsFilter(mkConfig(false));
      const { host, status, json } = mkHost();
      filter.catch(
        makePrismaError(
          'PrismaClientValidationError',
          'Argument `where` of type AddressWhereUniqueInput needs at least one argument.',
        ),
        host,
      );
      expect(status).toHaveBeenCalledWith(500);
      const body = json.mock.calls[0][0];
      expect(body.error.code).toBe('INTERNAL_ERROR');
      expect(body.error.message).toBe('Internal server error');
      expect(JSON.stringify(body)).not.toMatch(/AddressWhereUniqueInput|prisma/i);
    });

    it('PrismaClientInitializationError — collapses to safe 500', () => {
      const filter = new AllExceptionsFilter(mkConfig(false));
      const { host, status, json } = mkHost();
      filter.catch(
        makePrismaError(
          'PrismaClientInitializationError',
          "Can't reach database server at `localhost:5432`",
        ),
        host,
      );
      expect(status).toHaveBeenCalledWith(500);
      expect(json.mock.calls[0][0].error.message).toBe('Internal server error');
      expect(JSON.stringify(json.mock.calls[0][0])).not.toMatch(/localhost:5432|prisma/i);
    });

    it('Specific Prisma codes (P2002/P2025/...) still take the more useful 4xx mapping', () => {
      // Sanity: the catch-all must not regress the specific-code branches
      // that pre-date this fix — those produce friendlier 4xx responses.
      const filter = new AllExceptionsFilter(mkConfig(false));
      const { host, status, json } = mkHost();
      filter.catch(makePrismaError('PrismaClientKnownRequestError', 'unique', 'P2002'), host);
      expect(status).toHaveBeenCalledWith(409);
      expect(json.mock.calls[0][0].error.code).toBe('CONFLICT');
    });
  });

  describe('Mongoose normalization', () => {
    it('ValidationError -> 400 VALIDATION_ERROR', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, status, json } = mkHost();
      const err = Object.assign(new Error('bad doc'), { name: 'ValidationError' });
      filter.catch(err, host);
      expect(status).toHaveBeenCalledWith(400);
      expect(json.mock.calls[0][0].error.code).toBe('VALIDATION_ERROR');
    });

    it('CastError -> 400 VALIDATION_ERROR', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, status, json } = mkHost();
      const err = Object.assign(new Error('invalid id'), { name: 'CastError' });
      filter.catch(err, host);
      expect(status).toHaveBeenCalledWith(400);
      expect(json.mock.calls[0][0].error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('unknown failures', () => {
    it('maps unknown Error to 500 INTERNAL_ERROR', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, status, json } = mkHost();
      filter.catch(new Error('mystery'), host);
      expect(status).toHaveBeenCalledWith(500);
      expect(json.mock.calls[0][0].error.code).toBe('INTERNAL_ERROR');
    });

    it('hides raw error details and stack in production', () => {
      const filter = new AllExceptionsFilter(mkConfig(true));
      const { host, json } = mkHost();
      filter.catch(new Error('leaky driver message'), host);
      const body = json.mock.calls[0][0];
      expect(body.error.message).toBe('Internal server error');
      expect(body.error).not.toHaveProperty('details');
    });
  });

  describe('requestId propagation', () => {
    it('copies req.id into the error envelope', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, json } = mkHost({ id: 'req-abc' });
      filter.catch(new Error('x'), host);
      expect(json.mock.calls[0][0].error.requestId).toBe('req-abc');
    });

    it('falls back to the x-request-id header when req.id is missing', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, json } = mkHost({
        header: (k) => (k === 'x-request-id' ? 'hdr-1' : undefined),
      });
      filter.catch(new Error('x'), host);
      expect(json.mock.calls[0][0].error.requestId).toBe('hdr-1');
    });
  });

  it('does not echo validator messages', () => {
    const filter = new AllExceptionsFilter(mkConfig());
    const { host, json } = mkHost();
    filter.catch(new HttpException({ message: ['a', 'b'] }, 400), host);
    expect(json.mock.calls[0][0].error.message).toBe('Invalid request.');
  });

  it('omits HttpException details payload in production even for 4xx responses', () => {
    const filter = new AllExceptionsFilter(mkConfig(true));
    const { host, json } = mkHost();
    filter.catch(new HttpException({ message: 'bad', hint: 'internal-detail' }, 400), host);
    const body = json.mock.calls[0][0];
    expect(body.error).not.toHaveProperty('details');
    // The normalized message is still safe — no leak of the "internal-detail" field.
    expect(JSON.stringify(body)).not.toContain('internal-detail');
  });

  it('suppresses exception details on developer machines', () => {
    const filter = new AllExceptionsFilter(mkConfig(false));
    const { host, json } = mkHost();
    filter.catch(new HttpException({ message: 'bad', hint: 'context' }, 400), host);
    expect(json.mock.calls[0][0].error).not.toHaveProperty('details');
  });

  describe('safe messages for structured-code HttpExceptions (no class-name leak)', () => {
    // Regression: before the fix, the filter fell back to `exception.message`
    // when the response payload carried only a `code`. NestJS auto-derives
    // that message from the class name, so users saw "Unauthorized Exception"
    // literally rendered on the login form. These
    // tests lock in that every IAM throw site produces a safe, user-facing
    // string even when the throw site supplied only `{ code }`.

    const cases: Array<[() => HttpException, string, string, number]> = [
      [
        () => new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' }),
        'AUTH_INVALID_CREDENTIALS',
        'Unable to sign in.',
        401,
      ],
      [
        () => new UnauthorizedException({ code: 'AUTH_ACCOUNT_LOCKED' }),
        'AUTH_ACCOUNT_LOCKED',
        'Account temporarily locked. Please try again later.',
        401,
      ],
      [
        () => new UnauthorizedException({ code: 'AUTH_REFRESH_INVALID' }),
        'AUTH_REFRESH_INVALID',
        'Your session has expired. Please sign in again.',
        401,
      ],
      [
        () => new ForbiddenException({ code: 'AUTH_ACCOUNT_SUSPENDED' }),
        'AUTH_ACCOUNT_SUSPENDED',
        'This account has been suspended.',
        403,
      ],
      [
        () => new ForbiddenException({ code: 'AUTH_ACCOUNT_UNVERIFIED' }),
        'AUTH_ACCOUNT_UNVERIFIED',
        'Please verify your email before signing in.',
        403,
      ],
      [
        () => new BadRequestException({ code: 'AUTH_CSRF_FAILED' }),
        'AUTH_CSRF_FAILED',
        'Request rejected. Please refresh the page and try again.',
        400,
      ],
      [
        () => new BadRequestException({ code: 'AUTH_OTP_INVALID' }),
        'AUTH_OTP_INVALID',
        'Incorrect code.',
        400,
      ],
    ];

    it.each(cases)(
      'exception → stable code + safe message (%#)',
      (make, expectedCode, expectedMessage, expectedStatus) => {
        const filter = new AllExceptionsFilter(mkConfig());
        const { host, status, json } = mkHost();
        filter.catch(make(), host);
        expect(status).toHaveBeenCalledWith(expectedStatus);
        const body = json.mock.calls[0][0];
        expect(body.error.code).toBe(expectedCode);
        expect(body.error.message).toBe(expectedMessage);
        // Crucially: the message MUST NOT be any NestJS class-name-derived
        // string. If someone later removes defaultMessageFor(), this fails.
        expect(body.error.message).not.toMatch(/Exception$/);
        expect(body.error.message).not.toBe('Unauthorized Exception');
        expect(body.error.message).not.toBe('Forbidden Exception');
        expect(body.error.message).not.toBe('Bad Request Exception');
      },
    );

    it('ignores arbitrary explicit messages in the payload', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, json } = mkHost();
      filter.catch(
        new BadRequestException({ code: 'VALIDATION_ERROR', message: 'email must be valid' }),
        host,
      );
      expect(json.mock.calls[0][0].error.message).toBe('Invalid request.');
    });

    it('unknown code + unmapped status still produces a safe string', () => {
      const filter = new AllExceptionsFilter(mkConfig());
      const { host, json } = mkHost();
      filter.catch(new HttpException({ code: 'NEW_CODE_NOT_IN_MAP' }, 418), host);
      const msg = json.mock.calls[0][0].error.message;
      expect(typeof msg).toBe('string');
      expect(msg.length).toBeGreaterThan(0);
      expect(msg).not.toMatch(/Exception$/);
    });
  });

  it('normalized error envelope shape is { success: false, error: { code, message, ... } }', () => {
    const filter = new AllExceptionsFilter(mkConfig());
    const { host, json } = mkHost();
    filter.catch(new BadRequestException('x'), host);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(false);
    expect(typeof body.error).toBe('object');
    expect(typeof body.error.code).toBe('string');
    expect(typeof body.error.message).toBe('string');
  });
});

describe.each([400, 401, 403, 404, 500])('private error response %i', (statusCode) => {
  it.each([true, false])(
    'keeps identifiers out of messages and diagnostics (production %s)',
    (production) => {
      const canary =
        'private@example.test +963944000000 093421 21ec2020-3aea-4069-a2dd-08002b30309d SELECT private_token FROM staff';
      const log = jest
        .spyOn(Logger.prototype, statusCode >= 500 ? 'error' : 'debug')
        .mockImplementation(() => undefined);
      try {
        const { host, json, status } = mkHost({ url: '/v1/auth/verify-otp?code=093421' });
        new AllExceptionsFilter(mkConfig(production)).catch(
          new HttpException(
            {
              code: canary,
              message: [canary],
              details: { stack: canary },
            },
            statusCode,
          ),
          host,
        );
        expect(status).toHaveBeenCalledWith(statusCode);
        expect(JSON.stringify([json.mock.calls, log.mock.calls])).not.toMatch(
          /private|@|963944|093421|21ec2020|SELECT|stack|FROM staff/i,
        );
      } finally {
        log.mockRestore();
      }
    },
  );
});
