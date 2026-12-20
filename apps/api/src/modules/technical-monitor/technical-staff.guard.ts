import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';

/** Re-read membership on entry and inside the transaction for sensitive writes. */
export async function requireTechnicalStaff(db: Pick<PrismaTx, 'user'>, actorId: string) {
  const user = await db.user.findFirst({
    where: {
      id: actorId,
      isActive: true,
      status: 'ACTIVE',
      deletedAt: null,
      userRoles: { some: { role: { name: 'technical', deletedAt: null } } },
    },
    select: { id: true },
  });
  if (!user) throw new ForbiddenException({ code: 'FORBIDDEN' });
}

@Injectable()
export class TechnicalStaffGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const actor = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user;
    if (!actor) throw new ForbiddenException({ code: 'FORBIDDEN' });
    await requireTechnicalStaff(this.prisma.client, actor.id);
    return true;
  }
}
