import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn } from 'class-validator';
import {
  GUEST_FUNNEL_STEPS,
  type GuestFunnelEvent,
  type GuestFunnelStep,
} from '@homeservicemarketplace/contracts';
import { Public } from '../../iam/authentication/decorators/public.decorator';
import { GuestFunnelService } from './guest-funnel.service';

export class GuestFunnelEventDto implements GuestFunnelEvent {
  @IsIn(GUEST_FUNNEL_STEPS)
  step!: GuestFunnelStep;
}

/** Write-only. Reads live on AdminAnalyticsController behind all admin guards. */
@Controller({ path: 'guest-funnel', version: '1' })
export class GuestFunnelController {
  constructor(private readonly funnel: GuestFunnelService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 18, ttl: 60_000 } })
  record(@Body() event: GuestFunnelEventDto): Promise<void> {
    return this.funnel.record(event.step);
  }
}
