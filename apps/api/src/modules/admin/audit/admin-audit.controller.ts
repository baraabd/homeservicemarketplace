import { Controller, Get, HttpCode, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  Matches,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import {
  ADMIN_AUDIT_CATEGORIES,
  adminAuditCategory,
  type AdminAuditCategory,
} from '@homeservicemarketplace/contracts';
import type {
  AdminAuditEvent,
  AdminAuditLog,
  ListAdminAuditLogsResponse,
  ListAuditEventsResponse,
} from '@homeservicemarketplace/contracts';
import { AuditEventType } from '@homeservicemarketplace/database';

import { AppError } from '../../../shared/errors/app-error';
import { AuditEventRepository } from '../../../infrastructure/persistence/iam/audit-event.repository';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { Permissions } from '../../iam/authorization/decorators/permissions.decorator';
import { PermissionsGuard } from '../../iam/authorization/guards/permissions.guard';
import { Roles } from '../../iam/authorization/decorators/roles.decorator';
import { CurrentAdminGuard } from '../../iam/authorization/guards/current-admin.guard';
import { RolesGuard } from '../../iam/authorization/guards/roles.guard';
import { redactSensitive } from './admin-audit-redaction';

// Sprint 7.1 — `type` / `action` query filter is now validated against the
// AuditEventType enum so an unknown value returns 400 VALIDATION_ERROR
// instead of letting Prisma 500 on the cast inside
// AuditEventRepository.list().
class ListAuditEventsQueryDto {
  @IsOptional()
  @IsEnum(AuditEventType)
  type?: AuditEventType;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  userId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  cursor?: string;
}

class ListAdminAuditLogsQueryDto {
  @IsOptional()
  @IsIn([...ADMIN_AUDIT_CATEGORIES])
  category?: AdminAuditCategory;

  @IsOptional()
  @Matches(/^[A-Za-z0-9._-]{1,128}$/)
  requestId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  actor?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  until?: string;

  @IsOptional()
  @IsEnum(AuditEventType)
  action?: AuditEventType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  cursor?: string;
}

const DEFAULT_PAGE_SIZE = 50;

@UseGuards(JwtAuthGuard, RolesGuard, CurrentAdminGuard, PermissionsGuard)
@Permissions('audit:read', 'user:read:any')
@Roles('admin')
@Controller({ path: 'admin', version: '1' })
export class AdminAuditController {
  constructor(private readonly events: AuditEventRepository) {}

  @Get('audit')
  @HttpCode(HttpStatus.OK)
  async listLegacy(@Query() query: ListAuditEventsQueryDto): Promise<ListAuditEventsResponse> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const rows = await this.events.list({
      type: query.type,
      userId: query.userId,
      take: take + 1,
      cursor: query.cursor,
    });
    const page = rows.slice(0, take);
    const items: AdminAuditEvent[] = page.map((row) => ({
      id: row.id,
      userId: row.userId,
      type: row.type,
      metadata: redactSensitive((row.metadata as Record<string, unknown> | null) ?? {}),
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      requestId: row.requestId,
      createdAt: row.createdAt.toISOString(),
    }));
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }

  @Get('audit-logs')
  @HttpCode(HttpStatus.OK)
  async list(@Query() query: ListAdminAuditLogsQueryDto): Promise<ListAdminAuditLogsResponse> {
    const take = Math.min(Math.max(query.limit ?? DEFAULT_PAGE_SIZE, 1), 100);
    const { from, until } = query;
    if ((from || until) && (!from || !until || Date.parse(from) >= Date.parse(until))) {
      throw new AppError('VALIDATION_ERROR', 'Expected a start and a later end.', 400);
    }
    const rows = await this.events.list({
      type: query.action,
      types: query.category
        ? Object.values(AuditEventType).filter(
            (type) => adminAuditCategory(type) === query.category,
          )
        : undefined,
      requestId: query.requestId,
      createdAt: from && until ? { gte: new Date(from), lt: new Date(until) } : undefined,
      userId: query.actor,
      take: take + 1,
      cursor: query.cursor,
    });
    const page = rows.slice(0, take);
    const items: AdminAuditLog[] = page.map((row) => ({
      id: row.id,
      actor: row.userId,
      actorName:
        row.user && !row.user.deletedAt
          ? [row.user.firstName, row.user.lastName].join(' ').trim() || null
          : null,
      actorRoles:
        row.user && !row.user.deletedAt ? row.user.userRoles.map(({ role }) => role.name) : [],
      category: adminAuditCategory(row.type),
      action: row.type,
      metadata: redactSensitive((row.metadata as Record<string, unknown> | null) ?? {}),
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      requestId: row.requestId,
      createdAt: row.createdAt.toISOString(),
    }));
    const nextCursor = rows.length > take ? items[items.length - 1].id : null;
    return { items, nextCursor };
  }
}
