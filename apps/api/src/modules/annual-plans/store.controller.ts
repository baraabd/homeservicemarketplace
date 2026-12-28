import {
  BadRequestException,
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../iam/authentication/decorators/public.decorator';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { forbidden } from './shamcash.policy';
import { acceptsStoreHook, storePlatform } from './store-policy';
import { StoreService } from './store.service';

const requestSchema = z.strictObject({
  platform: storePlatform,
  reserve: z.string().min(1).max(180).optional(),
});
function mobileActor(req: Request, user: AuthenticatedUser) {
  if (user.clientKind !== 'MOBILE' || req.authTransport !== 'header') throw forbidden();
  return user.id;
}

@Controller({ path: 'me/annual-plans/store', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
@Roles('provider')
export class StoreController {
  constructor(private readonly store: StoreService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  read(@Req() req: Request, @CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    const actor = mobileActor(req, user);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.store.catalog(actor, parsed.data.platform, parsed.data.reserve);
  }

  @Post('verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  verify(@Req() req: Request, @CurrentUser() user: AuthenticatedUser) {
    return this.store.verify(mobileActor(req, user));
  }
}

const eventSchema = z.object({
  event: z.object({
    app_user_id: z.string().optional(),
    original_app_user_id: z.string().optional(),
    transferred_from: z.array(z.string()).max(10).optional(),
    transferred_to: z.array(z.string()).max(10).optional(),
  }),
});

@Controller({ path: 'annual-plans/webhooks/store', version: '1' })
export class StoreHookController {
  constructor(private readonly store: StoreService) {}

  @Public()
  @Post()
  @HttpCode(200)
  async receive(@Headers('authorization') header: string | undefined, @Body() body: unknown) {
    if (!acceptsStoreHook(header)) throw forbidden();
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const event = parsed.data.event;
    const ids = new Set([
      event.app_user_id,
      event.original_app_user_id,
      ...(event.transferred_from ?? []),
      ...(event.transferred_to ?? []),
    ]);
    for (const id of ids) if (id && z.uuid().safeParse(id).success) await this.store.refresh(id);
    return { received: true };
  }
}
