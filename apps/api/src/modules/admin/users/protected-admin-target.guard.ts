import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AppConfigService } from '../../../config/app-config.service';
import { isSafeCorrelationId } from '../../../infrastructure/telemetry/trace-context';
import { AppError } from '../../../shared/errors/app-error';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { isPrimaryAdminId } from '../../iam/authorization/primary-admin';
import { AdminAuditService } from '../admin-audit.service';

/**
 * Protect the target independently of the caller's authority. Runs after
 * authentication and CSRF, before the actor-only primary check. Record a
 * refusal outside a mutation transaction so rollback cannot erase it.
 */
@Injectable()
export class ProtectedAdminTargetGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly audit: AdminAuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const request = ctx.switchToHttp().getRequest<{
      id?: unknown;
      user?: AuthenticatedUser;
      params: { userId: string };
    }>();
    const targetUserId = request.params.userId;
    if (!isPrimaryAdminId(targetUserId, this.config)) return true;
    if (request.user) {
      await this.audit.record({
        adminUserId: request.user.id,
        type: 'PRIMARY_ADMIN_CHANGE_DENIED',
        requestId: isSafeCorrelationId(request.id) ? request.id : undefined,
        // Use the registered handler name, never a request body or reason.
        metadata: { targetUserId, action: ctx.getHandler().name },
      });
    }
    throw new AppError('FORBIDDEN', 'The primary administrator is protected.', 403);
  }
}
