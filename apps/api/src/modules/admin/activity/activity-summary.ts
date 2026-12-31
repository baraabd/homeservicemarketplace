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
