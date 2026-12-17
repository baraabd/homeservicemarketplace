import { Body, Controller, Get, Optional, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsObject, IsString, Length, Matches } from 'class-validator';
import type { RealtimeMonitorSnapshot, RealtimeRuntime } from '@homeservicemarketplace/contracts';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { TechnicalAccess } from '../iam/authentication/decorators/technical-access.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { RealtimeChangesService } from '../realtime/realtime-changes.service';
import { RealtimeMetricsService } from '../realtime/realtime-metrics.service';
import { RealtimePolicyService } from './realtime-policy.service';
import { TechnicalStaffGuard } from './technical-staff.guard';

export class UpdateRealtimePolicyDto {
  // The shared policy validator checks all eight groups and cross-field bounds.
  @IsObject()
  policy!: unknown;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(8, 300)
  @Matches(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u)
  reason!: string;
}

@UseGuards(JwtAuthGuard)
@Controller({ path: 'me/realtime-policy', version: '1' })
export class RuntimePolicyController {
  constructor(
    private readonly policy: RealtimePolicyService,
    @Optional() private readonly changes?: RealtimeChangesService,
  ) {}

  // Only runtime scheduling and the signed-in user's recovery cursors.
  @Get()
  async current(@CurrentUser() user: AuthenticatedUser): Promise<RealtimeRuntime> {
    const [policy, revisions] = await Promise.all([
      this.policy.read(),
      this.changes?.snapshot(user.id),
    ]);
    return { policy, revisions: revisions ?? null };
  }
}

@TechnicalAccess()
@Roles('technical')
@UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard, TechnicalStaffGuard)
@Controller({ path: 'technical/realtime', version: '1' })
export class RealtimeMonitorController {
  constructor(
    private readonly policy: RealtimePolicyService,
    private readonly metrics: RealtimeMetricsService,
  ) {}

  @Get()
  async dashboard(): Promise<RealtimeMonitorSnapshot> {
    const [settings, metrics] = await Promise.all([
      this.policy.snapshot(),
      this.metrics.snapshot(),
    ]);
    return { ...settings, metrics };
  }

  @Put('policy')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  update(@CurrentUser() user: AuthenticatedUser, @Body() input: UpdateRealtimePolicyDto) {
    return this.policy.update(user.id, input.policy, input.reason);
  }
}
