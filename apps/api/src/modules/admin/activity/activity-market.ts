import { reference } from './activity-reference';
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
    key: sql`d."publicCode"`,
    order: sql`d."updatedAt"`,
    where: and(
      draftFilters(q),
      reference('d', id),
      reference('u', q.userId),
      q.status && sql`d.status::text=${q.status}`,
      dateRange(sql`d."createdAt"`, q),
      search(
        q.q,
        sql`concat_ws(' ',d.id,d."publicCode",${userSearch},${serviceLabel},${userCity})`,
      ),
    ),
    project: sql`jsonb_build_object('id',d.id,'publicCode',d."publicCode",'client',${customer},'city',${userCity},'service',${serviceLabel},'status',d.status,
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
 OR EXISTS (SELECT 1 FROM ${requestOffers} AND ${search(q.q, sql`concat_ws(' ',b.id,b."publicCode",k.id,k."publicCode",${providerSearch})`)})
 OR EXISTS (SELECT 1 FROM ${chatRows} WHERE r.id=focus.id AND (c.id=${q.q} OR c."publicCode"=${q.q}) AND ${liveChat})
 OR EXISTS (SELECT 1 FROM ${caseRows} WHERE r.id=focus.id AND (d.id=${q.q} OR d."publicCode"=${q.q}) AND ${visibleCase(scope)})`;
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
    key: sql`r."publicCode"`,
    order: q.sort === 'bids' ? bids : sql`r."createdAt"`,
    where: and(
      jobFilters(q),
      reference('r', id),
      reference('u', q.userId),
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
    key: sql`b."publicCode"`,
    order: q.sort === 'price' ? price : sql`b."submittedAt"`,
    where: and(
      liveBid,
      jobFilters(q),
      proFilters(q),
      reference('b', id),
      reference('pu', q.userId),
      q.activity === 'accepted' && winningBid,
      q.status && sql`b.status::text=${q.status}`,
      q.unit && sql`b."pricingType"::text=${q.unit}`,
      q.min != null && sql`${price}>=${q.min}`,
      q.max != null && sql`${price}<=${q.max}`,
      dateRange(sql`b."submittedAt"`, q),
      search(
        q.q,
        sql`concat_ws(' ',b.id,b."publicCode",k.id,k."publicCode",${jobSearch},${providerSearch})`,
      ),
    ),
    project: bidObject(!!id || !!q.requestId),
  };
}

export function activityChats(q: ActivityQuery, id?: string): DirectoryQuery {
  const association = sql`CASE WHEN k.id IS NOT NULL OR EXISTS(
  SELECT 1 FROM "Bid" o WHERE o."requestId"=r.id AND o."providerId"=p.id AND o."deletedAt" IS NULL AND o.status='ACCEPTED'
 AND NOT EXISTS (SELECT 1 FROM "Booking" occupied WHERE occupied."requestId"=r.id AND occupied."deletedAt" IS NULL AND occupied."bidId"<>o.id)) THEN 'ACCEPTED'
 WHEN EXISTS(SELECT 1 FROM "Bid" o WHERE o."requestId"=r.id AND o."providerId"=p.id AND o."deletedAt" IS NULL) THEN 'BID' ELSE 'INQUIRY' END`;
  const at = sql`COALESCE(messages.last_at,c."createdAt")`;
  const filter =
    q.activity === 'accepted' ? 'ACCEPTED' : q.activity === 'inquiry' ? 'INQUIRY' : q.status;
  return {
    from: sql`${chatRows} JOIN LATERAL (
 SELECT count(*) AS total,max(m."createdAt") AS last_at FROM "Message" m
 WHERE m."conversationId"=c.id AND m."deletedAt" IS NULL) messages ON TRUE`,
    key: sql`c."publicCode"`,
    order: q.sort === 'messages' ? sql`messages.total` : at,
    where: and(
      liveChat,
      jobFilters(q),
      proFilters(q),
      reference('c', id),
      filter && sql`${association}=${filter}`,
      q.userId && sql`${reference('u', q.userId)} OR ${reference('pu', q.userId)}`,
      dateRange(at, q),
      search(
        q.q,
        sql`concat_ws(' ',c.id,c."publicCode",k.id,k."publicCode",${jobSearch},${providerSearch})`,
      ),
    ),
    project: sql`jsonb_build_object('id',c.id,'publicCode',c."publicCode",'request',${job},'provider',${professional},'bookingId',k.id,'association',${association},
 'createdAt',${dateText(sql`c."createdAt"`)},'lastMessageAt',${dateText(sql`messages.last_at`)},'messageCount',messages.total)`,
  };
}

export function activityCases(q: ActivityQuery, scope: ReviewScope, id?: string): DirectoryQuery {
  return {
    from: caseRows,
    key: sql`d."publicCode"`,
    order: sql`d."createdAt"`,
    where: and(
      visibleCase(scope),
      jobFilters(q),
      proFilters(q),
      reference('d', id),
      q.activity === 'open' && openCase,
      q.userId && sql`${reference('u', q.userId)} OR ${reference('pu', q.userId)}`,
      q.priority && sql`d.priority::text=${q.priority}`,
      q.status && sql`d.status::text=${q.status}`,
      dateRange(sql`d."createdAt"`, q),
      search(
        q.q,
        sql`concat_ws(' ',d.id,d."publicCode",d.reason,k.id,k."publicCode",${jobSearch},${providerSearch})`,
      ),
    ),
    project: sql`jsonb_build_object('id',d.id,'publicCode',d."publicCode",'request',${job},'provider',${professional},'booking',${booking},
 'status',d.status,'priority',d.priority,'reason',d.reason,'description',${id ? sql`d.description` : sql`NULL`},'createdAt',${dateText(sql`d."createdAt"`)})`,
  };
}

// A single ordered page, even when saved drafts and published requests interleave.
// No private draft field is selected. Provider, offer and booking filters apply only
// to published requests, as a draft has no such relationship.
export function activityOrders(q: ActivityQuery, scope: ReviewScope): DirectoryQuery {
  const jobs = activityRequests(q, scope);
  if (q.group === 'published') return jobs;
  const drafts = activityDrafts(q);
  const allowDrafts = !q.pro && !q.providerId && !q.requestId && !q.activity;
  const base = (query: DirectoryQuery, draft: boolean) => sql`SELECT
    ${query.key} AS ref_code,${query.project} AS data,
    ${draft ? (q.sort === 'bids' ? sql`NULL::bigint` : sql`d."createdAt"`) : query.order} AS ordered
    FROM ${query.from} WHERE ${query.where}`;
  return {
    key: sql`o.ref_code`,
    order: sql`o.ordered`,
    where: sql`TRUE`,
    project: sql`o.data`,
    from: sql`(SELECT * FROM (${base(jobs, false)}) published WHERE ${q.group !== 'draft'}
       UNION ALL SELECT * FROM (${base(drafts, true)}) draft WHERE ${allowDrafts}) o`,
  };
}
