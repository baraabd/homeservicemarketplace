import {
  Body,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { safeRequestId } from '../../../infrastructure/http/request-id.middleware';
import { CsrfGuard } from '../../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { parseInput, uuid } from '../tracking.schema';
import { SearchConsoleService } from './search-console.service';
import {
  TRACKING_READ_ACCESS,
  TRACKING_WRITE_ACCESS,
  TrackingAdminService,
  type TrackingOperator,
} from './tracking-admin.service';
import {
  adminQuery,
  organicPostInput,
  linkInput,
  rulesInput,
  toggleInput,
  updateInput,
} from './tracking-admin.validation';
import { TrackingExplorerRepository } from './tracking-explorer.repository';
import { TrackingReportsRepository } from './tracking-reports.repository';

const Operator = createParamDecorator((_data: unknown, ctx: ExecutionContext): TrackingOperator => {
  const req = ctx.switchToHttp().getRequest<Request & { user: AuthenticatedUser }>();
  return { actorId: req.user.id, requestId: safeRequestId(req) };
});
const WRITE_BUDGET = { default: { limit: 20, ttl: 60_000 } };

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, PermissionsGuard, CsrfGuard)
@Roles('admin')
@Permissions(...TRACKING_READ_ACCESS)
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Controller({ path: 'admin/tracking', version: '1' })
export class TrackingAdminController {
  constructor(
    private readonly service: TrackingAdminService,
    private readonly reports: TrackingReportsRepository,
    private readonly explorer: TrackingExplorerRepository,
    private readonly searchConsole: SearchConsoleService,
  ) {}

  @Get('search-console')
  @Header('Cache-Control', 'private, no-store')
  async searchReport(@Operator() actor: TrackingOperator) {
    await this.service.recordRead(actor, 'search-console');
    return this.searchConsole.report();
  }

  @Get('organic-posts')
  @Header('Cache-Control', 'private, no-store')
  async organicPosts(@Operator() actor: TrackingOperator) {
    await this.service.recordRead(actor, 'organic-posts');
    return this.service.organicCalendar(actor);
  }

  @Put('organic-posts')
  @Permissions(...TRACKING_WRITE_ACCESS)
  @Throttle(WRITE_BUDGET)
  saveOrganicPost(@Operator() actor: TrackingOperator, @Body() body: unknown) {
    return this.service.saveOrganicPost(actor, parseInput(organicPostInput, body));
  }

  @Get('overview')
  async overview(@Operator() actor: TrackingOperator, @Query() query: unknown) {
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'overview');
    return this.reports.overview(q, await this.service.canManage(actor));
  }

  @Get('funnels')
  async funnels(@Operator() actor: TrackingOperator, @Query() query: unknown) {
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'funnels');
    return this.reports.funnels(q);
  }

  @Get('events')
  async events(@Operator() actor: TrackingOperator, @Query() query: unknown) {
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'events');
    return this.explorer.events(q);
  }

  @Get('events/export')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async export(
    @Operator() actor: TrackingOperator,
    @Query() query: unknown,
    @Res() response: Response,
  ) {
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'events.export');
    response.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="tracking-events.csv"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    try {
      await pipeline(this.explorer.csv(q), response);
    } catch (error) {
      // A download cancelled in the browser is not a server incident.
      if ((error as NodeJS.ErrnoException)?.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    }
  }

  @Get('leads')
  async leads(@Operator() actor: TrackingOperator, @Query() query: unknown) {
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'leads');
    return this.explorer.leads(q);
  }

  @Get('leads/:id')
  async detail(
    @Operator() actor: TrackingOperator,
    @Param('id') rawId: string,
    @Query() query: unknown,
  ) {
    const id = parseInput(uuid, rawId);
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'lead.detail', id);
    return this.explorer.detail(id, q);
  }

  @Patch('leads/:id')
  @Permissions(...TRACKING_WRITE_ACCESS)
  @Throttle(WRITE_BUDGET)
  updateLead(
    @Operator() actor: TrackingOperator,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ) {
    return this.service.updateLead(actor, parseInput(uuid, rawId), parseInput(updateInput, body));
  }

  @Get('links')
  async links(@Operator() actor: TrackingOperator, @Query() query: unknown) {
    const q = adminQuery(query);
    await this.service.recordRead(actor, 'links');
    return this.reports.links(q);
  }

  @Post('links')
  @Permissions(...TRACKING_WRITE_ACCESS)
  @Throttle(WRITE_BUDGET)
  createLink(@Operator() actor: TrackingOperator, @Body() body: unknown) {
    return this.service.createLink(actor, parseInput(linkInput, body));
  }

  @Patch('links/:id')
  @Permissions(...TRACKING_WRITE_ACCESS)
  @Throttle(WRITE_BUDGET)
  toggleLink(
    @Operator() actor: TrackingOperator,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ) {
    return this.service.toggleLink(
      actor,
      parseInput(uuid, rawId),
      parseInput(toggleInput, body).isActive,
    );
  }

  @Get('config')
  async config(@Operator() actor: TrackingOperator) {
    await this.service.recordRead(actor, 'config');
    return this.service.settings();
  }

  @Put('config')
  @Permissions(...TRACKING_WRITE_ACCESS)
  @Throttle(WRITE_BUDGET)
  updateConfig(@Operator() actor: TrackingOperator, @Body() body: unknown) {
    return this.service.updateSettings(actor, parseInput(rulesInput, body));
  }
}
