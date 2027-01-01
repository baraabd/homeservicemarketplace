import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import { AppError } from '../../shared/errors/app-error';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { TechnicalAccess } from '../iam/authentication/decorators/technical-access.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Permissions } from '../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../iam/authorization/guards/current-admin.guard';
import { PermissionsGuard } from '../iam/authorization/guards/permissions.guard';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import {
  TECHNICAL_ACCOUNT_PERMISSIONS,
  TECHNICAL_CREATION_PERMISSIONS,
  TechnicalAuthService,
} from './technical-auth.service';
import { TechnicalIncidentsService } from './technical-incidents.service';
import {
  CreateTechnicalAccountDto,
  ListTechnicalIncidentsDto,
  ReportTechnicalIncidentDto,
  UpdateTechnicalAccountDto,
  UpdateTechnicalIncidentDto,
} from './technical-monitor.dto';
import { TechnicalStaffGuard } from './technical-staff.guard';

@TechnicalAccess()
@UseGuards(JwtAuthGuard, CsrfGuard)
@Controller({ path: 'technical/incidents', version: '1' })
export class TechnicalIncidentsController {
  constructor(
    private readonly incidents: TechnicalIncidentsService,
    private readonly limiter: RateLimitStore,
  ) {}

  @Post('report')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async report(@CurrentUser() user: AuthenticatedUser, @Body() input: ReportTechnicalIncidentDto) {
    const budget = await this.limiter.consume({
      bucket: 'technical:report:user',
      identity: user.id,
      limit: 30,
      windowMs: 60_000,
    });
    if (budget.isBlocked) throw new AppError('RATE_LIMITED', 'Too many reports.', 429);
    return this.incidents.record({ ...input, actorUserId: user.id });
  }

  @Get('stats')
  @UseGuards(TechnicalStaffGuard)
  stats() {
    return this.incidents.stats();
  }

  @Get('assignees')
  @UseGuards(TechnicalStaffGuard)
  assignees() {
    return this.incidents.assignees();
  }

  @Get()
  @UseGuards(TechnicalStaffGuard)
  list(@Query() query: ListTechnicalIncidentsDto) {
    return this.incidents.list(query);
  }

  @Get(':id')
  @UseGuards(TechnicalStaffGuard)
  detail(@Param('id') id: string) {
    return this.incidents.detail(id);
  }

  @Patch(':id')
  @UseGuards(TechnicalStaffGuard)
  update(
    @Param('id') id: string,
    @Body() input: UpdateTechnicalIncidentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.incidents.update(id, input, user.id);
  }
}

@UseGuards(
  JwtAuthGuard,
  RolesGuard,
  CurrentAdminGuard,
  PrimaryAdminGuard,
  PermissionsGuard,
  CsrfGuard,
)
@Roles('admin')
@Permissions(...TECHNICAL_ACCOUNT_PERMISSIONS)
@Controller({ path: 'technical/accounts', version: '1' })
export class TechnicalAccountsController {
  constructor(private readonly auth: TechnicalAuthService) {}

  @Get()
  list() {
    return this.auth.listAccounts();
  }

  @Post()
  @Permissions(...TECHNICAL_CREATION_PERMISSIONS)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  create(@Body() input: CreateTechnicalAccountDto, @CurrentUser() user: AuthenticatedUser) {
    return this.auth.createAccount(input, user.id);
  }

  @Patch(':id')
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  update(
    @Param('id') id: string,
    @Body() input: UpdateTechnicalAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.auth.updateAccount(id, input, user.id);
  }
}
