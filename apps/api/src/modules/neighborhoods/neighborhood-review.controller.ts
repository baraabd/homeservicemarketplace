import { Body, Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { NeighborhoodReviewService } from './neighborhood-review.service';

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, PrimaryAdminGuard, CsrfGuard)
@Roles('admin')
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller({ path: 'admin/neighborhoods', version: '1' })
export class NeighborhoodReviewController {
  constructor(private readonly service: NeighborhoodReviewService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  review() {
    return this.service.review();
  }

  @Post(':id/decision')
  @Header('Cache-Control', 'private, no-store')
  decide(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.service.decide(user.id, id, input);
  }
}
