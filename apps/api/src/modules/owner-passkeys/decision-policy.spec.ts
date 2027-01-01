import {
  Controller,
  Get,
  Post,
  Put,
  UseGuards,
  type ExecutionContext,
  type Type,
} from '@nestjs/common';
import { AdminAccessRequestsController } from '../admin/access-requests/admin-access-requests.controller';
import { ActivityAccessController } from '../admin/activity/access.controller';
import { AdminDisputesController } from '../admin/disputes/admin-disputes.controller';
import { AdminProviderReviewController } from '../admin/provider-review/provider-review.controller';
import { AdminSettingsController } from '../admin/settings/admin-settings.controller';
import { AdminUsersController } from '../admin/users/admin-users.controller';
import { AdminVerificationCaseCommandsController } from '../admin/verification/admin-verification-case-commands.controller';
import { AdminVerificationController } from '../admin/verification/admin-verification.controller';
import { ShamCashAdminController } from '../annual-plans/shamcash.controller';
import { AdminDisputeWorkspaceController } from '../disputes/workspace/workspace.controller';
import { EditorialAdminController } from '../editorial/editorial.controller';
import { AuthenticationController } from '../iam/authentication/controllers/authentication.controller';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { MoneyReviewController } from '../money/api/money.controller';
import { ManualFinanceReviewController } from '../money/manual-review/manual-review.controller';
import { ReconciliationController } from '../money/reconciliation/reconciliation.controller';
import { AdminProgramsController } from '../programs/programs.controller';
import { StaffManagementController } from '../staff-management/staff-management.controller';
import { AdminSupportController } from '../support/support.controller';
import { RealtimeMonitorController } from '../technical-monitor/realtime-policy.controller';
import {
  TechnicalAccountsController,
  TechnicalIncidentsController,
} from '../technical-monitor/technical-monitor.controller';
import { sensitiveOwnerAction } from './decision-policy';

@Controller({ path: 'admin/passkeys', version: '1' })
class Ceremonies {
  @Get() list() {}
  @Post('register/options') start() {}
  @Post('register/verify') finish() {}
  @Post(':id/remove') remove() {}
  @Post('verify') prove() {}
  @Put('verify') otherWrite() {}
}

@Controller('outside')
class OtherRoutes {
  @UseGuards(PrimaryAdminGuard)
  @Post('owner')
  owner() {}
  @Roles('admin')
  @Post('admin')
  admin() {}
  @Post('ordinary') ordinary() {}
}

@Controller(['ordinary', '/admin/notifications/'])
class Aliases {
  @Post([':notificationId/read', 'new-decision']) change() {}
}

function route<T>(controller: Type<T>, key: keyof T, expected: string | null) {
  const context = {
    getType: () => 'http',
    getClass: () => controller,
    getHandler: () => controller.prototype[key],
    // Neither request data nor an overridden URL may influence the policy.
    switchToHttp: () => {
      throw new Error('Request data must stay private');
    },
  } as unknown as ExecutionContext;
  return { name: controller.name, key, context, expected };
}

