import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Injectable,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn } from 'class-validator';
import type { IdentityScanSettings } from '@homeservicemarketplace/contracts';

import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import {
  IdentityScanSettingsService,
  SCAN_SETTINGS_ACCESS,
} from './identity-scan-settings.service';

class UpdateIdentityScanModeDto {
  @IsIn(['MANUAL', 'CLAMAV'])
  mode!: IdentityScanSettings['mode'];
}

@Injectable()
class ScanSettingsGuard extends CurrentAdminGuard {
  protected override readonly requiredPermissions = SCAN_SETTINGS_ACCESS;
}

@UseGuards(JwtAuthGuard, RolesGuard, ScanSettingsGuard, CsrfGuard)
@Roles('admin')
@Permissions(...SCAN_SETTINGS_ACCESS)
@Controller({ path: 'admin/verification/scan-settings', version: '1' })
export class IdentityScanSettingsController {
  constructor(private readonly settings: IdentityScanSettingsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  read(): Promise<IdentityScanSettings> {
    return this.settings.read();
  }

  @Post('test')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  test(): Promise<IdentityScanSettings> {
    return this.settings.read(true);
  }

  @Put()
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  update(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() input: UpdateIdentityScanModeDto,
  ): Promise<IdentityScanSettings> {
    return this.settings.update(admin.id, input.mode);
  }
}
