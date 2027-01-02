import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { StaffRequestInterceptor } from './audit/staff-request.interceptor';
import { AuthChannelModule } from '../../infrastructure/auth-channel/auth-channel.module';

import { AdminAccessModule } from '../iam/admin-access/admin-access.module';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AuthorizationModule } from '../iam/authorization/authorization.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminAuditService } from './admin-audit.service';
// Sprint 9B.2 — AdminVerificationPolicyService writes its audit row through the
// IAM AuditService (allowlisted metadata, same transaction as the write).
// AuthenticationModule imports AuditModule but does not re-export it, so the
// import has to be explicit here.
import { AuditModule } from '../iam/audit/audit.module';
import { DisputeActivationModule } from '../disputes/dispute-activation';
import { ActivityAccessController } from './activity/access.controller';
import { ActivityAccessService } from './activity/access.service';
import { AdminActivityController } from './activity/activity.controller';
import { AdminActivityService } from './activity/activity.service';
import { AdminController } from './admin.controller';
import { AdminMarketplaceController } from './marketplace/marketplace.controller';
import { AdminMarketplaceService } from './marketplace/marketplace.service';
import { AdminRolesController, AdminUsersController } from './users/admin-users.controller';
import { AdminUserRolesService } from './users/admin-user-roles.service';
import { AdminUsersService } from './users/admin-users.service';
import { ProviderVerificationModule } from '../provider/verification/provider-verification.module';
import { AdminVerificationController } from './verification/admin-verification.controller';
import { AdminVerificationCaseCommandsController } from './verification/admin-verification-case-commands.controller';
import { AdminVerificationQueueService } from './verification/admin-verification-queue.service';
import { IdentityScanSettingsController } from './verification/identity-scan-settings.controller';
import { IdentityScanSettingsService } from './verification/identity-scan-settings.service';
import { ManualIdentityReviewController } from './verification/manual-identity-review.controller';
import { ManualIdentityReviewService } from './verification/manual-identity-review.service';
import { StorageModule } from '../../infrastructure/storage/storage.module';
import { AdminVerificationPolicyController } from './verification/admin-verification-policy.controller';
import { AdminVerificationPolicyService } from './verification/admin-verification-policy.service';
import { MarketRegistryService } from '../provider/onboarding/market/market-registry.service';
import { AdminProviderReviewHistoryService } from './provider-review/provider-review-history.service';
// Sprint 9B.20 — earned service-area expansion ladders and manual overrides.
import { AdminServiceAreaPolicyController } from './service-area/admin-service-area-policy.controller';
import { AdminServiceAreaPolicyService } from './service-area/admin-service-area-policy.service';
import { VerificationSettingsService } from '../provider/verification/verification-settings.service';
import { AdminVerificationService } from './verification/admin-verification.service';
import { AdminVerificationCaseService } from './verification/admin-verification-case.service';
import { AdminVerificationSubmissionRequestService } from './verification/admin-verification-submission-request.service';
import { AdminVerificationSubmissionRequestController } from './verification/admin-verification-submission-request.controller';
import { GuestFunnelController } from './analytics/guest-funnel.controller';
import { GuestFunnelService } from './analytics/guest-funnel.service';
import { AdminAnalyticsController } from './analytics/admin-analytics.controller';
import { AdminAnalyticsService } from './analytics/admin-analytics.service';
import { AdminAnalyticsQueries } from './analytics/admin-analytics.queries';
import { AdminDisputesController } from './disputes/admin-disputes.controller';
import { AdminDisputesService } from './disputes/admin-disputes.service';
import { AdminFinancialsController } from './financials/admin-financials.controller';
import { AdminFinancialsService } from './financials/admin-financials.service';
import { AdminAuditController } from './audit/admin-audit.controller';
import { AdminNotificationsController } from './notifications/admin-notifications.controller';
import { AdminSettingsController } from './settings/admin-settings.controller';
import { AdminSettingsService } from './settings/admin-settings.service';
import { AppStartupController } from './settings/app-startup.controller';
import { AdminCategoryApplicationsController } from './category-applications/admin-category-applications.controller';
import { AdminCategoryApplicationsService } from './category-applications/admin-category-applications.service';
import { AdminAccessRequestsController } from './access-requests/admin-access-requests.controller';
import { AdminCatalogController } from './catalog/admin-catalog.controller';
import { AdminCatalogService } from './catalog/admin-catalog.service';
import { ProviderCapabilityModule } from '../provider/capability/provider-capability.module';
import { ProviderActivityController } from './provider-review/provider-activity.controller';
import { ProviderActivityService } from './provider-review/provider-activity.service';
import { AdminProviderReviewController } from './provider-review/provider-review.controller';
import { AdminProviderReviewService } from './provider-review/provider-review.service';
import { AdminProviderReviewRepository } from './provider-review/provider-review.repository';
import { AdminPortfolioController } from './portfolio/admin-portfolio.controller';
import { AdminPortfolioService } from './portfolio/admin-portfolio.service';
import { PortfolioMediaModule } from '../media/portfolio-media.module';

