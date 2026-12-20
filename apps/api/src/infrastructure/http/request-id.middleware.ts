import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isSafeCorrelationId } from '../telemetry/trace-context';

export const REQUEST_ID_HEADER = 'x-request-id';

// Body parsing can fail before the normal request ID middleware runs.
export function safeRequestId(req: Request): string | undefined {
  if (isSafeCorrelationId(req.id)) return req.id;
  const incoming = req.header(REQUEST_ID_HEADER);
  return isSafeCorrelationId(incoming) ? incoming : undefined;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    // pino-http validates or generates an id before this middleware runs.
    // Reuse it so request logs, response headers and error envelopes agree.
    const id = safeRequestId(req) ?? randomUUID();
    req.id = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
  }
}
