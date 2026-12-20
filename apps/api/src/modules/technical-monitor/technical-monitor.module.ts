import { Module } from '@nestjs/common';
import { AuditModule } from '../iam/audit/audit.module';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { RealtimeMonitorController, RuntimePolicyController } from './realtime-policy.controller';
import { RealtimePolicyService } from './realtime-policy.service';
import { TechnicalAuthService } from './technical-auth.service';
import { TechnicalIncidentsModule } from './technical-incidents.module';
import {
  TechnicalAccountsController,
  TechnicalAuthController,
  TechnicalIncidentsController,
} from './technical-monitor.controller';
import { TechnicalStartupController } from './technical-startup.controller';
import { TechnicalStaffGuard } from './technical-staff.guard';

@Module({
  imports: [AuthenticationModule, AuthorizationModule, AuditModule, TechnicalIncidentsModule],
  controllers: [
    TechnicalAuthController,
    TechnicalIncidentsController,
    TechnicalAccountsController,
    TechnicalStartupController,
    RealtimeMonitorController,
    RuntimePolicyController,
  ],
  providers: [TechnicalAuthService, TechnicalStaffGuard, CurrentAdminGuard, RealtimePolicyService],
})
export class TechnicalMonitorModule {}
