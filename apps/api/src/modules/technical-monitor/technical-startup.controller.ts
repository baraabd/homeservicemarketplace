import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn } from 'class-validator';
import {
  TECHNICAL_APPLICATIONS,
  type TechnicalIncidentReportRequest,
  type TechnicalStartupReport,
} from '@homeservicemarketplace/contracts';
import { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import { Public } from '../iam/authentication/decorators/public.decorator';
import { TechnicalIncidentsService } from './technical-incidents.service';

const STARTUP_FAILURES = {
  WEB_BOOT: { route: '/startup', code: 'CLIENT_RUNTIME_ERROR', operation: 'page_render' },
  GUEST_RUNTIME: {
    route: '/startup/select',
    code: 'CLIENT_RUNTIME_ERROR',
    operation: 'page_render',
  },
  AUTH_NETWORK: { route: '/startup/auth', code: 'NETWORK_ERROR', operation: 'api_request' },
} as const satisfies Record<
  TechnicalStartupReport['signal'],
  Required<Pick<TechnicalIncidentReportRequest, 'route' | 'code' | 'operation'>>
>;

class StartupSignalDto implements TechnicalStartupReport {
  @IsIn(Object.keys(STARTUP_FAILURES))
  signal!: TechnicalStartupReport['signal'];

  @IsIn(TECHNICAL_APPLICATIONS)
  application!: TechnicalStartupReport['application'];
}

/** Anonymous signals have no actor, arbitrary payload, deferral proof or readable result. */
@Controller({ path: 'technical/incidents', version: '1' })
export class TechnicalStartupController {
  constructor(
    private readonly incidents: TechnicalIncidentsService,
    private readonly limiter: RateLimitStore,
  ) {}

  @Public()
  @Post('startup')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async startup(@Body() { signal, application }: StartupSignalDto): Promise<void> {
    // The global guard throttles IPs before validation. Only the first observation
    // of a fixed signal/app pair across all replicas can enqueue work each window.
    const budget = await this.limiter.consume({
      bucket: 'technical:startup',
      identity: `${signal}:${application}`,
      limit: 1,
      windowMs: 300_000,
    });
    if (budget.isBlocked) return;
    this.incidents.captureBestEffort({
      source: 'FRONTEND',
      application,
      ...STARTUP_FAILURES[signal],
    });
  }
}
