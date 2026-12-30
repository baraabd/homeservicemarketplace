import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../../iam/authentication/authentication.module';
import { AuthorizationModule } from '../../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { SearchConsoleService } from './search-console.service';
import { TrackingAdminController } from './tracking-admin.controller';
import { TrackingAdminService } from './tracking-admin.service';
import { TrackingExplorerRepository } from './tracking-explorer.repository';
import { TrackingReportsRepository } from './tracking-reports.repository';

@Module({
  imports: [AuthenticationModule, AuthorizationModule],
  controllers: [TrackingAdminController],
  providers: [
    CurrentAdminGuard,
    SearchConsoleService,
    TrackingAdminService,
    TrackingExplorerRepository,
    TrackingReportsRepository,
  ],
})
export class TrackingAdminModule {}
