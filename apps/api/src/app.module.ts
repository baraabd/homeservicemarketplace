import { OwnerPasskeysModule } from './modules/owner-passkeys/owner-passkeys.module';
import { StaffWorkModule } from './modules/staff-work/staff-work.module';
import { StaffManagementModule } from './modules/staff-management/staff-management.module';
import { NeighborhoodModule } from './modules/neighborhoods/neighborhood.module';
import { EditorialModule } from './modules/editorial/editorial.module';
import { ProgramsModule } from './modules/programs/programs.module';
import { TrackingAdminModule } from './modules/tracking/admin/tracking-admin.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { SubscriptionActivatedHandler } from './modules/notifications/subscription-activated.handler';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { PublicCodePipe } from './infrastructure/http/public-code.pipe';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';

import { ConfigModule } from './config/config.module';
import { HealthModule } from './infrastructure/health/health.module';
import { AllExceptionsFilter } from './infrastructure/http/all-exceptions.filter';
import { DeprecatedRouteMiddleware } from './infrastructure/http/deprecated-route.middleware';
import { RequestIdMiddleware } from './infrastructure/http/request-id.middleware';
import { LoggerModule } from './infrastructure/logger/logger.module';
import { MailModule } from './infrastructure/mail/mail.module';
import { ProviderStatusEmailHandler } from './infrastructure/mail/provider-status-email.handler';
import { MongoModule } from './infrastructure/mongo/mongo.module';
import { OutboxModule } from './infrastructure/outbox/outbox.module';
import { PrismaModule } from './infrastructure/prisma/prisma.module';
import { RedisModule } from './infrastructure/redis/redis.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { MetricsModule } from './infrastructure/telemetry/metrics.module';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { AppThrottlerGuard } from './infrastructure/throttle/app-throttler.guard';
import { RateLimitModule } from './infrastructure/throttle/rate-limit.module';
import { RateLimitStore } from './infrastructure/throttle/rate-limit.store';
import { AppConfigService } from './config/app-config.service';
import { SecurityEventsModule } from './shared/security-events/security-events.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { AdminModule } from './modules/admin/admin.module';
import { AdminProviderReviewEventsHandler } from './modules/admin/provider-review/provider-review.events-handler';
import { BidsModule } from './modules/bids/bids.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { StripeRuntimeModule } from './modules/money/runtime/stripe-runtime.module';
import { StripeInboxScheduler } from './modules/money/runtime/stripe-inbox.scheduler';
import { StripeWebhookModule } from './modules/money/webhooks/stripe/stripe-webhook.module';
import { MoneyModule } from './modules/money/money.module';
import { AnnualPlansModule } from './modules/annual-plans/annual-plans.module';
import { FinancialReportingModule } from './modules/money/reporting/financial-reporting.module';
import { ReconciliationModule } from './modules/money/reconciliation/reconciliation.module';
import { ReconciliationOutboxHandler } from './modules/money/reconciliation/reconciliation-outbox.handler';
import { RefundsModule } from './modules/money/refunds/refunds.module';
import { RefundOutboxConsumer } from './modules/money/recovery/refund-outbox.consumer';
import { SubscriptionsModule } from './modules/money/subscriptions/subscriptions.module';
import { SubscriptionOutboxHandler } from './modules/money/subscriptions/subscription-outbox.handler';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { IamModule } from './modules/iam/iam.module';
import { MediaModule } from './modules/media/media.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NotificationCreatedHandler } from './modules/notifications/notification-created.handler';
import { MarketplaceNotificationHandler } from './modules/notifications/marketplace/marketplace.handler';
import { ProfileModule } from './modules/profile/profile.module';
import { ProviderModule } from './modules/provider/provider.module';
import { ProviderVerificationModule } from './modules/provider/verification/provider-verification.module';
import { EvidenceErasedHandler } from './modules/provider/verification/retention/evidence-erased.handler';
import { JoiningIdentityService } from './modules/provider/verification/case/joining-identity.service';
import { EvidenceScannedHandler } from './modules/provider/verification/media/evidence-scanned.handler';
import { VerificationCaseEventsHandler } from './modules/provider/verification/case/verification-case-events.handler';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { RequestsModule } from './modules/requests/requests.module';
import { RequestOutboxModule } from './modules/requests/outbox/request-outbox.module';
import {
  RequestAvailableBatchHandler,
  RequestAvailableDispatchHandler,
} from './modules/requests/outbox/request-available.handler';
import { DisputesModule } from './modules/disputes/disputes.module';
import { DisputeIntakeEventsHandler } from './modules/disputes/dispute-intake.events-handler';
import { WorkspaceEventsHandler } from './modules/disputes/workspace/workspace-events.handler';
import { DisputePrivacyMiddleware } from './modules/disputes/dispute-privacy.middleware';
import { ServicesModule } from './modules/services/services.module';
import { SupportModule } from './modules/support/support.module';
import { SupportOutboxModule } from './modules/support/support-outbox.module';
import { SupportTicketUpdatedHandler } from './modules/support/support-realtime.outbox';
import { TechnicalMonitorModule } from './modules/technical-monitor/technical-monitor.module';

