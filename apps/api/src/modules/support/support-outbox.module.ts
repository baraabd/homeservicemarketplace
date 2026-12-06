import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { SupportTicketUpdatedHandler } from './support-realtime.outbox';

@Module({
  imports: [RealtimeModule],
  providers: [SupportTicketUpdatedHandler],
  exports: [SupportTicketUpdatedHandler],
})
export class SupportOutboxModule {}
