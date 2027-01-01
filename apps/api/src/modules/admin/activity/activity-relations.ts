import { reference } from './activity-reference';
import type { ActivityQuery } from '@homeservicemarketplace/contracts';
import {
  and,
  cityLabel,
  dateText,
  equalsText,
  providerSearch,
  search,
  serviceLabel,
  sql,
  userCity,
  userName,
  userSearch,
  type ReviewScope,
} from './activity-filters';

// Shared joins keep counts, search results and direct reads scoped identically.
// The public job projection never includes an address snapshot, coordinates,
// media URLs, free-form descriptions, or participants' contact details.
const client = sql`JOIN "User" u ON u.id=r."seekerUserId" AND u."deletedAt" IS NULL
 LEFT JOIN "ServiceCategory" cat ON cat.id=r."categoryId"`;
export const requestRows = sql`"ServiceRequest" r ${client}`;
export const draftRows = sql`"RequestIntakeDraft" d JOIN "User" u ON u.id=d."userId" AND u."deletedAt" IS NULL
 JOIN "ServiceCategory" cat ON cat.id=d."categoryId"
 LEFT JOIN "UserProfile" up ON up."userId"=u.id
 LEFT JOIN "ProviderProfile" p ON p."userId"=u.id AND p."deletedAt" IS NULL`;
export const liveDraft = sql`d.status IN ('DRAFT','REVIEWED') AND NOT EXISTS (
 SELECT 1 FROM "ServiceRequestIntakeSnapshot" snapshot WHERE snapshot."draftId"=d.id)`;
export const liveJob = sql`r."deletedAt" IS NULL`;
const providerUser = sql`LEFT JOIN "User" pu ON pu.id=p."userId"`;
const liveProvider = sql`p."deletedAt" IS NULL AND pu."deletedAt" IS NULL`;
export const offerJoin = sql`"Bid" b JOIN "ProviderProfile" p ON p.id=b."providerId" ${providerUser}
 LEFT JOIN "Booking" k ON k."bidId"=b.id AND k."deletedAt" IS NULL
 AND k."requestId"=b."requestId" AND k."providerId"=p.id`;
export const liveBid = sql`b."deletedAt" IS NULL AND ${liveProvider} AND (k.id IS NULL OR k."seekerUserId"=r."seekerUserId")`;
export const bidRows = sql`${offerJoin} JOIN "ServiceRequest" r ON r.id=b."requestId" ${client}`;
export const winningBid = sql`(k.id IS NOT NULL OR (b.status='ACCEPTED' AND NOT EXISTS (
 SELECT 1 FROM "Booking" occupied WHERE occupied."requestId"=r.id AND occupied."deletedAt" IS NULL)))`;
export const winnerOrder = sql`(k.id IS NOT NULL) DESC, k."createdAt" DESC NULLS LAST, b."submittedAt" DESC,b.id DESC`;
export const booking = sql`jsonb_build_object('id',k.id,'publicCode',k."publicCode",'bidCode',(SELECT chosen."publicCode" FROM "Bid" chosen WHERE chosen.id=k."bidId" AND chosen."requestId"=k."requestId" AND chosen."providerId"=k."providerId" AND chosen."deletedAt" IS NULL),'bidId',k."bidId",'status',k.status,'createdAt',${dateText(sql`k."createdAt"`)})`;
export const caseRows = sql`"Dispute" d JOIN "Booking" k ON k.id=d."bookingId"
 JOIN "ServiceRequest" r ON r.id=k."requestId" AND r."seekerUserId"=k."seekerUserId" ${client}
 JOIN "ProviderProfile" p ON p.id=k."providerId" ${providerUser}
 LEFT JOIN "DisputeWorkspace" w ON w."disputeId"=d.id`;
export function visibleCase(scope: ReviewScope) {
  return scope.canReadCases
    ? sql`d."deletedAt" IS NULL AND k."deletedAt" IS NULL AND ${liveProvider}
 AND ${liveJob} AND w."privateTextErasedAt" IS NULL
 AND NOT (${scope.actorId} = ANY(array_remove(ARRAY[u.id,p."userId",d."openedById",w."seekerUserId",w."providerUserId"],NULL)))`
    : sql`FALSE`;
}
export const openCase = sql`d.status IN ('OPEN','IN_REVIEW')`;

// Booking-only, inquiry-only and promoted rooms join once. Inconsistent links,
// deleted rooms and extra participants are never interpreted as a valid pair.
export const chatRows = sql`"Conversation" c
 LEFT JOIN "Booking" k ON k.id=c."bookingId"
 JOIN "ServiceRequest" r ON r.id=COALESCE(c."requestId",k."requestId") ${client}
 JOIN "ConversationParticipant" cp ON cp."conversationId"=c.id AND cp.role='PROVIDER'
 JOIN "ProviderProfile" p ON p.id=cp."providerProfileId" AND p."userId"=cp."userId"
 JOIN "User" pu ON pu.id=p."userId"
 JOIN "ConversationParticipant" cs ON cs."conversationId"=c.id AND cs.role='SEEKER' AND cs."userId"=u.id`;
export const liveChat = sql`${liveJob} AND ${liveProvider} AND c."deletedAt" IS NULL AND pu.id<>u.id
 AND (c."bookingId" IS NOT NULL OR EXISTS (SELECT 1 FROM "Message" sent
 WHERE sent."conversationId"=c.id AND sent."deletedAt" IS NULL))
 AND (c."bookingId" IS NULL OR (k."deletedAt" IS NULL AND k."providerId"=p.id AND k."requestId"=r.id AND k."seekerUserId"=u.id))
 AND NOT EXISTS (SELECT 1 FROM "ConversationParticipant" extra
 WHERE extra."conversationId"=c.id AND extra.id NOT IN (cp.id,cs.id))`;

export const customer = sql`jsonb_build_object('id',u.id,'publicCode',u."publicCode",'name',${userName})`;
export const professional = sql`jsonb_build_object('id',p."userId",'publicCode',pu."publicCode",'providerCode',p."publicCode",'providerId',p.id,'name',p."displayName")`;
export const jobFields = sql`'id',r.id,'publicCode',r."publicCode",'title',COALESCE(NULLIF(r."customServiceText",''),${serviceLabel}),'city',${cityLabel},'service',${serviceLabel},'client',${customer}`;
export const job = sql`jsonb_build_object(${jobFields})`;
export const jobSearch = sql`concat_ws(' ',r.id,r."publicCode",r."customServiceText",${userSearch},${serviceLabel},cat."labelEn",${cityLabel})`;

export function jobFilters(q: ActivityQuery) {
  return and(
    liveJob,
    reference('r', q.requestId),
    equalsText(q.city, cityLabel),
    equalsText(q.service, serviceLabel),
    search(q.owner, userSearch),
  );
}
export function draftFilters(q: ActivityQuery) {
  return and(
    liveDraft,
    equalsText(q.city, userCity),
    equalsText(q.service, serviceLabel),
    search(q.owner, userSearch),
  );
}
export function proFilters(q: ActivityQuery) {
  return and(reference('p', q.providerId), search(q.pro, providerSearch));
}
export function bidObject(withNote: boolean) {
  return sql`jsonb_build_object('id',b.id,'publicCode',b."publicCode",'request',${job},'provider',${professional},
 'amount',b.amount,'amountScale',b."amountScale",'currency',b.currency,'pricingType',b."pricingType",
 'status',b.status,'createdAt',${dateText(sql`b."submittedAt"`)},'note',${withNote ? sql`b.note` : sql`NULL`},
 'booking',CASE WHEN k.id IS NOT NULL THEN ${booking} END)`;
}
