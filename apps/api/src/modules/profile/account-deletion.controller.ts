import { Body, Controller, Delete, HttpCode, HttpStatus, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import { AppConfigService } from '../../config/app-config.service';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { clearAuthCookies } from '../iam/authentication/helpers/cookies';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { AccountDeletionService } from './account-deletion.service';
import { DeleteAccountDto } from './dto/delete-account.dto';

@Controller({ path: 'me/account', version: '1' })
export class AccountDeletionController {
  constructor(
    private readonly deletion: AccountDeletionService,
    private readonly config: AppConfigService,
  ) {}

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: DeleteAccountDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.deletion.remove(user, input);
    clearAuthCookies(response, this.config);
  }
}
