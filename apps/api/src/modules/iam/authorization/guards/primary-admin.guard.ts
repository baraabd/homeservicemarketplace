import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AppConfigService } from '../../../../config/app-config.service';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import type { AuthenticatedUser } from '../../authentication/types/authenticated-user';
import { assertPrimaryAdmin } from '../primary-admin';

@Injectable()
export class PrimaryAdminGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const user = ctx.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user;
    if (!user) throw new ForbiddenException({ code: 'FORBIDDEN' });
    await assertPrimaryAdmin(user.id, this.prisma.client, this.config);
    return true;
  }
}
