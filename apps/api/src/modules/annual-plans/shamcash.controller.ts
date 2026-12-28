import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Query,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { WebCheckoutGuard } from '../iam/authentication/guards/web-checkout.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { analyzeReceiptNumbers } from './receipt-ocr';
import { ShamCashService } from './shamcash.service';
import { ShamCashReceiptService, type ReceiptUpload } from './shamcash-receipt.service';
import { MAX_RECEIPT_BYTES } from './shamcash.policy';

const PRIVATE = 'private, no-store, max-age=0, must-revalidate';

function privateReceipt(
  response: Response,
  { bytes, contentType }: { bytes: Buffer; contentType: string },
) {
  response.setHeader('Content-Disposition', 'attachment; filename="receipt"');
  return new StreamableFile(bytes, { type: contentType, length: bytes.length });
}

@Controller({ path: 'me/annual-plans', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('provider')
export class ShamCashProviderController {
  constructor(
    private readonly payments: ShamCashService,
    private readonly receipts: ShamCashReceiptService,
  ) {}

  @Get('payments')
  @Header('Cache-Control', PRIVATE)
  history(@CurrentUser() user: AuthenticatedUser, @Query('after') after?: string) {
    return this.payments.history(user.id, after);
  }

  @Get('payments/:id/receipt')
  @Header('Cache-Control', PRIVATE)
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Referrer-Policy', 'no-referrer')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async receipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return privateReceipt(response, await this.receipts.readOwn(user.id, id));
  }

  @Post('payments')
  @UseGuards(WebCheckoutGuard, CsrfGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('receipt', {
      limits: { fileSize: MAX_RECEIPT_BYTES, files: 1, fields: 6, parts: 8, fieldSize: 1024 },
    }),
  )
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: unknown,
    @UploadedFile() file: ReceiptUpload | undefined,
  ) {
    return this.payments.submit(user.id, input, file);
  }

  @Post('basic')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  basic(@CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.payments.returnToBasic(user.id, input);
  }
}

@Controller({ path: 'admin/annual-plans/payments', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard)
@Roles('admin')
export class ShamCashAdminController {
  constructor(
    private readonly payments: ShamCashService,
    private readonly receipts: ShamCashReceiptService,
  ) {}

  @Get()
  @Header('Cache-Control', PRIVATE)
  queue(@CurrentUser() user: AuthenticatedUser, @Query('after') after?: string) {
    return this.payments.queue(user.id, after);
  }

  @Get('count')
  @Header('Cache-Control', PRIVATE)
  count(@CurrentUser() user: AuthenticatedUser) {
    return this.payments.pendingCount(user.id);
  }

  @Post(':id/analyze')
  @UseGuards(CsrfGuard)
  @HttpCode(200)
  @Header('Cache-Control', PRIVATE)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async analyze(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const { bytes } = await this.receipts.inspect(user.id, id, 'analysis');
    return analyzeReceiptNumbers(bytes);
  }

  @Get(':id/receipt')
  @Header('Cache-Control', PRIVATE)
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Referrer-Policy', 'no-referrer')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async receipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return privateReceipt(response, await this.receipts.inspect(user.id, id));
  }

  @Post(':id/settlement')
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  settlement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    return this.payments.settlement(user.id, id, input);
  }

  @Post(':id/decision')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  decide(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() input: unknown) {
    return this.payments.decide(user.id, id, input);
  }
}
