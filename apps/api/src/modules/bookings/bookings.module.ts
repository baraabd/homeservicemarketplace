import { Module } from '@nestjs/common';
import {
  ProviderLocationController,
  SeekerLocationController,
} from './technician-location.controller';
import { TechnicianLocationService } from './technician-location.service';
import { CashAutoCloseJob } from './cash-auto-close.job';

import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProviderCapabilityModule } from '../provider/capability/provider-capability.module';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

// Bookings module (Sprint 2, slice 2.3; Sprint 3 slice 3.1 adds
// NotificationsModule import for cancel-booking fan-out). Repositories
// are provided globally by PersistenceModule and TransactionRunner by
// PrismaModule; this module needs AuthenticationModule for the
// JwtAuthGuard / CsrfGuard guards, and NotificationsModule for the
// createForUser hook used inside the cancel-booking transaction.
@Module({
  imports: [AuthenticationModule, NotificationsModule, ProviderCapabilityModule],
  controllers: [BookingsController, ProviderLocationController, SeekerLocationController],
  providers: [BookingsService, CashAutoCloseJob, TechnicianLocationService],
  exports: [BookingsService],
})
export class BookingsModule {}
