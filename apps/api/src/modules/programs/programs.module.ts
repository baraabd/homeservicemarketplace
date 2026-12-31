import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import {
  AdminProgramsController,
  MyProgramsController,
  ProgramOfferController,
} from './programs.controller';
import { ProgramEngine } from './program-engine';
import { ProgramsService } from './programs.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule],
  controllers: [ProgramOfferController, MyProgramsController, AdminProgramsController],
  providers: [CurrentAdminGuard, ProgramsService, ProgramEngine],
})
export class ProgramsModule {}
