import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { TECHNICAL_ACCESS_KEY } from '../decorators/technical-access.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    return super.canActivate(context);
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
    if (Array.isArray(roles) && roles.includes('technical')) {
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
