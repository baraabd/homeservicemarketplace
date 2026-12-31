import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { PublicationThrottle } from '../../infrastructure/throttle/publication-throttle';
import { Equals, IsInt, Min } from 'class-validator';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import { AppError } from '../../shared/errors/app-error';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { ProviderCapabilityGuard } from '../provider/guards/provider-capability.guard';
import { RequireCapability } from '../provider/guards/require-capability.decorator';
import {
  PublicProfileConsentService,
  SEARCH_CONSENT_VERSION,
} from './public-profile-consent.service';
import { pageCsp, profileDocument } from './public-profile-page';

class GrantConsent {
  @Equals(true)
  accepted!: true;

  @Equals(SEARCH_CONSENT_VERSION)
  version!: string;

  @IsInt()
  @Min(0)
  revision!: number;
}

@Controller({ path: 'me/provider/public-profile/consent', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, ProviderCapabilityGuard)
@Roles('provider')
@RequireCapability(ProviderCapability.ViewOwnProfile)
export class PublicProfileConsentController {
  constructor(private readonly service: PublicProfileConsentService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  status(@CurrentUser() user: AuthenticatedUser) {
    return this.service.status(user.id);
  }

  @Put()
  @RequireCapability(ProviderCapability.EditOwnProfile)
  @UseGuards(CsrfGuard)
  @HttpCode(204)
  grant(@CurrentUser() user: AuthenticatedUser, @Body() input: GrantConsent) {
    return this.service.grant(user.id, input.revision);
  }

  @Delete()
  @UseGuards(CsrfGuard)
  @HttpCode(204)
  revoke(@CurrentUser() user: AuthenticatedUser) {
    return this.service.revoke(user.id);
  }
}

@Controller({ path: 'public-profile', version: '1' })
export class PublicProfilePageController {
  constructor(private readonly service: PublicProfileConsentService) {}

  @Get('sitemap')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  async sitemap(@Res() response: Response) {
    const xml = await this.service.sitemap();
    response.type('application/xml').send(xml);
  }

  @Get(':handle')
  @PublicationThrottle()
  @Header('Cache-Control', 'private, no-store')
  @Header('Content-Security-Policy', pageCsp)
  async page(@Param('handle') handle: string, @Res() response: Response) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(handle))
      throw new AppError('NOT_FOUND', 'Profile unavailable.', 404);
    const card = await this.service.page(handle);
    response
      .type('text/html')
      .send(profileDocument(card, this.service.origin, this.service.profileUrl(card.handle)));
  }
}
