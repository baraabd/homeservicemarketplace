import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';

/**
 * One lookup for a page of quotes or bookings. A provider can reply only
 * where the current request owner actually sent them a live message.
 * Opening a composer, reading a thread and messages to competitors do not
 * count. On a send, bind the evidence to the exact room as well.
 */
export function customerContactQuery(
  provider: { id: string; userId: string | null },
  requestIds: readonly string[],
  conversationId?: string,
) {
  return Prisma.sql`
    SELECT DISTINCT c."requestId"
      FROM "Conversation" c
      JOIN "ServiceRequest" r ON r.id = c."requestId" AND r."deletedAt" IS NULL
      JOIN "ConversationParticipant" p ON p."conversationId" = c.id
      JOIN "ConversationParticipant" s ON s."conversationId" = c.id
     WHERE c."requestId" = ANY(${[...new Set(requestIds)]}::text[])
       AND c."deletedAt" IS NULL
       ${conversationId === undefined ? Prisma.empty : Prisma.sql`AND c.id = ${conversationId}`}
       AND p.role = 'PROVIDER' AND p."providerProfileId" = ${provider.id}
       AND p."userId" = ${provider.userId}
       AND s.role = 'SEEKER' AND s."userId" = r."seekerUserId"
       -- A separate legacy inquiry is history once the booking has its own room.
       AND (c."bookingId" IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM "Booking" b
           JOIN "Conversation" live ON live."bookingId" = b.id AND live."deletedAt" IS NULL
          WHERE b."requestId" = c."requestId" AND b."providerId" = p."providerProfileId"
            AND b."deletedAt" IS NULL
       ))
       AND EXISTS (
         SELECT 1 FROM "Message" m
          WHERE m."conversationId" = c.id AND m."deletedAt" IS NULL
            AND m."senderRole" = 'SEEKER' AND m."senderUserId" = s."userId"
       )
  `;
}

export async function customerContactedRequests(
  tx: PrismaTx,
  provider: { id: string; userId: string | null },
  requestIds: readonly string[],
  conversationId?: string,
): Promise<Set<string>> {
  if (!provider.userId || !requestIds.length) return new Set();
  const rows = await tx.$queryRaw<{ requestId: string }[]>(
    customerContactQuery(provider, requestIds, conversationId),
  );
  return new Set(rows.map(({ requestId }) => requestId));
}
