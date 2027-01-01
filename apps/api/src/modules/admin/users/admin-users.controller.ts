import { PrimaryAdminGuard } from '../../iam/authorization/guards/primary-admin.guard';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type {
  ActivityPage,
  AdminUserMutationResponse,
  AdminUserSummary,
  ListAdminRolesResponse,
  ListAdminUsersResponse,
} from '@homeservicemarketplace/contracts';

import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { DisputePrivacyInterceptor } from '../../disputes/dispute-privacy.interceptor';
import { AdminActivityService } from '../activity/activity.service';
import { AdminDirectoryQueryPipe, type AdminDirectoryQuery } from './dto/list-admin-users.query';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { AdminUserRolesService } from './admin-user-roles.service';
import { ROLE_EDITOR_PERMISSIONS } from './admin-user-role.policy';
import { AdminUsersService } from './admin-users.service';
import { ProtectedAdminTargetGuard } from './protected-admin-target.guard';

// /v1/admin/users — Admin user control (Sprint 6.1).
//
// JwtAuthGuard + RolesGuard('admin'); mutations also use CsrfGuard.
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller({ path: 'admin/users', version: '1' })
export class AdminUsersController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly memberships: AdminUserRolesService,
    private readonly activity: AdminActivityService,
  ) {}

  @UseGuards(CurrentAdminGuard, PermissionsGuard)
  @UseInterceptors(DisputePrivacyInterceptor)
  @Permissions('user:read:any')
  @Get()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query(AdminDirectoryQueryPipe) query: AdminDirectoryQuery,
  ): Promise<ListAdminUsersResponse | ActivityPage<'users'>> {
    if ('view' in query) {
      return this.activity.list(actor.id, 'users', { ...query, q: query.query ?? query.q });
    }
    return this.users.list(query);
  }

  @UseGuards(CurrentAdminGuard, PermissionsGuard)
  @Permissions('user:read:any')
  @Get(':userId')
  @HttpCode(HttpStatus.OK)
  async detail(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId') userId: string,
  ): Promise<AdminUserSummary> {
    return this.memberships.describe(admin.id, await this.users.detail(userId));
  }

  @UseGuards(
    CsrfGuard,
    CurrentAdminGuard,
    ProtectedAdminTargetGuard,
    PermissionsGuard,
    PrimaryAdminGuard,
  )
  @Permissions(...ROLE_EDITOR_PERMISSIONS)
  @Patch(':userId/roles')
  @HttpCode(HttpStatus.OK)
  changeRole(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId') userId: string,
    @Body() body: UpdateUserRoleDto,
  ): Promise<AdminUserMutationResponse> {
    return this.memberships.change(admin.id, userId, body);
  }

  // Sprint 6.1 canonical PATCH path. The body's `status` is the
  // target value (ACTIVE / SUSPENDED / LOCKED). The legacy
  // /suspend and /restore POST routes below stay callable for
  // backward compat with the existing hsm-admin Postman folder 20.
  // R17-D (D-4): changing who can sign in is a write, so it needs the
  // existing user-write grant, resolved fresh, not just the admin role that
  // reading the same user already exceeds.
  @UseGuards(CsrfGuard, ProtectedAdminTargetGuard, PermissionsGuard)
  @Permissions('user:write:any')
  @Patch(':userId/status')
  @HttpCode(HttpStatus.OK)
  setStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId') userId: string,
    @Body() body: UpdateUserStatusDto,
  ): Promise<AdminUserMutationResponse> {
    return this.users.setStatus(admin.id, userId, body);
  }

  @UseGuards(CsrfGuard, ProtectedAdminTargetGuard, PermissionsGuard)
  @Permissions('user:write:any')
  @Post(':userId/suspend')
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId') userId: string,
  ): Promise<AdminUserMutationResponse> {
    return this.users.suspend(admin.id, userId);
  }

  @UseGuards(CsrfGuard, ProtectedAdminTargetGuard, PermissionsGuard)
  @Permissions('user:write:any')
  @Post(':userId/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId') userId: string,
  ): Promise<AdminUserMutationResponse> {
    return this.users.restore(admin.id, userId);
  }
}

// /v1/admin/roles — read-only list of every Role row, used by the
// User Control filter chips so the UI never hardcodes role names.
// Lives in the same file because it's a one-method controller and
// shares the AdminUsersService dependency tree.
@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard)
@Roles('admin')
@Controller({ path: 'admin/roles', version: '1' })
export class AdminRolesController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  list(): Promise<ListAdminRolesResponse> {
    return this.users.listRoles();
  }
}
