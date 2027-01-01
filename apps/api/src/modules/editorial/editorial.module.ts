import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { EditorialAdminController, PublishedGuideController } from './editorial.controller';
import { EditorialService } from './editorial.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule],
  controllers: [EditorialAdminController, PublishedGuideController],
  exports: [EditorialService],
  providers: [CurrentAdminGuard, EditorialService],
})
export class EditorialModule {}