// Admin module. Hosts every admin-side surface so the
// AuthenticationModule / AuthorizationModule / AdminAuditService
// wiring is shared across slices:
//
//   slice 6.0 ✓ AdminController            — module bootstrap + /health
//   slice 6.1 ✓ AdminUsersController       — list/search/suspend/restore
//   slice 6.2   AdminVerificationController — provider approve/reject
//   slice 6.3   AdminDisputesController    — open/resolve disputes
//   slice 6.4   AdminAnalyticsController   — read-only KPIs
//   slice 6.5   AdminSettingsController    — platform settings
//   slice 6.6   AdminAuditController       — audit log read
//
// Repositories (UserRepository, RoleRepository,
// ProviderProfileRepository, AuditEventRepository,
// NotificationRepository, etc.) are provided globally by
// PersistenceModule. NotificationsModule is imported here so admin
// mutations can fan out user-facing notifications (e.g. provider
// approved → notify provider).
@Module({
  // AdminAccessModule exports the AdminAccessService the review controller
  // below reuses — one lifecycle implementation for both sides of the axis.
  imports: [
    DisputeActivationModule,
    AuthChannelModule,
    AuthenticationModule,
    AuthorizationModule,
    NotificationsModule,
    AdminAccessModule,
    AuditModule,
    // Exports VerificationCaseWorkflowService, the only class allowed to act on
    // the case transition table.
    ProviderVerificationModule,
    StorageModule,
    ProviderCapabilityModule,
    PortfolioMediaModule,
  ],
  controllers: [
    ActivityAccessController,
    AdminActivityController,
    AdminController,
    AdminMarketplaceController,
    AdminProviderReviewController,
    ProviderActivityController,
    AdminPortfolioController,
    AdminUsersController,
    AdminRolesController,
    AdminVerificationController,
    // Sprint 9B.5 — the CASE axis, deliberately its own controller. The one
    // above owns the PROVIDER STATUS axis; 9B.1 established that the two must
    // not be merged, and separate controllers make that structural.
    AdminVerificationCaseCommandsController,
    AdminVerificationSubmissionRequestController,
    // Sprint 9B.2 — versioned requirement policies. Per-POLICY, so its own
    // controller rather than more routes under admin/providers/:id.
    AdminVerificationPolicyController,
    IdentityScanSettingsController,
    ManualIdentityReviewController,
    // Sprint 9B.20 — per-MARKET expansion ladders and per-provider overrides.
    // Same reasoning as the policy controller above: a global configuration
    // surface does not belong behind a route shaped like one provider.
    AdminServiceAreaPolicyController,
    AdminDisputesController,
    GuestFunnelController,
    AdminAnalyticsController,
    AdminFinancialsController,
    AdminSettingsController,
    AppStartupController,
    AdminAuditController,
    AdminNotificationsController,
    AdminCategoryApplicationsController,
    // Phase 4 — admin access-request review queue.
    AdminAccessRequestsController,
    // Sprint 8 — the service-category tree and the equipment catalogue. Both
    // decide what a provider can claim to do, so both are admin-only and
    // fully audited; neither has a delete route.
    AdminCatalogController,
  ],
  providers: [
    ActivityAccessService,
    AdminActivityService,
    { provide: APP_INTERCEPTOR, useClass: StaffRequestInterceptor },
    AdminVerificationQueueService,
    AdminProviderReviewRepository,
    AdminProviderReviewService,
    ProviderActivityService,
    AdminPortfolioService,
    AdminAuditService,
    AdminMarketplaceService,
    AdminUsersService,
    AdminUserRolesService,
    AdminVerificationService,
    AdminVerificationCaseService,
    AdminVerificationSubmissionRequestService,
    AdminVerificationPolicyService,
    IdentityScanSettingsService,
    ManualIdentityReviewService,
    MarketRegistryService,
    AdminProviderReviewHistoryService,
    AdminServiceAreaPolicyService,
    // Reads verification_policy_max_documents through the canonical
    // PlatformSettingRepository. Provided here rather than exported from the
    // provider module so admin does not import the provider domain.
    VerificationSettingsService,
    AdminDisputesService,
    GuestFunnelService,
    AdminAnalyticsService,
    AdminAnalyticsQueries,
    AdminFinancialsService,
    AdminSettingsService,
    AdminCategoryApplicationsService,
    AdminCatalogService,
  ],
  exports: [AdminAuditService],
})
export class AdminModule {}
