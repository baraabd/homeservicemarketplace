import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import {
  AnnualCatalogAdminController,
  AnnualCatalogProviderController,
} from './annual-catalog.controller';
import { AnnualCatalogService } from './annual-catalog.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule],
  controllers: [AnnualCatalogAdminController, AnnualCatalogProviderController],
  providers: [AnnualCatalogService, CurrentAdminGuard],
})
export class AnnualPlansModule {}
