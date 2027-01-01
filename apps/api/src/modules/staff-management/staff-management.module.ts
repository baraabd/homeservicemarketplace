import { AuthChannelModule } from '../../infrastructure/auth-channel/auth-channel.module';
import { Module } from '@nestjs/common';
import { AdminAuditService } from '../admin/admin-audit.service';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { StaffManagementController } from './staff-management.controller';
import { StaffManagementService } from './staff-management.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule, AuthChannelModule],
  controllers: [StaffManagementController],
  providers: [AdminAuditService, StaffManagementService],
})
export class StaffManagementModule {}
