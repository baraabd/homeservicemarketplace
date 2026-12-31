import { Module } from '@nestjs/common';

import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { ProviderCapabilityModule } from '../provider/capability/provider-capability.module';
import {
  CertifiedDirectoryController,
  PublicDirectoryController,
} from './certified-directory.controller';
import { CertifiedDirectoryService } from './certified-directory.service';
import {
  PublicProfileConsentController,
  PublicProfilePageController,
} from './public-profile-consent.controller';
import { PublicProfileConsentService } from './public-profile-consent.service';
import { RequestOutboxModule } from './outbox/request-outbox.module';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';
import { RequestMediaModule } from '../media/request-media.module';
import { RequestIntakeModule } from '../request-intake/request-intake.module';

// Service-request module (Sprint 1, slice 3). The repositories are
// provided globally by PersistenceModule and TransactionRunner by
// PrismaModule; this module needs AuthenticationModule for the
// JwtAuthGuard / CsrfGuard it applies on every endpoint.
//
// Sprint 6 — NotificationsModule is no longer imported. create() enqueues an
// outbox event instead of fanning out inline, so this module no longer needs
// to know how a notification is written or who receives one. The delivery
// side lives in ./outbox (RequestOutboxModule), wired to the worker by
// AppModule. OutboxRepository comes from the @Global OutboxModule.
@Module({
  imports: [
    AuthenticationModule,
    RequestMediaModule,
    RequestIntakeModule,
    RequestOutboxModule,
    ProviderCapabilityModule,
  ],
  controllers: [
    RequestsController,
    CertifiedDirectoryController,
    PublicDirectoryController,
    PublicProfileConsentController,
    PublicProfilePageController,
  ],
  providers: [RequestsService, CertifiedDirectoryService, PublicProfileConsentService],
  exports: [RequestsService],
})
export class RequestsModule {}
