import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import type { MoneyAccessResponse } from '@homeservicemarketplace/contracts';

import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';

/** Explain the existing role/permission boundary before the UI requests private
 * financial data. Actual money reads and commands retain their own guards.
 */
@UseGuards(JwtAuthGuard)
@Controller({ path: 'money', version: '1' })
export class MoneyAccessController {
  constructor(private readonly permissions: PermissionResolverService) {}

  @Get('access')
  @Header('Cache-Control', 'private, no-store')
  async get(@CurrentUser() user: AuthenticatedUser): Promise<MoneyAccessResponse> {
    if (!user.roles.includes('provider')) {
      return { canReadSelf: false, canPurchaseSelf: false };
    }
    // Match RolesGuard plus the money endpoints' uncached PermissionsGuard.
    // In particular, VIEW_EARNINGS and administrator status grant neither.
    const granted = await this.permissions.resolveFreshForUser(user.id);
    return {
      canReadSelf: granted.has('money:read:self'),
      canPurchaseSelf: granted.has('money:purchase:self'),
    };
  }
}
