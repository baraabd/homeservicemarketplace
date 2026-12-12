import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import {
  AssistRequestIntakeDto,
  CreateRequestIntakeDto,
  IntakeRevisionDto,
  UpdateRequestIntakeDto,
} from './request-intake.dto';
import { RequestIntakeService } from './request-intake.service';

@Controller({ path: 'me/request-intakes', version: '1' })
@UseGuards(JwtAuthGuard, CsrfGuard)
export class RequestIntakeController {
  constructor(private readonly intakes: RequestIntakeService) {}

  @Get('templates')
  @Header('Cache-Control', 'private, no-store')
  catalog() {
    return this.intakes.catalog();
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.intakes.list(user.id);
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  create(@CurrentUser() user: AuthenticatedUser, @Body() input: CreateRequestIntakeDto) {
    return this.intakes.create(user.id, input);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.intakes.detail(user.id, id);
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: UpdateRequestIntakeDto,
  ) {
    return this.intakes.update(user.id, id, input);
  }

  @Post(':id/review')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: IntakeRevisionDto,
  ) {
    return this.intakes.review(user.id, id, input.expectedRevision);
  }

  @Post(':id/discard')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  discard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: IntakeRevisionDto,
  ) {
    return this.intakes.discard(user.id, id, input.expectedRevision);
  }

  @Post(':id/assist')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  assist(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() input: AssistRequestIntakeDto,
  ) {
    return this.intakes.assist(user.id, id, input.expectedRevision, input.locale, input.workItemId);
  }
}
