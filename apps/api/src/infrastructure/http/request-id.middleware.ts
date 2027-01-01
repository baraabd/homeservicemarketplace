import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isSafeCorrelationId } from '../telemetry/trace-context';

export const REQUEST_ID_HEADER = 'x-request-id';

// Correlation labels never reuse database IDs or echo OTP-shaped input.
export function newCorrelationLabel(): string {
  return 'req_' + randomBytes(16).toString('base64url');
}

export function acceptsCorrelationLabel(value: unknown): value is string {
  return (
    isSafeCorrelationId(value) &&
    !/^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|c[a-z0-9]{24}|[0-9]{6,15}|[a-z0-9_-]{32}|wa_login_.+)$/iu.test(
      value,
    )
  );
}

// Body parsing can fail before the normal request ID middleware runs.
export function safeRequestId(req: Request): string | undefined {
  if (acceptsCorrelationLabel(req.id)) return req.id;
  const incoming = req.header(REQUEST_ID_HEADER);
  return acceptsCorrelationLabel(incoming) ? incoming : undefined;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    // pino-http validates or generates an id before this middleware runs.
    // Reuse it so request logs, response headers and error envelopes agree.
    const id = safeRequestId(req) ?? newCorrelationLabel();
    req.id = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
  }
}
