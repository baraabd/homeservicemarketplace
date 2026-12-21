import { Controller, Get, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import {
  MANUAL_REVIEW_PERMISSIONS,
  ManualIdentityReviewService,
} from './manual-identity-review.service';

@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard, CsrfGuard)
@Roles('admin')
@Permissions(...MANUAL_REVIEW_PERMISSIONS)
@Throttle({ default: { limit: 24, ttl: 60000 } })
@Controller({ path: 'admin/verification/documents', version: '1' })
export class ManualIdentityReviewController {
  constructor(private readonly reviews: ManualIdentityReviewService) {}

  @Get(':documentId/manual-preview')
  async preview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('documentId') id: string,
    @Res() res: Response,
  ) {
    res.set({
      'Cache-Control': 'private, no-store, max-age=0, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    const pixels = await this.reviews.preview(user.id, id);
    res.set({ 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline' }).end(pixels);
  }

  @Post(':documentId/manual-confirm')
  @HttpCode(200)
  confirm(@CurrentUser() user: AuthenticatedUser, @Param('documentId') id: string) {
    return this.reviews.confirm(user.id, id);
  }
}
