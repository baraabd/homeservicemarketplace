import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { ProviderCapabilityGuard } from '../guards/provider-capability.guard';
import { RequireCapability } from '../guards/require-capability.decorator';
import { CreateProviderWorkAreaChangeDto } from './work-area-change.dto';
import { ProviderWorkAreaChangeService } from './work-area-change.service';

@UseGuards(JwtAuthGuard, RolesGuard, ProviderCapabilityGuard)
@Roles('provider')
@Controller({ path: 'me/provider/work-area-change', version: '1' })
export class ProviderWorkAreaChangeController {
  constructor(private readonly changes: ProviderWorkAreaChangeService) {}

  @Get()
  @RequireCapability(ProviderCapability.ViewOwnProfile)
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.changes.get(user.id);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RequireCapability(ProviderCapability.EditOwnProfile)
  request(@CurrentUser() user: AuthenticatedUser, @Body() input: CreateProviderWorkAreaChangeDto) {
    return this.changes.request(user.id, input);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @RequireCapability(ProviderCapability.EditOwnProfile)
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.changes.cancel(user.id, id);
  }
}
