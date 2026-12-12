import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { TechnicalIncidentsService } from './technical-incidents.service';

/** Domain reporter without technical HTTP/auth controllers; safe for provider-module imports. */
@Global()
@Module({
  imports: [NotificationsModule],
  providers: [TechnicalIncidentsService],
  exports: [TechnicalIncidentsService],
})
export class TechnicalIncidentsModule {}
