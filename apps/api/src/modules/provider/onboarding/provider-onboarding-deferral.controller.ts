import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ProviderCapability,
  type ProviderOnboardingDraftView,
} from '@homeservicemarketplace/contracts';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { ProviderCapabilityGuard } from '../guards/provider-capability.guard';
import { RequireCapability } from '../guards/require-capability.decorator';
import { DeferOnboardingStepDto } from './dto/defer-onboarding-step.dto';
import { ProviderOnboardingDeferralService } from './provider-onboarding-deferral.service';
import { ProviderOnboardingWizardService } from './provider-onboarding-wizard.service';

@UseGuards(JwtAuthGuard, RolesGuard, ProviderCapabilityGuard, CsrfGuard)
@Roles('provider')
@RequireCapability(ProviderCapability.EditOwnProfile)
@Controller({ path: 'me/provider/onboarding/deferred-steps', version: '1' })
export class ProviderOnboardingDeferralController {
  constructor(
    private readonly deferrals: ProviderOnboardingDeferralService,
    private readonly wizard: ProviderOnboardingWizardService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async defer(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: DeferOnboardingStepDto,
  ): Promise<ProviderOnboardingDraftView> {
    await this.deferrals.defer(user.id, body);
    return this.wizard.get(user.id);
  }

  @Post('portfolio/complete')
  @HttpCode(HttpStatus.OK)
  async completePortfolio(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProviderOnboardingDraftView> {
    await this.deferrals.completePortfolio(user.id);
    return this.wizard.get(user.id);
  }
}
