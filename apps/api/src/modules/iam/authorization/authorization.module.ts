import { PrimaryAdminGuard } from './guards/primary-admin.guard';
import { Module } from '@nestjs/common';

import { PermissionsGuard } from './guards/permissions.guard';
import { RolesGuard } from './guards/roles.guard';
import { PermissionResolverService } from './services/permission-resolver.service';

@Module({
  providers: [PermissionResolverService, RolesGuard, PermissionsGuard, PrimaryAdminGuard],
  exports: [PermissionResolverService, RolesGuard, PermissionsGuard, PrimaryAdminGuard],
})
export class AuthorizationModule {}
