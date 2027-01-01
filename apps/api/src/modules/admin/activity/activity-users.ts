import { reference } from './activity-reference';
import type { ActivityQuery } from '@homeservicemarketplace/contracts';
import {
  and,
  dateRange,
  dateText,
  equalsText,
  search,
  serviceLabel,
  sql,
  userCity,
  userName,
  userSearch,
  type DirectoryQuery,
  type ReviewScope,
} from './activity-filters';
import {
  bidRows,
  caseRows,
  chatRows,
  draftRows,
  liveBid,
  liveChat,
  liveDraft,
  liveJob,
  openCase,
  requestRows,
  visibleCase,
  winningBid,
} from './activity-relations';

export const userRows = sql`"User" u
 JOIN LATERAL (SELECT u.id AS id) account ON TRUE
 LEFT JOIN "UserProfile" up ON up."userId"=u.id
 LEFT JOIN "ProviderProfile" p ON p."userId"=u.id AND p."deletedAt" IS NULL`;
const lastUsed = sql`(SELECT MAX(s."lastUsedAt") FROM "Session" s WHERE s."userId"=u.id)`;
const memberships = sql`"UserRole" ur JOIN "Role" role ON role.id=ur."roleId" AND role."deletedAt" IS NULL WHERE ur."userId"=u.id`;

function userActivity(scope: ReviewScope, service?: string) {
  const category = equalsText(service, serviceLabel);
  const offers = sql`${bidRows} WHERE p."userId"=account.id AND ${and(liveBid, liveJob, category)}`;
  return {
    published: sql`${requestRows} WHERE r."seekerUserId"=account.id AND ${and(liveJob, category)}`,
    draft: sql`${draftRows} WHERE d."userId"=account.id AND ${and(liveDraft, category)}`,
    bids: offers,
    accepted: sql`${offers} AND ${winningBid}`,
    chats: sql`${chatRows} WHERE (u.id=account.id OR pu.id=account.id) AND ${and(liveChat, category)}`,
    case: sql`${caseRows} WHERE (u.id=account.id OR p."userId"=account.id) AND ${and(visibleCase(scope), category)}`,
  };
}
export function activityUsers(q: ActivityQuery, scope: ReviewScope, id?: string): DirectoryQuery {
  const counts = userActivity(scope);
  const matches = q.service ? userActivity(scope, q.service) : counts;
  const published = sql`(SELECT count(*) FROM ${counts.published})`;
  const bidCount = sql`(SELECT count(*) FROM ${counts.bids})`;
  const chatCount = sql`(SELECT count(*) FROM ${counts.chats})`;
  const at = q.when === 'joined' ? sql`u."createdAt"` : sql`COALESCE(${lastUsed},u."createdAt")`;
  const order =
    q.sort === 'name'
      ? userName
      : q.sort === 'requests'
        ? published
        : q.sort === 'bids'
          ? bidCount
          : q.sort === 'chats'
            ? chatCount
            : at;
  // Apply service and activity on the same record, even on dual-role accounts.
  const activity = q.activity;
  const constrained =
    activity === 'case'
      ? sql`EXISTS (SELECT 1 FROM ${matches.case} AND ${openCase})`
      : activity && Object.hasOwn(matches, activity)
        ? sql`EXISTS (SELECT 1 FROM ${matches[activity as keyof typeof matches]})`
        : q.service &&
          sql`EXISTS (SELECT 1 FROM ${matches.published}) OR EXISTS (SELECT 1 FROM ${matches.draft})
        OR EXISTS (SELECT 1 FROM ${matches.bids}) OR EXISTS (SELECT 1 FROM ${matches.chats})`;
  const where = and(
    sql`u."deletedAt" IS NULL`,
    reference('u', id),
    reference('u', q.userId),
    q.role === 'customer_provider'
      ? sql`EXISTS (SELECT 1 FROM ${memberships} AND role.name='customer') AND EXISTS (SELECT 1 FROM ${memberships} AND role.name='provider')`
      : q.role && sql`EXISTS (SELECT 1 FROM ${memberships} AND role.name=${q.role})`,
    q.status && sql`u.status::text=${q.status}`,
    equalsText(q.city, userCity),
    dateRange(at, q),
    constrained,
    q.q &&
      sql`${search(q.q, sql`concat_ws(' ',${userSearch},p."displayName",p.id,p."publicCode" )`)}
    OR EXISTS (SELECT 1 FROM "ServiceRequest" ref WHERE (ref.id=${q.q} OR ref."publicCode"=${q.q}) AND ref."deletedAt" IS NULL AND ref."seekerUserId"=u.id)`,
  );
  return {
    from: userRows,
    key: sql`u."publicCode"`,
    where,
    order,
    project: sql`jsonb_build_object('id',u.id,'publicCode',u."publicCode",'providerCode',p."publicCode",'name',${userName},'email',u.email,'phoneNumber',u."phoneNumber",
 'isPrimaryAdmin',COALESCE(u.id=${scope.primaryAdminId}::text,FALSE),
 'adminAccessRequestStatus',(SELECT ar.status FROM "AdminAccessRequest" ar WHERE ar."userId"=u.id
 ORDER BY ar."createdAt" DESC,ar.id DESC LIMIT 1),
 'providerId',p.id,'city',${userCity},'createdAt',${dateText(sql`u."createdAt"`)},
 'lastActiveAt',${dateText(lastUsed)},'status',u.status,
 'roles',ARRAY(SELECT role.name FROM ${memberships} ORDER BY role.name),
 'counts',jsonb_build_object('requests',${published},'drafts',(SELECT count(*) FROM ${counts.draft}),
 'bids',${bidCount},'accepted',(SELECT count(*) FROM ${counts.accepted}),'chats',${chatCount},
 'cases',${scope.canReadCases ? sql`(SELECT count(*) FROM ${counts.case})` : sql`NULL`}))`,
  };
}
