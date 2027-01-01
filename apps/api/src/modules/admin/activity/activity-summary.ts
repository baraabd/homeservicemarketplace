import type { ActivityQuery } from '@homeservicemarketplace/contracts';
import { cityLabel, dateRange, serviceLabel, sql, type ReviewScope } from './activity-filters';
import { hasWinner, noOffers } from './activity-market';
import {
  caseRows,
  draftFilters,
  draftRows,
  jobFilters,
  openCase,
  requestRows,
  visibleCase,
} from './activity-relations';

export function summarySql(q: ActivityQuery, scope: ReviewScope) {
  const open = sql`(SELECT count(*)::int FROM ${caseRows} WHERE ${visibleCase(scope)} AND ${openCase}
 AND ${jobFilters(q)} AND ${dateRange(sql`d."createdAt"`, q)})`;
  return sql`WITH selected AS (
  SELECT ${cityLabel} AS city, ${serviceLabel} AS service, ${hasWinner} AS chosen, ${noOffers} AS unanswered
  FROM ${requestRows} WHERE ${jobFilters(q)} AND ${dateRange(sql`r."createdAt"`, q)}
 )
 SELECT
 (SELECT count(*)::int FROM "User" WHERE "deletedAt" IS NULL) AS users,
 count(*)::int AS requests,
 (SELECT count(*)::int FROM ${draftRows} WHERE ${draftFilters(q)} AND ${dateRange(sql`d."createdAt"`, q)}) AS drafts,
 count(*) FILTER(WHERE unanswered)::int AS "withoutBids",
 count(*) FILTER(WHERE chosen)::int AS accepted,
 ${scope.canReadCases ? open : sql`NULL::int`} AS "openCases",
 coalesce((SELECT jsonb_agg(x) FROM
 (SELECT city AS label,count(*) AS count FROM selected WHERE city<>'' GROUP BY city ORDER BY count DESC,city LIMIT 20) x),'[]'::jsonb) AS cities,
 coalesce((SELECT jsonb_agg(x) FROM
 (SELECT service AS label,count(*) AS count FROM selected WHERE service<>'' GROUP BY service ORDER BY count DESC,service LIMIT 20) x),'[]'::jsonb) AS services
 FROM selected`;
}

// Eleven successive three-day buckets, ending on today's Damascus calendar day.
// Generate missing buckets in SQL so sparse data never shifts the time axis.
export function trendSql(scope: ReviewScope) {
  const time = sql`(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Damascus')::date`;
  const days = sql`(${time} - 32)`;
  const bucket = (date: ReturnType<typeof sql>) =>
    sql`(((${date} AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Damascus')::date - ${days}) / 3)`;
  const inWindow = (
    date: ReturnType<typeof sql>,
  ) => sql`${date} >= (${days}::timestamp AT TIME ZONE 'Asia/Damascus' AT TIME ZONE 'UTC')
   AND ${date} < ((${time} + 1)::timestamp AT TIME ZONE 'Asia/Damascus' AT TIME ZONE 'UTC')`;
  const used = sql`coalesce(s.last_used,u."createdAt")`;
  const created = sql`r."createdAt"`;
  const opened = sql`d."createdAt"`;
  const counts = (
    name: string,
  ) => sql`(SELECT array_agg(coalesce(t.n,0) ORDER BY i) FROM generate_series(0,10) i LEFT JOIN
  (SELECT n,bucket FROM totals WHERE kind=${name}) t ON i=t.bucket)`;
  return sql`WITH totals AS (
   SELECT 'users' AS kind, ${bucket(used)} AS bucket, count(*)::int n FROM "User" u
     LEFT JOIN (SELECT "userId", max("lastUsedAt") last_used FROM "Session" GROUP BY "userId") s ON s."userId"=u.id
     WHERE u."deletedAt" IS NULL AND ${inWindow(used)} GROUP BY 2
   UNION ALL SELECT 'requests',${bucket(created)},count(*)::int FROM ${requestRows}
     WHERE r."deletedAt" IS NULL AND ${inWindow(created)} GROUP BY 2
   UNION ALL SELECT 'accepted',${bucket(created)},count(*)::int FROM ${requestRows}
     WHERE r."deletedAt" IS NULL AND ${inWindow(created)} AND ${hasWinner} GROUP BY 2
   UNION ALL SELECT 'cases',${bucket(opened)},count(*)::int FROM ${caseRows}
     WHERE ${visibleCase(scope)} AND ${openCase} AND ${inWindow(opened)} GROUP BY 2
 ) SELECT ${counts('users')} AS users,${counts('requests')} AS requests,
    ${counts('accepted')} AS accepted,${scope.canReadCases ? counts('cases') : sql`NULL`} AS cases`;
}