// Infrastructure & data-foundation bootstrap. Seeker domain modules
// are wired in incrementally — Sprint 1 shipped Services / Addresses /
// Requests; Sprint 2 added BidsModule (read), accept-bid + booking
// persistence, and BookingsModule. Sprint 3 slice 3.1 adds
// NotificationsModule (REST feed + internal createForUser fan-out
// from BidsService.accept and BookingsService.cancel).
@Module({
  imports: [
    ConfigModule,
    LoggerModule,
    PrismaModule,
    MongoModule,
    RedisModule,
    PersistenceModule,
    MailModule,
    StorageModule,
    MetricsModule,
    // Sprint 6 — transactional outbox. AppModule is the ONLY place allowed to
    // know both the worker and the domain handlers it runs; wiring them here
    // keeps infrastructure from importing the domain modules that depend on
    // it. See docs/adr/0004-transactional-outbox.md.
    OutboxModule.forRoot({
      // ProviderVerificationModule contributes EvidenceScannedHandler. Without
      // it registered here the worker has no consumer for 'evidence.scanned'
      // and DEAD-LETTERS every scan announcement — see OutboxWorker.
      // R17-B: NotificationsModule contributes NotificationCreatedHandler, the
      // only path that announces a NotificationsService notification live.
      imports: [
        RequestOutboxModule,
        ProviderVerificationModule,
        RealtimeModule,
        DisputesModule,
        NotificationsModule,
        RefundsModule,
        SubscriptionsModule,
        SupportOutboxModule,
        ReconciliationModule,
      ],
      handlers: [
        RequestAvailableDispatchHandler,
        RequestAvailableBatchHandler,
        EvidenceScannedHandler,
        JoiningIdentityService,
        EvidenceErasedHandler,
        VerificationCaseEventsHandler,
        AdminProviderReviewEventsHandler,
        DisputeIntakeEventsHandler,
        WorkspaceEventsHandler,
        NotificationCreatedHandler,
        MarketplaceNotificationHandler,
        SubscriptionActivatedHandler,
        SubscriptionOutboxHandler,
        ProviderStatusEmailHandler,
        RefundOutboxConsumer,
        SupportTicketUpdatedHandler,
        ReconciliationOutboxHandler,
      ],
    }),
    // Global, transport-agnostic post-commit security notifications
    // (D-2/D-4). Publishers: IAM / admin / provider. Subscriber: the
    // Socket.IO gateway.
    SecurityEventsModule,
    RateLimitModule,
    // D-1: the throttler's counters are backed by the shared Redis store, so
    // the budget is aggregate across API replicas instead of per-replica.
    // The coarse 100/60s default is the global backstop; the sensitive auth
    // routes tighten it with route-level @Throttle decorators, and
    // registration has its own two-dimensional limiter (see
    // RegistrationThrottleService).
    ThrottlerModule.forRootAsync({
      imports: [RateLimitModule],
      inject: [RateLimitStore, AppConfigService],
      // Configured, not written here, so a disposable test environment can widen
      // the backstop without editing this file — and so production cannot,
      // because env.validation.ts refuses to boot a hardened environment above
      // the ceiling. The route-level guards in front of it are unaffected.
      useFactory: (storage: RateLimitStore, config: AppConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: config.get('GLOBAL_THROTTLE_TTL_SECONDS') * 1000,
            limit: config.get('GLOBAL_THROTTLE_LIMIT'),
          },
        ],
        storage,
      }),
    }),
    HealthModule,
    IamModule,
    ServicesModule,
    AddressesModule,
    RequestsModule,
    BidsModule,
    BookingsModule,
    // R11 — customer reviews of completed bookings, and their moderation.
    ReviewsModule,
    // R24 — one money API composition, containing the existing R15/R19
    // ledger authority. R31 activation enlists in its caller transaction;
    // sandbox transports and explicit refund policy records remain disabled until configured.
    MoneyModule,
    AnnualPlansModule,
    StripeRuntimeModule,
    StripeWebhookModule.register({ imports: [StripeRuntimeModule, MoneyModule] }),
    // R33 — authorized read-only subscription financial operations.
    FinancialReportingModule,
    RefundsModule,
    // R13 — durable, authenticated help/support tickets.
    SupportModule,
    TechnicalMonitorModule,
    StaffManagementModule,
    OwnerPasskeysModule,
    EditorialModule,
    NeighborhoodModule,
    StaffWorkModule,
    ProgramsModule,
    TrackingModule,
    TrackingAdminModule,
    DisputesModule,
    NotificationsModule,
    ConversationsModule,
    ProfileModule,
    ProviderModule,
    // Sprint 9B — restricted identity evidence. Separate from MediaModule on
    // purpose: that one owns the PUBLIC pipeline.
    ProviderVerificationModule,
    AdminModule,
    RealtimeModule,
    MediaModule,
  ],
  providers: [
    StripeInboxScheduler,
    // AppThrottlerGuard replaces the stock ThrottlerGuard so a 429 carries the
    // stable RATE_LIMITED envelope instead of the "ThrottlerException: Too
    // Many Requests" framework string.
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useClass: PublicCodePipe },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
    consumer.apply(DisputePrivacyMiddleware).forRoutes('*');
    // Sprint 6 — Deprecation / Sunset / Link headers plus usage telemetry on
    // the legacy provider route families. Bound to '*' and gated internally by
    // the DEPRECATED_ROUTES registry, so adding or retiring a route is a
    // one-line edit there rather than a change to module wiring.
    //
    // Middleware rather than an interceptor on purpose: guards run first, so
    // an interceptor would skip every 401/403 — exactly the responses a client
    // stuck on an old route tends to get.
    consumer.apply(DeprecatedRouteMiddleware).forRoutes('*');
  }
}
