import type { ActivitySection } from '@homeservicemarketplace/contracts';
import { Controller, Get, Header, Param, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { DisputePrivacyInterceptor } from '../../disputes/dispute-privacy.interceptor';
import { ActivityQueryDto } from './activity-query';
import { AdminActivityService } from './activity.service';

@Controller({ path: 'admin/activity', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, PermissionsGuard)
@UseInterceptors(DisputePrivacyInterceptor)
@Roles('admin')
@Permissions('user:read:any')
export class AdminActivityController {
  constructor(private readonly activity: AdminActivityService) {}
  @Get('summary')
  @Header('Cache-Control', 'private, no-store')
  summary(@CurrentUser() actor: AuthenticatedUser, @Query() query: ActivityQueryDto) {
    return this.activity.summary(actor.id, query);
  }
  @Get(':section')
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('section') section: ActivitySection,
    @Query() query: ActivityQueryDto,
  ) {
    return this.activity.list(actor.id, section, query);
  }
  @Get(':section/:id')
  @Header('Cache-Control', 'private, no-store')
  read(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('section') section: string,
    @Param('id') id: string,
  ) {
    return this.activity.read(actor.id, section, id);
  }
}
