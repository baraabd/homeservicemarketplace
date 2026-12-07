import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import {
  DecideProviderWorkAreaChangeDto,
  ListProviderWorkAreaChangesQueryDto,
} from './work-area-change.dto';
import { ProviderWorkAreaChangeService } from './work-area-change.service';

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, PermissionsGuard)
@Roles('admin')
@Permissions('user:read:any')
@Controller({ path: 'admin/provider-work-area-changes', version: '1' })
export class AdminWorkAreaChangeController {
  constructor(private readonly changes: ProviderWorkAreaChangeService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProviderWorkAreaChangesQueryDto,
  ) {
    return this.changes.list(user.id, query);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Permissions('user:read:any', 'user:write:any')
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: DecideProviderWorkAreaChangeDto,
  ) {
    return this.changes.decide(user.id, id, 'APPROVED', input.reason);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Permissions('user:read:any', 'user:write:any')
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: DecideProviderWorkAreaChangeDto,
  ) {
    return this.changes.decide(user.id, id, 'REJECTED', input.reason);
  }
}
