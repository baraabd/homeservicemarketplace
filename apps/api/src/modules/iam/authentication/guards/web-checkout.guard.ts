import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { AppConfigService } from '../../../../config/app-config.service';
import { configuredCorsOrigins } from '../../../../infrastructure/http/cors-policy';
import type { AuthenticatedUser } from '../types/authenticated-user';

/**
 * Applies only to external purchases of digital plans. JwtAuthGuard supplies
 * both the stored client kind and the transport that actually authenticated.
 * Request headers may disqualify a session but cannot grant browser access.
 */
@Injectable()
export class WebCheckoutGuard implements CanActivate {
  private readonly origins: Set<string>;

  constructor(private readonly config: AppConfigService) {
    this.origins = new Set(
      configuredCorsOrigins(config.get('FRONTEND_URL'), config.get('CORS_ORIGINS') ?? []),
    );
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const hint = req.header('x-client-kind')?.toLowerCase();
    if (
      req.user?.clientKind !== 'WEB' ||
      req.authTransport !== 'cookie' ||
      (hint !== undefined && hint !== 'web') ||
      req.header('x-refresh-token') !== undefined ||
      req.header('authorization') !== undefined
    )
      return false;

    const origin = req.header('origin');
    // Same-origin browser reads often omit Origin. Neither bundled shell is
    // a web checkout origin, even when permitted by the API's general CORS.
    if (origin === undefined) return true;
    if (origin === 'capacitor://localhost' || origin === 'https://localhost') return false;
    if (this.origins.has(origin)) return true;
    // Development servers and isolated browser suites may bind ephemeral ports.
    return (
      !this.config.isProduction && /^https?:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}$/u.test(origin)
    );
  }
}
