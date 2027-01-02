import { Controller, Get, Header, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { OwnerPasskeysService } from './owner-passkeys.service';
import type { OwnerRequest } from './passkey-context';

@UseGuards(JwtAuthGuard, RolesGuard, PrimaryAdminGuard, CsrfGuard)
@Roles('admin')
@Throttle({ default: { limit: 20, ttl: 60000 } })
@Controller({ path: 'admin/passkeys', version: '1' })
export class OwnerPasskeysController {
  constructor(private readonly service: OwnerPasskeysService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  status(@Req() req: OwnerRequest) {
    return this.service.status(req);
  }

  @Post('register/options')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  registration(@Req() req: OwnerRequest) {
    return this.service.registration(req);
  }

  @Post('register/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  register(@Req() req: OwnerRequest) {
    return this.service.finishRegistration(req);
  }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  verify(@Req() req: OwnerRequest) {
    return this.service.verify(req);
  }

  @Post(':id/remove')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  remove(@Req() req: OwnerRequest, @Param('id') id: string) {
    return this.service.remove(req, id);
  }
}
