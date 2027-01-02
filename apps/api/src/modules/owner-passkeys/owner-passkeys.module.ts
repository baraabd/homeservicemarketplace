import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Module,
  type NestInterceptor,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { Response } from 'express';
import { AppConfigService } from '../../config/app-config.service';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { isPrimaryAdminId } from '../iam/authorization/primary-admin';
import { sensitiveOwnerAction } from './decision-policy';
import { OwnerPasskeysController } from './owner-passkeys.controller';
import { OwnerPasskeysService } from './owner-passkeys.service';
import type { OwnerRequest } from './passkey-context';

/** Nest runs interceptors after the existing JWT, CSRF and role guards.
 * A step-up can only restrict a decision. It cannot grant permissions. */
@Injectable()
export class OwnerDecisionInterceptor implements NestInterceptor {
  constructor(
    private readonly config: AppConfigService,
    private readonly service: OwnerPasskeysService,
  ) {}
  async intercept(ctx: ExecutionContext, next: CallHandler) {
    if (ctx.getType() !== 'http') return next.handle();
    const http = ctx.switchToHttp();
    const req = http.getRequest<OwnerRequest>();
    if (!req.user || !isPrimaryAdminId(req.user.id, this.config)) return next.handle();
    const action = sensitiveOwnerAction(ctx);
    if (action) {
      http.getResponse<Response>().setHeader('Cache-Control', 'private, no-store');
      await this.service.authorize(req, action);
    }
    return next.handle();
  }
}

@Module({
  imports: [AuthenticationModule, AuthorizationModule],
  controllers: [OwnerPasskeysController],
  providers: [
    OwnerPasskeysService,
    { provide: APP_INTERCEPTOR, useClass: OwnerDecisionInterceptor },
  ],
})
export class OwnerPasskeysModule {}
