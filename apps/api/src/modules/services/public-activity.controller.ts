import { Controller, Get, Header } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { PublicServiceActivity } from '@homeservicemarketplace/contracts';
import { Public } from '../iam/authentication/decorators/public.decorator';
import { PublicActivityService } from './public-activity.service';

@Controller({ path: 'services/activity', version: '1' })
export class PublicActivityController {
  constructor(private readonly activity: PublicActivityService) {}

  // Deliberately no city, specialty, user or date filters. Each visitor sees
  // the same country-wide summary, never a request feed or a public profile.
  @Public()
  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'private, max-age=60')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  summary(): Promise<PublicServiceActivity> {
    return this.activity.summary();
  }
}
