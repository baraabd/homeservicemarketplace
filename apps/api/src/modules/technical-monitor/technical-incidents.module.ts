import { Global, Module } from '@nestjs/common';
import { NotificationWriter } from '../notifications/notification-writer';
import { TechnicalIncidentsService } from './technical-incidents.service';

/** Domain reporter without technical HTTP/auth controllers; safe for provider-module imports. */
@Global()
@Module({
  providers: [NotificationWriter, TechnicalIncidentsService],
  exports: [TechnicalIncidentsService],
})
export class TechnicalIncidentsModule {}
