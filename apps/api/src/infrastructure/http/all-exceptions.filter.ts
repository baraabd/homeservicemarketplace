import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { AppConfigService } from '../../config/app-config.service';
import { AppError, type AppErrorCode } from '../../shared/errors/app-error';
import { pathOnly } from '../logger/redaction';
import { elapsedRequestMs } from '../telemetry/http-telemetry.middleware';
import { safeRequestId } from './request-id.middleware';
import { captureHttpFailure } from './capture-http-failure';
import { TechnicalIncidentsService } from '../../modules/technical-monitor/technical-incidents.service';
import { sanitizeServerDiagnosticCode } from '../../modules/technical-monitor/technical-incident-policy';

import { AuthErrorCode } from '@homeservicemarketplace/contracts';

// Never echo a framework exception, validator string, query or provider reply.
// Only stable client protocol codes cross this boundary.
const PUBLIC_HTTP_CODES = new Set<string>([
  ...Object.values(AuthErrorCode),
  'VALIDATION_ERROR',
  'UNSUPPORTED_MEDIA_TYPE',
  'PAYLOAD_TOO_LARGE',
  'ONBOARDING_TECHNICAL_FAILURE_REQUIRED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'DEPENDENCY_UNAVAILABLE',
  'ACCOUNT_ACTIVE_BOOKING',
  'ACCOUNT_ALREADY_EXISTS',
  'ACCOUNT_CHANGED',
  'ACCOUNT_OPEN_BID',
  'ACCOUNT_OPEN_REQUEST',
  'ACCOUNT_PAYMENT_PENDING',
  'ACCOUNT_REAUTH_REQUIRED',
  'ACCOUNT_STAFF',
  'STAFF_ACCOUNT_CHANGED',
  'STAFF_EMAIL_IN_USE',
  'STAFF_PHONE_IN_USE',
  'STAFF_PHONE_REQUIRED',
  'STAFF_ROLE_UNAVAILABLE',
  'DISPUTE_ROLE_UNAVAILABLE',
  'INCIDENT_ASSIGNEE_INVALID',
  'INCIDENT_RESOLUTION_REQUIRED',
  'INCIDENT_VERSION_CONFLICT',
  'TECHNICAL_ROLE_UNAVAILABLE',
  'TRACKING_INSTALL_CONFLICT',
  'TRACKING_INVALID_INPUT',
  'TRACKING_INVALID_SESSION',
  'TRACKING_INVALID_SIGNATURE',
  'TRACKING_LINK_NOT_FOUND',
]);

