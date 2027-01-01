import { StoreController, StoreHookController } from './store.controller';
import { StoreService } from './store.service';
import { Module } from '@nestjs/common';
import { TechnicalIncidentsModule } from '../technical-monitor/technical-incidents.module';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import {
  AnnualCatalogAdminController,
  AnnualCatalogProviderController,
  PublicAnnualPlansController,
} from './annual-catalog.controller';
import { AnnualCatalogService } from './annual-catalog.service';
import { AnnualSandboxController } from './annual-sandbox.controller';
import { AnnualSandboxService } from './annual-sandbox.service';

import { StorageModule } from '../../infrastructure/storage/storage.module';
import { AuditModule } from '../iam/audit/audit.module';
import { LedgerModule } from '../money/ledger/ledger.module';
import { SubscriptionsModule } from '../money/subscriptions/subscriptions.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProviderVerificationModule } from '../provider/verification/provider-verification.module';
import { ShamCashAdminController, ShamCashProviderController } from './shamcash.controller';
import { ShamCashService } from './shamcash.service';
import { ShamCashReceiptService } from './shamcash-receipt.service';

@Module({
  imports: [
    AuthenticationModule,
    AuthorizationModule,
    StorageModule,
    TechnicalIncidentsModule,
    AuditModule,
    LedgerModule,
    SubscriptionsModule,
    NotificationsModule,
    ProviderVerificationModule,
  ],
  controllers: [
    StoreController,
    StoreHookController,
    PublicAnnualPlansController,
    AnnualCatalogAdminController,
    AnnualSandboxController,
    AnnualCatalogProviderController,
    ShamCashAdminController,
    ShamCashProviderController,
  ],
  exports: [ShamCashService, ShamCashReceiptService],
  providers: [
    StoreService,
    AnnualCatalogService,
    AnnualSandboxService,
    CurrentAdminGuard,
    ShamCashService,
    ShamCashReceiptService,
  ],
})
export class AnnualPlansModule {}
