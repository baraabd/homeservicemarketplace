import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import type { ActivityQuery } from '@homeservicemarketplace/contracts';
import {
  and,
  dateRange,
  dateText,
  providerSearch,
  search,
  serviceLabel,
  sql,
  userCity,
  userSearch,
  type DirectoryQuery,
  type ReviewScope,
} from './activity-filters';
import {
  bidObject,
  bidRows,
  booking,
  caseRows,
  chatRows,
  customer,
  draftFilters,
  draftRows,
  job,
  jobFields,
  jobFilters,
  jobSearch,
  liveBid,
  liveChat,
  offerJoin,
  openCase,
  professional,
  proFilters,
  requestRows,
  visibleCase,
  winnerOrder,
  winningBid,
} from './activity-relations';

export function activityDrafts(q: ActivityQuery, id?: string): DirectoryQuery {
  return {
    from: draftRows,
    key: sql`d.id`,
    order: sql`d."updatedAt"`,
    where: and(
      draftFilters(q),
      id && sql`d.id=${id}`,
      q.userId && sql`u.id=${q.userId}`,
      q.status && sql`d.status::text=${q.status}`,
      dateRange(sql`d."createdAt"`, q),
      search(q.q, sql`concat_ws(' ',d.id,${userSearch},${serviceLabel},${userCity})`),
    ),
    project: sql`jsonb_build_object('id',d.id,'client',${customer},'city',${userCity},'service',${serviceLabel},'status',d.status,
 'createdAt',${dateText(sql`d."createdAt"`)},'updatedAt',${dateText(sql`d."updatedAt"`)})`,
  };
}

export const requestOffers = sql`${offerJoin} WHERE b."requestId"=r.id AND ${liveBid}`;
export const hasWinner = sql`EXISTS (SELECT 1 FROM ${requestOffers} AND ${winningBid})`;
export const noOffers = sql`NOT EXISTS (SELECT 1 FROM ${requestOffers})`;
const providerMatches = (q: ActivityQuery) => (q.pro || q.providerId ? proFilters(q) : sql`TRUE`);

function requestActivity(q: ActivityQuery, scope: ReviewScope) {
  const provider = providerMatches(q);
  switch (q.activity) {
    case 'accepted':
      return sql`(SELECT ${provider} FROM ${requestOffers} AND ${winningBid} ORDER BY ${winnerOrder} LIMIT 1)`;
    case 'none':
      return noOffers;
    case 'case':
      return sql`EXISTS (SELECT 1 FROM ${caseRows} WHERE r.id=focus.id AND ${visibleCase(scope)} AND ${openCase} AND ${provider})`;
    case 'chats':
      return sql`EXISTS (SELECT 1 FROM ${chatRows} WHERE r.id=focus.id AND ${liveChat} AND ${provider})`;
    default:
      return q.pro || q.providerId
        ? sql`EXISTS (SELECT 1 FROM ${requestOffers} AND ${provider})`
        : sql`TRUE`;
  }
}
function requestTerm(q: ActivityQuery, scope: ReviewScope) {
  if (!q.q) return sql`TRUE`;
  return sql`${search(q.q, jobSearch)}
 OR EXISTS (SELECT 1 FROM ${requestOffers} AND ${search(q.q, sql`concat_ws(' ',b.id,k.id,${providerSearch})`)})
 OR EXISTS (SELECT 1 FROM ${chatRows} WHERE r.id=focus.id AND c.id=${q.q} AND ${liveChat})
 OR EXISTS (SELECT 1 FROM ${caseRows} WHERE r.id=focus.id AND d.id=${q.q} AND ${visibleCase(scope)})`;
}

export function activityRequests(
  q: ActivityQuery,
  scope: ReviewScope,
  id?: string,
): DirectoryQuery {
  const bids = sql`(SELECT count(*) FROM ${requestOffers})`;
  const events = sql`(SELECT jsonb_agg(jsonb_build_object('type',e.type,'createdAt',${dateText(sql`e."createdAt"`)}) ORDER BY e."createdAt",e.id)
 FROM (SELECT id,type,"createdAt" FROM "ServiceRequestEvent" WHERE "requestId"=r.id
 ORDER BY "createdAt" DESC,id DESC LIMIT 100) e)`;
  return {
    from: sql`${requestRows} JOIN LATERAL (SELECT r.id AS id) focus ON TRUE`,
    key: sql`r.id`,
    order: q.sort === 'bids' ? bids : sql`r."createdAt"`,
    where: and(
      jobFilters(q),
      id && (isValidEntityCode(id, 'serviceRequest') ? sql`r."publicCode"=${id}` : sql`r.id=${id}`),
      q.userId && sql`r."seekerUserId"=${q.userId}`,
      q.status && sql`r.status::text=${q.status}`,
      dateRange(sql`r."createdAt"`, q),
      requestActivity(q, scope),
      requestTerm(q, scope),
    ),
    project: sql`jsonb_build_object(${jobFields},'status',r.status,'createdAt',${dateText(sql`r."createdAt"`)},
 'description',${id ? sql`r.description` : sql`NULL`},
 'invited',(SELECT ${professional} FROM "ProviderProfile" p LEFT JOIN "User" pu ON pu.id=p."userId"
 WHERE p.id=r."targetProviderId" AND p."deletedAt" IS NULL AND pu."deletedAt" IS NULL),
 'winner',(SELECT ${bidObject(!!id)} FROM ${requestOffers} AND ${winningBid} ORDER BY ${winnerOrder} LIMIT 1),
 'bidCount',${bids},'events',${id ? sql`coalesce(${events},'[]'::jsonb)` : sql`'[]'::jsonb`})`,
  };
}

