import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { AppConfigService } from '../../../../config/app-config.service';
import { authCookieNames } from '../helpers/cookies';

/** Absence is anonymous; any presented access credential takes the full JWT path. */
@Injectable()
export class OptionalSessionAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly config: AppConfigService) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const hasAccessCookie = Object.prototype.hasOwnProperty.call(
      cookies ?? {},
      authCookieNames(this.config).access,
    );
    if (!hasAccessCookie && request.header('authorization') === undefined) {
      request.user = undefined;
      return true;
    }
    // Unlike the public-route guard, this deliberately ignores @Public():
    // the decorator only prevents the global guard from rejecting guests.
    return super.canActivate(context);
  }

  handleRequest<TUser>(error: Error | null, user: TUser): TUser {
    if (error || !user) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    return user;
  }
}
