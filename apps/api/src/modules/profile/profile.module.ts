import { Module } from '@nestjs/common';

import { AuditModule } from '../iam/audit/audit.module';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

// Profile module (cross-sprint stabilization). Repositories
// (UserRepository, UserProfileRepository) are provided globally by
// PersistenceModule; TransactionRunner by PrismaModule.
// AuthenticationModule supplies the JwtAuthGuard / CsrfGuard guards.
@Module({
  imports: [AuthenticationModule, AuditModule],
  controllers: [ProfileController, AccountDeletionController],
  providers: [ProfileService, AccountDeletionService],
  exports: [ProfileService],
})
export class ProfileModule {}
