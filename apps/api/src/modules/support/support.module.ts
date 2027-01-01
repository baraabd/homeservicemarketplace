import { Module } from '@nestjs/common';

import { SupportRepository } from '../../infrastructure/persistence/support/support.repository';
import { DisputeActivationModule } from '../disputes/dispute-activation';
import { AuditModule } from '../iam/audit/audit.module';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminSupportController, SupportController } from './support.controller';
import { SupportService } from './support.service';
import { SupportRealtimeOutbox } from './support-realtime.outbox';

@Module({
  imports: [
    DisputeActivationModule,
    AuthenticationModule,
    AuthorizationModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [SupportController, AdminSupportController],
  exports: [SupportService],
  providers: [SupportRepository, SupportService, SupportRealtimeOutbox],
})
export class SupportModule {}
