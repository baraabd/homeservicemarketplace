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
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type {
  CreateSupportTicketRequest,
  CloseSupportTicketRequest,
  RateSupportTicketRequest,
  SendSupportMessageRequest,
  SetSupportAvailabilityRequest,
  SupportTicketActionRequest,
  SupportTicketExperience,
} from '@homeservicemarketplace/contracts';
import { SupportTicketStatus } from '@homeservicemarketplace/database';

import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Permissions } from '../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { PermissionsGuard } from '../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { SupportService } from './support.service';

const KEY_PATTERN = /^[A-Za-z0-9_-]+$/;

class CreateSupportTicketDto implements CreateSupportTicketRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  subject!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @IsString()
  @MinLength(16)
  @MaxLength(128)
  @Matches(KEY_PATTERN)
  idempotencyKey!: string;

  @IsOptional()
  @IsIn(['seeker', 'provider'])
  experience?: SupportTicketExperience;
}

class SendSupportMessageDto implements SendSupportMessageRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @IsString()
  @MinLength(16)
  @MaxLength(128)
  @Matches(KEY_PATTERN)
  idempotencyKey!: string;
}

class ListSupportDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

class ListAdminSupportDto extends ListSupportDto {
  @IsOptional()
  @IsIn(['OPEN', 'IN_PROGRESS', 'PENDING', 'CLOSED'])
  status?: SupportTicketStatus;
}

class SupportTicketActionDto implements SupportTicketActionRequest {
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

class CloseSupportTicketDto extends SupportTicketActionDto implements CloseSupportTicketRequest {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  resolutionSummary?: string;
}

class RateSupportTicketDto implements RateSupportTicketRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  resolutionId!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  score!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

class SetSupportAvailabilityDto implements SetSupportAvailabilityRequest {
  @IsBoolean()
  available!: boolean;
}

@UseGuards(JwtAuthGuard)
@Controller({ path: 'me/support/tickets', version: '1' })
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListSupportDto) {
    return this.support.listMine(user.id, query.limit, query.cursor);
  }

  @Get(':ticketId')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('ticketId') ticketId: string) {
    return this.support.detailMine(user.id, ticketId);
  }

  @Post()
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateSupportTicketDto) {
    return this.support.createTicket(user.id, body);
  }

  @Post(':ticketId/messages')
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SendSupportMessageDto,
  ) {
    return this.support.sendMine(user.id, ticketId, body);
  }

  @Post(':ticketId/rating')
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  rate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: RateSupportTicketDto,
  ) {
    return this.support.rateMine(user.id, ticketId, body);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('support:read')
@Controller({ path: 'admin/support/tickets', version: '1' })
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListAdminSupportDto) {
    return this.support.listAdmin(user.id, query.status, query.limit, query.cursor);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthenticatedUser) {
    return this.support.summaryAdmin(user.id);
  }

  @Post('availability')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  availability(@CurrentUser() user: AuthenticatedUser, @Body() body: SetSupportAvailabilityDto) {
    return this.support.setAvailability(user.id, body.available);
  }

  @Get(':ticketId')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('ticketId') ticketId: string) {
    return this.support.detailAdmin(user.id, ticketId);
  }

  @Post(':ticketId/messages')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SendSupportMessageDto,
  ) {
    return this.support.sendAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/close')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: CloseSupportTicketDto,
  ) {
    return this.support.closeAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/reopen')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SupportTicketActionDto,
  ) {
    return this.support.reopenAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/escalate')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  escalate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SupportTicketActionDto,
  ) {
    return this.support.escalateAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/claim')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  claim(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SupportTicketActionDto,
  ) {
    return this.support.claimAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/release')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  release(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SupportTicketActionDto,
  ) {
    return this.support.releaseAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/pending')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  pending(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SupportTicketActionDto,
  ) {
    return this.support.pendingAdmin(user.id, ticketId, body);
  }

  @Post(':ticketId/resume')
  @UseGuards(CsrfGuard)
  @Permissions('support:read', 'support:respond')
  @HttpCode(HttpStatus.OK)
  resume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ticketId') ticketId: string,
    @Body() body: SupportTicketActionDto,
  ) {
    return this.support.resumeAdmin(user.id, ticketId, body);
  }
}
