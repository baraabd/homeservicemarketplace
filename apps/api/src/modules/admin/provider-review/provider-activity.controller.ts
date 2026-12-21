import { Controller, Get, Header, Param, Query, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, Length } from 'class-validator';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { ProviderActivityService } from './provider-activity.service';

class ActivityPageQuery {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  cursor?: string;
}

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard)
@Roles('admin')
@Controller({ path: 'admin/providers/:providerProfileId/activity', version: '1' })
export class ProviderActivityController {
  constructor(private readonly activity: ProviderActivityService) {}

  @Get(':section')
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('providerProfileId') id: string,
    @Param('section') section: string,
    @Query() query: ActivityPageQuery,
  ) {
    return this.activity.list(actor.id, id, section, query.cursor);
  }

  @Get('conversations/:conversationId/messages')
  @Header('Cache-Control', 'private, no-store')
  messages(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('providerProfileId') id: string,
    @Param('conversationId') conversationId: string,
    @Query() query: ActivityPageQuery,
  ) {
    return this.activity.list(actor.id, id, 'conversations', query.cursor, conversationId);
  }
}
