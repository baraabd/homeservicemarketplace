import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { hasCurrentAdminMembership } from '../../authorization/current-admin';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { hasStaffRole, validStaffRoles } from '@homeservicemarketplace/contracts';
import { STAFF_ACCESS_KEY } from '../decorators/staff-access.decorator';
import { TECHNICAL_ACCESS_KEY } from '../decorators/technical-access.decorator';
import type { AuthenticatedUser } from '../types/authenticated-user';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return this.activateProtected(context);
  }

  private async activateProtected(context: ExecutionContext): Promise<boolean> {
    if (!(await super.canActivate(context))) return false;
    const user = context.switchToHttp().getRequest<{ user: AuthenticatedUser }>().user;
    const technicalRoute = this.reflector.getAllAndOverride<boolean>(TECHNICAL_ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    // A stale dual-role token cannot escape technical confinement after its
    // current admin membership is removed, even on routes without RolesGuard.
    if (
      user.roles.includes('technical') &&
      user.roles.includes('admin') &&
      !technicalRoute &&
      !(await hasCurrentAdminMembership(this.prisma.client, user.id))
    ) {
      throw new ForbiddenException({ code: 'FORBIDDEN' });
    }
    return true;
  }

  // Normalize auth errors to a stable code; passport-jwt leaks various
  // strings otherwise.
  handleRequest<TUser>(
    err: Error | null,
    user: TUser,
    _info?: unknown,
    context?: ExecutionContext,
  ): TUser {
    if (err || !user) {
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    }
    const roles = (user as { roles?: unknown }).roles;
    if (Array.isArray(roles) && hasStaffRole(roles)) {
      if (
        !validStaffRoles(roles) ||
        !context ||
        !this.reflector.getAllAndOverride<boolean>(STAFF_ACCESS_KEY, [
          context.getHandler(),
          context.getClass(),
        ])
      )
        throw new ForbiddenException({ code: 'FORBIDDEN' });
    }
    // Dedicated technical staff stay within the response console. Combined
    // admin/technical accounts still pass the ordinary admin/permission guards.
    if (Array.isArray(roles) && roles.includes('technical') && !roles.includes('admin')) {
      const allowed =
        context &&
        this.reflector.getAllAndOverride<boolean>(TECHNICAL_ACCESS_KEY, [
          context.getHandler(),
          context.getClass(),
        ]);
      if (!allowed) throw new ForbiddenException({ code: 'FORBIDDEN' });
    }
    return user;
  }
}
