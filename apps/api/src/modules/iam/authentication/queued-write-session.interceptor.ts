import { hasStaffRole } from '@homeservicemarketplace/contracts';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';
import { Observable } from 'rxjs';

import { withWriteRecheck } from '../../../infrastructure/prisma/marketplace-write-admission';
import { SessionValidationService } from './services/session-validation.service';
import type { AuthenticatedUser } from './types/authenticated-user';

/** Run after guards. Capture only signed session facts, never the request,
 * bearer token, body or headers. The ordinary no-wait path adds no DB read. */
@Injectable()
export class QueuedWriteSessionInterceptor implements NestInterceptor {
  constructor(private readonly sessions: SessionValidationService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType() !== 'http') return next.handle();
    const { method, user } = context.switchToHttp().getRequest<{
      method: string;
      user?: AuthenticatedUser;
    }>();
    if (!user || method === 'GET' || method === 'HEAD' || method === 'OPTIONS')
      return next.handle();

    const { id: userId, sessionId, jti, accessExpiresAtSeconds } = user;
    const staffRoles = user.roles && hasStaffRole(user.roles) ? { staffRoles: user.roles } : {};
    const requireLiveToken = () => {
      if (
        !accessExpiresAtSeconds ||
        !Number.isSafeInteger(accessExpiresAtSeconds) ||
        accessExpiresAtSeconds * 1_000 <= Date.now()
      ) {
        throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
      }
    };
    const recheck = async () => {
      requireLiveToken();
      await this.sessions.assertSessionActive({ userId, sessionId, jti, ...staffRoles });
      requireLiveToken();
    };

    // Nest's handler is lazy. Both creation and subscription must run in
    // this request's context, including when another interceptor awaits.
    return new Observable((observer) =>
      withWriteRecheck(recheck, () => next.handle().subscribe(observer)),
    );
  }
}
