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
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import {
  CancelProviderProfileCorrectionDto,
  DecideProviderProfileCorrectionDto,
  RequestProviderProfileCorrectionDto,
  SubmitProviderProfileCorrectionDto,
} from './profile-correction.dto';
import { ProviderProfileCorrectionService } from './profile-correction.service';

@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('user:read:any')
@Controller({ path: 'admin/providers/:providerProfileId/profile-corrections', version: '1' })
export class AdminProviderProfileCorrectionController {
  constructor(private readonly corrections: ProviderProfileCorrectionService) {}

  @Get()
  get(@CurrentUser() user: AuthenticatedUser, @Param('providerProfileId') id: string) {
    return this.corrections.getForAdmin(user.id, id);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Permissions('user:read:any', 'verification:decide')
  request(
    @CurrentUser() user: AuthenticatedUser,
    @Param('providerProfileId') id: string,
    @Body() input: RequestProviderProfileCorrectionDto,
  ) {
    return this.corrections.request(user.id, id, input);
  }

  @Post(':correctionId/decide')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Permissions('user:read:any', 'verification:decide')
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('providerProfileId') id: string,
    @Param('correctionId') correctionId: string,
    @Body() input: DecideProviderProfileCorrectionDto,
  ) {
    return this.corrections.decide(user.id, id, correctionId, input);
  }

  @Post(':correctionId/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Permissions('user:read:any', 'verification:decide')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('providerProfileId') id: string,
    @Param('correctionId') correctionId: string,
    @Body() input: CancelProviderProfileCorrectionDto,
  ) {
    return this.corrections.cancel(user.id, id, correctionId, input);
  }
}

// Providers must be able to read a correction without a work capability. Current
// provider membership/account ownership is rechecked in the service on every call.
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('provider')
@Controller({ path: 'me/provider/profile-corrections', version: '1' })
export class ProviderProfileCorrectionController {
  constructor(private readonly corrections: ProviderProfileCorrectionService) {}

  @Get()
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.corrections.getForProvider(user.id);
  }

  @Post(':correctionId/submit')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('correctionId') id: string,
    @Body() input: SubmitProviderProfileCorrectionDto,
  ) {
    return this.corrections.submit(user.id, id, input);
  }
}
