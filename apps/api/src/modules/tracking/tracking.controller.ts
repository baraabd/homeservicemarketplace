import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Redirect,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { TRACKING_DESTINATIONS } from '@homeservicemarketplace/contracts';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { stitch } from './tracking.identity';
import { ingest } from './tracking.ingestion';
import { feedback, progress } from './tracking.leads';
import { attributeInstall, signedPostback } from './tracking.mobile';
import { activeLink, sessionFor, withdraw } from './tracking.repository';
import {
  batchSchema,
  credentials,
  feedbackSchema,
  parseInput,
  progressSchema,
  sessionSchema,
  slug,
} from './tracking.schema';

@Controller({ path: 'tracking', version: '1' })
@Throttle({ default: { ttl: 60_000, limit: 60 } })
export class TrackingController {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}
  @Get('rules')
  rules() {
    return this.db.client.trackingConfiguration.findUniqueOrThrow({
      where: { id: 'default' },
      select: { providerHesitationSeconds: true },
    });
  }
  @Get('resolve/:slug')
  async resolve(@Param('slug') value: string) {
    const link = await activeLink(this.db.client, parseInput(slug, value));
    if (!link || !TRACKING_DESTINATIONS.some((path) => path === link.destinationUrl))
      throw new NotFoundException({ code: 'TRACKING_LINK_NOT_FOUND' });
    return {
      slug: link.slug,
      channel: link.channel,
      campaign: link.campaign,
      destinationUrl: link.destinationUrl,
      appDeepLink: link.appDeepLink,
    };
  }
  @Post('events/batch')
  @HttpCode(200)
  batch(
    @Body() body: unknown,
    @Headers('x-geo-country') country?: string,
    @Headers('x-geo-region') region?: string,
  ) {
    const input = parseInput(batchSchema, body);
    const geo = this.config.get('TRACKING_GEO_TRUSTED')
      ? {
          country: country && /^[A-Z]{2}$/.test(country) ? country : undefined,
          region: region && /^[A-Z0-9-]{1,6}$/.test(region) ? region : undefined,
        }
      : {};
    return this.db.client.$transaction((tx) => ingest(tx, input, geo));
  }
  @Post('leads/progress')
  @HttpCode(200)
  async progress(@Body() body: unknown) {
    const input = parseInput(progressSchema, body);
    await this.db.client.$transaction(async (tx) =>
      progress(tx, await sessionFor(tx, input), input, this.config),
    );
    return { accepted: true };
  }
  @Post(['leads/feedback', 'leads/help-or-feedback'])
  @HttpCode(200)
  async feedback(@Body() body: unknown) {
    const input = parseInput(feedbackSchema, body);
    await this.db.client.$transaction(async (tx) =>
      feedback(tx, await sessionFor(tx, input), input),
    );
    return { accepted: true };
  }
  @Post('identify')
  @UseGuards(JwtAuthGuard, CsrfGuard)
  @HttpCode(200)
  async identify(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    const input = parseInput(sessionSchema, body);
    await this.db.client.$transaction(async (tx) =>
      stitch(tx, await sessionFor(tx, input), user.id),
    );
    return { accepted: true };
  }
  @Post('withdraw')
  @HttpCode(204)
  async withdraw(@Body() body: unknown) {
    const input = parseInput(credentials, body);
    await this.db.client.$transaction((tx) => withdraw(tx, input.session_id, input.session_token));
  }
  @Post('webhooks/mmp')
  @HttpCode(200)
  async postback(
    @Body() body: unknown,
    @Headers('x-tracking-timestamp') time?: string,
    @Headers('x-tracking-signature') sig?: string,
  ) {
    const event = signedPostback(this.config.get('TRACKING_MMP_SECRET'), time, sig, body);
    await this.db.client.$transaction((tx) => attributeInstall(tx, event));
    return { accepted: true };
  }
}

// Preserve campaign context, but count the click only on the opted-in destination.
// No pre-consent cookie, session minting, user-agent parsing or query forwarding.
@Controller({ path: 'r', version: VERSION_NEUTRAL })
export class SmartLinkController {
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}
  @Get([':slug', 'provider/:slug', 'customer/:slug'])
  @Redirect()
  async redirect(@Param('slug') value: string) {
    const link = await activeLink(this.db.client, parseInput(slug, value));
    if (!link || !TRACKING_DESTINATIONS.some((path) => path === link.destinationUrl))
      throw new NotFoundException({ code: 'TRACKING_LINK_NOT_FOUND' });
    const target = new URL(
      link.destinationUrl,
      this.config.get('FRONTEND_URL') ?? 'https://bamrak.com',
    );
    target.search = new URLSearchParams({
      bm_link: link.slug,
      utm_source: link.channel,
      utm_campaign: link.campaign,
    }).toString();
    return { url: target.href, statusCode: 302 };
  }
}
