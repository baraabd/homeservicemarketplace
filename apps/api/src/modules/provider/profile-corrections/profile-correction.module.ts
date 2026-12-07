import { Module } from '@nestjs/common';
import { AdminAuditService } from '../../admin/admin-audit.service';
import { AuditModule } from '../../iam/audit/audit.module';
import { AuthenticationModule } from '../../iam/authentication/authentication.module';
import { AuthorizationModule } from '../../iam/authorization/authorization.module';
import {
  AdminProviderProfileCorrectionController,
  ProviderProfileCorrectionController,
} from './profile-correction.controller';
import { ProviderProfileCorrectionService } from './profile-correction.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule, AuditModule],
  controllers: [AdminProviderProfileCorrectionController, ProviderProfileCorrectionController],
  providers: [ProviderProfileCorrectionService, AdminAuditService],
})
export class ProviderProfileCorrectionModule {}
