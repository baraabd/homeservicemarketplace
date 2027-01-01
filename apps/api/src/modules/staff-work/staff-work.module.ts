import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { StaffAccess } from '../iam/authentication/decorators/staff-access.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { AuthenticationModule } from '../iam/authentication/authentication.module';
import { AnnualPlansModule } from '../annual-plans/annual-plans.module';
import { EditorialModule } from '../editorial/editorial.module';
import { ProviderVerificationModule } from '../provider/verification/provider-verification.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SupportModule } from '../support/support.module';
import { StaffWorkService } from './staff-work.service';

@StaffAccess()
@UseGuards(JwtAuthGuard, CsrfGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller({ path: 'staff/work', version: '1' })
export class StaffWorkController {
  constructor(private readonly work: StaffWorkService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  read(@CurrentUser() user: AuthenticatedUser, @Query() query: unknown) {
    return this.work.read(user, query);
  }
  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  execute(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.work.execute(user, body);
  }
  @Get('receipts/:id')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  async receipt(@CurrentUser() user: AuthenticatedUser, @Param('id') target: string) {
    const { bytes, contentType } = await this.work.inspect(user, target);
    return new StreamableFile(bytes, {
      type: contentType,
      length: bytes.length,
      disposition: 'attachment; filename="receipt"',
    });
  }
}

@Module({
  imports: [
    AuthenticationModule,
    AnnualPlansModule,
    EditorialModule,
    ProviderVerificationModule,
    SupportModule,
    NotificationsModule,
  ],
  controllers: [StaffWorkController],
  providers: [StaffWorkService],
})
export class StaffWorkModule {}
