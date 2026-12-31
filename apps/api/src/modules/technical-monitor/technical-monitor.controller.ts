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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import type { AuthResponse } from '@homeservicemarketplace/contracts';
import { AppConfigService } from '../../config/app-config.service';
import { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import { AppError } from '../../shared/errors/app-error';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import { Public } from '../iam/authentication/decorators/public.decorator';
import { TechnicalAccess } from '../iam/authentication/decorators/technical-access.decorator';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import {
  accessCookieOptions,
  authCookieNames,
  csrfCookieOptions,
  refreshCookieOptions,
} from '../iam/authentication/helpers/cookies';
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
  TechnicalLoginDto,
  UpdateTechnicalAccountDto,
  UpdateTechnicalIncidentDto,
} from './technical-monitor.dto';
import { TechnicalStaffGuard } from './technical-staff.guard';

@Controller({ path: 'technical/auth', version: '1' })
export class TechnicalAuthController {
  constructor(
    private readonly auth: TechnicalAuthService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(
    @Body() body: TechnicalLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const result = await this.auth.login(body.email, body.password, {
      device: {
        ipAddress: req.ip ?? 'unknown',
        userAgent: req.header('user-agent') ?? 'unknown',
        clientKind: 'WEB',
      },
      requestId: typeof req.id === 'string' ? req.id : null,
    });
    const names = authCookieNames(this.config);
    res.cookie(
      names.access,
      result.issued.access.token,
      accessCookieOptions(this.config, result.issued.access.ttlSeconds),
    );
    res.cookie(
      names.refresh,
      result.issued.refresh.raw,
      refreshCookieOptions(this.config, result.issued.refresh.expiresAt),
    );
    res.cookie(
      names.csrf,
      randomBytes(24).toString('base64url'),
      csrfCookieOptions(this.config, result.issued.refresh.expiresAt),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { userId: result.user.id, roles: ['technical'], mfaRequired: false, tokens: null };
  }
}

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