describe('Owner decision templates', () => {
  it.each([
    route(AdminUsersController, 'changeRole', 'PATCH /v1/admin/users/:userId/roles'),
    route(AdminUsersController, 'setStatus', 'PATCH /v1/admin/users/:userId/status'),
    route(AdminUsersController, 'suspend', 'POST /v1/admin/users/:userId/suspend'),
    route(AdminUsersController, 'restore', 'POST /v1/admin/users/:userId/restore'),
    route(
      AdminAccessRequestsController,
      'approve',
      'POST /v1/admin/access-requests/:requestId/approve',
    ),
    route(StaffManagementController, 'invite', 'POST /v1/admin/team/invite'),
    route(StaffManagementController, 'change', 'POST /v1/admin/team/:id'),
    route(TechnicalAccountsController, 'create', 'POST /v1/technical/accounts'),
    route(TechnicalAccountsController, 'update', 'PATCH /v1/technical/accounts/:id'),
    route(RealtimeMonitorController, 'update', 'PUT /v1/technical/realtime/policy'),
    route(AdminSettingsController, 'update', 'PATCH /v1/admin/settings'),
    route(AdminSettingsController, 'upsert', 'PUT /v1/admin/settings/:key'),
    route(AdminSettingsController, 'remove', 'DELETE /v1/admin/settings/:key'),
    route(
      AdminProviderReviewController,
      'approve',
      'POST /v1/admin/providers/:providerProfileId/review/approve',
    ),
    route(
      AdminVerificationController,
      'approve',
      'POST /v1/admin/providers/:providerProfileId/approve',
    ),
    route(
      AdminVerificationCaseCommandsController,
      'approve',
      'POST /v1/admin/verification/cases/:caseId/approve',
    ),
    route(
      ShamCashAdminController,
      'settlement',
      'POST /v1/admin/annual-plans/payments/:id/settlement',
    ),
    route(ShamCashAdminController, 'decide', 'POST /v1/admin/annual-plans/payments/:id/decision'),
    route(MoneyReviewController, 'dispatchRefund', 'POST /v1/money/review/refunds/:id/dispatch'),
    route(
      ManualFinanceReviewController,
      'decide',
      'POST /v1/money/manual/review/intents/:id/decisions',
    ),
    route(
      ReconciliationController,
      'approveSubmitted',
      'POST /v1/money/reconciliation/proposals/:id/approval',
    ),
    route(AdminDisputesController, 'resolve', 'POST /v1/admin/disputes/:disputeId/resolve'),
    route(
      AdminDisputeWorkspaceController,
      'command',
      'POST /v1/admin/dispute-workspaces/:id/commands',
    ),
    route(ActivityAccessController, 'chat', 'POST /v1/admin/activity/access/chats/:conversationId'),
    route(
      ActivityAccessController,
      'draft',
      'POST /v1/admin/activity/access/drafts/:intakeDraftId',
    ),
    route(EditorialAdminController, 'review', 'POST /v1/admin/editorial/articles/:slug/review'),
    route(AdminProgramsController, 'decide', 'POST /v1/admin/programs/rewards/:id'),
    route(AuthenticationController, 'phoneVerify', 'POST /v1/auth/phone/verify'),
    route(AuthenticationController, 'emailVerify', 'POST /v1/auth/email/verify'),
    route(Ceremonies, 'start', 'POST /v1/admin/passkeys/register/options'),
    route(Ceremonies, 'remove', 'POST /v1/admin/passkeys/:id/remove'),
    route(Ceremonies, 'otherWrite', 'PUT /v1/admin/passkeys/verify'),
    route(OtherRoutes, 'owner', 'POST /v1/outside/owner'),
    route(OtherRoutes, 'admin', 'POST /v1/outside/admin'),
    route(Aliases, 'change', 'POST /v1/admin/notifications/new-decision'),
    route(Ceremonies, 'list', null),
    route(Ceremonies, 'finish', null),
    route(Ceremonies, 'prove', null),
    route(OtherRoutes, 'ordinary', null),
    route(AuthenticationController, 'login', null),
    route(AuthenticationController, 'verifyOtp', null),
    route(AuthenticationController, 'logoutAll', null),
    route(AuthenticationController, 'refresh', null),
    route(TechnicalIncidentsController, 'report', null),
    route(AdminUsersController, 'list', null),
    route(StaffManagementController, 'list', null),
    route(EditorialAdminController, 'save', null),
    route(AdminSupportController, 'availability', null),
    route(AdminSupportController, 'reply', null),
    route(ActivityAccessController, 'close', null),
    route(ShamCashAdminController, 'analyze', null),
    route(AdminDisputeWorkspaceController, 'upload', null),
  ])('$name.$key returns $expected', ({ context, expected }) => {
    expect(sensitiveOwnerAction(context)).toBe(expected);
  });
  it('does not inspect WebSocket events', () => {
    expect(sensitiveOwnerAction({ getType: () => 'ws' } as unknown as ExecutionContext)).toBeNull();
  });
});
