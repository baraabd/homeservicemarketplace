import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  RequestMethod,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { AppError } from '../../../shared/errors/app-error';
import type { AuthenticatedUser } from '../../iam/authentication/types/authenticated-user';
import { AdminAuditService } from '../admin-audit.service';

// Group repeat loads of the same list page or polled view. The first read
// must be persisted. Authorization and the actual read still run every time.
// A restart or eviction can add an entry, never suppress one.
const REPEATABLE_READS = new Set([
  'admin/audit',
  'admin/audit-logs',
  'admin/category-applications',
  'admin/users',
  'admin/roles',
  'admin/providers',
  'admin/providers/:providerProfileId/review',
  'admin/verification/cases/:caseId',
  'admin/disputes',
  'admin/disputes/:disputeId',
  'admin/analytics/overview',
  'admin/analytics/revenue',
  'admin/analytics/summary',
  'admin/financials/summary',
  'admin/financials/bookings',
  'admin/financials/provider-earnings',
  'admin/settings',
  'admin/annual-plans',
  'admin/notifications',
  'admin/support/tickets',
  'admin/support/tickets/:ticketId',
  'admin/support/tickets/summary',
  'technical/incidents',
  'technical/incidents/:id',
  'technical/incidents/stats',
]);
const READ_WINDOW_MS = 5 * 60_000;
const CACHE_LIMIT = 4096;

// Identifiers only. Never copy a URL, query, header, body, file or free-text key.
const TARGET_ID = /^(?:c[a-z0-9]{24}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

function targetIds(route: string, params: Request['params']) {
  return route.split('/').flatMap((part) => {
    if (!/^:(?:id|[a-zA-Z]+Id)$/.test(part)) return [];
    const id = params[part.slice(1)];
    return typeof id === 'string' && TARGET_ID.test(id) ? [id] : [];
  });
}

/**
 * Record the request after guards and before any data or mutation. This is
 * intentionally distinct from the existing transactional decision events.
 * Failure to persist prevents dispatch, including for streaming endpoints.
 */
@Injectable()
export class StaffRequestInterceptor implements NestInterceptor {
  private readonly lastRead = new Map<string, number>();

  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AdminAuditService,
  ) {}

  async intercept(ctx: ExecutionContext, next: CallHandler) {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const actor = req.user;
    if (!actor) return next.handle();

    // Nest's registered templates, never a caller-controlled request path.
    const base = this.reflector.get<string>(PATH_METADATA, ctx.getClass());
    const path = this.reflector.get<string>(PATH_METADATA, ctx.getHandler());
    const route = [base, path].filter((part) => part && part !== '/').join('/');
    const staffRoute = /^(?:admin|technical\/(?:accounts|incidents))(?:\/|$)/.test(route);
    const reviewerRead =
      route === 'verification/documents/:documentId/content' && actor.roles.includes('admin');
    if (!staffRoute && !reviewerRead) return next.handle();
    // Health and automated incident reports are service traffic. The support
    // heartbeat already audits actual availability changes transactionally.
    if (
      route === 'admin/health' ||
      route === 'technical/incidents/report' ||
      route === 'admin/support/tickets/availability'
    )
      return next.handle();

    const method =
      RequestMethod[this.reflector.get<RequestMethod>(METHOD_METADATA, ctx.getHandler())];
    const targets = targetIds(route, req.params);
    // An allowlisted UI hint distinguishes the two buttons. It never grants
    // access or attests that a person saved or viewed the returned bytes.
    const hint = reviewerRead ? req.headers['x-evidence-intent'] : undefined;
    const intent = hint === 'preview' || hint === 'download' ? hint : undefined;
    // Distinguish searches, date ranges and cursors without retaining a raw
    // query or its fingerprint in the audit trail. The cache is bounded.
    const readKey =
      method === 'GET' && REPEATABLE_READS.has(route) && (!route.includes(':') || targets.length)
        ? createHash('sha256')
            .update(JSON.stringify([actor.id, actor.sessionId, route, targets, req.query]))
            .digest('hex')
        : undefined;
    const now = Date.now();
    if (readKey && (this.lastRead.get(readKey) ?? 0) > now) return next.handle();

    try {
      await this.audit.record({
        adminUserId: actor.id,
        type: 'STAFF_REQUEST',
        metadata: {
          method,
          route,
          ...(targets.length ? { targets } : {}),
          ...(intent ? { intent } : {}),
        },
      });
    } catch {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Staff activity recording unavailable.', 503);
    }
    if (readKey) {
      this.lastRead.delete(readKey);
      if (this.lastRead.size >= CACHE_LIMIT) {
        const oldest = this.lastRead.keys().next().value;
        if (oldest) this.lastRead.delete(oldest);
      }
      this.lastRead.set(readKey, now + READ_WINDOW_MS);
    }
    return next.handle();
  }
}
