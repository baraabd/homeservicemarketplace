import { Body, Controller, Get, Header, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { ProgramsService } from './programs.service';

@Controller({ path: 'programs', version: '1' })
export class ProgramOfferController {
  constructor(private readonly service: ProgramsService) {}
  @Get('offer')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Header('Cache-Control', 'public, max-age=30')
  offer() {
    return this.service.offer();
  }
}

@UseGuards(JwtAuthGuard, CsrfGuard)
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller({ path: 'me/programs', version: '1' })
export class MyProgramsController {
  constructor(private readonly service: ProgramsService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user.id);
  }
  @Post('claim')
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  claim(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.service.claim(user.id, body);
  }
  @Post('ambassador')
  apply(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.service.apply(user.id, body);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, CsrfGuard)
@Roles('admin')
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller({ path: 'admin/programs', version: '1' })
export class AdminProgramsController {
  constructor(private readonly service: ProgramsService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  report(@CurrentUser() actor: AuthenticatedUser, @Query() query: Record<string, unknown>) {
    return this.service.report(actor.id, query);
  }
  @Put('settings')
  @UseGuards(PrimaryAdminGuard)
  settings(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.service.settings(actor.id, body);
  }
  @Post('ambassadors')
  @UseGuards(PrimaryAdminGuard)
  appoint(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.service.appoint(actor.id, body);
  }
  @Post('ambassadors/:id')
  @UseGuards(PrimaryAdminGuard)
  edit(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() body: unknown) {
    return this.service.editAmbassador(actor.id, id, body);
  }
  @Post('referrals/:id')
  @UseGuards(PrimaryAdminGuard)
  reject(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() body: unknown) {
    return this.service.reject(actor.id, id, body);
  }
  @Post('rewards/:id')
  @UseGuards(PrimaryAdminGuard)
  decide(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() body: unknown) {
    return this.service.decide(actor.id, id, body);
  }
  @Post('reconcile')
  @UseGuards(PrimaryAdminGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  reconcile(@CurrentUser() actor: AuthenticatedUser, @Body() body: unknown) {
    return this.service.reconcile(actor.id, body);
  }
}
