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
} from '@nestjs/common';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { AnnualSandboxService } from './annual-sandbox.service';

@Controller({ path: 'admin/annual-plans/sandbox', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard)
@Roles('admin')
export class AnnualSandboxController {
  constructor(private readonly sandbox: AnnualSandboxService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  search(@Query('q') query: unknown) {
    return this.sandbox.search(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Param('id') id: string) {
    return this.sandbox.detail(id);
  }

  @Post(':id')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(CsrfGuard)
  change(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.sandbox.change(actor.id, id, input);
  }
}
