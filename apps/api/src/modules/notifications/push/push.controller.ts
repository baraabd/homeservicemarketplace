import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../../../shared/errors/app-error';
import { CurrentUser } from '../../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { PushService } from './push.service';

@UseGuards(JwtAuthGuard, CsrfGuard)
@Controller({ path: 'me/push', version: '1' })
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  status(@CurrentUser() user: AuthenticatedUser, @Query('channel') channel: string) {
    if (channel !== 'web' && channel !== 'apns' && channel !== 'fcm')
      throw new AppError('VALIDATION_ERROR', 'Unknown push channel.', 400);
    return this.push.status(user, channel);
  }

  @Post()
  @HttpCode(204)
  enroll(@Req() req: Request, @CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.push.enroll(user, input, req.authTransport);
  }

  @Post('unified')
  @HttpCode(204)
  upgrade(@Req() req: Request, @CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.push.upgrade(user, input, req.authTransport);
  }

  @Delete()
  @HttpCode(204)
  disable(@CurrentUser() user: AuthenticatedUser) {
    return this.push.disable(user);
  }
}