// Keep the limited machine-readable vocabulary needed to recover an action.
// Only the public reason is copied. Driver metadata and free-form details stay private.
const CLIENT_REASONS = new Map<number, ReadonlySet<string>>([
  [
    400,
    new Set([
      'CURRENCY_NOT_APPROVED',
      'PLAN_VERSION_UNAVAILABLE',
      'COMMENT_TOO_LONG',
      'ABOVE_MAX',
      'BELOW_MIN',
      'CITY_AMBIGUOUS',
      'CITY_COUNTRY_MISMATCH',
      'CITY_NAME_MISMATCH',
      'CITY_NOT_IN_CATALOG',
      'COORDINATES_INCOMPLETE',
      'COUNTRY_REQUIRED',
      'POINT_OUTSIDE_MARKET',
      'REQUEST_CURRENCY_MISMATCH',
      'TIMEZONE_REQUIRED',
      'TIMEZONE_MARKET_REQUIRED',
      'TOO_MANY_FRACTION_DIGITS',
      'NOT_REQUIRED',
      'MARKET_NOT_SUPPORTED',
      'TIMEZONE_NOT_IN_MARKET',
      'TIMEZONE_UNKNOWN',
      'TIMEZONE_AMBIGUOUS',
      'EXTERNAL_CONTACT',
      'UPLOAD_NOT_RESERVED',
      'NOT_A_PORTFOLIO_KEY',
      'NOT_AN_AVATAR_KEY',
      'UPLOAD_UNAVAILABLE',
      'INVALID_VERSION',
      'NOT_YET_PUBLISHED',
      'CATEGORY_SCOPE_MISMATCH',
      'POLICY_COUNTRY_UNAVAILABLE',
      'POLICY_CATEGORY_UNAVAILABLE',
      'LIMIT_REACHED',
      'FILE_TOO_LARGE',
      'INVALID_IMAGE',
      'SPECIALTY_LIMIT',
      'ATTACHMENT_EXPIRED',
      'DUPLICATE_ATTACHMENT',
      'FILE_MISSING',
      'SIZE_MISMATCH',
      'CONTENT_MISMATCH',
      'UNRECOGNISED_FORMAT',
      'RECEIPT_LENGTH_MISMATCH',
      'DISALLOWED_FORMAT',
      'DECLARED_TYPE_MISMATCH',
      'INVALID_SIZE',
      'EMPTY_FILE',
      'TOO_MANY_DOCUMENTS',
      'UNPARSEABLE_DATE',
      'INVERTED_DATE_RANGE',
    ]),
  ],
  [
    403,
    new Set(['PAID_PLAN_REQUIRED', 'CUSTOMER_MESSAGE_REQUIRED', 'INQUIRY_CLOSED', 'SELF_REVIEW']),
  ],
  [413, new Set(['TOO_LARGE'])],
  [
    503,
    new Set([
      'MEDIA_STORAGE_MISCONFIGURED',
      'MEDIA_STORAGE_ACCESS_DENIED',
      'MEDIA_STORAGE_UNAVAILABLE',
      'SHAMCASH_REVIEW_UNAVAILABLE',
      'APPROVAL_THRESHOLD_EXCEEDED',
      'NO_POLICY_IN_FORCE',
      'AMBIGUOUS_POLICY',
      'INVALID_POLICY',
      'SCANNER_UNAVAILABLE',
      'WRITE_CAPACITY',
      'VOICE_RELAY_REQUIRED',
      'VOICE_RELAY_UNAVAILABLE',
      'MONEY_ACTIVATION_UNAVAILABLE',
      'MONEY_COLLECTION_UNAVAILABLE',
      'MONEY_CONFIGURATION_UNAVAILABLE',
      'MONEY_LIVE_DISABLED',
      'MONEY_RECEIPT_UNAVAILABLE',
      'MONEY_REFUND_ADAPTER_UNAVAILABLE',
      'MONEY_REFUND_POLICY_UNAVAILABLE',
    ]),
  ],
]);

const publicZones = new Set(Intl.supportedValuesOf('timeZone'));

function safeDetails(status: number, authored: boolean | undefined, details: unknown) {
  if (!authored || !details || typeof details !== 'object') return {};
  if (status === 422 || status === 409) return { details };
  if (
    !('reason' in details) ||
    typeof details.reason !== 'string' ||
    !CLIENT_REASONS.get(status)?.has(details.reason)
  )
    return {};
  const reason = details.reason;
  if (
    reason === 'TIMEZONE_NOT_IN_MARKET' &&
    'allowed' in details &&
    Array.isArray(details.allowed)
  ) {
    const allowed = details.allowed.filter(
      (zone: unknown): zone is string => typeof zone === 'string' && publicZones.has(zone),
    );
    return { details: { reason, allowed } };
  }
  return { details: { reason } };
}

