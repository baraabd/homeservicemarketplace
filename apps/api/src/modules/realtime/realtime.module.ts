import { Global, Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';

import { ConfigModule } from '../../config/config.module';
import { PersistenceModule } from '../../infrastructure/persistence/persistence.module';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { ProviderCapabilityModule } from '../provider/capability/provider-capability.module';
import { VoiceIceController } from '../voice/voice-ice.controller';
import { ConversationVoiceAccess } from '../conversations/conversation-voice-access';
import { RequestInquiryPolicy } from '../conversations/request-inquiry.policy';
import { VoiceRegistry } from './voice-registry';
import { VoiceSignalingService } from './voice-signaling.service';
import { ConversationParticipantGate } from './conversation-participant.gate';
import { RealtimeIncidentReporter } from './realtime-incident-reporter';
import { RealtimeIdentityResolver } from './realtime-identity.resolver';
import { RealtimeEventsController } from './realtime-events.controller';
import { RealtimeEventsPublisher } from './realtime-events.publisher';
import { RealtimeMetricsService, RealtimeMetricsMiddleware } from './realtime-metrics.service';
import { RealtimeChangesModule } from './realtime-changes.module';
import { ResourceChangeService } from '../resource-change.service';
import { RealtimeGateway } from './realtime.gateway';
import { SupportParticipantGate } from './support-participant.gate';

// @Global so service-layer modules (NotificationsService etc.)
// can inject `RealtimeEventsPublisher` without each module importing
// RealtimeModule explicitly. The realtime layer is additive — service
// code only needs to call `.publishFor()` post-commit.
//
// Sprint 7.0 (refined): the module now exports the Socket.IO gateway
// alongside the SSE controller. SSE is kept as a backwards-compatible
// dev fallback; the gateway is the production channel.
@Global()
@Module({
  imports: [
    AuthenticationModule,
    ConfigModule,
    PersistenceModule,
    ProviderCapabilityModule,
    RealtimeChangesModule,
  ],
  controllers: [RealtimeEventsController, VoiceIceController],
  providers: [
    RealtimeEventsPublisher,
    RealtimeGateway,
    RealtimeMetricsService,
    ResourceChangeService,
    RequestInquiryPolicy,
    ConversationVoiceAccess,
    VoiceRegistry,
    VoiceSignalingService,
    ConversationParticipantGate,
    RealtimeIncidentReporter,
    SupportParticipantGate,
    // Current roles, grants and provider capabilities are resolved again at
    // sensitive delivery/subscription and periodic connection rechecks.
    RealtimeIdentityResolver,
  ],
  exports: [
    RealtimeEventsPublisher,
    RealtimeGateway,
    RealtimeMetricsService,
    ResourceChangeService,
  ],
})
export class RealtimeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RealtimeMetricsMiddleware).forRoutes('*');
  }
}