export function activityBids(q: ActivityQuery, id?: string): DirectoryQuery {
  // Legacy amounts with no verified exponent must never match monetary ranges.
  const price = sql`(b.amount::numeric/power(10::numeric,CASE WHEN b."amountScale" BETWEEN 0 AND 6 THEN b."amountScale" END))`;
  return {
    from: bidRows,
    key: sql`b.id`,
    order: q.sort === 'price' ? price : sql`b."submittedAt"`,
    where: and(
      liveBid,
      jobFilters(q),
      proFilters(q),
      id && sql`b.id=${id}`,
      q.userId && sql`p."userId"=${q.userId}`,
      q.activity === 'accepted' && winningBid,
      q.status && sql`b.status::text=${q.status}`,
      q.unit && sql`b."pricingType"::text=${q.unit}`,
      q.min != null && sql`${price}>=${q.min}`,
      q.max != null && sql`${price}<=${q.max}`,
      dateRange(sql`b."submittedAt"`, q),
      search(q.q, sql`concat_ws(' ',b.id,k.id,${jobSearch},${providerSearch})`),
    ),
    project: bidObject(!!id || !!q.requestId),
  };
}

export function activityChats(q: ActivityQuery, id?: string): DirectoryQuery {
  const association = sql`CASE WHEN k.id IS NOT NULL OR EXISTS(
  SELECT 1 FROM "Bid" o WHERE o."requestId"=r.id AND o."providerId"=p.id AND o."deletedAt" IS NULL AND o.status='ACCEPTED') THEN 'ACCEPTED'
 WHEN EXISTS(SELECT 1 FROM "Bid" o WHERE o."requestId"=r.id AND o."providerId"=p.id AND o."deletedAt" IS NULL) THEN 'BID' ELSE 'INQUIRY' END`;
  const at = sql`COALESCE(messages.last_at,c."createdAt")`;
  const filter =
    q.activity === 'accepted' ? 'ACCEPTED' : q.activity === 'inquiry' ? 'INQUIRY' : q.status;
  return {
    from: sql`${chatRows} JOIN LATERAL (
 SELECT count(*) AS total,max(m."createdAt") AS last_at FROM "Message" m
 WHERE m."conversationId"=c.id AND m."deletedAt" IS NULL) messages ON TRUE`,
    key: sql`c.id`,
    order: q.sort === 'messages' ? sql`messages.total` : at,
    where: and(
      liveChat,
      jobFilters(q),
      proFilters(q),
      id && sql`c.id=${id}`,
      filter && sql`${association}=${filter}`,
      q.userId && sql`u.id=${q.userId} OR pu.id=${q.userId}`,
      dateRange(at, q),
      search(q.q, sql`concat_ws(' ',c.id,k.id,${jobSearch},${providerSearch})`),
    ),
    project: sql`jsonb_build_object('id',c.id,'request',${job},'provider',${professional},'bookingId',k.id,'association',${association},
 'createdAt',${dateText(sql`c."createdAt"`)},'lastMessageAt',${dateText(sql`messages.last_at`)},'messageCount',messages.total)`,
  };
}

export function activityCases(q: ActivityQuery, scope: ReviewScope, id?: string): DirectoryQuery {
  return {
    from: caseRows,
    key: sql`d.id`,
    order: sql`d."createdAt"`,
    where: and(
      visibleCase(scope),
      jobFilters(q),
      proFilters(q),
      id && sql`d.id=${id}`,
      q.activity === 'open' && openCase,
      q.userId && sql`u.id=${q.userId} OR p."userId"=${q.userId}`,
      q.priority && sql`d.priority::text=${q.priority}`,
      q.status && sql`d.status::text=${q.status}`,
      dateRange(sql`d."createdAt"`, q),
      search(q.q, sql`concat_ws(' ',d.id,d.reason,k.id,${jobSearch},${providerSearch})`),
    ),
    project: sql`jsonb_build_object('id',d.id,'request',${job},'provider',${professional},'booking',${booking},
 'status',d.status,'priority',d.priority,'reason',d.reason,'description',${id ? sql`d.description` : sql`NULL`},'createdAt',${dateText(sql`d."createdAt"`)})`,
  };
}
