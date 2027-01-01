import { searchTerms } from './activity-reference';
import { Injectable } from '@nestjs/common';
import type {
  ActivityQuery,
  ActivityPage,
  ActivitySection,
  ActivityRows,
  ActivitySummary,
} from '@homeservicemarketplace/contracts';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';
import { hasPrimaryAdminAccess } from '../../iam/authorization/primary-admin';
import { PermissionResolverService } from '../../iam/authorization/services/permission-resolver.service';
import { WORKSPACE_PERMISSIONS } from '../../disputes/workspace/workspace.policy';
import { accessPermissions } from './access.policy';
import { assertSection, checkRange } from './activity-query';
import { activityUsers } from './activity-users';
import {
  activityBids,
  activityCases,
  activityChats,
  activityDrafts,
  activityRequests,
  activityOrders,
} from './activity-market';
import { pageSql, sql, type DirectoryQuery, type ReviewScope } from './activity-filters';
import { summarySql, trendSql } from './activity-summary';

function plan(
  section: ActivitySection,
  q: ActivityQuery,
  scope: ReviewScope,
  id?: string,
): DirectoryQuery {
  if (!scope.canReadCases && (section === 'cases' || q.activity === 'case'))
    throw new AppError('FORBIDDEN', 'Dispute access required.', 403);
  switch (section) {
    case 'users':
      return activityUsers(q, scope, id);
    case 'requests':
      return !id && q.group ? activityOrders(q, scope) : activityRequests(q, scope, id);
    case 'drafts':
      return activityDrafts(q, id);
    case 'bids':
      return activityBids(q, id);
    case 'chats':
      return activityChats(q, id);
    case 'cases':
      return activityCases(q, scope, id);
  }
}

type Totals = Pick<
  ActivitySummary,
  'users' | 'requests' | 'drafts' | 'withoutBids' | 'accepted' | 'openCases' | 'cities' | 'services'
>;

@Injectable()
export class AdminActivityService {
  constructor(
    private readonly db: PrismaService,
    private readonly resolver: PermissionResolverService,
    private readonly config: AppConfigService,
  ) {}

  private async reviewer(actorId: string) {
    const permissions = await this.resolver.resolveFreshForUser(actorId);
    if (!permissions.has('user:read:any'))
      throw new AppError('FORBIDDEN', 'User review access required.', 403);
    const scope: ReviewScope = {
      actorId,
      primaryAdminId: this.config.get('PRIMARY_ADMIN_USER_ID') || null,
      canReadCases: permissions.has(WORKSPACE_PERMISSIONS.READ),
    };
    return { scope, permissions };
  }

  async list<K extends ActivitySection>(
    actorId: string,
    section: K,
    q: ActivityQuery,
  ): Promise<ActivityPage<K>> {
    assertSection(section);
    checkRange(q);
    const { scope } = await this.reviewer(actorId);
    const query = pageSql(plan(section, searchTerms(q), scope), q);
    const [result] =
      await this.db.client.$queryRaw<Pick<ActivityPage<K>, 'items' | 'total' | 'nextCursor'>[]>(
        query,
      );
    return { ...result, limit: q.limit ?? 20, page: q.page ?? 1 };
  }

  async read(actorId: string, section: string, id: string): Promise<ActivityRows[ActivitySection]> {
    assertSection(section);
    const { scope } = await this.reviewer(actorId);
    const { project, from, where } = plan(section, {}, scope, id);
    const [result] = await this.db.client.$queryRaw<{ item: ActivityRows[ActivitySection] }[]>(
      sql`SELECT ${project} AS item FROM ${from} WHERE ${where} LIMIT 1`,
    );
    if (!result) throw new AppError('NOT_FOUND', 'Record unavailable.', 404);
    return result.item;
  }

  async summary(actorId: string, q: ActivityQuery): Promise<ActivitySummary> {
    checkRange(q);
    const { scope, permissions } = await this.reviewer(actorId);
    const [totals] = await this.db.client.$queryRaw<Totals[]>(
      summarySql({ city: q.city, service: q.service, from: q.from, to: q.to }, scope),
    );
    const [trends] =
      q.from || q.to || q.city || q.service
        ? []
        : await this.db.client.$queryRaw<NonNullable<ActivitySummary['trends']>[]>(trendSql(scope));
    return {
      ...totals,
      trends,
      canReadCases: scope.canReadCases,
      canReadAudit: permissions.has('audit:read'),
      canReadMessages: accessPermissions.chat.every((key) => permissions.has(key)),
      canReadDrafts:
        accessPermissions.draft.every((key) => permissions.has(key)) &&
        (await hasPrimaryAdminAccess(actorId, this.db.client, this.config)),
    };
  }
}