interface ErrorBody {
  success: false;
  error: {
    code: AppErrorCode | string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

interface NormalizedError {
  status: number;
  code: AppErrorCode | string;
  message: string;
  details?: unknown;
  /**
   * True when `details` was AUTHORED by our own domain code (an AppError we
   * constructed) rather than harvested from a framework/driver exception.
   *
   * Framework details are suppressed in production because they can carry
   * internal shapes; authored details are part of the API contract. Collapsing
   * the two is why POST /v1/me/provider/submit-for-review would have returned
   * its 422 with an EMPTY missing-field list in production — exactly the
   * machine-readable payload the client needs to tell the user what to fix.
   */
  detailsAreAuthored?: boolean;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    _config: AppConfigService,
    @Optional() private readonly incidents?: TechnicalIncidentsService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const { status, code, message, details, detailsAreAuthored } = this.normalize(exception);
    const requestId = safeRequestId(req);

    const body: ErrorBody = {
      success: false,
      error: {
        code,
        message,
        ...(requestId ? { requestId } : {}),
        ...safeDetails(status, detailsAreAuthored, details),
      },
    };

    if (status >= 500) {
      captureHttpFailure(this.incidents, req, {
        statusCode: status,
        code,
        durationMs: elapsedRequestMs(req),
        diagnosticCode:
          sanitizeServerDiagnosticCode(
            typeof details === 'object' && details !== null && 'reason' in details
              ? details.reason
              : undefined,
          ) ?? this.diagnosticFromException(exception),
      });
      this.logger.error({
        msg: 'Unhandled exception',
        status,
        code,
        requestId,
        path: pathOnly(req.originalUrl ?? req.url),
      });
    } else {
      this.logger.debug({
        msg: 'Handled exception',
        status,
        code,
        requestId,
        path: pathOnly(req.originalUrl ?? req.url),
      });
    }

    // Streaming errors still need the log above, but a committed/closed HTTP
    // response cannot carry a second JSON envelope. Terminate an incomplete
    // body instead of making it appear successful or throwing HEADERS_SENT.
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(status).json(body);
  }

  /** Map only known infrastructure codes. Never copy exception messages, stacks or driver metadata. */
  private diagnosticFromException(exception: unknown): string | undefined {
    if (!(exception instanceof Error)) return undefined;
    for (const error of [exception, exception.cause]) {
      if (!(error instanceof Error)) continue;
      const code =
        'code' in error ? error.code : 'errorCode' in error ? error.errorCode : undefined;
      if (this.isPrismaError(error)) {
        if (code === 'P2021' || code === 'P2022') return 'DATABASE_SCHEMA_MISMATCH';
        if (code === 'P1001' || code === 'P1002' || code === 'P2024') return 'DATABASE_UNAVAILABLE';
      }
      if (code === 'ECONNREFUSED') return 'CONNECTION_REFUSED';
      if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'UPSTREAM_TIMEOUT';
    }
    return undefined;
  }

  private normalize(exception: unknown): NormalizedError {
    if (exception instanceof AppError) {
      const code = PUBLIC_HTTP_CODES.has(exception.code)
        ? exception.code
        : this.mapHttpStatusToCode(exception.status);
      return {
        status: exception.status,
        code,
        message: this.defaultMessageFor(code, exception.status),
        details: exception.details,
        // AppError details are hand-built by domain code (e.g. the provider
        // onboarding 422's machine-readable missing-field list), never a raw
        // driver payload, so they are part of the contract in every
        // environment. Anything that could leak internals must not be put
        // here in the first place.
        detailsAreAuthored: true,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const resp = exception.getResponse();
      const candidate: unknown =
        typeof resp === 'object' && resp !== null && 'code' in resp ? resp.code : undefined;
      const code =
        typeof candidate === 'string' && PUBLIC_HTTP_CODES.has(candidate)
          ? candidate
          : this.mapHttpStatusToCode(status);
      return { status, code, message: this.defaultMessageFor(code, status) };
    }

    const err = exception as { code?: string; name?: string } | undefined;
    // Prisma known request errors — translated to stable domain codes so client
    // never sees driver-internal messages, schema names, or constraint names.
    switch (err?.code) {
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          code: 'CONFLICT',
          message: 'Resource already exists',
        };
      case 'P2003':
        return {
          status: HttpStatus.CONFLICT,
          code: 'CONFLICT',
          message: 'Related resource constraint violated',
        };
      case 'P2014':
        return {
          status: HttpStatus.CONFLICT,
          code: 'CONFLICT',
          message: 'Required relation violated',
        };
      case 'P2025':
        return { status: HttpStatus.NOT_FOUND, code: 'NOT_FOUND', message: 'Resource not found' };
      case 'P2034':
        return {
          status: HttpStatus.CONFLICT,
          code: 'CONFLICT',
          message: 'Transaction conflict, retry the request',
        };
      default:
        break;
    }
    // Catch-all for any other PrismaClient* error class (e.g. P2022 column
    // mismatch, validation errors, init failures, panics). The slice-2
    // outage shipped a leaking raw "column addresses.type does not exist"
    // string straight to the browser because P2022 fell through to the
    // dev-mode `exception.message` path below. Anything Prisma-shaped is
    // an infrastructure problem from the client's point of view —
    // collapse to a stable 500 with a safe message regardless of env. The
    // detail is still recorded in the structured server log above for
    // debugging.
    if (this.isPrismaError(exception)) {
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      };
    }
    // Mongoose validation / cast errors
    if (err?.name === 'ValidationError') {
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: 'Invalid document',
      };
    }
    if (err?.name === 'CastError') {
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: 'Invalid identifier',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    };
  }

  // True when the exception originates from any @prisma/client error
  // class. We match by class name so we don't have to import the Prisma
  // error classes here (and accidentally couple the HTTP layer to the
  // Prisma client). Names checked: PrismaClientKnownRequestError,
  // PrismaClientUnknownRequestError, PrismaClientValidationError,
  // PrismaClientInitializationError, PrismaClientRustPanicError.
  private isPrismaError(exception: unknown): boolean {
    if (exception === null || typeof exception !== 'object') return false;
    const ctorName = (exception as { constructor?: { name?: string } }).constructor?.name;
    if (typeof ctorName === 'string' && ctorName.startsWith('PrismaClient')) return true;
    // PrismaClientValidationError doesn't always carry a `.code`. Detect
    // it by `.name` as a defensive secondary signal.
    const errName = (exception as { name?: string }).name;
    if (typeof errName === 'string' && errName.startsWith('PrismaClient')) return true;
    return false;
  }

  // Safe, user-facing default message for an error we know the code of but
  // that wasn't given an explicit `message` at throw time. Keeps the wire
  // free of framework-derived strings like "Unauthorized Exception" and
  // gives the frontend something non-alarming to fall back on when it
  // doesn't yet recognize a code.
  private defaultMessageFor(code: string, status: number): string {
    switch (code) {
      case 'AUTH_INVALID_CREDENTIALS':
        return 'Unable to sign in.';
      case 'AUTH_ACCOUNT_LOCKED':
        return 'Account temporarily locked. Please try again later.';
      case 'AUTH_ACCOUNT_SUSPENDED':
        return 'This account has been suspended.';
      case 'AUTH_SIGNUP_REQUIRED':
        return 'Complete your registration to continue.';
      case 'AUTH_ACCOUNT_UNVERIFIED':
        return 'Please verify your email before signing in.';
      case 'AUTH_REFRESH_INVALID':
        return 'Your session has expired. Please sign in again.';
      case 'AUTH_TOKEN_EXPIRED':
        return 'Your session has expired. Please sign in again.';
      case 'AUTH_CSRF_FAILED':
        return 'Request rejected. Please refresh the page and try again.';
      case 'AUTH_AMBIGUOUS_TRANSPORT':
        return 'Request rejected.';
      case 'AUTH_MFA_REQUIRED':
        return 'Additional verification is required.';
      case 'AUTH_OTP_INVALID':
        return 'Incorrect code.';
      case 'AUTH_OTP_EXPIRED':
        return 'This code has expired.';
      case 'AUTH_OTP_LOCKED':
        return 'Too many attempts. Please sign in again.';
      case 'AUTH_OTP_RESEND_EXCEEDED':
        return 'Resend limit reached. Please sign in again.';
      default:
        break;
    }
    switch (status) {
      case 400:
        return 'Invalid request.';
      case 401:
        return 'Authentication required.';
      case 403:
        return 'You do not have permission to perform this action.';
      case 404:
        return 'Resource not found.';
      case 409:
        return 'Conflict with the current state of the resource.';
      case 429:
        return 'Too many requests. Please try again shortly.';
      default:
        return status >= 500 ? 'Internal server error' : 'Request failed.';
    }
  }

  private mapHttpStatusToCode(status: number): AppErrorCode | string {
    switch (status) {
      case 400:
        return 'VALIDATION_ERROR';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 429:
        return 'RATE_LIMITED';
      case 503:
        return 'DEPENDENCY_UNAVAILABLE';
      default:
        return status >= 500 ? 'INTERNAL_ERROR' : `HTTP_${status}`;
    }
  }
}
