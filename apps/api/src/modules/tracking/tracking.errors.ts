import {
  HttpException,
  Injectable,
  Logger,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { tap } from 'rxjs';
import { safeRequestId } from '../../infrastructure/http/request-id.middleware';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AppError } from '../../shared/errors/app-error';
import { noteError } from './tracking.leads';
import { fromHeader } from './tracking.repository';
import { uuid } from './tracking.schema';

export function classifyFailure(path: string, status: number) {
  const isUpload = /^\/v1\/(?:media\/|me\/provider\/(?:verification|onboarding\/avatar))/.test(
    path,
  );
  if (isUpload)
    return {
      error_code: 'document_upload_failed',
      step_name: 'documents_uploaded',
      error_category: 'document',
    } as const;
  if (path === '/v1/auth/verify-otp' && [400, 401].includes(status))
    return {
      error_code: 'otp_invalid_or_expired',
      step_name: 'otp_verified',
      error_category: 'otp',
    } as const;
  if (status < 500 && status !== 408) return;
  if (['/v1/auth/resend-otp', '/v1/auth/register', '/v1/auth/login'].includes(path))
    return {
      error_code: 'otp_delivery_failed',
      step_name: 'otp_sent',
      error_category: 'otp',
    } as const;
  if (path.startsWith('/v1/me/provider/onboarding') || path === '/v1/auth/verify-otp')
    return {
      error_code: status === 408 || status === 504 ? 'api_timeout' : 'server_5xx',
      step_name: path.endsWith('verify-otp') ? 'otp_verified' : 'category_selected',
      error_category: 'server',
    } as const;
  return;
}

@Injectable()
export class TrackingErrorInterceptor implements NestInterceptor {
  private readonly logger = new Logger(TrackingErrorInterceptor.name);
  constructor(private readonly db: PrismaService) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.header('x-tracking-session');
    if (!header || req.method === 'GET') return next.handle();
    const id = safeRequestId(req);
    if (!id || !uuid.safeParse(id).success) return next.handle();
    const path = req.path;
    return next.handle().pipe(
      tap({
        error: (error: unknown) => {
          const status =
            error instanceof HttpException
              ? error.getStatus()
              : error instanceof AppError
                ? error.status
                : 500;
          const fields = classifyFailure(path, status);
          if (!fields) return;
          void this.db.client
            .$transaction(async (tx) => {
              const s = await fromHeader(tx, header);
              if (!s || s.role === 'visitor') return;
              await noteError(
                tx,
                s,
                id,
                new Date(),
                { ...fields, http_status: status, trace_id: id },
                true,
              );
            })
            .catch(() => this.logger.warn({ code: 'TRACKING_ERROR_WRITE_FAILED', requestId: id }));
        },
      }),
    );
  }
}
