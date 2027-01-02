import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { ProviderCapabilityModule } from '../provider/capability/provider-capability.module';
import { NeighborhoodReviewController } from './neighborhood-review.controller';
import { NeighborhoodReviewService } from './neighborhood-review.service';
import {
  NeighborhoodContextController,
  NeighborhoodDocumentsController,
} from './neighborhood.controller';
import { NeighborhoodCatalogService } from './neighborhood-catalog.service';
import { NeighborhoodIndexabilityService } from './neighborhood-indexability.service';
import { NeighborhoodPublicationService } from './neighborhood-publication.service';
import { NeighborhoodCacheService } from './neighborhood-cache.service';

@Module({
  imports: [AuthenticationModule, AuthorizationModule, ProviderCapabilityModule],
  controllers: [
    NeighborhoodDocumentsController,
    NeighborhoodContextController,
    NeighborhoodReviewController,
  ],
  providers: [
    CurrentAdminGuard,
    NeighborhoodReviewService,
    NeighborhoodCatalogService,
    NeighborhoodIndexabilityService,
    NeighborhoodPublicationService,
    NeighborhoodCacheService,
  ],
})
export class NeighborhoodModule {}
