import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { DisputePrivacyInterceptor } from '../../disputes/dispute-privacy.interceptor';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { PrimaryAdminGuard } from '../../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { ActivityAccessService } from './access.service';
import { accessPermissions as grants } from './access.policy';

@Controller({ path: 'admin/activity/access', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, PermissionsGuard, CsrfGuard)
@UseInterceptors(DisputePrivacyInterceptor)
@Roles('admin')
@Permissions(...grants.base)
export class ActivityAccessController {
  constructor(private readonly access: ActivityAccessService) {}

  @Post('chats/:id')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Permissions(...grants.chat)
  chat(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.access.chat(actor, id, input);
  }

  @Post('drafts/:id')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(PrimaryAdminGuard)
  draft(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.access.draft(actor, id, input);
  }

  @Post('close')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  close(@CurrentUser() actor: AuthenticatedUser, @Body() input: unknown) {
    return this.access.close(actor, input);
  }

  @Get('cases/:id')
  @Header('Cache-Control', 'private, no-store')
  @Permissions(...grants.review)
  review(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.access.review(actor, id);
  }

  @Post('cases/:id/notes')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Permissions(...grants.note)
  note(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.access.note(actor, id, input);
  }

  @Post('cases/:id/pins')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Permissions(...grants.pin)
  pin(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.access.pin(actor, id, input);
  }

  @Get('audit')
  @Header('Cache-Control', 'private, no-store')
  @Permissions(...grants.audit)
  audit(@CurrentUser() actor: AuthenticatedUser, @Query() query: unknown) {
    return this.access.history(actor, query);
  }
}
