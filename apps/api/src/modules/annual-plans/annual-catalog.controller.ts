import { Body, Controller, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../iam/authentication/decorators/public.decorator';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { WebCheckoutGuard } from '../iam/authentication/guards/web-checkout.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { AnnualCatalogService } from './annual-catalog.service';

@Controller({ path: 'admin/annual-plans', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard)
@Roles('admin')
export class AnnualCatalogAdminController {
  constructor(private readonly catalog: AnnualCatalogService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  read() {
    return this.catalog.adminCatalog();
  }

  @Put('methods')
  @UseGuards(CsrfGuard)
  method(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.catalog.saveMethod(actor.id, body);
  }

  @Put('shamcash')
  @UseGuards(CsrfGuard)
  gateway(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.catalog.updateGateway(actor.id, body);
  }

  @Put(':code')
  @UseGuards(CsrfGuard)
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('code') code: string,
    @Body() body: unknown,
  ) {
    return this.catalog.updatePlan(actor.id, code, body);
  }
}

@Controller({ path: 'me/provider/annual-plans', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, WebCheckoutGuard)
@Roles('provider')
export class AnnualCatalogProviderController {
  constructor(private readonly catalog: AnnualCatalogService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  read(@CurrentUser() actor: AuthenticatedUser) {
    return this.catalog.providerCatalog(actor.id);
  }
}

// A separate controller keeps the guards on the provider and admin APIs intact.
@Controller({ path: 'services/annual-plans', version: '1' })
export class PublicAnnualPlansController {
  constructor(private readonly catalog: AnnualCatalogService) {}

  @Get()
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=60')
  read() {
    return this.catalog.publicPlans();
  }
}
