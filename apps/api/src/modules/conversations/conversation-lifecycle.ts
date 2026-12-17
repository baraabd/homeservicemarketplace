import type { BookingStatus, ServiceRequestStatus } from '@homeservicemarketplace/database';

import type {
  CallPeer,
  ConversationWithRelations,
  ConversationRepository,
} from '../../infrastructure/persistence/conversations/conversation.repository';

export type InquiryPhase = 'REQUEST' | 'BID' | 'BOOKING';

// A booking can already be closed while its request still says BID_ACCEPTED.
export function isActiveBooking(status: BookingStatus, requestStatus?: ServiceRequestStatus) {
  return (
    (status === 'SCHEDULED' || status === 'IN_PROGRESS') &&
    requestStatus !== 'COMPLETED' &&
    requestStatus !== 'CANCELLED'
  );
}

/** An inbox can flag closed jobs in bulk. Only a fresh policy check on
 * the thread can grant access, including plan and work permissions. */
export function isClosedInboxRoom(
  room: ConversationWithRelations,
  bids: Awaited<ReturnType<ConversationRepository['inboxBids']>>,
) {
  if (!room.request || room.request.deletedAt) return true;
  const providerId = room.participants.find((p) => p.role === 'PROVIDER')?.providerProfileId;
  if (!providerId) return true;
  const offers = bids.filter((b) => b.requestId === room.requestId && b.providerId === providerId);
  const booking = offers.find(
    (b) => b.booking && (!room.bookingId || b.booking.id === room.bookingId),
  )?.booking;
  if (booking) {
    const linkedRoom = booking.conversations[0];
    return (
      !!booking.deletedAt ||
      !isActiveBooking(booking.status, room.request.status) ||
      (!!linkedRoom && linkedRoom.id !== room.id)
    );
  }
  return (
    !!room.bookingId ||
    room.request.status !== 'OPEN_FOR_BIDS' ||
    (offers.length > 0 && !offers.some((b) => b.status === 'PENDING' && !b.deletedAt))
  );
}

/** Only after the inquiry policy has authorized this user and request. */
export function canPlaceCall(phase: InquiryPhase, participants: readonly CallPeer[]) {
  if ((phase !== 'BID' && phase !== 'BOOKING') || participants.length !== 2) return false;
  const provider = participants.find((p) => p.role === 'PROVIDER');
  const customer = participants.find((p) => p.role === 'SEEKER');
  return Boolean(
    provider?.userId &&
    provider.providerProfileId &&
    provider.user?._count.userRoles &&
    customer?.userId &&
    provider.userId !== customer.userId &&
    !customer.user?.customerRoleRevokedAt &&
    participants.every(({ user }) => user?.status === 'ACTIVE' && user.isActive && !user.deletedAt),
  );
}
