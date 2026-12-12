import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';

/** Re-read membership so out-of-band revocation cannot retain incident-console access. */
@Injectable()
export class TechnicalStaffGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const actor = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user;
    const user =
      actor &&
      (await this.prisma.client.user.findFirst({
        where: {
          id: actor.id,
          isActive: true,
          status: 'ACTIVE',
          deletedAt: null,
          userRoles: { some: { role: { name: { in: ['admin', 'technical'] }, deletedAt: null } } },
        },
        select: { id: true },
      }));
    if (!user) throw new ForbiddenException({ code: 'FORBIDDEN' });
    return true;
  }
}
