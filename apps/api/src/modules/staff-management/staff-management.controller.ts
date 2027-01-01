import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Permissions } from '../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { PermissionsGuard } from '../iam/authorization/guards/permissions.guard';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { StaffManagementService, TEAM_ADMIN_PERMISSIONS } from './staff-management.service';

@UseGuards(JwtAuthGuard, RolesGuard, PrimaryAdminGuard, PermissionsGuard, CsrfGuard)
@Roles('admin')
@Permissions(...TEAM_ADMIN_PERMISSIONS)
@Controller({ path: 'admin/team', version: '1' })
export class StaffManagementController {
  constructor(private readonly service: StaffManagementService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.list(actor.id);
  }

  @Post('invite')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Header('Cache-Control', 'private, no-store')
  invite(@CurrentUser() actor: AuthenticatedUser, @Body() input: unknown) {
    return this.service.invite(actor.id, input);
  }

  @Post(':id')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Header('Cache-Control', 'private, no-store')
  change(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.service.change(actor.id, id, input);
  }
}
